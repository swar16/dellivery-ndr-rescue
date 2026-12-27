import { handleCallback } from "@vercel/queue";
import { runDue } from "../../../../lib/cases";
import { syncFeed } from "../../../../lib/inbox";
import { scheduleNext } from "../../../../lib/reminders";
import { TmsError } from "../../../../lib/tms";

export const runtime = "nodejs";
export const maxDuration = 60;

export const POST = handleCallback(async () => {
  if (process.env.VERCEL_ENV !== "production") return;
  const deadline = Date.now() + 45_000;
  try {
    // Recover missed reminders even when nobody has the desk open.
    await runDue(undefined, deadline);
    if (process.env.DEMO_MODE === "true") {
      // Aim for half the pilot feed, leaving capacity for chat and retries.
      // A fresh desk sync or a duplicate queue delivery skips this batch.
      await syncFeed(20, deadline, true);
    }
  } catch (error) {
    // The client already retried. Continue at the saved cursor next tick
    // instead of accumulating duplicate polling jobs during a TMS outage.
    if (!(error instanceof TmsError)) throw error;
    console.warn("TMS poll paused until the next scheduled run");
  } finally {
    await scheduleNext();
  }
});
