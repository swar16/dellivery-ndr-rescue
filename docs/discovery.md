# Dellivery NDR Rescue · Pilot discovery

**Decision to test.** Can a customer fix a failed delivery in chat before the parcel enters the return queue, without creating extra work for the courier?

## Who needs what

About 18% of cash-on-delivery shipments fail on the first attempt. Dellivery’s 40-person desk in Gurugram calls customers from a spreadsheet and reaches about 35%. By then the courier may already have marked the parcel for return to origin (RTO). A return costs the brand ₹150–₹200 in freight.

Customers need a quick way to correct the next attempt or decline it in their language. Couriers need one accurate instruction in the transport management system (TMS). Desk agents need the conversation history and control of uncertain cases. Ops and brand leads need evidence of completed deliveries and costs.

In the 2,000 pilot events, 757 customers were unreachable and 462 had address issues. Together these account for 61% of failures. Start with these two flows. The remaining cases involve a later delivery request (270), refusal (266) or cash unavailable (245).

## Pilot boundaries

- Poll the TMS for failed deliveries. Start a WhatsApp-style web chat based on the failure reason. Support English, Hinglish, Hindi and Tamil. A language preference is missing in 613 events, so adapt to the customer’s reply.
- Confirm the exact date and slot in IST. Offer morning, afternoon or evening from today through three days ahead, excluding Sundays. For address changes collect house details, landmark, city and pincode. Check serviceability before writing.
- Offer prepaid conversion for eligible cash orders. Only relay the TMS payment link. Confirm an explicit refusal or persistent order denial and record RTO. Close abuse politely without changing delivery instructions.
- Send one reminder after silence, then hand off to the desk. Show a filterable queue, messages, shipment history and metrics. A human takeover pauses automation.

The pilot excludes outbound calls, production WhatsApp delivery, payment collection, courier routing and financial concessions. The demo has a ₹0 spending limit.

## How to judge the four-week pilot

| Measure | Proposed definition and target |
| --- | --- |
| Timely contact | First message within 30 minutes of failure for every eligible case. Track replies separately to compare reach with phone calls. |
| RTO rate | Returns divided by shipments with a final outcome in the same pilot cohort. Confirm the denominator behind the 31% baseline before testing the below-24% target. |
| Reattempt success | Delivered on the next attempt divided by completed reattempts. Target above 70%. |
| Resolution time | Median from failure to confirmed TMS outcome under two hours. Report open cases and their ages alongside it. |
| Cost per rescue | Pilot operating cost divided by incremental deliveries versus a comparable control. Explain costs above ₹10. Report unknown until final outcomes support the comparison. |

Count a scheduled reattempt as an intervention. Confirm rescue only from subsequent delivery evidence.

## Failure controls

Respect 30 requests per minute per key, page through events and back off on errors. Persist one idempotency key per confirmed action. If a response disappears, reuse it and verify the outcome before promising success. Route unresolved ambiguity to ops.

Mask personal data in model prompts and logs. Never promise refunds, discounts or free delivery. STOP suppresses further outreach and requires TMS opt-out. A model outage should lead to clarification or handoff whenever intent is unclear.

*Sources include the [pilot pack v1.1](https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797841775583-dellivery_pack_v1.1.zip) and [sandbox contract](https://d2fx6o52qv8n2b.cloudfront.net/). All targets are prospective.*
