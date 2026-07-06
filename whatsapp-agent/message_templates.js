/**
 * message_templates.js — WhatsApp Message Templates
 * ===================================================
 * All outbound WhatsApp message strings used by the AI rostering agent.
 *
 * Templates use {{placeholders}} for Meta Business API template variables.
 * Free-form messages (sent within the 24-hour customer service window) are
 * plain strings with ES6 template literal substitution.
 *
 * Template names must match what is registered and approved in Meta
 * Business Manager for your WhatsApp Business Account.
 */

'use strict';

// ---------------------------------------------------------------------------
// Availability Request (Workflow 1A)
// ---------------------------------------------------------------------------

/**
 * Build the availability preference request message body.
 * Sent to every active staff member on the 1st of each month.
 *
 * @param {Object} params
 * @param {string} params.staffName     Staff's display name
 * @param {string} params.period        e.g. "June 2026"
 * @param {string} params.deadline      e.g. "21 May 2026"
 * @param {string} params.staffId       Employee code
 * @returns {string}
 */
function availabilityRequestMessage({ staffName, period, deadline, staffId }) {
  return `Hi ${staffName},

We would like to collect your shift preference for *${period}*.

Please reply in the following format:

Week 1:
- Weekdays: [SHIFT CODE]
- Saturday: [SHIFT CODE]
- Sunday: [SHIFT CODE]

Week 2:
- Weekdays: [SHIFT CODE]
- Saturday: [SHIFT CODE]
- Sunday: [SHIFT CODE]

Week 3:
- Weekdays: [SHIFT CODE]
- Saturday: [SHIFT CODE]
- Sunday: [SHIFT CODE]

Week 4:
- Weekdays: [SHIFT CODE]
- Saturday: [SHIFT CODE]
- Sunday: [SHIFT CODE]

Public Holiday: [SHIFT CODE]

Common shift codes:
STDHR (08:00–17:00) | EARHR (07:00–16:00) | SATSTD (Sat 08:00–13:00) | RES (Rest Day)

Please submit your preference by *${deadline}*.

Staff ID: ${staffId}`;
}

// ---------------------------------------------------------------------------
// Availability Acknowledgement (Workflow 1B)
// ---------------------------------------------------------------------------

/**
 * Thank-you message sent after a valid preference response is recorded.
 *
 * @param {string} staffName
 * @param {string} period
 * @returns {string}
 */
function availabilityThankyouMessage(staffName, period) {
  return `Hi ${staffName}, thank you! Your shift preference for *${period}* has been recorded successfully. ✅

You will receive your draft roster once it has been reviewed by your Branch Manager.`;
}

/**
 * Error message sent when the preference format cannot be parsed.
 *
 * @param {string} staffName
 * @returns {string}
 */
function availabilityFormatErrorMessage(staffName) {
  return `Hi ${staffName}, we were unable to process your preference. Please ensure your reply follows the format below:

Week 1:
- Weekdays: STDHR
- Saturday: STDHR
- Sunday: RES
(... continue for all 4 weeks and Public Holiday)

Please try again or contact your Branch Manager for assistance.`;
}

// ---------------------------------------------------------------------------
// Roster Delivery (Workflow 3A)
// ---------------------------------------------------------------------------

/**
 * Message sent when a staff member requests their roster and it is available.
 *
 * @param {Object} params
 * @param {string} params.staffName
 * @param {string} params.monthDisplay   e.g. "May 2026"
 * @param {string} params.rosterText     Formatted roster block
 * @returns {string}
 */
function rosterDeliveryMessage({ staffName, monthDisplay, rosterText }) {
  return `Hi ${staffName}, here is your roster for *${monthDisplay}*:

${rosterText}

For any changes, please submit a shift change request before the 19th of the month.`;
}

/**
 * Message sent when the roster is not yet finalized.
 *
 * @param {string} staffName
 * @param {string} monthDisplay
 * @returns {string}
 */
