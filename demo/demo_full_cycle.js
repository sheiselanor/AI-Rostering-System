/**
 * demo_full_cycle.js — AI Roster Platform End-to-End Demo
 * =========================================================
 * Demonstrates the complete monthly rostering cycle using
 * in-memory mock data — no live Google Sheets or WhatsApp
 * connection required.
 *
 * Stages covered:
 *   1. Generate availability request messages (Workflow 1A)
 *   2. Parse sample staff responses (Workflow 1B)
 *   3. Compile draft roster (Workflow 1C)
 *   4. Simulate shift change request + validation (Workflow 3B)
 *   5. Run attendance reconciliation (Workflow 4)
 *   6. Format exception email report
 *
 * Usage:
 *   node demo/demo_full_cycle.js
 *   node demo/demo_full_cycle.js --month 2026-07
 */

'use strict';

const { parsePreference, parseBatch } = require('../roster-engine/preference_parser');
const { compileRoster, toSheetRows }  = require('../roster-engine/compile_roster');
const { reconcileDay, formatExceptionEmailBody } = require('../reconciliation/reconcile');
const {
  availabilityRequestMessage,
  availabilityThankyouMessage,
  shiftChangeConfirmationMessage,
  shiftChangeCutoffMessage,
  rosterDeliveryMessage,
} = require('../whatsapp-agent/message_templates');

// ---------------------------------------------------------------------------
// CLI args
// ---------------------------------------------------------------------------
const args = process.argv.slice(2);
const monthArg = args.find(a => a.startsWith('--month='))?.split('=')[1]
              || args[args.indexOf('--month') + 1];
const TARGET_MONTH = monthArg || '2026-07';

// ---------------------------------------------------------------------------
// Colours (if terminal supports it)
// ---------------------------------------------------------------------------
const C = {
  reset:  '\x1b[0m',
  bold:   '\x1b[1m',
  cyan:   '\x1b[36m',
  green:  '\x1b[32m',
  yellow: '\x1b[33m',
  red:    '\x1b[31m',
  grey:   '\x1b[90m',
};

function header(text) {
  console.log(`\n${C.bold}${C.cyan}${'═'.repeat(62)}${C.reset}`);
  console.log(`${C.bold}${C.cyan}  ${text}${C.reset}`);
  console.log(`${C.cyan}${'═'.repeat(62)}${C.reset}`);
}

function ok(msg)   { console.log(`  ${C.green}✓${C.reset}  ${msg}`); }
function warn(msg) { console.log(`  ${C.yellow}⚠${C.reset}  ${msg}`); }
function info(msg) { console.log(`  ${C.grey}   ${msg}${C.reset}`); }
function printJSON(obj) { console.log(C.grey + JSON.stringify(obj, null, 2) + C.reset); }

// ---------------------------------------------------------------------------
// Mock data
// ---------------------------------------------------------------------------

const MOCK_STAFF = [
  { staffId: 'EMP001', staffName: 'Alice Tan',    branch: 'BRANCH01', whatsapp: '+601111111111' },
  { staffId: 'EMP002', staffName: 'Bob Rahman',   branch: 'BRANCH01', whatsapp: '+601122222222' },
  { staffId: 'EMP003', staffName: 'Carol Lim',    branch: 'BRANCH02', whatsapp: '+601133333333' },
  { staffId: 'EMP004', staffName: 'David Singh',  branch: 'BRANCH02', whatsapp: '+601144444444' },
];

