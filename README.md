# Relay · Dellivery NDR Rescue

Relay helps a delivery desk recover a parcel after a failed attempt. The customer talks to an agent in a WhatsApp-style web chat. The operator sees the conversation, the courier's reason for failure and the TMS result on one screen.

[Open the live desk](https://relay-ndr-swar16.vercel.app) · [Discovery note](docs/discovery.md) · [20-minute walkthrough](docs/walkthrough.md) · [CI checks](https://github.com/swar16/dellivery-ndr-rescue/actions/workflows/checks.yml) · [TMS sandbox](https://d2fx6o52qv8n2b.cloudfront.net/)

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

- Each NDR has one scheduled reminder, due after 30 minutes of silence. A second interval without a reply sends the case to ops. Customer replies and takeover cancel the timer. A scheduler must be running.
- A failed write stays pending or goes to review. Background retries use the saved idempotency key. A change of mind while pending pauses retries for review. An operator should verify the original instruction in the TMS before correcting it.
- STOP records local suppression immediately, acknowledges once, and calls the TMS opt-out endpoint. Multiple new sandbox fixtures share one placeholder phone, so those fixtures use the AWB for suppression. Other shipments use a tenant-scoped phone digest.
- The model receives allowlisted delivery terms only. It never sees the raw message, customer record or shipment identifier. Application errors omit upstream bodies and credentials. Keys in Postgres are encrypted with AES-GCM. The desk displays just the last four phone digits.
- The demo contains synthetic shipments. Its desk is shared and its database retains messages and shipment details, including corrected addresses. Use a dedicated sandbox tenant. Real deployment would require staff authentication, access controls, retention limits, channel consent and monitoring.

## Run locally

Use Node.js 24, npm and PostgreSQL. Copy the sample settings, then edit the ignored local file.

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
| `OPENROUTER_API_KEY` | Optional. Leave blank for local inference. Only the free router or an explicit `:free` model is accepted. |

```sh
npm run db:setup
npm run dev
```

Open [localhost](http://localhost:3000) and choose **Sync TMS**. In another terminal, run `npm run scheduler -- 3000` for immediate processing and five-minute ticks. The local scheduler sends its secret to loopback only.

### Deploy

Use a Next.js Node deployment with the same runtime variables and the migrated database. Set both flags to `true` for judging. Keep secrets in the host's environment settings. On Vercel, import this repository at the root with the Next.js preset. Check the production URL in a signed-out browser. A temporary tunnel depends on the originating computer staying online.

The [scheduled GitHub Actions workflow](.github/workflows/scheduler.yml) sends an authenticated `POST /api/jobs` to production. Set the repository variable `APP_ORIGIN` to the project's HTTPS production origin ending in `.vercel.app` without a trailing slash. Set the repository secret `JOB_SECRET` to match Vercel. The workflow runs on main with no checkout or repository permissions. It requests a run every five minutes and can also be dispatched manually. [GitHub may delay scheduled runs](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule).

A run processes up to 500 due conversations, four pending writes and eight feed pages. The due time is a lower bound. To use the [Cloudflare scheduled Worker](deploy/README.md) or the local scheduler instead, remove the GitHub variable first. Run one scheduler at a time.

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
npm run evaluate -- /path/to/sample_conversations.jsonl
npm run test:live -- https://your-app.example
npm run test:live -- https://your-app.example --multilingual
```

- Unit tests include a simulated lost write response, exact shipment reconciliation, multilingual confirmations, corrections and safety rules.
- The reminder test creates and removes a synthetic tenant in the configured Postgres database. It exercises simultaneous scheduler runs, takeover, suppression and handoff.
- Download the [pilot pack](https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797841775583-dellivery_pack_v1.1.zip) outside the repository. On v1.1, the offline replay matched **279 of 279 conversations with replies**. The other **21** only check that opening and reminder text exists. The harness freezes time on a Monday, simulates service for syntactically valid PINs and disables remote inference. These figures describe the supplied samples. Hidden cases and real service coverage can differ.
- Live checks send your local sandbox key to the selected origin. Use only a deployment you control and preferably a separate test tenant. The first run creates two fresh shipments for repeated confirmation, abuse and STOP. The multilingual run creates three for Hinglish address correction, Hindi prepaid conversion and Tamil refusal. Each reads back the shipment directly from the sandbox.

## What counts as a rescue

**Contacted** counts conversations opened. **Resolved** includes confirmed returns. **Rescue rate** counts confirmed reattempts, corrected addresses and prepaid links divided by contacted cases. **Median resolution** runs from failed attempt to confirmed action. The simulated service spend is ₹0, so cost per recorded recovery is ₹0 when there is at least one. Operating cost per incremental delivery saved needs delivery scans and a comparison group.

The pilot uses a web chat. It does not place outbound voice calls, collect payments or operate a real WhatsApp account.
