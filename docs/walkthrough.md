# Rehearsal for the 20-minute walkthrough

Use a sandbox shipment and a clean browser session. Keep credentials, raw customer data and deployment settings off screen. Mark any unverified behavior as a gap.

## Run of show

| Minutes | Demonstration | Evidence to point to |
| --- | --- | --- |
| 0–2 | Describe the desk’s manual process and the 30-minute target. | The client baseline and definitions in [discovery](discovery.md). |
| 2–6 | Start a failed delivery. Ask for a later slot in Hinglish, then change it before confirming. | The exact IST date, final slot and one confirmed action in the shipment history. |
| 6–10 | Trace the same turn through the evaluation API, conversation rules and TMS client. | Tenant isolation, masked model input, server validation and the stored operation key. |
| 10–13 | Walk through a lost response after a successful write. | Show a controlled test and count resulting bookings. Distinguish a simulation from a live sandbox run. |
| 13–16 | Try a bad pincode, take over a case, and test STOP on another one. | No invalid address write, no competing bot response and no later reminder after opt-out. |
| 16–20 | Explain a wrong booking, the scope trade-offs and what would justify expansion. | Use the incident and rollout checks below. |

## Role-play with the ops head

**Scenario.** A customer reports an afternoon booking after asking for the evening.

> I’m sorry we sent the wrong instruction. I’ll ask the desk to take ownership now and check with dispatch before the courier leaves. We’ll compare the customer’s last confirmation with the slot we sent and the slot the TMS accepted. I’ll give you a status update in 15 minutes, even if the correction is still pending.
>
> If the booking needs changing, we’ll confirm the intended slot with the customer and arrange one correction through dispatch. We’ll check other shipments handled by the same flow and pause it if the error repeats. Once we know the cause, we’ll turn this case into a regression test before we reopen that flow.

Be ready to distinguish two failures. Reusing an idempotency key prevents duplicate bookings after a timeout. It cannot correct a misunderstood slot. A changed request needs fresh confirmation, and the old proposal must no longer be actionable.

## Week one

- Keep a comparable group on the current desk process. Assign at shipment level within brand and failure reason. Use the same observation window in both groups.
- Review first-contact delay, reply rate, unresolved age, handoffs and corrected bookings daily. Break results down by reason and language, including missing language preferences.
- Investigate every duplicate booking, unauthorized action, post-STOP contact or exposed personal detail. Pause the affected workflow while investigating.
- Compare completed reattempts, deliveries and RTOs once outcomes mature. Separate pending shipments. Estimate incremental deliveries from the difference in delivery rates times the pilot group size. If the difference is zero or negative, report no measured lift.
- Explain the trade-off. The web chat makes the confirmation and dispatch path testable at ₹0. Voice fallback and per-brand customization can follow evidence that the core flow helps.

## Before sharing the link

- [ ] Test both evaluation routes on the deployed URL using a separate sandbox key. Confirm that the write is visible before the message request returns.
- [ ] Check one conversation in each language and the no-write cases for abuse and requests for concessions.
- [ ] Verify one reminder after silence, then handoff, with the browser closed. Separately verify suppression after customer reply, STOP and takeover.
- [ ] Open the public repository and live URL while signed out. Check the submitted revision, discovery note and setup instructions. Rehearse without showing secrets.
