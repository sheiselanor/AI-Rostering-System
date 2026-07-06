# Workflow 1B — WhatsApp Response Handler

## Purpose

Listens for incoming WhatsApp messages from staff. When a staff member replies
with their availability preferences, this workflow parses the response and
records it in the `New_Availability_Responses` Google Sheet tab.

---

## Monthly Manual Steps

In node `Parse WhatsApp Response`, update:

| Field | What to set | Example |
|---|---|---|
| `Month` | Target month in YYYY-MM format | `'2026-06'` |
| `Month_Name` | Human-readable month name | `'June'` |

---

## Node Flow

```
Webhook (WhatsApp inbound)
  └── Check If Verification (Meta webhook handshake)
        └── Determine Source
              ├── Token Validator
              │     └── Send Verification Response
              └── Get Staff Master (Staff_Info tab)
                    └── Parse WhatsApp Response (Code node)
                          └── Save to Availability Responses (append sheet)
                                └── Prepare Thank You Data
                                      └── Send Thank You WhatsApp
                                            └── Restore Data for Update
                                                  └── Update Request Status
```

---

## Parse WhatsApp Response — Code Node

```javascript
// Fields updated monthly:
const monthId      = '2026-06';   // ← UPDATE EACH MONTH (YYYY-MM)
const monthDisplay = 'June';      // ← UPDATE EACH MONTH

// Fields populated automatically:
const staffId   = (staff['Employee Code'] || '').toString().trim();
const messageId = `AVAIL-${monthId}-${staffId}-${Date.now()}`;
```

Calls `parsePreference()` from `preference_parser.js` internally.

Output fields written to `New_Availability_Responses`:

| Column | Value |
|---|---|
| `Message_ID` | Unique message ID |
| `Staff_ID` | Employee code |
| `Staff_Name` | Employee name |
| `Month` | YYYY-MM |
| `Month_Name` | e.g. "June" |
| `Week1_Preference` | e.g. "STDHR" |
| `Week2_Preference` | … |
| `Week3_Preference` | … |
| `Week4_Preference` | … |
| `Public_Holiday` | e.g. "RES" |
| `Week1_Weekdays` | Parsed weekday code |
| `Week1_Saturday` | Parsed Saturday code |
| `Week1_Sunday` | Parsed Sunday code |
| *(repeated for weeks 2–4)* | |
| `Notes` | Raw original message text from staff |
| `Response_Timestamp` | ISO timestamp |
| `Source` | "WhatsApp" |
| `Response_Method` | "WhatsApp_Reply" |
| `Roster_Processed` | "NO" (set to YES after compilation) |
| `Manager_Email_Sent` | "NO" (set to YES after email sent) |

---

## Error Handling

| Scenario | Behaviour |
|---|---|
| Unknown staff phone number | Rejected — sends format error message |
| Response cannot be parsed | Sends `availabilityFormatErrorMessage()` to staff |
| Duplicate response (same month) | Overwrites the previous record for that staff + month |

---
---

# Workflow 3A — Roster Delivery

## Purpose

Staff can request their personal roster at any time by sending a WhatsApp
message in the format `[MM] roster` (e.g. `05 roster` for May). This workflow
looks up their shift schedule and replies with a formatted roster message.

If a pending shift change request exists for the requested month, the workflow
sends a "not ready" message instead of the roster.

---

## Node Flow

```
Webhook (WhatsApp inbound)
  └── Determine Message Type
        └── Check Message Type → "roster request"
              └── Calculate Next Month (Code node)
                    └── Get Staff Roster (Final Roster sheet)
                          └── Check If Roster Exists
                                ├── FALSE → Send Not Ready Message
                                └── TRUE
                                      └── Get Pending Exceptions for Staff
                                            └── Check Pending Before Sending
                                                  ├── Pending exists → Send Not Ready Message
                                                  └── No pending
                                                        └── Check If Roster Exists (final)
                                                              └── Format Roster Message
                                                                    └── Send WhatsApp via Meta API
                                                                          └── Append row in sheet (log)
```

---

## Key Logic

**Shift change cutoff:** 19th of each month. Hardcoded in `Calculate Next Month`:

```javascript
// Cutoff = 19th of target month
const cutoffDate = new Date(targetYear, targetMonthNumber - 1, 19, 23, 59);
```

**Roster request format:** Staff sends `[MM] roster` (e.g. `04 roster`, `12 roster`).

**Not-ready conditions:**
1. No final roster exists for the requested month yet
2. Staff has a shift change request with status `PENDING` or `AWAITING_APPROVAL`

---
---

# Workflow 3B — Shift Change Handler

## Purpose

Handles shift change requests submitted by staff via WhatsApp. Validates
format, checks the cutoff date, records the request to the Exceptions Queue,
and notifies the staff member of the outcome.

---

## Node Flow

```
Webhook (WhatsApp inbound)
  └── Determine Actions
        └── Wait
              └── Get Staff Alias
                    └── Parse WhatsApp Message
                          └── Detect Change Request
                                └── Check If Change Request
                                      ├── NO → (other message type handler)
                                      └── YES
                                            └── Check 21st Cutoff
                                                  └── Check If Before Cutoff
                                                        ├── AFTER (rejected)
                                                        │     └── Log Rejection Data
                                                        │           └── Send Rejection Message
                                                        │                 └── Append row in sheet
                                                        └── BEFORE (accepted)
                                                              └── Log to Exceptions Queue
                                                                    └── Append row in sheet
                                                                          └── Check If First Request
                                                                                └── Send Approval Confirmation
                                                                                      └── Send Thank You WhatsApp
```

---

## Request Format

Staff must send a message in the format:

```
Change [DATE] to [SHIFT CODE]
```

Examples:
- `Change 11 May 2026 to RES`
- `Change 3 June 2026 to EARHR`

The workflow rejects messages that do not match this pattern and replies with
`shiftChangeFormatErrorMessage()`.

---

## Cutoff Validation

The deadline for shift change requests is the **19th of the target month**
at 23:59. Requests submitted after this are automatically rejected with
`shiftChangeCutoffMessage()`.

---

## Exceptions Queue Fields

| Column | Value |
|---|---|
| `Staff_ID` | Employee code |
| `Staff_Name` | Employee name |
| `Branch` | Outlet code |
| `Requested_Date` | Date of the requested change (YYYY-MM-DD) |
| `Request_Details` | e.g. "Change 11 May 2026 to RES" |
| `Status` | `PENDING` |
| `Submitted_At` | ISO timestamp |
| `Approved_By` | (blank until processed) |
| `Processed_At` | (blank until processed) |