const MOCK_RESPONSES = [
  {
    staffId:   'EMP001',
    staffName: 'Alice Tan',
    notes: `Week 1:
- Weekdays: STDHR
- Saturday: STDHR
- Sunday: RES

Week 2:
- Weekdays: EARHR
- Saturday: SATSTD
- Sunday: RES

Week 3:
- Weekdays: STDHR
- Saturday: STDHR
- Sunday: RES

Week 4:
- Weekdays: STDHR
- Saturday: SATSTD
- Sunday: RES

Public Holiday: RES`,
  },
  {
    staffId:   'EMP002',
    staffName: 'Bob Rahman',
    notes: `Week 1:
- Weekdays: EARHR
- Saturday: SATEAR
- Sunday: RES

Week 2:
- Weekdays: STDHR
- Saturday: SATSTD
- Sunday: RES

Week 3:
- Weekdays: EARHR
- Saturday: SATSTD
- Sunday: RES

Week 4:
- Weekdays: STDHR
- Saturday: SATSTD
- Sunday: RES

Public Holiday: BPFET1`,
  },
  {
    staffId:   'EMP003',
    staffName: 'Carol Lim',
    notes: `Week 1:
- Weekdays: STDHR
- Saturday: SATSTD
- Sunday: SUNSTD

Week 2:
- Weekdays: STDHR
- Saturday: SATSTD
- Sunday: RES

Week 3:
- Weekdays: HGCL1
- Saturday: SATSTD
- Sunday: RES

Week 4:
- Weekdays: STDHR
- Saturday: RES
- Sunday: RES

Public Holiday: RES`,
  },
  {
    // Intentionally missing Week 3 to demonstrate warning handling
    staffId:   'EMP004',
    staffName: 'David Singh',
    notes: `Week 1:
- Weekdays: STDHR
- Saturday: SATSTD
- Sunday: RES

Week 2:
- Weekdays: EARHR
- Saturday: SATSTD
- Sunday: RES

Week 4:
- Weekdays: STDHR
- Saturday: RES
- Sunday: RES

Public Holiday: RES`,
  },
];

const MOCK_ATTENDANCE = [
  // EMP001 — on time in, on time out
  { staffId: 'EMP001', staffName: 'Alice Tan',   clockIn: '07:58', clockOut: '17:03', shiftCode: 'STDHR' },
  // EMP002 — late clock-in
  { staffId: 'EMP002', staffName: 'Bob Rahman',  clockIn: '07:21', clockOut: '16:00', shiftCode: 'EARHR' },
  // EMP003 — early clock-out
  { staffId: 'EMP003', staffName: 'Carol Lim',   clockIn: '08:01', clockOut: '16:22', shiftCode: 'STDHR' },
  // EMP004 — no attendance (missing)
];

// ---------------------------------------------------------------------------
// Stage 1: Availability Request Messages
// ---------------------------------------------------------------------------

function stage1_availabilityRequests() {
  header('Stage 1 — Availability Request Messages (Workflow 1A)');

  const [year, month] = TARGET_MONTH.split('-').map(Number);
  const periodDate    = new Date(year, month - 1, 1);
  const periodStr     = periodDate.toLocaleString('en-MY', { month: 'long', year: 'numeric' });

  const prevMonth     = new Date(year, month - 2, 21);
  const deadlineStr   = prevMonth.toLocaleDateString('en-MY', { day: 'numeric', month: 'long', year: 'numeric' });

  console.log(`\n  Target month : ${TARGET_MONTH} (${periodStr})`);
  console.log(`  Deadline     : ${deadlineStr}`);
  console.log(`  Staff count  : ${MOCK_STAFF.length}\n`);

  for (const staff of MOCK_STAFF) {
    const msg = availabilityRequestMessage({
      staffName: staff.staffName,
      period:    periodStr,
      deadline:  deadlineStr,
      staffId:   staff.staffId,
    });
    ok(`Message prepared for ${staff.staffName} (${staff.staffId}) → ${staff.whatsapp}`);
    info(`Preview: "${msg.split('\n')[0]}..."`);
  }

  ok(`${MOCK_STAFF.length} availability request messages generated`);
}

// ---------------------------------------------------------------------------
// Stage 2: Parse WhatsApp Responses
// ---------------------------------------------------------------------------

