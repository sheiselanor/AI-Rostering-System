/**
 * reconcile.js — Daily Attendance Reconciliation Engine
 * =======================================================
 * Compares actual clock-in/clock-out data from the HR attendance system
 * against the finalized roster for each staff member and classifies any
 * discrepancies as exceptions.
 *
 * Run nightly at 11:45pm by n8n workflow BP_Agent_4_Reconciliation.
 *
 * Exception types:
 *   MISSING_ATTENDANCE   — Staff scheduled to work but no clock-in/out recorded
 *   LATE_CLOCK_IN        — Staff clocked in more than LATE_THRESHOLD_MINS after shift start
 *   EARLY_CLOCK_IN       — Staff clocked in more than EARLY_THRESHOLD_MINS before shift start
 *   EARLY_CLOCK_OUT      — Staff clocked out more than EARLY_THRESHOLD_MINS before shift end
 *   LATE_CLOCK_OUT       — Staff clocked out more than LATE_THRESHOLD_MINS after shift end
 *   UNSCHEDULED_PRESENT  — Staff on rest day but attendance recorded
 */

'use strict';

const { SHIFT_CATALOGUE } = require('../roster-engine/shift_rules');

// ---------------------------------------------------------------------------
// Thresholds (minutes)
// ---------------------------------------------------------------------------

const LATE_THRESHOLD_MINS  = 5;   // Grace period before flagging late clock-in/early clock-out
const EARLY_THRESHOLD_MINS = 10;  // Grace period before flagging early clock-in/late clock-out

// ---------------------------------------------------------------------------
// Time helpers
// ---------------------------------------------------------------------------

/**
 * Parse a time string "HH:MM" or "H:MM" into total minutes since midnight.
 *
 * @param {string|null} timeStr
 * @returns {number|null}  Minutes since midnight, or null if not parseable
 */
function parseTimeToMinutes(timeStr) {
  if (!timeStr) return null;
  const match = String(timeStr).trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  return parseInt(match[1], 10) * 60 + parseInt(match[2], 10);
}

/**
 * Format minutes-since-midnight back to "HH:MM".
 *
 * @param {number} minutes
 * @returns {string}
 */
function minutesToTime(minutes) {
  const h = Math.floor(minutes / 60).toString().padStart(2, '0');
  const m = (minutes % 60).toString().padStart(2, '0');
  return `${h}:${m}`;
}

/**
 * Compute the signed difference in minutes: actual − expected.
 * Positive = late / overtime; negative = early.
 *
 * @param {number|null} actual
 * @param {number|null} expected
 * @returns {number|null}
 */
function diffMinutes(actual, expected) {
  if (actual === null || expected === null) return null;
  return actual - expected;
}

// ---------------------------------------------------------------------------
// Exception classifier
// ---------------------------------------------------------------------------

/**
 * Classify exceptions for a single staff + date attendance record.
 *
 * @param {Object} params
 * @param {string}      params.staffId
 * @param {string}      params.staffName
 * @param {string}      params.date           YYYY-MM-DD
 * @param {string}      params.shiftCode      Roster shift code for this day
 * @param {string|null} params.actualClockIn  "HH:MM" or null
 * @param {string|null} params.actualClockOut "HH:MM" or null
 * @returns {ExceptionRecord[]}
 *
 * @typedef {Object} ExceptionRecord
 * @property {string} staffId
 * @property {string} staffName
 * @property {string} date
 * @property {string} shiftCode
 * @property {string} exceptionType
 * @property {string} detail
 * @property {number} [minutesDiff]
 */
function classifyExceptions({ staffId, staffName, date, shiftCode, actualClockIn, actualClockOut }) {
  const exceptions = [];
  const shift = SHIFT_CATALOGUE[shiftCode];

  // Staff is on a rest day
  if (shiftCode === 'RES') {
    if (actualClockIn || actualClockOut) {
      exceptions.push({
        staffId, staffName, date, shiftCode,
        exceptionType: 'UNSCHEDULED_PRESENT',
        detail: `Staff scheduled RES but attendance recorded (in: ${actualClockIn || '-'}, out: ${actualClockOut || '-'})`,
      });
    }
    return exceptions;
  }

  // Staff is scheduled to work
  if (!shift) {
    // Unknown shift code — can't validate
    return exceptions;
  }

  const scheduledStart = parseTimeToMinutes(shift.startTime);
  const scheduledEnd   = parseTimeToMinutes(shift.endTime);
  const clockIn        = parseTimeToMinutes(actualClockIn);
  const clockOut       = parseTimeToMinutes(actualClockOut);

  // Missing attendance
  if (clockIn === null && clockOut === null) {
    exceptions.push({
      staffId, staffName, date, shiftCode,
      exceptionType: 'MISSING_ATTENDANCE',
      detail: `No clock-in or clock-out recorded. Scheduled: ${shift.startTime}–${shift.endTime}`,
    });
    return exceptions;
  }

  // Late / early clock-in
  if (clockIn !== null && scheduledStart !== null) {
    const diff = diffMinutes(clockIn, scheduledStart);
    if (diff > LATE_THRESHOLD_MINS) {
      exceptions.push({
        staffId, staffName, date, shiftCode,
        exceptionType: 'LATE_CLOCK_IN',
        detail: `Clocked in at ${actualClockIn}, scheduled ${shift.startTime} (${diff} min late)`,
        minutesDiff: diff,
      });
    } else if (diff < -EARLY_THRESHOLD_MINS) {
      exceptions.push({
        staffId, staffName, date, shiftCode,
        exceptionType: 'EARLY_CLOCK_IN',
        detail: `Clocked in at ${actualClockIn}, scheduled ${shift.startTime} (${Math.abs(diff)} min early)`,
        minutesDiff: diff,
      });
    }
  }

  // Early / late clock-out
  if (clockOut !== null && scheduledEnd !== null) {
    const diff = diffMinutes(clockOut, scheduledEnd);
    if (diff < -LATE_THRESHOLD_MINS) {
      exceptions.push({
        staffId, staffName, date, shiftCode,
        exceptionType: 'EARLY_CLOCK_OUT',
        detail: `Clocked out at ${actualClockOut}, scheduled ${shift.endTime} (${Math.abs(diff)} min early)`,
        minutesDiff: diff,
      });
    } else if (diff > EARLY_THRESHOLD_MINS) {
      exceptions.push({
        staffId, staffName, date, shiftCode,
        exceptionType: 'LATE_CLOCK_OUT',
        detail: `Clocked out at ${actualClockOut}, scheduled ${shift.endTime} (${diff} min late)`,
        minutesDiff: diff,
      });
    }
  }

  return exceptions;
}

