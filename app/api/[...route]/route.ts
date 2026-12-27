import { z } from "zod";
import { after } from "next/server";
import { requestWakeup } from "../../../lib/reminders";
import {
  start,
  turn,
  RequestError,
  runDue,
  createDemo,
  loadCase,
  present,
  demoKey,
} from "../../../lib/cases";
import { TmsError } from "../../../lib/tms";
import { dashboard, deskState, syncFeed } from "../../../lib/inbox";
import { reasons } from "../../../lib/view";

export const runtime = "nodejs";
export const maxDuration = 60;
type Context = { params: Promise<{ route: string[] }> };
const message = z.string().trim().min(1).max(1500);
const missing = () => new RequestError(404, "Not found");
const maxBytes = 10_000;
async function readObject(req: Request) {
  const reader = req.body?.getReader();
  if (!reader) throw new RequestError(400, "Invalid request");
  const decoder = new TextDecoder();
  let bytes = 0;
  let body = "";
  // Chunked requests can omit Content-Length. Bound the actual bytes as well.
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > maxBytes) {
      await reader.cancel();
      throw new RequestError(413, "Request too large");
    }
    body += decoder.decode(value, { stream: true });
  }
  return z.looseObject({}).parse(JSON.parse(body + decoder.decode()));
}
async function api(req: Request, ctx: Context) {
  const { route } = await ctx.params;
  const path = route.join("/");
  const post = req.method === "POST";
  if (post && path === "jobs") {
    if (
      !process.env.JOB_SECRET ||
      req.headers.get("authorization") !== "Bearer " + process.env.JOB_SECRET
    )
      throw missing();
    const deadline = Date.now() + 45000;
    const processed = await runDue(undefined, deadline);
    const added =
      process.env.DEMO_MODE === "true" ? await syncFeed(8, deadline) : 0;
    return { processed, added };
  }
  if (Number(req.headers.get("content-length")) > maxBytes)
    throw new RequestError(413, "Request too large");
  if (post && route[0] === "eval") {
    if (process.env.EVAL_ENABLED !== "true") throw missing();
    const input = await readObject(req);
    if (path === "eval/conversations") {
      const { awb, tms_api_key } = z
        .object({
          awb: z.string().trim().min(1).max(96),
          tms_api_key: z
            .string()
            .trim()
            .max(512)
            .regex(/^[!-~]+$/),
        })
        .parse(input);
      return start(tms_api_key, awb);
    }
    if (
      route.length === 4 &&
      route[1] === "conversations" &&
      route[3] === "messages"
    ) {
      const id = z.uuid().parse(route[2]);
      return {
        messages: await turn(id, "customer", message.parse(input.text), true),
      };
    }
    throw missing();
  }
  // Only synthetic sandbox data from the configured tenant is visible here.
  demoKey();
  if (!post && path === "desk") {
    const revision = new URL(req.url).searchParams.get("since");
    const state = await deskState(revision);
    if (state.stale) {
      // The same feed lock and rate limiter cover scheduled and desk-driven polls.
      after(async () => {
        try {
          await syncFeed(8, Date.now() + 40000, true);
        } catch {
          console.warn("TMS feed refresh delayed");
        } finally {
          await requestWakeup();
        }
      });
    }
    return state.changed ? dashboard() : null;
  }
  if (post && path === "sync") return { added: await syncFeed() };
  if (post && path === "demo") {
    const { reason, lang } = z
      .object({
        reason: z.string().refine((r) => Object.hasOwn(reasons, r)),
        lang: z.enum(["en", "hi", "hinglish", "ta"]),
      })
      .parse(await readObject(req));
    return { id: await createDemo(reason, lang) };
  }
  if (route[0] === "cases" && route.length === 2) {
    const id = z.uuid().parse(route[1]);
    if (post) {
      const input = await readObject(req);
      const command = z
        .enum(["customer", "operator", "take", "release", "reconcile"])
        .parse(input.command);
      await turn(
        id,
        command,
        ["customer", "operator"].includes(command)
          ? message.parse(input.text)
          : "",
      );
    }
    return present(await loadCase(id));
  }
  throw missing();
}

async function handler(req: Request, ctx: Context) {
  const send = (body: unknown, status = 200) =>
    Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
  try {
    const result = await api(req, ctx);
    if (req.method === "POST") after(requestWakeup);
    return send(result);
  } catch (e) {
    if (e instanceof z.ZodError || e instanceof SyntaxError)
      return send({ error: "Invalid request" }, 400);
    if (e instanceof RequestError) return send({ error: e.message }, e.status);
    if (e instanceof TmsError)
      return send(
        {
          error: e.retryable
            ? "TMS unavailable. Please try again shortly."
            : e.message,
        },
        e.status || 502,
      );
    return send(
      { error: "Could not process this request. Please try again." },
      500,
    );
  }
}
export { handler as POST, handler as GET };