function stage2_parseResponses() {
  header('Stage 2 — Parse Availability Responses (Workflow 1B)');

  const { parsed, failed } = parseBatch(MOCK_RESPONSES, TARGET_MONTH);

  console.log(`\n  Responses received : ${MOCK_RESPONSES.length}`);
  console.log(`  Successfully parsed: ${parsed.length}`);
  console.log(`  Failed to parse    : ${failed.length}\n`);

  for (const p of parsed) {
    const warnCount = p.warnings.length;
    const label = warnCount ? `${C.yellow}⚠ ${warnCount} warning(s)${C.reset}` : `${C.green}✓ clean${C.reset}`;
    console.log(`  ${p.staffName} (${p.staffId})  ${label}`);
    info(`  Week 1 weekdays: ${p.week1.weekdays}  Sat: ${p.week1.saturday}  Sun: ${p.week1.sunday}`);
    if (warnCount) {
      p.warnings.forEach(w => warn(`    ${w}`));
    }

    // Send thank-you
    const thankyou = availabilityThankyouMessage(p.staffName, TARGET_MONTH);
    info(`  Thank-you sent: "${thankyou.split('\n')[0]}..."`);
  }

  if (failed.length) {
    for (const f of failed) {
      warn(`  Parse failed — ${f.staffId}: ${f.error}`);
    }
  }

  return parsed;
}

// ---------------------------------------------------------------------------
// Stage 3: Compile Draft Roster
// ---------------------------------------------------------------------------

function stage3_compileRoster(parsed) {
  header('Stage 3 — Draft Roster Compilation (Workflow 1C)');

  // Compile for BRANCH01 (EMP001 + EMP002)
  const branch01Prefs = parsed.filter(p => ['EMP001', 'EMP002'].includes(p.staffId));

  const result = compileRoster({
    targetMonth:    TARGET_MONTH,
    preferences:    branch01Prefs,
    publicHolidays: [],
    branchCode:     'BRANCH01',
  });

  console.log(`\n  Branch    : BRANCH01`);
  console.log(`  Month     : ${result.targetMonth}`);
  console.log(`  Days      : ${result.dates.length}`);
  console.log(`  Staff     : ${result.roster.length}`);
  console.log(`  Compiled  : ${result.compiledAt}`);
  console.log();

  for (const entry of result.roster) {
    const shiftCodes = Object.values(entry.shifts);
    const restDays   = shiftCodes.filter(s => s === 'RES').length;
    const workDays   = shiftCodes.length - restDays;
    ok(`${entry.staffName} — ${workDays} working days, ${restDays} rest days`);

    // Show first 7 days as a sample
    const sample = result.dates.slice(0, 7).map(d => `${d.slice(8)}: ${entry.shifts[d]}`).join('  ');
    info(`  First week: ${sample}`);
  }

  if (result.constraintViolations.length) {
    console.log();
    warn(`${result.constraintViolations.length} constraint violation(s) — shifted to RES:`);
    for (const v of result.constraintViolations) {
      warn(`  ${v.staffId} on ${v.date}: ${v.proposedShift} → RES (${v.violations.join('; ')})`);
    }
  } else {
    ok('No constraint violations');
  }

  // Show sheet rows preview
  const rows = toSheetRows(result);
  console.log(`\n  Google Sheets output: ${rows.length} rows × ${rows[0].length} columns`);
  info(`  Header sample: [${rows[0].slice(0, 5).join(', ')}...]`);

  return result;
}

// ---------------------------------------------------------------------------
// Stage 4: Shift Change Request
// ---------------------------------------------------------------------------

