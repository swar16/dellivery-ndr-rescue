// Run only against your own sandbox. This creates and opts out one fresh demo AWB.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const origin = new URL(process.argv[2] ?? "http://localhost:3000").origin;
const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: ["--incognito"],
});
let stage = "anonymous access";
const errors = [];
async function anonymousPage(width, height) {
  const context = await browser.newContext({ viewport: { width, height } });
  assert.equal((await context.cookies()).length, 0);
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  page.on("pageerror", (error) => errors.push(error.name));
  return page;
}
const button = (page, name) => page.getByRole("button", { name, exact: true });
const send = async (page, text) => {
  await page.getByLabel("Message", { exact: true }).fill(text);
  await button(page, "Send message").click();
};
const fits = (page) =>
  page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth,
  );

try {
  const desk = await anonymousPage(1440, 900);
  const chat = await anonymousPage(390, 844);
  assert.equal((await desk.goto(origin)).status(), 200);
  await desk.getByRole("heading", { name: "Rescue desk" }).waitFor();
  await desk.locator(".row").first().waitFor();
  assert.ok(await fits(desk));
  console.log("PASS  Public desk loads in fresh Chrome incognito context");

  stage = "insights and cost calculator";
  await button(desk, "Insights").click();
  await desk.getByText("Failure reasons").waitFor();
  const cost = desk.getByLabel(/Total pilot cost/);
  const lift = desk.getByLabel(/Extra deliveries vs control/);
  await cost.fill("-1");
  await desk.getByText(/Enter a nonnegative cost/).waitFor();
  await cost.fill("25");
  await lift.fill("0");
  await desk.getByText(/No measured delivery lift/).waitFor();
  if (Number(await lift.getAttribute("max")) > 0) {
    await lift.fill("1");
    await desk.getByText(/Above the ₹10 review threshold/).waitFor();
    assert.equal(
      await desk.locator(".costGrid output").last().innerText(),
      "₹25.00",
    );
  }
  await button(desk, "Rescue desk").click();
  console.log(
    "PASS  Metrics and calculator handle negative, zero and measured values",
  );

  stage = "new synthetic chat";
  await button(desk, "New chat").click();
  await desk
    .locator("select[name=reason]")
    .selectOption("CUSTOMER_NOT_REACHABLE");
  await desk.locator("select[name=lang]").selectOption("en");
  const created = desk.waitForResponse(
    (r) => r.url() === origin + "/api/demo" && r.request().method() === "POST",
  );
  await button(desk, "Start chat").click();
  const response = await created;
  assert.equal(response.status(), 200);
  const { id } = await response.json();
  assert.ok(id);
  const path = "/chat/" + id;
  await desk.locator('a[href="' + path + '"]').waitFor();
  const awb = await desk.locator(".awb").innerText();
  assert.ok(awb);

  stage = "search and three simultaneous filters";
  await button(desk, "Filter shipments").click();
  await desk.locator("select[name=status]").selectOption("waiting");
  await desk.locator("select[name=lang]").selectOption("en");
  await desk
    .locator("select[name=reason]")
    .selectOption("CUSTOMER_NOT_REACHABLE");
  await button(desk, "Apply filters").click();
  await desk.getByLabel("Search shipments").fill(awb);
  await desk.locator(".row.selected").waitFor();
  assert.equal(await desk.locator(".row").count(), 1);
  await button(desk, "Clear 3 filters").click();
  const href = await desk.getByLabel("Open customer chat").getAttribute("href");
  assert.equal(href, path);
  assert.equal((await chat.goto(origin + href)).status(), 200);
  await chat.locator(".bubble").first().waitFor();
  assert.ok(await fits(chat));
  console.log(
    "PASS  Fresh sandbox chat, search, filters and independent mobile customer",
  );

  stage = "operator takeover";
  await button(desk, "Take over").click();
  await chat.getByText(/Operator connected/).waitFor();
  await send(chat, "Please help me with my parcel.");
  await desk
    .getByText("Please help me with my parcel.", { exact: true })
    .waitFor();
  assert.equal(await chat.locator(".bubble").count(), 2);
  await send(desk, "I can help you choose a new delivery time.");
  await chat.getByText("I can help you choose a new delivery time.").waitFor();
  await button(desk, "Resume AI").click();
  await chat.getByText(/Operator connected/).waitFor({ state: "hidden" });
  await send(chat, "Please deliver tomorrow morning");
  await chat.locator(".bubble").nth(4).waitFor();
  console.log(
    "PASS  Operator takeover pauses replies, manual message arrives and automation resumes",
  );

  stage = "opt-out and timeline";
  await send(chat, "STOP");
  await chat.getByText(/Opted out.*Chat closed/).waitFor();
  stage = "TMS timeline";
  await desk
    .locator(".timeline")
    .getByText(/TMS confirmed.*Opted out/)
    .waitFor();
  await chat.reload();
  await chat.getByText(/Opted out.*Chat closed/).waitFor();
  assert.equal(await chat.getByLabel("Message", { exact: true }).count(), 0);
  stage = "mobile navigation";
  await desk.setViewportSize({ width: 390, height: 844 });
  if (await desk.locator(".row.selected").isVisible())
    await desk.locator(".row.selected").click();
  await desk.getByTitle("Shipment details").click();
  await desk.locator(".details").waitFor();
  await desk.getByTitle("Back to chat").click();
  await button(desk, "Back to shipments").click();
  assert.ok(await fits(desk));
  assert.deepEqual(errors, []);
  console.log(
    "PASS  STOP survives reload, TMS receipt, timeline and mobile navigation",
  );
} catch (error) {
  // Playwright's call log can contain chat text and URLs. Keep diagnostics short.
  console.error("FAIL", stage, error.name);
  process.exitCode = 1;
} finally {
  await browser.close();
}
