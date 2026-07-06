# Workflow 1A — Availability Request Sender

## Purpose

Sends a WhatsApp shift preference request to every active staff member on the
1st of each month (for the following month's roster). Runs on a scheduled
trigger at 10:07am daily and is active only on the 1st.

---

## Trigger

- **Type:** Schedule trigger
- **Interval:** Daily (trigger at hour 10, minute 7)
- **Active date:** 1st of each month only (enforced by a date check inside the
  workflow — the trigger fires daily but exits immediately if today is not the
  1st)

---

## Monthly Manual Steps

Before publishing on the 1st of each month, update the `Generate WhatsApp
Message` Code node:

| Field | What to set | Example |
|---|---|---|
| `Period` | The month preferences are being collected for | `'June 2026'` |
| `Deadline` | 21st of the **current** month | `'21 May 2026'` |

---

## Node Flow

```
Schedule Trigger
  └── Get Staff Master (Google Sheets — Staff_Info tab)
        └── Filter Active Staff with WhatsApp
              Filter: Duty Roster Code = NO
              (grey-marked staff are excluded)
              └── Check Has Staff
                    └── Generate WhatsApp Message
                          (builds template per staff member)
                          └── Loop Over Items
                                ├── Send WhatsApp via Meta API
                                ├── Send Template to Fill In Availability
                                ├── Log to Availability Requests (append sheet)
                                └── Update Staff Master (mark sent)
                                      └── Wait
```

---

## Key Node Details

### Get Staff Master
- **Sheet:** `Staff_Info`
- **Filter:** `Duty Roster Code = NO`
- Retrieves: `Employee Code`, `Employee Name`, `WhatsApp_Phone`, `Outlet Code`,
  `Outlet Name`, `Designation`

### Filter Active Staff with WhatsApp
Drops any rows where `WhatsApp_Phone` is empty or null — prevents sending to
staff with no registered WhatsApp number.

### Generate WhatsApp Message
JavaScript Code node. Key fields set here manually each month:

```javascript
// ===== TEMPLATE PARAMETERS =====
const Period   = 'June 2026';       // ← UPDATE EACH MONTH
const Deadline = '21 May 2026';     // ← UPDATE EACH MONTH (always 21st of current month)
```

Builds the preference request message body using `availabilityRequestMessage()`
from `message_templates.js`.

### Send WhatsApp via Meta API
- **Method:** POST to Meta Graph API v20.0 messages endpoint
- **Type:** Template message (`availability_request` template)
- **Variables:** `{{1}}` = Staff Name, `{{2}}` = Period, `{{3}}` = Deadline

### Log to Availability Requests
Appends a row to the `Availability_Requests_Sent` sheet tab with:
- Staff ID, Staff Name, Period, Sent At timestamp, Status = SENT

### Update Staff Master
Updates the staff record to mark that a request has been sent this cycle
(prevents duplicate sends if the workflow is re-triggered).

---

## Error Handling

| Scenario | Behaviour |
|---|---|
| Staff has no WhatsApp phone | Skipped silently by filter node |
| Meta API call fails | Node retries twice; on final failure, logs error row to `Availability_Requests_Sent` with Status = FAILED |
| `Duty Roster Code` column missing | Workflow errors on the filter node — check the Google Sheet column exists |

---

## Outputs

- WhatsApp message sent to each active staff member
- Row appended to `Availability_Requests_Sent` tab for each send
- `Staff_Info` records updated with last-sent timestamp
