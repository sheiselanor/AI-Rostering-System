# Architecture Documentation — AI Roster Platform

## 1. System Overview

The AI Roster Platform automates the full shift rostering lifecycle for a multi-branch healthcare organisation. It replaces a fully manual monthly process — previously involving spreadsheet coordination across 50+ branch managers and hundreds of staff — with a WhatsApp-first AI workflow.

The system has no custom AI model; intelligence comes from structured prompt/response patterns, rule-based parsing, and n8n's workflow orchestration. Google Sheets is the single source of truth for all data.

---

## 2. Design Principles

**WhatsApp as the primary interface for staff.** Staff never log in to anything. All interactions happen in WhatsApp — the messaging app they already use daily. This maximises adoption.

**Google Sheets as the data layer.** Not a purpose-built database. This was a deliberate choice: branch managers already know Google Sheets, all stakeholders can inspect data directly without a separate reporting layer, and it requires no database infrastructure or migrations.

**n8n as the workflow engine.** All automation logic lives in n8n workflows. This makes the system debuggable and auditable without reading code — every execution is visible in n8n's execution history.

**Branch-scoped access.** Every query to Google Sheets from the dashboard API filters by the authenticated user's branch code. No custom row-level security in Sheets is required because the API layer enforces it.

---

## 3. Data Flow Diagrams

### 3.1 Monthly Availability Collection

```
1st of month
  n8n 1A fires (10:07am)
    │
    ├── Read Staff_Info (Duty Roster Code = NO)
    │
    ├── For each staff:
    │     Generate preference request message
    │     POST to Meta WhatsApp API
    │     Log to Availability_Requests_Sent
    │
    └── End

Staff receives WhatsApp message
  │
  └── Staff replies with preference text
        │
        └── Meta webhook fires → n8n 1B
              │
              ├── Look up staff by phone number (Staff_Info)
              ├── Parse preference text
              │     (4 weeks × weekday/Sat/Sun + public holiday)
              ├── Write to New_Availability_Responses
              │     (Roster_Processed = NO, Manager_Email_Sent = NO)
              └── Send thank-you WhatsApp reply
```

### 3.2 Roster Compilation and Finalization

```
After preference deadline (21st)
  n8n 1C fires (manual or scheduled)
    │
    ├── Read New_Availability_Responses (Roster_Processed = NO)
    ├── For each branch:
    │     ├── Compile draft roster (preference_parser + compile_roster)
    │     ├── Write draft to Draft_Roster_YYYY-MM tab
    │     └── Email branch manager with dashboard link
    └── Mark Roster_Processed = YES

Branch Manager logs into dashboard
  │
  ├── GET /roster/draft/YYYY-MM
  ├── Reviews shifts; makes edits
  └── POST /roster/draft/YYYY-MM/finalize
        │
        └── n8n 1D fires
              ├── Expands roster data
              ├── Writes to Final Roster tab (march_final, april_final, etc.)
              ├── Logs to Audit_Trail
              └── Marks draft as FINALIZED
```

### 3.3 Shift Change Request

```
Staff sends "Change 15 May 2026 to RES" (WhatsApp)
  │
  └── n8n 3B fires
        │
        ├── Parse message format
        │     ├── Invalid → format error WhatsApp reply
        │     └── Valid
        │           ├── Check date ≤ 19th of month
        │           │     ├── After cutoff → rejection WhatsApp reply
        │           │     └── Before cutoff
        │           │           ├── Write to Exceptions_Queue (PENDING)
        │           │           └── Send confirmation WhatsApp reply

n8n 5A fires (scheduled)
  │
  ├── Read Exceptions_Queue (PENDING rows)
  ├── Update status to AWAITING_APPROVAL
  └── Email branch manager with request details

Branch Manager approves/rejects from dashboard
  │
  └── POST /shift-changes/:id/approve (or reject)
        │
        └── n8n 5B fires (webhook)
              ├── If APPROVED:
              │     ├── Update Final Roster for that date
              │     ├── Update Exceptions_Queue status → APPROVED
              │     └── Send approval WhatsApp to staff
              └── If REJECTED:
                    ├── Update Exceptions_Queue status → REJECTED
                    └── Send rejection WhatsApp to staff

Staff sends "05 roster" to get updated schedule
  └── n8n 3A fires → delivers updated Final Roster via WhatsApp
```

### 3.4 Daily Reconciliation

```
11:45pm daily
  n8n 4 fires
    │
    ├── Read Final Roster for today
    ├── Read Staff Confirmations (shift codes per staff)
    ├── Read Infotech_Attendance_Sheet (today's clock-in/clock-out)
    │     (populated by 16 company-ID-specific InfoTech sync workflows)
    ├── Get Exceptions_Queue (already-pending shifts for context)
    ├── Get all Staff Master records
    ├── Get Branch Emails
    │
    ├── For each staff + date:
    │     classifyExceptions() → compare roster vs actual
    │
    ├── Group exceptions by branch
    ├── For each branch with exceptions:
    │     ├── Format exception email
    │     └── Send to branch email
    ├── Append exceptions to Exceptions_Queue (for tracking)
    ├── Generate audit summary
    └── Append to Audit_Trail
```

---

## 4. Google Sheets Data Model

### Tab inventory

