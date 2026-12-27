import { send } from "@vercel/queue";
import { db } from "./db";

// Each message wakes a batch, never an individual shipment. Postgres is
// authoritative for consent, attribution, cancellation and retry state.
export async function scheduleNext() {
  if (process.env.VERCEL_ENV !== "production") return;
  const [row] = await db`select min(due) as due from rescue_cases where due is not null`;
  if (!row?.due) return;
  const now = Date.now();
  // Round up, so two writes within a ten-second bucket share a wakeup.
  // When catching up a backlog, always use a fresh bucket after the last one.
  const at = Math.ceil(Math.max(+row.due, now + 5000) / 10000) * 10000;
  const delaySeconds = Math.ceil((at - now) / 1000);
  if (delaySeconds >= 86400) return; // The recurring poll will check again.
  await send("relay-due", { at }, {
    delaySeconds, retentionSeconds: 86400, idempotencyKey: "due-" + at,
  });
}

export async function requestWakeup() {
  try {
    await scheduleNext();
  } catch {
    // Never repeat an accepted customer turn because the broker is down.
    console.warn("Reminder wakeup unavailable. Due rows remain in Postgres.");
  }
}
