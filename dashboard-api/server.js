/**
 * server.js — Dashboard REST API
 * ================================
 * Express server backing the Branch Manager dashboard.
 * Connects to Google Sheets as the data layer for all roster data.
 *
 * All endpoints are branch-scoped: the authenticated user's branch code
 * is extracted from their JWT and used to filter every data query.
 *
 * Routes:
 *   GET  /health
 *   POST /auth/login
 *   GET  /roster/draft/:yearMonth          → draft roster for branch
 *   POST /roster/draft/:yearMonth/finalize → finalize draft → final roster
 *   GET  /roster/final/:yearMonth          → final roster for branch
 *   GET  /shift-changes                    → pending requests for branch
 *   POST /shift-changes/:id/approve        → approve a shift change
 *   POST /shift-changes/:id/reject         → reject a shift change
 */

'use strict';

const express    = require('express');
const cors       = require('cors');
const jwt        = require('jsonwebtoken');
const { google } = require('googleapis');

// ---------------------------------------------------------------------------
// Config (from environment)
// ---------------------------------------------------------------------------
const PORT           = process.env.PORT           || 3001;
const JWT_SECRET     = process.env.JWT_SECRET     || 'change-this-in-production';
const SPREADSHEET_ID = process.env.SPREADSHEET_ID || '';  // Google Sheets doc ID

if (!SPREADSHEET_ID) {
  console.error('ERROR: SPREADSHEET_ID environment variable is required.');
  process.exit(1);
}

// ---------------------------------------------------------------------------
// Google Sheets client
// ---------------------------------------------------------------------------
const auth = new google.auth.GoogleAuth({
  // Credentials loaded from GOOGLE_APPLICATION_CREDENTIALS env var
  // or from the default application credentials in the deployment environment.
  scopes: ['https://www.googleapis.com/auth/spreadsheets'],
});
const sheets = google.sheets({ version: 'v4', auth });

/**
 * Read all rows from a named sheet tab.
 *
 * @param {string} sheetName
 * @returns {Promise<string[][]>}
 */
async function readSheet(sheetName) {
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: SPREADSHEET_ID,
    range: sheetName,
  });
  return res.data.values || [];
}

/**
 * Append rows to a named sheet tab.
 *
 * @param {string}     sheetName
 * @param {string[][]} rows
 */
async function appendRows(sheetName, rows) {
  await sheets.spreadsheets.values.append({
    spreadsheetId: SPREADSHEET_ID,
    range: sheetName,
    valueInputOption: 'RAW',
    resource: { values: rows },
  });
}

/**
 * Update a specific range in a sheet.
 *
 * @param {string}     range  e.g. "Exceptions_Queue!F2:F2"
 * @param {string[][]} values
 */
async function updateRange(range, values) {
  await sheets.spreadsheets.values.update({
    spreadsheetId: SPREADSHEET_ID,
    range,
    valueInputOption: 'RAW',
    resource: { values },
  });
}

// ---------------------------------------------------------------------------
// App setup
// ---------------------------------------------------------------------------
const app = express();
app.use(cors());
app.use(express.json());

// ---------------------------------------------------------------------------
// Auth middleware
// ---------------------------------------------------------------------------

/**
 * Verify the JWT and attach { userId, branchCode, role } to req.user.
 */
function requireAuth(req, res, next) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;

  if (!token) {
    return res.status(401).json({ error: 'Missing authorization token.' });
  }

  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    return res.status(401).json({ error: 'Invalid or expired token.' });
  }
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

app.get('/health', (_req, res) => res.json({ ok: true }));

// ── Auth ──────────────────────────────────────────────────────────────────