// ---------------------------------------------------------------------------
// Batch reconciler
// ---------------------------------------------------------------------------

/**
 * Reconcile a full day's attendance records against the roster for all staff.
 *
 * @param {Object} params
 * @param {string}             params.date              YYYY-MM-DD
 * @param {AttendanceRecord[]} params.attendanceRecords  From InfoTech sync
 * @param {RosterRow[]}        params.rosterRows         From Final Roster sheet
 * @returns {ReconciliationResult}
 *
 * @typedef {Object} AttendanceRecord
 * @property {string}      staffId
 * @property {string}      staffName
 * @property {string|null} clockIn   "HH:MM"
 * @property {string|null} clockOut  "HH:MM"
 * @property {string}      shiftCode Shift code from attendance system (for cross-check)
 *
 * @typedef {Object} RosterRow
 * @property {string} staffId
 * @property {string} staffName
 * @property {string} shiftCode  Shift code for the date
 *
 * @typedef {Object} ReconciliationResult
 * @property {string}            date
 * @property {number}            totalStaff
 * @property {number}            totalExceptions
 * @property {ExceptionRecord[]} exceptions
 * @property {string}            reconciledAt
 */
function reconcileDay({ date, attendanceRecords, rosterRows }) {
  const exceptions = [];

  // Build lookup maps
  const attendanceByStaff = new Map(attendanceRecords.map(r => [r.staffId, r]));
  const rosterByStaff     = new Map(rosterRows.map(r => [r.staffId, r]));

  // Check every staff member on the roster
  for (const [staffId, rosterRow] of rosterByStaff) {
    const attendance = attendanceByStaff.get(staffId);

    const staffExceptions = classifyExceptions({
      staffId,
      staffName:    rosterRow.staffName,
      date,
      shiftCode:    rosterRow.shiftCode,
      actualClockIn:  attendance?.clockIn  ?? null,
      actualClockOut: attendance?.clockOut ?? null,
    });

    exceptions.push(...staffExceptions);
  }

  // Also flag staff present but not on roster (shouldn't happen, but safety check)
  for (const [staffId, att] of attendanceByStaff) {
    if (!rosterByStaff.has(staffId) && (att.clockIn || att.clockOut)) {
      exceptions.push({
        staffId,
        staffName:    att.staffName,
        date,
        shiftCode:    'N/A',
        exceptionType: 'UNSCHEDULED_PRESENT',
        detail: `Staff not on roster but attendance recorded (in: ${att.clockIn || '-'}, out: ${att.clockOut || '-'})`,
      });
    }
  }

  return {
    date,
    totalStaff:      rosterByStaff.size,
    totalExceptions: exceptions.length,
    exceptions,
    reconciledAt:    new Date().toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Email report formatter
// ---------------------------------------------------------------------------

/**
 * Format a ReconciliationResult into a plain-text email body for a branch.
 *
 * @param {ReconciliationResult} result
 * @param {string}               branchName
 * @returns {string}
 */
function formatExceptionEmailBody(result, branchName) {
  if (result.totalExceptions === 0) {
    return `Attendance Reconciliation — ${branchName} — ${result.date}\n\nNo exceptions found. All staff attendance is in order.`;
  }

  const lines = [
    `Attendance Reconciliation — ${branchName} — ${result.date}`,
    `Total exceptions: ${result.totalExceptions}`,
    '',
  ];

  const byType = {};
  for (const ex of result.exceptions) {
    if (!byType[ex.exceptionType]) byType[ex.exceptionType] = [];
    byType[ex.exceptionType].push(ex);
  }

  for (const [type, records] of Object.entries(byType)) {
    lines.push(`── ${type.replace(/_/g, ' ')} (${records.length}) ──`);
    for (const r of records) {
      lines.push(`  • ${r.staffName} (${r.staffId}) — ${r.detail}`);
    }
    lines.push('');
  }

  lines.push('Please review and take appropriate action.');
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------

module.exports = {
  reconcileDay,
  classifyExceptions,
  formatExceptionEmailBody,
  parseTimeToMinutes,
  LATE_THRESHOLD_MINS,
  EARLY_THRESHOLD_MINS,
};
