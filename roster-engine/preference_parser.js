/**
 * preference_parser.js — WhatsApp Preference Text Parser
 * ========================================================
 * Parses the free-text WhatsApp availability responses submitted by staff
 * into a structured weekly preference object.
 *
 * Staff reply to the AI's template message with a block of text like:
 *
 *   Week 1:
 *   - Weekdays: STDHR
 *   - Saturday: STDHR
 *   - Sunday: RES
 *
 *   Week 2:
 *   - Weekdays: EARHR
 *   - Saturday: SATSTD
 *   - Sunday: RES
 *   ...
 *   Public Holiday: RES
 *
 * This module extracts those values into a structured object that the
 * roster compiler can consume.
 *
 * Shift codes understood:
 *   STDHR   — Standard hours (e.g. 08:00–17:00)
 *   EARHR   — Early shift
 *   STDTD   — Standard shift (alternate label)
 *   SATSTD  — Saturday standard
 *   SATSTD  — Saturday standard
 *   SUNSTD  — Sunday standard
 *   HGCL1/2/3 — Half-day variants
 *   UKMSC   — Special shift code
 *   NRWX    — Narrowed shift
 *   RES     — Rest day
 *   BPFET1  — Special event shift
 */

'use strict';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** All recognised shift codes (uppercase). */
const VALID_SHIFT_CODES = new Set([
  'STDHR', 'EARHR', 'STDTD', 'SATSTD', 'SATSTD', 'SUNSTD',
  'HGCL1', 'HGCL2', 'HGCL3', 'UKMSC', 'NRWX', 'RES', 'BPFET1',
  'NRWA1', 'NRWA2', 'SATEAR', 'IPODR', 'BPDR3', 'BPOUT1', 'BPOUT3',
]);

const WEEK_COUNT = 4;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Normalise a raw shift code string — trim, uppercase, collapse whitespace.
 * Returns null if the result is not a recognised code.
 *
 * @param {string} raw
 * @returns {string|null}
 */
function normaliseCode(raw) {
  if (!raw) return null;
  const code = raw.trim().toUpperCase().replace(/\s+/g, '');
  return VALID_SHIFT_CODES.has(code) ? code : null;
}

/**
 * Extract a single shift code from a line like "- Weekdays: STDHR".
 *
 * @param {string} line
 * @returns {string|null}
 */
function extractCode(line) {
  const match = line.match(/:\s*([A-Z0-9]+)\s*$/i);
  return match ? normaliseCode(match[1]) : null;
}

/**
 * Parse a single week block (lines between "Week N:" and the next "Week" or end).
 *
 * Expected structure:
 *   - Weekdays: <CODE>
 *   - Saturday: <CODE>
 *   - Sunday: <CODE>
 *
 * @param {string[]} lines
 * @returns {{ weekdays: string|null, saturday: string|null, sunday: string|null }}
 */
function parseWeekBlock(lines) {
  const result = { weekdays: null, saturday: null, sunday: null };

  for (const line of lines) {
    const lower = line.toLowerCase();
    if (lower.includes('weekday')) {
      result.weekdays = extractCode(line);
    } else if (lower.includes('saturday') || lower.includes('sat')) {
      result.saturday = extractCode(line);
    } else if (lower.includes('sunday') || lower.includes('sun')) {
      result.sunday = extractCode(line);
    }
  }

  return result;
}

// ---------------------------------------------------------------------------
// Main parser
// ---------------------------------------------------------------------------

/**
 * Parse a raw WhatsApp availability response into a structured preference object.
 *
 * @param {string}  rawText      The full text of the staff's WhatsApp reply.
 * @param {string}  staffId      Employee code — included in the output for tracing.
 * @param {string}  targetMonth  YYYY-MM string for the month being recorded.
 * @returns {ParsedPreference}
 *
 * @typedef {Object} ParsedPreference
 * @property {string}        staffId
 * @property {string}        targetMonth
 * @property {WeekPreference} week1
 * @property {WeekPreference} week2
 * @property {WeekPreference} week3
 * @property {WeekPreference} week4
 * @property {string|null}   publicHoliday
 * @property {string[]}      warnings       Any codes that could not be parsed
 *
 * @typedef {Object} WeekPreference
 * @property {string|null} weekdays
 * @property {string|null} saturday
 * @property {string|null} sunday
 */
function parsePreference(rawText, staffId, targetMonth) {
  if (!rawText || typeof rawText !== 'string') {
    throw new TypeError(`parsePreference: rawText must be a non-empty string (got ${typeof rawText})`);
  }

  const lines = rawText.split('\n').map(l => l.trim()).filter(Boolean);
  const warnings = [];

  // Split into week blocks
  const weekBlocks = [[], [], [], []]; // index 0 = Week 1
  let currentWeek = -1;
  let publicHolidayLine = null;

  for (const line of lines) {
    const weekMatch = line.match(/^[*-]?\s*week\s*([1-4])\s*[:.]/i);
    if (weekMatch) {
      currentWeek = parseInt(weekMatch[1], 10) - 1; // 0-indexed
      continue;
    }

    if (/public\s*holiday/i.test(line)) {
      publicHolidayLine = line;
      currentWeek = -1; // stop assigning to a week
      continue;
    }

    if (currentWeek >= 0 && currentWeek < WEEK_COUNT) {
      weekBlocks[currentWeek].push(line);
    }
  }

  // Parse each week
  const weeks = weekBlocks.map((block, i) => {
    const parsed = parseWeekBlock(block);
    // Collect warnings for unrecognised codes
    for (const [key, val] of Object.entries(parsed)) {
      if (val === null && block.some(l => l.toLowerCase().includes(key))) {
        warnings.push(`Week ${i + 1} ${key}: unrecognised or missing code`);
      }
    }
    return parsed;
  });

  // Parse public holiday
  let publicHoliday = null;
  if (publicHolidayLine) {
    publicHoliday = extractCode(publicHolidayLine);
    if (!publicHoliday) {
      warnings.push('Public Holiday: unrecognised or missing code');
    }
  }

  return {
    staffId,
    targetMonth,
    week1: weeks[0],
    week2: weeks[1],
    week3: weeks[2],
    week4: weeks[3],
    publicHoliday,
    warnings,
  };
}

// ---------------------------------------------------------------------------
// Batch parser
// ---------------------------------------------------------------------------

/**
 * Parse multiple raw preference records (e.g. rows from Google Sheets).
 *
 * @param {Array<{ staffId: string, staffName: string, notes: string }>} records
 * @param {string} targetMonth  YYYY-MM
 * @returns {{ parsed: ParsedPreference[], failed: Array<{ staffId, error }> }}
 */
function parseBatch(records, targetMonth) {
  const parsed = [];
  const failed = [];

  for (const record of records) {
    try {
      const result = parsePreference(record.notes, record.staffId, targetMonth);
      result.staffName = record.staffName;
      parsed.push(result);
    } catch (err) {
      failed.push({ staffId: record.staffId, error: err.message });
    }
  }

  return { parsed, failed };
}

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------

module.exports = {
  parsePreference,
  parseBatch,
  normaliseCode,
  VALID_SHIFT_CODES,
};