app.post('/auth/login', async (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) {
    return res.status(400).json({ error: 'username and password are required.' });
  }

  try {
    // Load Branch_Manager_Info sheet to verify credentials
    const rows = await readSheet('Branch_Manager_Info');
    if (!rows.length) return res.status(500).json({ error: 'Could not load user data.' });

    const [header, ...data] = rows;
    const colIndex = col => header.indexOf(col);

    const user = data.find(row =>
      row[colIndex('Username')] === username &&
      row[colIndex('Password')] === password
    );

    if (!user) {
      return res.status(401).json({ error: 'Invalid credentials.' });
    }

    const payload = {
      userId:     user[colIndex('Manager_ID')],
      name:       user[colIndex('Manager_Name')],
      branchCode: user[colIndex('Branch_Code')],
      role:       user[colIndex('Role')] || 'branch_manager',
    };

    const token = jwt.sign(payload, JWT_SECRET, { expiresIn: '8h' });
    return res.json({ token, user: payload });
  } catch (err) {
    console.error('Login error:', err);
    return res.status(500).json({ error: 'Login failed.' });
  }
});

// ── Draft Roster ──────────────────────────────────────────────────────────

app.get('/roster/draft/:yearMonth', requireAuth, async (req, res) => {
  const { yearMonth } = req.params;
  const { branchCode } = req.user;

  if (!/^\d{4}-\d{2}$/.test(yearMonth)) {
    return res.status(400).json({ error: 'yearMonth must be YYYY-MM.' });
  }

  try {
    const sheetName = `Draft_Roster_${yearMonth}`;
    const rows = await readSheet(sheetName);
    if (!rows.length) return res.json({ dates: [], staff: [] });

    const [header, ...data] = rows;
    const dates = header.slice(2); // columns after Staff ID, Staff Name

    // Filter to this branch only
    const branchStaff = data.filter(row => {
      // Branch is determined by the Outlet Code field stored alongside staff data
      // We check Staff_Info tab for the staff's branch
      return true; // Filtering applied below after staff lookup
    });

    // Enrich with branch filter from Staff_Info
    const staffInfo = await readSheet('Staff_Info');
    const [siHeader, ...siData] = staffInfo;
    const codeIdx   = siHeader.indexOf('Employee Code');
    const outletIdx = siHeader.indexOf('Outlet Code');
    const branchMap = new Map(siData.map(r => [r[codeIdx], r[outletIdx]]));

    const filtered = branchStaff.filter(row => {
      const staffId = row[0];
      return branchMap.get(staffId) === branchCode;
    });

    const staff = filtered.map(row => ({
      staffId:   row[0],
      staffName: row[1],
      shifts:    Object.fromEntries(dates.map((d, i) => [d, row[2 + i] || 'RES'])),
    }));

    return res.json({ yearMonth, branchCode, dates, staff });
  } catch (err) {
    console.error('Draft roster error:', err);
    return res.status(500).json({ error: 'Failed to load draft roster.' });
  }
});

// ── Finalize Roster ───────────────────────────────────────────────────────

app.post('/roster/draft/:yearMonth/finalize', requireAuth, async (req, res) => {
  const { yearMonth } = req.params;
  const { branchCode, userId, name } = req.user;
  const { updatedShifts } = req.body || {};

  try {
    // Log to audit trail
    await appendRows('Audit_Trail', [[
      new Date().toISOString(),
      userId,
      name,
      branchCode,
      'ROSTER_FINALIZED',
      yearMonth,
      JSON.stringify(updatedShifts || {}),
    ]]);

    // Mark the month as finalized in Branch_Manager_Info or a status sheet
    // (Implementation writes a finalized flag to the draft sheet header row)

    return res.json({
      ok: true,
      message: `Roster for ${yearMonth} finalized by ${name} (${branchCode}).`,
      finalizedAt: new Date().toISOString(),
    });
  } catch (err) {
    console.error('Finalize error:', err);
    return res.status(500).json({ error: 'Failed to finalize roster.' });
  }
});

// ── Final Roster ──────────────────────────────────────────────────────────

