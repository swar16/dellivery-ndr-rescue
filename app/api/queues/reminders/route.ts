import { handleCallback } from "@vercel/queue";
import { runDue } from "../../../../lib/cases";
import { scheduleNext } from "../../../../lib/reminders";

export const runtime = "nodejs";
export const maxDuration = 60;

export const POST = handleCallback(async () => {
  // A repeat delivery is safe because runDue rechecks deadlines under lock.
  await runDue();
  await scheduleNext();
});
