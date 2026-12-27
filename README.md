# Relay · Dellivery NDR Rescue

[Open the live desk](https://relay-ndr-swar16.vercel.app) · [Architecture](ARCHITECTURE.md) · [Discovery note](docs/discovery.md) · [20-minute walkthrough](docs/walkthrough.md) · [CI checks](https://github.com/swar16/dellivery-ndr-rescue/actions/workflows/checks.yml) · [TMS sandbox](https://d2fx6o52qv8n2b.cloudfront.net/)

## What we built in 3 lines

1. Relay helps customers fix failed deliveries in a WhatsApp-style chat in English, Hinglish, Hindi or Tamil.
2. Next.js, TypeScript and PostgreSQL power a local intent classifier, customer confirmations and retry-safe updates to Dellivery’s transport system.
3. Next, we’ll pilot with one brand and compare completed deliveries, returns and cost per extra delivery against a control group.

## Test logins

No login is required. The public desk is a shared sandbox. Use **New chat** to get a disposable shipment, then **Open customer chat** to try the customer view in a separate browser. Anyone with the chat link can send messages. Use fictional information only.

For automated evaluation, supply an independent sandbox tenant key in the first POST below. Never paste credentials into the chat. The live app runs with both demo and evaluation enabled.

## Feature status

| Brief | Implemented in this pilot |
| --- | --- |
| M1 · Discovery | [Users, workflow, boundaries, risks and success criteria](docs/discovery.md) |
| M2 · Integration | Paginated polling, 30 requests per key per minute, retries, backoff, idempotent writes and shipment verification |
| M3 · Conversation | Five failure reasons, four language modes, slot and address corrections, landmarks, prepaid links, refusal, abuse, one reminder and handoff |
| M4 · Timeline | Confirmed TMS changes, pending work, retry events, operator actions and per-shipment messages |
| M5 · Operations | Search, filters, live updates, takeover, manual replies, resuming automation and outcome metrics |
| M6 · Safety | STOP suppression, financial offer checks, restricted model inputs, masked phones and sanitized error messages |
| G1 and G2 | [Sample replay](scripts/evaluate.ts), cost calculator and [per-brand tone, action and language settings](config/brands.json) |
| Bonuses | Live TMS pincode serviceability and Hindi and Tamil script. Outbound voice calls are outside the ₹0 pilot. |

The deployed pilot uses the local classifier. Real WhatsApp messaging, payment collection, staff authentication and final courier delivery scans are outside this demo.

## Try a rescue

1. Choose **New chat**, then **Unreachable** and **Hinglish**. Use fictional details in this shared demo.
2. Open the customer chat in another tab using the arrow next to **Take over**, or type into the desk's customer simulator.
3. Try `Kal subah aa jaana`. If tomorrow is Sunday, use the next Monday. Change the proposal with `Shaam instead`, then confirm with `Haan, sahi hai`. Look for one confirmed reattempt on the timeline.
4. On a fresh case, choose **Take over** and send a customer message from the second tab. The operator owns replies until automation resumes. Test `STOP` on a disposable case to check opt-out.
5. Under **Insights**, review the outcome counts and drill into cases needing attention. **Sync TMS** imports one more page.

## How it works

| Component | Responsibility |
| --- | --- |
| [Feed](lib/inbox.ts) | Poll the open NDR feed, follow the 50-item cursor, remember progress and deduplicate each NDR within a tenant. |
| [Conversation](lib/agent.ts) | Apply STOP, abuse and financial safety rules. Collect and confirm slot, address, prepaid conversion or return. Validate dates in IST and check pincode serviceability in the TMS. |
| [Intent classifier](lib/agent/local-intent.ts) | Use weighted word overlap with handwritten multilingual examples for less familiar phrasing. Abstain on weak or conflicting matches. An optional free OpenRouter model can suggest a topic from a restricted vocabulary. Only the application can authorize a write. |
| [Cases](lib/cases.ts) | Serialize turns by contact. Store the proposed operation, payload and idempotency key before sending. Append customer messages, replies, takeover and TMS events to the timeline. |
| [TMS client](lib/tms.ts) | Reserve capacity against a [shared Postgres limit](db/schema.sql) of 30 requests per key per minute. Honor Retry-After, use backoff and jitter, and reuse the same key after a lost response. Read back the shipment when a retryable result remains uncertain. |
| [Ops desk](app/desk.tsx) | Search and filter by brand, language, status and reason. Refresh changed snapshots every 12 seconds. The customer view checks for replies every 5 seconds. |

### Recovery and safety

- Each eligible NDR has one reminder, due after 30 minutes of silence. A second interval without a reply sends the case to ops. Customer replies and takeover cancel the timer. In production, [Vercel Queues](https://vercel.com/docs/queues) wakes the [consumer](app/api/queues/reminders/route.ts) at the next batch deadline. Each message carries just a timestamp. The consumer reads due cases under locks, checks opt-outs and schedules the next batch. A duplicated wakeup cannot send a second reminder.
- A failed write stays pending or goes to review. Network attempts share a 40-second budget per TMS client. Background retries use the saved idempotency key. A change of mind while pending pauses retries for review. Take over and choose **Check TMS** to compare the shipment against the original payload using a read. Any mismatch stays with the operator for dispatch review. A later STOP keeps the original delivery outcome and resolution time in the metrics.
- STOP records local suppression immediately, acknowledges once, and calls the TMS opt-out endpoint. Multiple new sandbox fixtures share one placeholder phone, so those fixtures use the AWB for suppression. Other shipments use a tenant-scoped phone digest.
- The model receives allowlisted delivery terms only. It never sees the raw message, customer record or shipment identifier. Application errors omit upstream bodies and credentials. Keys in Postgres are encrypted with AES-GCM. The desk displays just the last four phone digits.
- The demo contains synthetic shipments. Its desk is shared and its database retains messages and shipment details, including corrected addresses. Use a dedicated sandbox tenant. Real deployment would require staff authentication, access controls, retention limits, channel consent and monitoring.

## Run locally

Use Node.js 24, npm and PostgreSQL. Copy [`.env.example`](.env.example), then edit the ignored local file.

```sh
npm ci
cp .env.example .env.local
```

| Setting | Value |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection URL. A pooled Neon URL works. |
| `DIRECT_URL` | Optional direct connection for migrations. |
| `TMS_API_KEY` | A sandbox key from `POST /v1/sandbox/tenants` with a JSON body such as `{"name":"relay-demo"}`. |
| `RESCUE_SECRET`, `JOB_SECRET` | Two independent random values. Run `openssl rand -hex 32` twice and keep both private. Preserve the first value across deployments to read stored credentials. |
| `DEMO_MODE` | Set to `true` for the public sandbox desk and customer chat. |
| `EVAL_ENABLED` | Set to `true` for the contest hooks. Disabled by default. |
| `REMINDER_MINUTES` | Defaults to 30. Set to 1 in an isolated test environment to shorten both timers. |
| `OPENROUTER_API_KEY`, `OPENROUTER_MODEL` | Optional. Leave the key blank for local inference. Only the free router or an explicit `:free` model is accepted. |

```sh
npm run db:setup
npm run dev
```

Open [localhost](http://localhost:3000) and choose **Sync TMS**. In another terminal, run `npm run scheduler -- 3000` for immediate processing and five-minute ticks. The local scheduler sends its secret to loopback only.

### Deploy

Use a Next.js Node deployment with the same runtime variables and the migrated database. Set both flags to `true` for judging. Keep secrets in the host's environment settings. On Vercel, import this repository at the root with the Next.js preset. Check the production URL in a signed-out browser. A temporary tunnel depends on the originating computer staying online.

The [Vercel schedule](vercel.json) publishes to `relay-feed` every 15 minutes. Its [consumer](app/api/queues/poll/route.ts) handles due work and reads up to 20 pages when the last sync is at least five minutes old. [Vercel Hobby scheduling jitter](https://vercel.com/docs/schedules/limits) and TMS outages can delay intake. Monitor the header's last sync and measure time from failure to opening against the 30-minute target.

For recovery, the [manual GitHub workflow](.github/workflows/scheduler.yml) sends an authenticated `POST /api/jobs`. Set the repository variable `APP_ORIGIN` to the project's HTTPS production origin ending in `.vercel.app` without a trailing slash. Set the repository secret `JOB_SECRET` to match Vercel. Run it from Actions on main. This job processes up to 500 due conversations, four pending writes and eight feed pages. An open desk can also refresh eight pages after five minutes of inactivity. A feed lock serializes imports.

Delayed reminders use a separate queue. On other hosts, run the [Cloudflare Worker](deploy/README.md) or local scheduler to check due rows and poll the feed.

### Brand settings

Edit [config/brands.json](config/brands.json) and rebuild. The keys match the TMS brand exactly. The examples illustrate tone changes for two pilot brands and restricted actions and languages for a fictional store. Defaults allow all four languages and all delivery actions. A disallowed action or language routes to ops. STOP is unconditional.

## Evaluation contract

The [API](app/api/%5B...route%5D/route.ts) uses the supplied sandbox key and keeps evaluation conversations separate from the public desk. Use a fresh open AWB. Both POST routes accept JSON.

| Path | Input | Output |
| --- | --- | --- |
| `/api/eval/conversations` | `{"awb":"…","tms_api_key":"…"}` | `{"conversation_id":"…","messages":[{"text":"…"}]}` |
| `/api/eval/conversations/{id}/messages` | `{"text":"…"}` | `{"messages":[{"text":"…"}]}` |

The message request waits for the immediate dispatch attempt. A successful action receives a confirmed receipt. An uncertain write receives a pending response. Closed or opted-out conversations can return an empty messages array.

## Reproduce the checks

```sh
npm test
npm run typecheck
npm run build
npm run test:reminders
npm run test:integration
npx tsx scripts/verify-openings.ts /path/to/ndr_events.jsonl
npm run evaluate -- /path/to/sample_conversations.jsonl
npm run test:live -- https://your-app.example
npm run test:live -- https://your-app.example --multilingual
npm run test:live -- https://your-app.example --edges --desk-enabled
npm run test:browser -- https://your-app.example
```

- Unit tests include simulated lost responses, exact shipment reconciliation, malformed API requests, corrections and safety rules. Two date tests exercise 4,176 combinations of explicit and relative dates, slots and language, including Sundays, midnight in IST and leap day.
- Use a migrated **test** database for reminder and integration checks. These create and remove synthetic tenants, mock upstream requests and exercise competing workers, takeover, suppression, changes of mind, failed lookups and recovery. CI runs migrations and both suites in a disposable PostgreSQL 17 Docker service.
- Download the [pilot pack](https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797841775583-dellivery_pack_v1.1.zip) outside the repository. On v1.1, the offline replay matched **279 of 279 conversations with replies**. The other **21** only check that opening and reminder text exists. The harness freezes time on a Monday, simulates service for syntactically valid PINs and disables remote inference. These figures describe the supplied samples. Hidden cases and real service coverage can differ.
- The opening check covers all 2,000 pilot reports, including 613 with no preferred language. It checks the greeting, absence of shipment details in the opening and reminder, and the STOP decision offline.
- Live checks send your local sandbox key to the selected origin. Use only a deployment you control and a dedicated test tenant. Space runs on one key at least a minute apart. The first run creates two fresh shipments for repeated confirmation, abuse and STOP. The multilingual run creates three for Hinglish address correction, Hindi prepaid conversion and Tamil refusal. The edge run creates three for parallel confirmations, safety overrides, withdrawn returns and city versus landmark parsing. Each reads back the shipment directly from the sandbox. Omit `--desk-enabled` if demo mode is off.
- The browser test requires Google Chrome and a populated demo desk. It starts two fresh incognito contexts and creates one new demo shipment to test filters, cost inputs, takeover, synchronized replies, STOP and mobile navigation.

## What counts as a rescue

**Contacted** counts conversations opened. **Resolved** includes confirmed returns. **Rescue rate** counts confirmed reattempts, corrected addresses and prepaid links divided by contacted cases. **Median resolution** runs from failed attempt to confirmed action. The simulated service spend is ₹0, so cost per recorded recovery is ₹0 when there is at least one. Operating cost per incremental delivery saved needs delivery scans and a comparison group.

In **Insights**, enter total spend and a measured increase in deliveries to calculate both costs. No delivery lift is assumed. The ₹10 threshold flags estimates for review. The calculator runs in the browser and discards inputs when leaving Insights.

## AI usage log

| Work | How Codex assisted | How to check it |
| --- | --- | --- |
| Discovery and design | Read the client brief, kickoff transcript and sample formats. Drafted the scope, data model and failure controls. | Compare [discovery](docs/discovery.md) and [architecture](ARCHITECTURE.md) with the pilot pack. |
| Implementation | Wrote and revised the TypeScript agent, multilingual text, TMS client, database operations, desk and deployment configuration. | Trace a customer confirmation from [the route](app/api/%5B...route%5D/route.ts) to [case handling](lib/cases.ts) and the [TMS client](lib/tms.ts). |
| Testing and fixes | Generated edge cases, reproduced malformed requests and unsafe confirmations, and added regression coverage. Ran CI, sample replay, browser checks and live TMS readbacks. | Run the checks above and inspect [the commit history](https://github.com/swar16/dellivery-ndr-rescue/commits/main/). |

At runtime, handwritten examples support local intent matching. Optional OpenRouter input contains only filtered delivery terms. Neither the classifier nor an external model can authorize a shipment change.
