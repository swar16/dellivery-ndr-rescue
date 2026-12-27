import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { POST, GET } from "../app/api/[...route]/route";

// No real credentials, database or upstream service required. Next's after()
// runs only on accepted requests, which are covered by the live checks.
const id = randomUUID();
const start = "eval/conversations";
const messages = start + "/" + id + "/messages";
const thread = "cases/" + id;
process.env.EVAL_ENABLED = "true";
process.env.DEMO_MODE = "true";
process.env.TMS_API_KEY = randomUUID();
process.env.JOB_SECRET = randomUUID();

async function check(path: string, body: string | undefined, expected: number) {
  const method = body === undefined ? "GET" : "POST";
  const request = new Request("http://localhost/api/" + path, { method, body });
  const handler = method === "GET" ? GET : POST;
  const response = await handler(request, {
    params: Promise.resolve({ route: path.split("/") }),
  });
  assert.equal(response.status, expected, path + " " + method);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const result = await response.json();
  assert.deepEqual(Object.keys(result), ["error"]);
  assert.doesNotMatch(result.error, /confidential|postgres|Bearer/i);
}

test("null and malformed request bodies fail before any TMS or DB work", async () => {
  for (const path of [start, messages, thread, "demo"]) {
    for (const body of [
      "null",
      "[1]",
      "true",
      "{}",
      "",
      "{",
      '"confidential"',
    ]) {
      await check(path, body, 400);
    }
  }
});

test("reject malformed identifiers, blank text, invalid commands and unknown demo options", async () => {
  for (const text of [" ", false, 12, ["STOP"], {}, "a".repeat(1501)]) {
    await check(messages, JSON.stringify({ text }), 400);
    await check(thread, JSON.stringify({ command: "customer", text }), 400);
  }
  await check(
    start,
    JSON.stringify({ awb: " ", tms_api_key: "confidential" }),
    400,
  );
  await check(
    start,
    JSON.stringify({ awb: "A", tms_api_key: "bad\nheader" }),
    400,
  );
  await check(start + "/invalid/messages", '{"text":"yes"}', 400);
  await check(thread, '{"command":"force-return"}', 400);
  await check("demo", '{"reason":"toString","lang":"en"}', 400);
  await check("demo", '{"reason":"ADDRESS_ISSUE","lang":"fr"}', 400);
});

test("enforce the byte limit even without Content-Length", async () => {
  await check(messages, JSON.stringify({ text: "क".repeat(3400) }), 413);
  await check(thread, JSON.stringify({ extra: "a".repeat(10001) }), 413);
});

test("private jobs, disabled features and incorrect HTTP methods stay inaccessible", async () => {
  await check("jobs", "{}", 404);
  await check(start, undefined, 404);
  await check(messages, undefined, 404);
  await check("desk", "{}", 404);
  await check("eval/typo", "{}", 404);
  process.env.EVAL_ENABLED = "false";
  process.env.DEMO_MODE = "false";
  try {
    await check(start, "{}", 404);
    await check(messages, "{}", 404);
    await check(thread, undefined, 403);
    await check("desk", undefined, 403);
    await check("demo", "{}", 403);
  } finally {
    process.env.EVAL_ENABLED = "true";
    process.env.DEMO_MODE = "true";
  }
});
