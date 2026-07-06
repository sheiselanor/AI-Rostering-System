/**
 * shift_rules.js — Business Rules for Shift Assignment
 * ======================================================
 * Defines all shift codes, their time ranges, day-type eligibility,
 * and validation rules used during draft roster compilation.
 *
 * These rules are applied by compile_roster.js when assigning shifts
 * to each staff member per day.
 */

'use strict';

// ---------------------------------------------------------------------------
// Shift Definitions
// ---------------------------------------------------------------------------

/**
 * Master shift catalogue.
 * Each entry defines the shift code, display label, time range,
 * and which day types it is valid for.
 *
 * @type {Object.<string, ShiftDefinition>}
 *
 * @typedef {Object} ShiftDefinition
 * @property {string}   label       Human-readable name
 * @property {string}   startTime   HH:MM (24-hour)
 * @property {string}   endTime     HH:MM (24-hour)
 * @property {number}   hours       Total shift duration in hours
 * @property {boolean}  weekday     Valid on weekdays (Mon–Fri)
 * @property {boolean}  saturday    Valid on Saturdays
 * @property {boolean}  sunday      Valid on Sundays
 * @property {boolean}  publicHol   Valid on public holidays
 */
const SHIFT_CATALOGUE = {
  STDHR: {
    label: 'Standard Hours',
    startTime: '08:00',
    endTime: '17:00',
    hours: 9,
    weekday: true,
    saturday: true,
    sunday: false,
    publicHol: false,
  },
  EARHR: {
    label: 'Early Shift',
    startTime: '07:00',
    endTime: '16:00',
    hours: 9,
    weekday: true,
    saturday: true,
    sunday: false,
    publicHol: false,
  },
  SATSTD: {
    label: 'Saturday Standard',
    startTime: '08:00',
    endTime: '13:00',
    hours: 5,
    weekday: false,
    saturday: true,
    sunday: false,
    publicHol: false,
  },
  SATEAR: {
    label: 'Saturday Early',
    startTime: '07:30',
    endTime: '12:30',
    hours: 5,
    weekday: false,
    saturday: true,
    sunday: false,
    publicHol: false,
  },
  SUNSTD: {
    label: 'Sunday Standard',
    startTime: '08:00',
    endTime: '13:00',
    hours: 5,
    weekday: false,
    saturday: false,
    sunday: true,
    publicHol: false,
  },
  HGCL1: {
    label: 'Half Day (Morning)',
    startTime: '08:00',
    endTime: '13:00',
    hours: 5,
    weekday: true,
    saturday: true,
    sunday: false,
    publicHol: false,
  },
  HGCL2: {
    label: 'Half Day (Afternoon)',
    startTime: '13:00',
    endTime: '17:00',
    hours: 4,
    weekday: true,
    saturday: false,
    sunday: false,
    publicHol: false,
  },
  HGCL3: {
    label: 'Half Day (Extended Morning)',
    startTime: '08:00',
    endTime: '14:00',
    hours: 6,
    weekday: true,
    saturday: true,
    sunday: false,
    publicHol: false,
  },
  UKMSC: {
    label: 'Special Shift',
    startTime: '08:00',
    endTime: '17:00',
    hours: 9,
    weekday: true,
    saturday: true,
    sunday: true,
    publicHol: true,
  },
  NRWA1: {
    label: 'Narrowed Shift A',
    startTime: '08:00',
    endTime: '15:00',
    hours: 7,
    weekday: true,
    saturday: false,
    sunday: false,
    publicHol: false,
  },
  NRWA2: {
    label: 'Narrowed Shift B',
    startTime: '10:00',
    endTime: '17:00',
    hours: 7,
    weekday: true,
    saturday: false,
    sunday: false,
    publicHol: false,
  },
  BPFET1: {
    label: 'Special Event Shift',
    startTime: '07:00',
    endTime: '19:00',
    hours: 12,
    weekday: true,
    saturday: true,
    sunday: true,
    publicHol: true,
  },
  BPOUT1: {
    label: 'Outstation Shift 1',
    startTime: '07:35',
    endTime: '17:00',
    hours: 9,
    weekday: true,
    saturday: true,
    sunday: false,
    publicHol: false,
  },
  BPOUT3: {
    label: 'Outstation Shift 3',
    startTime: '07:35',
    endTime: '14:02',
    hours: 6.45,
    weekday: true,
    saturday: true,
    sunday: false,
    publicHol: false,
  },
  IPODR: {
    label: 'Ipoh Drive Shift',
    startTime: '08:00',
    endTime: '17:00',
    hours: 9,
    weekday: true,
    saturday: false,
    sunday: false,
    publicHol: false,
  },
  BPDR3: {
    label: 'BP Drive Shift 3',
    startTime: '08:00',
    endTime: '14:05',
    hours: 6,
    weekday: true,
    saturday: false,
    sunday: false,
    publicHol: false,
  },
  RES: {
    label: 'Rest Day',
    startTime: null,
    endTime: null,
    hours: 0,
    weekday: true,
    saturday: true,
    sunday: true,
    publicHol: true,
  },
};