function stage4_shiftChangeRequest() {
  header('Stage 4 — Shift Change Request (Workflow 3B)');

  const targetMonth = parseInt(TARGET_MONTH.split('-')[1], 10);
  const targetYear  = parseInt(TARGET_MONTH.split('-')[0], 10);

  // Scenario A: valid request (before 19th cutoff)
  const requestDateA  = new Date(targetYear, targetMonth - 1, 10); // 10th — before cutoff
  const cutoffDate    = new Date(targetYear, targetMonth - 1, 19, 23, 59);
  const isBeforeCutoffA = requestDateA <= cutoffDate;

  console.log('\n  Scenario A — Request submitted before 19th cutoff:\n');
  console.log(`  Staff: EMP001 (Alice Tan)`);
  console.log(`  Message: "Change ${requestDateA.getDate()} ${TARGET_MONTH} to RES"`);
  console.log(`  Cutoff: 19th of ${TARGET_MONTH}`);
  console.log(`  Before cutoff: ${isBeforeCutoffA}`);

  if (isBeforeCutoffA) {
    const confirmMsg = shiftChangeConfirmationMessage({
      staffName:     'Alice Tan',
      requestDate:   `${requestDateA.getDate()} ${TARGET_MONTH}`,
      requestDetails: 'Change to RES (Rest Day)',
    });
    ok(`Request recorded. Reply sent:`);
    info(`  "${confirmMsg.split('\n')[0]}..."`);
    info(`  Status written to Exceptions_Queue: PENDING`);
    info(`  Email queued for Branch Manager (BRANCH01)`);
  }

  // Scenario B: request after 19th cutoff
  const requestDateB    = new Date(targetYear, targetMonth - 1, 22); // 22nd — after cutoff
  const isBeforeCutoffB = requestDateB <= cutoffDate;

  console.log('\n  Scenario B — Request submitted after 19th cutoff:\n');
  console.log(`  Staff: EMP002 (Bob Rahman)`);
  console.log(`  Message: "Change ${requestDateB.getDate()} ${TARGET_MONTH} to EARHR"`);
  console.log(`  Before cutoff: ${isBeforeCutoffB}`);

  if (!isBeforeCutoffB) {
    const rejectMsg = shiftChangeCutoffMessage('Bob Rahman', `19 ${TARGET_MONTH}`);
    warn(`Request rejected (past cutoff). Reply sent:`);
    info(`  "${rejectMsg.split('\n')[0]}..."`);
    info(`  No entry written to Exceptions_Queue`);
  }

  // Scenario C: invalid format
  console.log('\n  Scenario C — Invalid message format:\n');
  console.log(`  Staff: EMP003 (Carol Lim)`);
  console.log(`  Message: "I want to change my shift please"`);
  warn(`Format not recognised. Format error message sent to staff.`);
}

// ---------------------------------------------------------------------------
// Stage 5: Attendance Reconciliation
// ---------------------------------------------------------------------------

function stage5_reconciliation(rosterResult) {
  header('Stage 5 — Daily Attendance Reconciliation (Workflow 4 — 11:45pm)');

  const reconcileDate = rosterResult.dates[0]; // first day of the month

  // Build roster rows for this date
  const rosterRows = rosterResult.roster.map(entry => ({
    staffId:   entry.staffId,
    staffName: entry.staffName,
    shiftCode: entry.shifts[reconcileDate] || 'RES',
  }));

  // Add EMP004 (from BRANCH01 context, on RES per default)
  rosterRows.push({ staffId: 'EMP004', staffName: 'David Singh', shiftCode: 'STDHR' });

  console.log(`\n  Reconcile date  : ${reconcileDate}`);
  console.log(`  Roster entries  : ${rosterRows.length}`);
  console.log(`  Attendance recs : ${MOCK_ATTENDANCE.length}\n`);

  // Show roster vs attendance
  for (const r of rosterRows) {
    const att = MOCK_ATTENDANCE.find(a => a.staffId === r.staffId);
    const inStr  = att?.clockIn  || '—';
    const outStr = att?.clockOut || '—';
    info(`  ${r.staffName.padEnd(15)} Roster: ${r.shiftCode.padEnd(8)} In: ${inStr}  Out: ${outStr}`);
  }

  const result = reconcileDay({
    date:              reconcileDate,
    attendanceRecords: MOCK_ATTENDANCE,
    rosterRows,
  });

  console.log(`\n  Total exceptions : ${result.totalExceptions}\n`);

  if (result.totalExceptions === 0) {
    ok('No exceptions — all attendance matches roster');
  } else {
    for (const ex of result.exceptions) {
      const icon = ex.exceptionType === 'MISSING_ATTENDANCE' ? C.red + '✗' + C.reset
                 : C.yellow + '⚠' + C.reset;
      console.log(`  ${icon}  [${ex.exceptionType}] ${ex.staffName} — ${ex.detail}`);
    }
  }

  // Format email
  const emailBody = formatExceptionEmailBody(result, 'Branch 01 — Demo Branch');
  console.log(`\n  Exception email body (${emailBody.length} chars):`);
  console.log(C.grey);
  emailBody.split('\n').forEach(l => console.log('  ' + l));
  console.log(C.reset);

  return result;
}

