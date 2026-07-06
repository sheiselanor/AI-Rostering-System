# AI Roster Platform

A production-grade AI-powered staff rostering automation system built for a multi-branch healthcare organisation. Handles the full shift lifecycle end-to-end — from collecting staff availability via WhatsApp, through AI-assisted draft roster generation, branch manager review, shift change approvals, and daily clock-in/clock-out reconciliation.

---

## Overview

Managing shift rosters across 50+ branches and hundreds of staff manually is error-prone and time-consuming. This platform replaces the manual process with a WhatsApp-first AI workflow backed by Google Sheets as the data layer, a web dashboard for branch managers, and daily automated reconciliation against the HR attendance system.

### Key capabilities

| Capability | Description |
|---|---|
| **Availability collection** | WhatsApp AI sends shift preference requests to all active staff on the 1st of each month |
| **AI roster compilation** | Draft rosters are auto-generated from preferences and written to Google Sheets |
| **Branch manager dashboard** | Web UI for reviewing, editing, and finalising draft rosters per branch |
| **Shift change handling** | Staff submit change requests via WhatsApp; BM approves/rejects from dashboard |
| **Daily reconciliation** | Clock-in/clock-out data synced from HR system; exceptions flagged and emailed |
| **Multi-branch isolation** | Each BM only sees their own branch; all data is branch-scoped |

---

## Architecture

```
Staff (WhatsApp)
      │
      ▼
Meta WhatsApp Business Cloud API
      │
      ▼
n8n Workflow Engine
  ├── 1A: Availability Request Sender    (1st of month — sends preference request)
  ├── 1B: WhatsApp Response Handler      (parses and records preference replies)
  ├── 1C: Roster Compilation             (generates draft roster from preferences)
  ├── 1D: Roster Finalization Handler    (BM finalizes draft → final roster)
  ├── 3A: Roster Delivery                (staff requests roster via WhatsApp)
  ├── 3B: Shift Change Handler           (staff submits shift change request)
  ├── 5A: Gmail Approval Request         (emails BM with pending shift changes)
  ├── 5B: Exception Response Handler     (records BM approval/rejection)
  └── 4:  Daily Reconciliation           (11:45pm — checks attendance vs roster)
      │
      ▼
Google Sheets (data layer)
  ├── Staff_Info                  (master staff list, Duty Roster Code flag)
  ├── New_Availability_Responses  (parsed preferences per month)
  ├── Draft_Roster_YYYY-MM        (AI-generated draft)
  ├── Final_Roster / march_final  (finalized roster per month)
  ├── Exceptions_Queue            (shift change requests + status)
  ├── Infotech_Attendance_Sheet   (daily clock-in/clock-out data)
  ├── Branch_Email                (branch → email mapping)
  └── Audit_Trail                 (all workflow events logged)
      │
      ▼
Dashboard (React + Fly.io)
  ├── Roster Management   (calendar + table view, bulk edit, finalize)
  ├── Shift Change Request (approve / reject per branch)
  └── Final Roster         (read-only finalized view)
```

---

## Workflow Details

### Monthly Cycle

```
1st of month
  └── 1A sends WhatsApp preference request to all active staff
        (skips grey-marked / inactive staff via Duty Roster Code = NO filter)

Staff reply by 21st of month
  └── 1B parses responses → records in New_Availability_Responses tab

After responses collected
  └── 1C compiles draft roster → writes to Draft_Roster tab
        → emails each branch with their draft roster

Branch Manager reviews dashboard
  └── 1D finalizes draft → promoted to Final Roster

Staff submit shift change requests by 19th
  └── 3B validates format + date cutoff → logs to Exceptions_Queue
        → 5A emails BM
        → BM approves/rejects from dashboard
        → 5B records decision + notifies staff
        → If approved → staff requests updated roster via 3A

Daily (11:45pm)
  └── 4 reconciles Infotech clock-in/out vs Final Roster
        → flags Missing Attendance, Early/Late Clock-in, Early/Late Clock-out
        → emails branch with exception report
```

### Key Date Deadlines

| Event | Deadline |
|---|---|
| Staff submit shift preference | 21st of current month (for next month) |
| Staff submit shift change requests | 19th of the target month |
| BM finalize roster + approve/reject changes | 21st of target month |
| Manual: share final roster G-Sheet | 22nd of current month |

---

## Components

### `whatsapp-agent/`
n8n workflow logic documentation and helper scripts for the WhatsApp-facing flows (1A, 1B, 3A, 3B).

