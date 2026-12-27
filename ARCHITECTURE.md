# Relay · Dellivery NDR Rescue

Relay opens one web chat per non-delivery report (NDR). PostgreSQL owns the conversation, consent and pending work. The transport management system (TMS) owns shipment state. A customer sees a booking receipt only after Relay verifies the shipment update.

```mermaid
flowchart TD
    Desk["Ops desk and customer chat"] --> API["Next.js Node route handler"]
    Eval["Evaluation client"] --> API
    Manual["Manual GitHub Actions run"] -->|"POST /api/jobs"| API
    Timer["Vercel schedule"] -->|"relay-feed queue"| Poll["Poll worker"]
    Poll --> Feed
    Poll --> Cases
    API --> Feed["Open NDR feed"]
    API --> Cases["Case handling and due work"]
    Feed -->|"Import"| Cases
    Cases <--> Agent["Conversation rules and local classifier"]
    Agent -.->|"Optional filtered keywords"| Model["OpenRouter"]
    Cases <--> DB[("PostgreSQL")]
    Feed --> Client["TMS client"]
    Cases --> Client
    Client -->|"Reserve capacity"| DB
    Client -->|"Read and write"| TMS["Dellivery sandbox"]
    API -->|"Schedule next deadline"| Queue["Vercel Queues"]
    Queue -->|"Wake reminder consumer"| Cases
```

## From failure to follow-up

1. **Import.** The [Vercel schedule](vercel.json) targets the `relay-feed` queue every 15 minutes. The [poll worker](app/api/queues/poll/route.ts) processes due work, then checks up to 20 pages of 50 open NDRs if the last sync is at least five minutes old. [Feed sync](lib/inbox.ts) locks each tenant, saves the next page after import and wraps to page one. A stale desk refresh or [manual recovery job](.github/workflows/scheduler.yml) polls up to eight pages. **Sync TMS** requests one page.
2. **Open.** [Case handling](lib/cases.ts) skips suppressed contacts and stores an opening based on the failure reason and [brand policy](config/brands.json). Eligible cases start in `waiting`. The desk checks for changes every 12 seconds and customer chat polls every five seconds.
3. **Decide.** A customer reply cancels the reminder. The [agent](lib/agent.ts) handles English, Hindi, Hinglish and Tamil. It clears stale proposals, collects missing fields and asks for confirmation of the exact change. Abuse closes the chat, financial concessions are declined and unsupported actions or languages go to an operator. Takeover pauses automation and clears any proposal.
4. **Handle silence.** After 30 minutes by default, a waiting case gets one reminder. A second silent interval sends it to ops. In Vercel production, [queue messages](lib/reminders.ts) carry just a timestamp. The [consumer](app/api/queues/reminders/route.ts) checks deadlines and suppression under contact locks, then schedules the next batch. The recurring job also checks due rows. Each run considers up to 500 reminder candidates and four pending operations.

## Evaluation API

With `EVAL_ENABLED=true`, the [route handler](app/api/%5B...route%5D/route.ts) accepts JSON on two endpoints. The supplied key selects the sandbox tenant. Evaluation and desk conversations use separate local scopes even for the same key, so use a separate sandbox key to isolate upstream writes.

| POST path | Request | Response |
| --- | --- | --- |
| `/api/eval/conversations` | `{"awb":"…","tms_api_key":"…"}` | `{"conversation_id":"…","messages":[{"text":"…"}]}` |
| `/api/eval/conversations/{id}/messages` | `{"text":"…"}` | `{"messages":[{"text":"…"}]}` |

The first request looks up an open report by air waybill (AWB). The second waits for any immediate dispatch attempt and returns only new agent replies. A closed or suppressed conversation can return an empty array.

## Shipment actions and recovery

The [TMS client](lib/tms.ts) posts to `/v1/shipments/{awb}/{kind}`. It checks the returned AWB and the effect below before reporting success.

| Kind | Body and prerequisites | Evidence in the shipment |
| --- | --- | --- |
| `reattempt` | `date`, `slot`, `note`. Today through three days ahead in IST, excluding Sundays. Morning, afternoon or evening. | `REATTEMPT_SCHEDULED` with matching date and slot |
| `address` | `line1`, `landmark`, `city`, `pincode`. Check the six-digit PIN with `GET /v1/pincodes/{pin}` before proposing. | All four fields match |
| `payment-mode` | `{"mode":"prepaid"}` for cash on delivery | `PREPAID_PENDING` with an HTTPS payment link |
| `rto` | `reason` after confirmation of return to origin | `RTO_CONFIRMED` |
| `opt-out` | `{}` immediately on STOP | `opted_out` is true |

**Before sending**, Relay takes a PostgreSQL advisory lock per contact and commits the payload, UUID, attempt count and retry deadline. Each retry reuses that UUID as the `Idempotency-Key`. STOP takes precedence even during takeover. Relay records local suppression and one acknowledgment before calling the TMS. Any earlier confirmed delivery outcome remains intact.

**After a timeout**, the client can read back the shipment. Each request allows up to three attempts within a shared 40-second client budget, respecting `Retry-After` or using exponential backoff with jitter. Retryable failures leave the operation due two minutes after dispatch, up to four dispatches. Unconfirmed delivery changes then go to ops. A non-affirmative reply while pending pauses retries immediately. **Take over → Check TMS** only reads the shipment. A mismatch stays with dispatch for review.

## Data model

The [schema](db/schema.sql) separates deadlines and lookup keys from the [conversation record](lib/cases.ts).

| Table | Key and contents |
| --- | --- |
| `rescue_cases` | UUID `id`, unique `(tenant, ndr_id)`. Stores contact digest, encrypted credential, indexed `due` and `updated`. JSONB `record` holds the NDR, language, draft, proposal, status, ordered history, optional operation and final outcome with timestamp. |
| `rescue_suppressed` | One row per tenant-scoped contact digest with `stopped_at`. Uses the phone when available, or AWB for sandbox fixtures sharing a placeholder phone. |
| `rescue_feeds` | One row per desk tenant with the next page, last successful sync and earliest next poll. |
| `rescue_limits` | One timestamp array per TMS key digest. `rescue_reserve` locks the row to enforce 30 requests per rolling minute across instances. |

## Trade-offs and production limits

- **Interpretation.** Local rules and [weighted phrase matching](lib/agent/local-intent.ts) are easy to replay but miss unfamiliar phrasing. [Optional remote inference](lib/agent/intents.ts) receives at most 30 allowlisted words and can only suggest a topic. Unclear input prompts clarification. Application code controls confirmation and writes.
- **Storage and latency.** Keeping history in one JSONB row simplifies recovery but rewrites growing records. Polling avoids persistent connections. Delayed jobs can miss the 30-minute contact target. A production rollout needs lag alerts and monitoring for unresolved operations.
- **Privacy and access.** [Server code](lib/db.ts) encrypts stored credentials with AES-256-GCM. The stored customer phone shows four digits, but messages and addresses remain in PostgreSQL. The shared demo lacks staff authentication and the evaluation UUID grants access to send turns. Use synthetic data until identity checks, access controls and retention limits are in place.
- **Measurement.** The pilot simulates chat without WhatsApp delivery, voice calls or payment collection. The [desk](lib/inbox.ts) counts confirmed reattempts, address changes and prepaid links as rescues. Confirmed returns count only as resolutions. Estimating incremental deliveries requires final scans and a comparison group.