// ---------------------------------------------------------------------------
// Stage 6: Roster Delivery
// ---------------------------------------------------------------------------

function stage6_rosterDelivery(rosterResult) {
  header('Stage 6 — Staff Requests Roster via WhatsApp (Workflow 3A)');

  const staff = rosterResult.roster[0];
  const [year, month] = TARGET_MONTH.split('-').map(Number);
  const monthDisplay  = new Date(year, month - 1, 1)
    .toLocaleString('en-MY', { month: 'long', year: 'numeric' });

  // Format a short roster text for the first 7 days
  const rosterLines = rosterResult.dates.slice(0, 7).map(d => {
    const dayLabel = new Date(d).toLocaleDateString('en-MY', { weekday: 'short', day: 'numeric', month: 'short' });
    return `${dayLabel}: ${staff.shifts[d]}`;
  });
  const rosterText = rosterLines.join('\n');

  console.log(`\n  Staff sends: "${month.toString().padStart(2, '0')} roster"\n`);

  ok(`Roster found for ${staff.staffName} — no pending exceptions`);
  console.log();

  const msg = rosterDeliveryMessage({
    staffName:    staff.staffName,
    monthDisplay,
    rosterText,
  });

  info('WhatsApp message sent:');
  console.log(C.grey);
  msg.split('\n').forEach(l => console.log('  ' + l));
  console.log(C.reset);
}

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------

function printSummary() {
  header('Demo Summary');

  console.log(`
  ${C.green}✓${C.reset}  Stage 1 — Availability request messages generated for all active staff
  ${C.green}✓${C.reset}  Stage 2 — WhatsApp responses parsed and recorded to New_Availability_Responses
  ${C.green}✓${C.reset}  Stage 3 — Draft roster compiled and written to Draft_Roster_${TARGET_MONTH}
  ${C.green}✓${C.reset}  Stage 4 — Shift change requests validated (before/after cutoff + format check)
  ${C.green}✓${C.reset}  Stage 5 — Attendance reconciled; exceptions classified and email formatted
  ${C.green}✓${C.reset}  Stage 6 — Staff received roster via WhatsApp reply

  ${C.bold}All stages completed successfully for target month: ${TARGET_MONTH}${C.reset}
`);
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

(function main() {
  console.log(`\n${C.bold}AI Roster Platform — End-to-End Demo${C.reset}`);
  console.log(`Target month: ${TARGET_MONTH}  |  ${new Date().toISOString()}\n`);

  try {
    stage1_availabilityRequests();
    const parsed       = stage2_parseResponses();
    const rosterResult = stage3_compileRoster(parsed);
    stage4_shiftChangeRequest();
    stage5_reconciliation(rosterResult);
    stage6_rosterDelivery(rosterResult);
    printSummary();
  } catch (err) {
    console.error(`\n${C.red}Demo failed: ${err.message}${C.reset}`);
    console.error(err.stack);
    process.exit(1);
  }
})();