| Tab name | Purpose | Written by |
|---|---|---|
| `Staff_Info` | Master staff list; `Duty Roster Code` flag | Manual / HR |
| `Branch_Manager_Info` | BM credentials and branch-email mapping | Manual |
| `Branch_Email` | Branch → email address lookup | Manual |
| `New_Availability_Responses` | Parsed staff preferences | Workflow 1B |
| `Draft_Roster_YYYY-MM` | AI-generated draft (one tab per month) | Workflow 1C |
| `march_final` / `april_final` / … | Finalized roster (one tab per month) | Workflow 1D |
| `Exceptions_Queue` | Shift change requests + reconciliation exceptions | 3B, 4, 5A/5B |
| `Infotech_Attendance_Sheet` | Daily clock-in/out from HR system | InfoTech sync workflows |
| `Availability_Requests_Sent` | Log of all preference request WhatsApps sent | Workflow 1A |
| `Audit_Trail` | All system events | All workflows |
| `Activity_Audit_Log` | Supplementary activity log | Dashboard API |

### Key field relationships

```
Staff_Info.Employee_Code
  ←→ New_Availability_Responses.Staff_ID
  ←→ Draft_Roster.Staff_ID
  ←→ Exceptions_Queue.Staff_ID
  ←→ Infotech_Attendance_Sheet.Staff_ID

Staff_Info.Outlet_Code
  ←→ Branch_Email.Branch (for routing emails)
  ←→ Exceptions_Queue.Branch (for BM dashboard scoping)
```

### `Duty Roster Code` flag

The `Duty_Roster_Code` column in `Staff_Info` controls whether a staff member receives the monthly preference request:

| Value | Meaning | Action |
|---|---|---|
| `NO` | Active — on roster | Include in Workflow 1A |
| `YES` | Inactive — resigned, terminated, or excluded | Skip in Workflow 1A |

Branch managers update this column (or flag the staff for the system admin to update) when staff leave or are temporarily removed from rostering.

---

## 5. Authentication and Access Control

### Dashboard API

Authentication is JWT-based. The token payload carries:

```json
{
  "userId":     "MGR001",
  "name":       "Branch Manager Name",
  "branchCode": "BRANCH01",
  "role":       "branch_manager",
  "iat":        1714567890,
  "exp":        1714596690
}
```

Every data endpoint extracts `branchCode` from the verified JWT and uses it to filter Google Sheets queries. A branch manager cannot access another branch's data even if they construct a request manually — the filter is applied server-side using the token, not a client-provided parameter.

Token lifetime: 8 hours (typical working day).

### n8n Webhooks

WhatsApp webhooks from Meta are validated using Meta's X-Hub-Signature-256 header (HMAC-SHA256 of the payload using the WhatsApp App Secret). Requests without a valid signature are rejected before any sheet reads.

---

## 6. InfoTech Integration

### What InfoTech provides

InfoTech is the existing HR attendance and payroll system used by the organisation. It stores clock-in/clock-out records for all staff across all 16 company entity IDs.

### Sync mechanism

16 separate n8n workflows (`BP_Agent_2_Infotech_Sync_CORRECTED-CXX`) — one per company ID — run on a daily schedule. Each:
1. Authenticates with the InfoTech REST API using company-ID-specific credentials
2. Pulls the day's attendance records
3. Normalises the data (clock times, staff IDs) to a common format
4. Appends rows to `Infotech_Attendance_Sheet`

All 16 syncs complete before 11:45pm, when Workflow 4 runs reconciliation.

### Pending records

If a staff member's clock-in/clock-out is in "Pending" status in InfoTech (awaiting branch manager approval on the InfoTech side), it will not appear in the sync and will be flagged as `MISSING_ATTENDANCE` by Workflow 4. The branch manager must approve the attendance in InfoTech to have it reflected in the next sync cycle.

---

## 7. Deployment Architecture

```
Internet
  │
  │  HTTPS
  ▼
[ Fly.io — Dashboard (React + API) ]
  │
  │  Google Sheets API v4 (HTTPS)
  ▼
[ Google Sheets — BP_Lab_Roster_System ]

Separate server / cloud instance:
[ n8n (self-hosted) ]
  │
  ├── Outbound: Meta WhatsApp Business Cloud API
  ├── Outbound: Gmail API
  ├── Outbound: Google Sheets API
  ├── Outbound: InfoTech REST API (16 company endpoints)
  └── Inbound: Meta webhook (public HTTPS endpoint)
```

### Key operational notes

- n8n must have a stable public HTTPS URL for the Meta webhook
- Google Sheets credentials: a single Google service account with editor access to the master spreadsheet
- All secrets (Meta access token, Google credentials, InfoTech API keys) stored as n8n credential objects — never hardcoded in workflow JSON

---

## 8. Monthly Operations Runbook

### 1st of every month — MUST do before 10:07am

| Step | Where | What to change |
|---|---|---|
| Update period and deadline | Workflow 1A → `Generate WhatsApp Message` node | `Period` = next month name, `Deadline` = "21 [current month] [year]" |
| Update month identifier | Workflow 1B → `Parse WhatsApp Response` node | `monthId` = YYYY-MM, `monthDisplay` = month name |
| Update target month | Workflow 1C → `Calculate Target Month` node | `target_month` = YYYY-MM |
| Publish workflow 1A | n8n → Workflow 1A | Click Publish |

### 22nd of every month — MUST do

- Share the finalized roster Google Sheet for the current month with the HR contact in the correct sharing format

### Ongoing

- Monitor `Audit_Trail` tab for any failed workflow executions
- Check `bad_send_log` (if present) for any failed WhatsApp sends
- Review `Exceptions_Queue` for any stale PENDING items (BM has not responded)