### `roster-engine/`
Roster compilation algorithm (1C) — reads availability preferences, applies business rules, produces a draft shift schedule.

### `reconciliation/`
Daily attendance reconciliation logic (workflow 4) — compares roster vs actual clock-in/out, classifies exceptions.

### `dashboard-api/`
REST API backing the branch manager dashboard — roster read/write, shift change approval endpoints.

### `demo/`
Standalone demo scripts to exercise each component.

### `tests/`
Test case results from QA across all workflows.

---

## Tech Stack

| Layer | Technology |
|---|---|
| Messaging | Meta WhatsApp Business Cloud API |
| Workflow Engine | n8n (self-hosted) |
| Data Layer | Google Sheets API v4 |
| Email | Gmail API (via n8n) |
| Dashboard Frontend | React |
| Dashboard Hosting | Fly.io |
| HR Attendance System | InfoTech (REST API, 16 company IDs) |
| Language | JavaScript (n8n Code nodes) |

---

## Monthly Manual Tasks Checklist

These steps must be performed by the system operator on the 1st of each month:

- [ ] **Workflow 1A** — In node `Generate WhatsApp Message`, update `Period` to next month and `Deadline` to the 21st of the current month. Publish the workflow.
- [ ] **Workflow 1B** — In node `Parse WhatsApp Response`, update `Month` (YYYY-MM) and `Month_Name` to the target recording month.
- [ ] **Workflow 1C** — In node `Calculate Target Month`, update `target_month` to the upcoming month (YYYY-MM).
- [ ] **22nd of month** — Share the finalized roster Google Sheet with the designated HR contact in the correct format.

> **Staff_Info tab:** Ensure grey-marked staff (resigned / terminated / not required) have `Duty Roster Code = YES`. Workflow 1A only sends to staff where `Duty Roster Code = NO`.

---

## Dashboard

The branch manager dashboard provides:

- **Roster Management** — calendar and table view of draft roster; add/edit shifts; bulk edit by date; finalize button
- **Shift Change Request** — list of pending requests per branch; approve / reject with one click
- **Final Roster** — read-only view of the finalized monthly roster

Branch managers log in with branch-specific credentials and only see data for their own branch.

---

## Deployment

### n8n Workflows

1. Import each workflow JSON into your n8n instance
2. Configure credentials: Meta WhatsApp API, Google Sheets OAuth2, Gmail OAuth2, InfoTech API key
3. Update hardcoded month values in 1A, 1B, 1C on the 1st of each month (see checklist above)
4. Set workflow 4 schedule trigger to 11:45pm daily
5. Publish all workflows

### Dashboard

```bash
cd dashboard-api
npm install
cp .env.example .env   # fill in Google Sheets credentials and branch config
npm start

# Deploy to Fly.io
fly deploy
```

---

## Security Notes

- Each branch manager account is scoped to a single branch — cross-branch data access is blocked at the API layer
- Google Sheets OAuth2 tokens should be stored as n8n credentials, not hardcoded
- WhatsApp webhook endpoints should be validated against Meta's signature header
- InfoTech API credentials should be rotated quarterly

---

## Project Structure

```
ai-roster-platform/
├── README.md
├── whatsapp-agent/
│   ├── workflow_1A_availability_sender.md
│   ├── workflow_1B_response_handler.md
│   ├── workflow_3A_roster_delivery.md
│   ├── workflow_3B_shift_change_handler.md
│   └── message_templates.js
├── roster-engine/
│   ├── compile_roster.js         # Draft roster compilation logic
│   ├── preference_parser.js      # Parses raw WhatsApp preference text
│   └── shift_rules.js            # Business rules for shift assignment
├── reconciliation/
│   ├── reconcile.js              # Attendance vs roster reconciliation
│   └── exception_classifier.js  # Classifies attendance exceptions
├── dashboard-api/
│   ├── server.js                 # Express REST API
│   ├── routes/
│   │   ├── roster.js
│   │   ├── shift_change.js
│   │   └── final_roster.js
│   └── package.json
├── demo/
│   └── demo_full_cycle.js        # End-to-end cycle demonstration
├── tests/
│   └── test_results.md
└── docs/
    └── architecture.md
```

---

## License

MIT License — see `LICENSE` for details.

---

## Author

Designed and built end-to-end as a client project. System architecture, n8n workflow engineering, Google Sheets data modelling, dashboard API, and deployment by Tasnim Mahdiya.
