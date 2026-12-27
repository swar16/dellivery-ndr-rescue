import assert from "node:assert/strict";
import test from "node:test";
import { respond } from "../lib/agent";
import type { Ndr } from "../lib/types";

const shipment: Ndr = {
  ndr_id: "test",
  awb: "test",
  brand: "Example",
  reason_code: "CUSTOMER_NOT_REACHABLE",
  courier_remark: "",
  attempt_no: 1,
  attempted_at: "",
  payment_mode: "COD",
  cod_amount: 100,
  items: [],
  customer: { name: "", phone: "", preferred_language: "en" },
  address: { line1: "", city: "", pincode: "" },
};
const phrases = [
  ["en", "morning", "afternoon", "evening", "Yes"],
  ["hinglish", "subah", "dopahar", "shaam", "Haan"],
  ["hi", "सुबह", "दोपहर", "शाम", "हाँ"],
  ["ta", "காலை", "மதியம்", "மாலை", "ஆம்"],
] as const;
const slots = ["morning", "afternoon", "evening"];
const neverLookup = async () =>
  assert.fail("Slot selection tried to check a PIN");

test("all slot and language combinations across IST midnights, Sundays, New Year and leap day", async (t) => {
  let now = 0;
  t.mock.method(Date, "now", () => now);
  let scenarios = 0;
  for (const first of ["2026-12-27", "2028-02-25"]) {
    for (let i = 0; i < 7; i++) {
      const day = Date.parse(first + "T00:00:00Z") + i * 86_400_000;
      for (const time of ["00:00:00", "23:59:59"]) {
        now = Date.parse(
          new Date(day).toISOString().slice(0, 10) + "T" + time + "+05:30",
        );
        for (let offset = -1; offset <= 4; offset++) {
          const target = new Date(day + offset * 86_400_000);
          const date = target.toISOString().slice(0, 10);
          const allowed =
            offset >= 0 && offset <= 3 && target.getUTCDay() !== 0;
          for (const phrase of phrases) {
            for (const [index, slot] of slots.entries()) {
              const question = date + " " + phrase[index + 1];
              const result = await respond(
                shipment,
                { lang: phrase[0] },
                question,
                neverLookup,
              );
              assert.equal(result.action, undefined, question);
              assert.equal(Boolean(result.state.proposal), allowed, question);
              const confirmed = await respond(
                shipment,
                result.state,
                phrase[4],
                neverLookup,
              );
              if (allowed) {
                assert.equal(confirmed.action?.kind, "reattempt", question);
                assert.equal(confirmed.action.body.date, date);
                assert.equal(confirmed.action.body.slot, slot);
                assert.deepEqual(confirmed.action, result.state.proposal);
              } else {
                assert.equal(confirmed.action, undefined, question);
              }
              scenarios++;
            }
          }
        }
      }
    }
  }
  assert.equal(scenarios, 2016);
});