// ---------------------------------------------------------------------------
// Day type helpers
// ---------------------------------------------------------------------------

/**
 * Determine the day type for a given date.
 *
 * @param {Date}     date
 * @param {string[]} publicHolidays  Array of 'YYYY-MM-DD' strings
 * @returns {'weekday'|'saturday'|'sunday'|'publicHol'}
 */
function getDayType(date, publicHolidays = []) {
  const iso = date.toISOString().slice(0, 10);
  if (publicHolidays.includes(iso)) return 'publicHol';

  const dow = date.getDay(); // 0 = Sun, 6 = Sat
  if (dow === 0) return 'sunday';
  if (dow === 6) return 'saturday';
  return 'weekday';
}

/**
 * Determine which week of the month (1–4) a given date falls in.
 * Week 1 = days 1–7, Week 2 = days 8–14, Week 3 = days 15–21, Week 4 = days 22+.
 *
 * @param {Date} date
 * @returns {1|2|3|4}
 */
function getWeekOfMonth(date) {
  const day = date.getDate();
  if (day <= 7) return 1;
  if (day <= 14) return 2;
  if (day <= 21) return 3;
  return 4;
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

/**
 * Validate that a shift code is valid for a given day type.
 *
 * @param {string} shiftCode
 * @param {'weekday'|'saturday'|'sunday'|'publicHol'} dayType
 * @returns {{ valid: boolean, reason?: string }}
 */
function validateShiftForDay(shiftCode, dayType) {
  const def = SHIFT_CATALOGUE[shiftCode];
  if (!def) {
    return { valid: false, reason: `Unknown shift code: ${shiftCode}` };
  }
  if (!def[dayType]) {
    return {
      valid: false,
      reason: `${shiftCode} (${def.label}) is not valid on ${dayType}`,
    };
  }
  return { valid: true };
}

/**
 * Get the appropriate shift code from a parsed preference object for a specific
 * day type and week number.
 *
 * @param {import('./preference_parser').ParsedPreference} preference
 * @param {'weekday'|'saturday'|'sunday'|'publicHol'} dayType
 * @param {1|2|3|4} weekNumber
 * @returns {string}  Shift code, defaulting to 'RES' if not specified
 */
function getPreferredShift(preference, dayType, weekNumber) {
  if (dayType === 'publicHol') {
    return preference.publicHoliday || 'RES';
  }

  const week = preference[`week${weekNumber}`];
  if (!week) return 'RES';

  if (dayType === 'saturday') return week.saturday || 'RES';
  if (dayType === 'sunday')   return week.sunday   || 'RES';
  return week.weekdays || 'RES';
}

// ---------------------------------------------------------------------------
// Constraint checker
// ---------------------------------------------------------------------------

/**
 * Check whether a staff member's proposed shift assignment for a day violates
 * any hard constraints.
 *
 * Hard constraints:
 *   - Maximum 6 working days per week (at least 1 rest day in any 7-day window)
 *   - No shift code that is invalid for the day type
 *
 * @param {string}   shiftCode
 * @param {Date}     date
 * @param {string[]} recentShifts  Shift codes for the prior 6 days (oldest first)
 * @param {string[]} publicHolidays
 * @returns {{ ok: boolean, violations: string[] }}
 */
function checkConstraints(shiftCode, date, recentShifts = [], publicHolidays = []) {
  const violations = [];
  const dayType = getDayType(date, publicHolidays);

  // 1. Shift valid for day type
  const dayCheck = validateShiftForDay(shiftCode, dayType);
  if (!dayCheck.valid) {
    violations.push(dayCheck.reason);
  }

  // 2. Max 6 consecutive working days
  const window7 = [...recentShifts.slice(-6), shiftCode];
  const workingDays = window7.filter(c => c !== 'RES').length;
  if (workingDays > 6) {
    violations.push(`Maximum 6 consecutive working days exceeded (${workingDays} in window)`);
  }

  return { ok: violations.length === 0, violations };
}

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------

module.exports = {
  SHIFT_CATALOGUE,
  getDayType,
  getWeekOfMonth,
  validateShiftForDay,
  getPreferredShift,
  checkConstraints,
};