function rosterNotReadyMessage(staffName, monthDisplay) {
  return `Hi ${staffName}, the roster for *${monthDisplay}* is not ready yet. Please check again after your Branch Manager has finalized it.`;
}

/**
 * Message sent when there are pending shift change requests blocking roster delivery.
 *
 * @param {string} staffName
 * @param {string} monthDisplay
 * @returns {string}
 */
function rosterPendingChangesMessage(staffName, monthDisplay) {
  return `Hi ${staffName}, your roster for *${monthDisplay}* has pending shift change requests that are awaiting approval. The updated roster will be sent once all requests have been processed.`;
}

// ---------------------------------------------------------------------------
// Shift Change Request (Workflow 3B)
// ---------------------------------------------------------------------------

/**
 * Confirmation message sent when a shift change request is successfully recorded.
 *
 * @param {Object} params
 * @param {string} params.staffName
 * @param {string} params.requestDate    e.g. "11 May 2026"
 * @param {string} params.requestDetails e.g. "Change to RES (Rest Day: Mon–Sun, 08:00–17:00)"
 * @returns {string}
 */
function shiftChangeConfirmationMessage({ staffName, requestDate, requestDetails }) {
  return `Hi ${staffName}, your shift change request has been recorded. ✅

Date: *${requestDate}*
Requested change: ${requestDetails}

Your Branch Manager will review this request. You will be notified once a decision is made.

Note: Requests must be submitted before the *19th of the month*.`;
}

/**
 * Message sent when the shift change request format is incorrect.
 *
 * @param {string} staffName
 * @returns {string}
 */
function shiftChangeFormatErrorMessage(staffName) {
  return `Hi ${staffName}, we could not process your shift change request. Please use the correct format:

Change [DATE] to [SHIFT CODE]

Example: *Change 11 May 2026 to RES*

Please try again or contact your Branch Manager for assistance.`;
}

/**
 * Message sent when the shift change request is rejected (past cutoff date).
 *
 * @param {string} staffName
 * @param {string} cutoffDate   e.g. "19 May 2026"
 * @returns {string}
 */
function shiftChangeCutoffMessage(staffName, cutoffDate) {
  return `Hi ${staffName}, your shift change request could not be accepted. The deadline for submitting changes was *${cutoffDate}*.

If you have an urgent matter, please contact your Branch Manager directly.`;
}

// ---------------------------------------------------------------------------
// Staff Notifications — Approval/Rejection (Workflow 5B)
// ---------------------------------------------------------------------------

/**
 * Message sent to staff when their shift change request is approved.
 *
 * @param {Object} params
 * @param {string} params.staffName
 * @param {string} params.requestDate
 * @param {string} params.newShift
 * @returns {string}
 */
function shiftChangeApprovedMessage({ staffName, requestDate, newShift }) {
  return `Hi ${staffName}, your shift change request has been *approved* ✅

Date: *${requestDate}*
New shift: *${newShift}*

Your updated roster has been applied. Reply *[MM] roster* (e.g. "05 roster") to receive your latest schedule.`;
}

/**
 * Message sent to staff when their shift change request is rejected.
 *
 * @param {Object} params
 * @param {string} params.staffName
 * @param {string} params.requestDate
 * @param {string} [params.reason]
 * @returns {string}
 */
function shiftChangeRejectedMessage({ staffName, requestDate, reason }) {
  const reasonText = reason ? `\n\nReason: ${reason}` : '';
  return `Hi ${staffName}, your shift change request for *${requestDate}* has been *rejected* ❌.${reasonText}

Please contact your Branch Manager if you have any questions.`;
}

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------

module.exports = {
  availabilityRequestMessage,
  availabilityThankyouMessage,
  availabilityFormatErrorMessage,
  rosterDeliveryMessage,
  rosterNotReadyMessage,
  rosterPendingChangesMessage,
  shiftChangeConfirmationMessage,
  shiftChangeFormatErrorMessage,
  shiftChangeCutoffMessage,
  shiftChangeApprovedMessage,
  shiftChangeRejectedMessage,
};