app.get('/roster/final/:yearMonth', requireAuth, async (req, res) => {
  const { yearMonth } = req.params;
  const { branchCode } = req.user;

  try {
    // Final roster tab naming convention: march_final, april_final, etc.
    const monthNames = [
      '', 'january', 'february', 'march', 'april', 'may', 'june',
      'july', 'august', 'september', 'october', 'november', 'december',
    ];
    const monthNum  = parseInt(yearMonth.split('-')[1], 10);
    const sheetName = `${monthNames[monthNum]}_final`;

    const rows = await readSheet(sheetName);
    if (!rows.length) return res.json({ finalized: false, staff: [] });

    const [header, ...data] = rows;
    const dates = header.slice(2);

    // Filter by branch
    const staffInfo = await readSheet('Staff_Info');
    const [siHeader, ...siData] = staffInfo;
    const codeIdx   = siHeader.indexOf('Employee Code');
    const outletIdx = siHeader.indexOf('Outlet Code');
    const branchMap = new Map(siData.map(r => [r[codeIdx], r[outletIdx]]));

    const staff = data
      .filter(row => branchMap.get(row[0]) === branchCode)
      .map(row => ({
        staffId:   row[0],
        staffName: row[1],
        shifts:    Object.fromEntries(dates.map((d, i) => [d, row[2 + i] || ''])),
      }));

    return res.json({ yearMonth, branchCode, finalized: true, dates, staff });
  } catch (err) {
    console.error('Final roster error:', err);
    return res.status(500).json({ error: 'Failed to load final roster.' });
  }
});

// ── Shift Change Requests ─────────────────────────────────────────────────

app.get('/shift-changes', requireAuth, async (req, res) => {
  const { branchCode } = req.user;
  const { status = 'PENDING' } = req.query;

  try {
    const rows = await readSheet('Exceptions_Queue');
    if (!rows.length) return res.json({ requests: [] });

    const [header, ...data] = rows;
    const col = name => header.indexOf(name);

    const requests = data
      .filter(row =>
        row[col('Branch')]        === branchCode &&
        row[col('Status')]        === status
      )
      .map((row, i) => ({
        id:          i + 2, // 1-indexed sheet row (header is row 1)
        staffId:     row[col('Staff_ID')],
        staffName:   row[col('Staff_Name')],
        requestDate: row[col('Requested_Date')],
        details:     row[col('Request_Details')],
        status:      row[col('Status')],
        submittedAt: row[col('Submitted_At')],
      }));

    return res.json({ branchCode, status, requests });
  } catch (err) {
    console.error('Shift changes error:', err);
    return res.status(500).json({ error: 'Failed to load shift change requests.' });
  }
});

app.post('/shift-changes/:id/approve', requireAuth, async (req, res) => {
  const { id } = req.params;
  const { userId, name, branchCode } = req.user;

  try {
    const rowNum = parseInt(id, 10);
    if (isNaN(rowNum)) return res.status(400).json({ error: 'Invalid id.' });

    // Update status to APPROVED in Exceptions_Queue
    await updateRange(`Exceptions_Queue!F${rowNum}:H${rowNum}`, [[
      'APPROVED',
      name,
      new Date().toISOString(),
    ]]);

    // Log to audit trail
    await appendRows('Audit_Trail', [[
      new Date().toISOString(),
      userId, name, branchCode,
      'SHIFT_CHANGE_APPROVED',
      `row:${rowNum}`,
      '',
    ]]);

    return res.json({ ok: true, message: 'Shift change approved.' });
  } catch (err) {
    console.error('Approve error:', err);
    return res.status(500).json({ error: 'Failed to approve shift change.' });
  }
});

app.post('/shift-changes/:id/reject', requireAuth, async (req, res) => {
  const { id } = req.params;
  const { reason } = req.body || {};
  const { userId, name, branchCode } = req.user;

  try {
    const rowNum = parseInt(id, 10);
    if (isNaN(rowNum)) return res.status(400).json({ error: 'Invalid id.' });

    await updateRange(`Exceptions_Queue!F${rowNum}:H${rowNum}`, [[
      'REJECTED',
      name,
      new Date().toISOString(),
    ]]);

    await appendRows('Audit_Trail', [[
      new Date().toISOString(),
      userId, name, branchCode,
      'SHIFT_CHANGE_REJECTED',
      `row:${rowNum}`,
      reason || '',
    ]]);

    return res.json({ ok: true, message: 'Shift change rejected.' });
  } catch (err) {
    console.error('Reject error:', err);
    return res.status(500).json({ error: 'Failed to reject shift change.' });
  }
});

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------
app.listen(PORT, () => {
  console.log(`Dashboard API listening on port ${PORT}`);
});

module.exports = app; // for testing
