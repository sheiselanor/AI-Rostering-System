/**
 * compile_roster.js — Draft Roster Compilation Engine
 * =====================================================
 * Reads parsed availability preferences for all staff in a branch and
 * produces a draft shift roster for the target month.
 *
 * Algorithm:
 *   1. Build a list of all calendar days in the target month
 *   2. For each day, classify its day type (weekday / Saturday / Sunday / public holiday)
 *   3. For each staff member, look up their preferred shift for that day type + week
 *   4. Apply hard constraint checks; substitute RES if violated
 *   5. Return a roster matrix: staff × date → shift code
 *
 * The output is written to the Google Sheets draft roster tab by the
 * n8n workflow (1C). This module contains the pure compilation logic,
 * decoupled from the Sheets API calls.
 */

'use strict';

const {
  getDayType,
  getWeekOfMonth,
  getPreferredShift,
  checkConstraints,
  SHIFT_CATALOGUE,
} = require('./shift_rules');

// ---------------------------------------------------------------------------
// Types (JSDoc only)
// ---------------------------------------------------------------------------
/**
 * @typedef {import('./preference_parser').ParsedPreference} ParsedPreference
 *
 * @typedef {Object} RosterEntry
 * @property {string} staffId
 * @property {string} staffName
 * @property {Object.<string, string>} shifts  date (YYYY-MM-DD) → shift code
 *
 * @typedef {Object} CompileResult
 * @property {string}        targetMonth   YYYY-MM
 * @property {string[]}      dates         All dates in the month (YYYY-MM-DD)
 * @property {RosterEntry[]} roster
 * @property {ConstraintLog[]} constraintViolations
 *
 * @typedef {Object} ConstraintLog
 * @property {string}   staffId
 * @property {string}   date
 * @property {string}   proposedShift
 * @property {string}   assignedShift
 * @property {string[]} violations
 */

// ---------------------------------------------------------------------------
// Calendar helpers
// ---------------------------------------------------------------------------

/**
 * Generate all dates in a given YYYY-MM month as 'YYYY-MM-DD' strings.
 *
 * @param {string} yearMonth  e.g. '2026-05'
 * @returns {string[]}
 */
function getDatesInMonth(yearMonth) {
  const [year, month] = yearMonth.split('-').map(Number);
  const dates = [];
  const date = new Date(year, month - 1, 1);
  while (date.getMonth() === month - 1) {
    dates.push(date.toISOString().slice(0, 10));
    date.setDate(date.getDate() + 1);
  }
  return dates;
}

/**
 * Parse a 'YYYY-MM-DD' string to a Date object (local midnight).
 *
 * @param {string} dateStr
 * @returns {Date}
 */
function parseDate(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, d);
}

// ---------------------------------------------------------------------------
// Core compiler
// ---------------------------------------------------------------------------

/**
 * Compile a draft roster for a branch for the target month.
 *
 * @param {Object}            options
 * @param {string}            options.targetMonth    YYYY-MM
 * @param {ParsedPreference[]}options.preferences    Parsed preference records for all staff
 * @param {string[]}          [options.publicHolidays]  YYYY-MM-DD strings for public holidays
 * @param {string}            [options.branchCode]   Branch identifier (for logging)
 * @returns {CompileResult}
 */
function compileRoster({ targetMonth, preferences, publicHolidays = [], branchCode = 'UNKNOWN' }) {
  if (!targetMonth || !/^\d{4}-\d{2}$/.test(targetMonth)) {
    throw new Error(`compileRoster: invalid targetMonth '${targetMonth}' — expected YYYY-MM`);
  }
  if (!Array.isArray(preferences) || preferences.length === 0) {
    throw new Error('compileRoster: preferences array is empty');
  }

  const dates = getDatesInMonth(targetMonth);
  const constraintViolations = [];
  const roster = [];

  for (const pref of preferences) {
    /** @type {RosterEntry} */
    const entry = {
      staffId:   pref.staffId,
      staffName: pref.staffName || pref.staffId,
      shifts:    {},
    };

    // Track recent shifts for rolling constraint window
    const recentShifts = [];

    for (const dateStr of dates) {
      const date    = parseDate(dateStr);
      const dayType = getDayType(date, publicHolidays);
      const weekNum = getWeekOfMonth(date);

      // Get the shift the staff member prefers for this day
      const preferred = getPreferredShift(pref, dayType, weekNum);

      // Check hard constraints
      const { ok, violations } = checkConstraints(preferred, date, recentShifts, publicHolidays);

      let assigned;
      if (ok) {
        assigned = preferred;
      } else {
        // Fall back to RES and log the violation
        assigned = 'RES';
        constraintViolations.push({
          staffId:       pref.staffId,
          date:          dateStr,
          proposedShift: preferred,
          assignedShift: 'RES',
          violations,
        });
      }

      entry.shifts[dateStr] = assigned;
      recentShifts.push(assigned);
    }

    roster.push(entry);
  }

  return {
    targetMonth,
    branchCode,
    dates,
    roster,
    constraintViolations,
    compiledAt: new Date().toISOString(),
    summary: buildSummary(roster, dates),
  };
}

// ---------------------------------------------------------------------------
// Summary builder
// ---------------------------------------------------------------------------

/**
 * Build a summary of the compiled roster.
 *
 * @param {RosterEntry[]} roster
 * @param {string[]}      dates
 * @returns {Object}
 */
function buildSummary(roster, dates) {
  const summary = {
    totalStaff:    roster.length,
    totalDays:     dates.length,
    totalShifts:   0,
    totalRestDays: 0,
    shiftBreakdown: {},
  };

  for (const entry of roster) {
    for (const code of Object.values(entry.shifts)) {
      if (code === 'RES') {
        summary.totalRestDays++;
      } else {
        summary.totalShifts++;
        summary.shiftBreakdown[code] = (summary.shiftBreakdown[code] || 0) + 1;
      }
    }
  }

  return summary;
}

// ---------------------------------------------------------------------------
// Flat row formatter (for Google Sheets output)
// ---------------------------------------------------------------------------

/**
 * Convert a CompileResult into a flat array of rows suitable for appending
 * to a Google Sheet.
 *
 * Row format: [Staff ID, Staff Name, Date 1, Date 2, ..., Date N]
 * Header row: ['Staff ID', 'Staff Name', ...dates]
 *
 * @param {CompileResult} result
 * @returns {string[][]}
 */
function toSheetRows(result) {
  const header = ['Staff ID', 'Staff Name', ...result.dates];
  const rows = [header];

  for (const entry of result.roster) {
    const row = [
      entry.staffId,
      entry.staffName,
      ...result.dates.map(d => entry.shifts[d] || 'RES'),
    ];
    rows.push(row);
  }

  return rows;
}

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------

module.exports = {
  compileRoster,
  toSheetRows,
  getDatesInMonth,
};
