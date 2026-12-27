import { randomUUID } from "node:crypto";
import { db, client, seal, unseal, digest, serial } from "./db";
import {
  opening,
  respond,
  isStop,
  reminder,
  pending,
  receipt,
  type AgentState,
} from "./agent";
import { TmsError } from "./tms";
import { financialOffer, isAffirmative, language } from "./agent/intents";
import { say } from "./agent/copy";
import { firstContact } from "./agent/policy";
import { outcomes, type Status, type Item, type Thread } from "./view";
import type { Ndr, Action, Language } from "./types";

export class RequestError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
type Operation = { id: string; action: Action; tries: number };
export type RecordData = {
  ndr: Ndr;
  state: AgentState;
  status: Status;
  history: Item[];
  reminded?: boolean;
  operation?: Operation;
  outcome?: Action["kind"];
  next?: string;
  finished?: string;
};
type Case = {
  id: string;
  tenant: string;
  contact: string;
  credential: string;
  record: RecordData;
  due: Date | null;
  updated: Date;
};
const now = () => new Date().toISOString();
const delay = () =>
  Math.max(1, Number(process.env.REMINDER_MINUTES) || 30) * 60_000;
const event = (text: string, at = now()): Item => ({ type: "event", text, at });
const bot = (text: string): Item => ({ type: "agent", text, at: now() });
export function demoKey() {
  if (process.env.DEMO_MODE !== "true" || !process.env.TMS_API_KEY)
    throw new RequestError(403, "Sandbox workspace disabled");
  return process.env.TMS_API_KEY;
}
export function scope(key: string, evaluation = false) {
  return digest((evaluation ? "eval:" : "desk:") + key);
}
export async function ingest(key: string, ndrs: Ndr[], evaluation = false) {
  if (!ndrs.length) return [];
  const tenant = scope(key, evaluation);
  const credential = seal(key);
  const rows = ndrs.map((raw) => {
    // Fresh sandbox fixtures all share one placeholder phone.
    const fixture = raw.awb.startsWith("DLVS") && raw.ndr_id.startsWith("NDRS");
    const contact = digest(
      tenant + ":" + (fixture ? raw.awb : raw.customer.phone || raw.awb),
    );
    // Retain only the part of the sandbox phone needed for display.
    const ndr = {
      ...raw,
      customer: {
        ...raw.customer,
        phone: "•••• " + raw.customer.phone.slice(-4),
      },
    };
    const { lang, handoff } = firstContact(ndr);
    const record: RecordData = {
      ndr,
      state: { lang },
      status: handoff ? "human" : "waiting",
      history: [
        event("Delivery attempt failed", ndr.attempted_at),
        event("NDR received from TMS"),
        bot(opening(ndr)),
        ...(handoff ? [event("Brand settings require an operator")] : []),
      ],
    };
    return {
      id: randomUUID(),
      tenant,
      ndr_id: ndr.ndr_id,
      contact,
      credential,
      record,
      due: handoff ? null : new Date(Date.now() + delay()),
    };
  });
  // The anti-join also covers later NDRs for a customer who already opted out.
  const inserted = await db`
    insert into rescue_cases(id,tenant,ndr_id,contact,credential,record,due)
    select r.id,r.tenant,r.ndr_id,r.contact,r.credential,r.record,r.due from
      jsonb_to_recordset(${JSON.stringify(rows)}::text::jsonb)
      r(id uuid, tenant text,ndr_id text,contact text,credential text,record jsonb,due timestamptz)
    where not exists (select 1 from rescue_suppressed s where s.contact=r.contact)
    on conflict (tenant,ndr_id) do nothing returning id`;
  return inserted.map((r) => r.id as string);
}

export async function start(key: string, awb: string) {
  const ndr = await client(key).getNdr(awb);
  const tenant = scope(key, true);
  await ingest(key, [ndr], true);
  const [row] = await db<
    Case[]
  >`select * from rescue_cases where tenant=${tenant} and ndr_id=${ndr.ndr_id}`;
  if (!row) throw new RequestError(409, "Contact opted out");
  return {
    conversation_id: row.id,
    messages:
      ["resolved", "closed", "stopped"].includes(row.record.status) ||
      (await suppressed(row.contact))
        ? []
        : [{ text: row.record.history[2].text }],
  };
}
export async function createDemo(reason: string, lang: Language) {
  const key = demoKey();
  const ndr = await client(key).fresh(reason, lang);
  const [id] = await ingest(key, [ndr]);
  if (!id)
    throw new RequestError(
      409,
      "Could not open another conversation for this contact.",
    );
  return id;
}

async function save(row: Case) {
  await db`update rescue_cases set record=${JSON.stringify(row.record)}::text::jsonb,
    updated=clock_timestamp(),due=${row.due} where id=${row.id}`;
}
export async function loadCase(id: string, evalMode = false) {
  const [row] = await db<Case[]>`select * from rescue_cases where id=${id}`;
  const expected =
    evalMode && row
      ? scope(unseal(row.credential), true)
      : evalMode
        ? ""
        : scope(demoKey());
  if (!row || row.tenant !== expected)
    throw new RequestError(404, "Conversation not found");
  return row;
}
export function present(row: Case): Thread {
  const { ndr, state, status, history, outcome, next } = row.record;
  return {
    id: row.id,
    name: ndr.customer.name,
    phone: ndr.customer.phone,
    awb: ndr.awb,
    brand: ndr.brand,
    reason: ndr.reason_code,
    status,
    city: ndr.address.city,
    lang: state.lang,
    updated: row.updated.toISOString(),
    outcome,
    amount: ndr.cod_amount,
    payment: ndr.payment_mode,
    attempted: ndr.attempted_at,
    attempt: ndr.attempt_no,
    remark: ndr.courier_remark,
    items: ndr.items.map((item) => item.name),
    history,
    next,
    reviewRequired: !!row.record.operation && !row.due && status !== "stopped",
  };
}

async function suppressed(contact: string) {
  return (
    (await db`select 1 from rescue_suppressed where contact=${contact}`)
      .length > 0
  );
}
// Run under the contact lock. Save the key and exact payload before dispatch,
// so a crash or lost response always resumes the same logical operation.
async function dispatch(row: Case, deadline?: number) {
  const r = row.record,
    op = r.operation!;
  const { kind } = op.action;
  const stop = kind === "opt-out";
  op.tries++;
  r.status = stop ? "stopped" : "pending";
  row.due = new Date(Date.now() + 120000);
  r.history.push(event("TMS request · " + kind + " · attempt " + op.tries));
  await save(row);
  let link: string | undefined;
  try {
    ({ link } = await client(unseal(row.credential), deadline).write(
      r.ndr.awb,
      op.action,
      op.id,
    ));
  } catch (error) {
    const retry = error instanceof TmsError && error.retryable && op.tries < 4;
    if (!retry) {
      row.due = null;
      r.status = stop ? "stopped" : "human";
    }
    r.history.push(
      event(
        retry
          ? "TMS unavailable · retry scheduled"
          : "TMS update unconfirmed · review required",
      ),
    );
    if (op.tries === 1 && !stop) r.history.push(bot(pending(r.state.lang)));
    await save(row);
    return;
  }
  await finish(row, false, link);
}

async function finish(row: Case, reviewed: boolean, link?: string) {
  const r = row.record;
  const { kind, body } = r.operation!.action;
  const stop = kind === "opt-out";
  r.history.push(
    event(
      (reviewed ? "Verified in TMS · " : "TMS confirmed · ") + outcomes[kind],
    ),
  );
  if (!stop && !reviewed)
    r.history.push(bot(receipt(r.state.lang, kind, link)));
  // Opting out of contact does not cancel or undo a confirmed shipment update.
  if (!stop || !r.outcome) {
    r.outcome = kind;
    r.finished = now();
  }
  if (kind === "reattempt") r.next = body.date + " · " + body.slot;
  if (kind === "address")
    r.ndr.address = {
      line1: body.line1,
      landmark: body.landmark,
      city: body.city,
      pincode: body.pincode,
    };
  if (kind === "payment-mode") r.ndr.payment_mode = "PREPAID_PENDING";
  r.status = stop ? "stopped" : "resolved";
  delete r.operation;
  row.due = null;
  await save(row);
}

export type Command =
  "customer" | "take" | "release" | "operator" | "reconcile";
export async function turn(
  id: string,
  command: Command,
  text = "",
  evaluation = false,
) {
  const first = await loadCase(id, evaluation);
  return serial(first.contact, async () => {
    const row = await loadCase(id, evaluation);
    const r = row.record,
      before = r.history.length;
    const stopped = r.status === "stopped" || (await suppressed(row.contact));
    if (stopped) return [];
    if (command === "customer" && isStop(text)) {
      // Stop locally even if the upstream service is unavailable.
      // Other open NDRs for this contact must also disappear from the active
      // queue immediately, even when takeover already cancelled their timer.
      const notice = event("Contact opted out on another shipment");
      await db`
        with suppression as (
          insert into rescue_suppressed(contact) values(${row.contact}) on conflict do nothing
        )
        update rescue_cases set due=null, updated=clock_timestamp(),
          record = jsonb_set(record || '{"status":"stopped"}'::jsonb,
            '{history}', (record->'history') || ${JSON.stringify([notice])}::text::jsonb)
        where contact=${row.contact} and id<>${row.id}
          and record->>'status' not in ('resolved','closed','stopped')`;
      row.due = null;
      r.state = { lang: language(text, r.state.lang) };
      r.history.push(
        { type: "customer", text, at: now() },
        event("Contact suppressed"),
        bot(receipt(r.state.lang, "opt-out")),
      );
      r.operation = {
        action: { kind: "opt-out", body: {} },
        id: randomUUID(),
        tries: 0,
      };
      await dispatch(row);
    } else if (command === "reconcile") {
      if (r.status !== "taken" || !r.operation || row.due)
        throw new RequestError(409, "Take over a paused update first.");
      // The customer may have changed their mind. This command only reads TMS.
      if (
        !(await client(unseal(row.credential)).matches(
          r.ndr.awb,
          r.operation.action,
        ))
      ) {
        r.history.push(
          event("Original action not verified · dispatch review required"),
        );
        await save(row);
        throw new RequestError(
          409,
          "The shipment differs from the request. Check with dispatch before making a correction.",
        );
      }
      await finish(row, true);
    } else if (["resolved", "closed"].includes(r.status)) {
      return [];
    } else if (command === "take" || command === "release") {
      if (r.operation && row.due)
        throw new RequestError(409, "Wait for the TMS update to finish.");
      if (command === "release" && r.operation)
        throw new RequestError(409, "Reconcile the TMS action first.");
      r.status = command === "take" ? "taken" : "active";
      r.state = { lang: r.state.lang }; // a stale proposal must not survive a change of owner
      row.due = null;
      r.history.push(
        event(command === "take" ? "Operator took over" : "Automation resumed"),
      );
      await save(row);
    } else if (command === "operator") {
      if (r.status !== "taken")
        throw new RequestError(409, "Take over before replying.");
      if (financialOffer(text))
        throw new RequestError(
          422,
          "Keep replies about the delivery. Financial offers are disabled.",
        );
      r.history.push({ type: "operator", text, at: now() });
      await save(row);
    } else if (command === "customer") {
      row.due = null;
      r.history.push({ type: "customer", text, at: now() });
      if (r.operation) {
        // Once a customer changes their request, a previously authorized
        // write may have landed. Suspend retries until the desk checks TMS.
        if (r.status === "pending" && !isAffirmative(text)) {
          r.status = "human";
          r.state = { lang: language(text, r.state.lang) };
          r.history.push(
            event("Retry paused · verify the original request in TMS"),
            bot(say(r.state.lang, "handoff")),
          );
        } else if (r.status === "pending") {
          row.due = new Date(Date.now() + 120000);
          r.history.push(bot(pending(r.state.lang)));
        }
        await save(row);
      } else if (["taken", "human"].includes(r.status)) {
        await save(row);
      } else {
        const tms = client(unseal(row.credential));
        // Persist the correction, cancel the reminder and invalidate the old
        // proposal before waiting on serviceability or remote inference.
        const previous = r.state;
        r.state = { lang: language(text, previous.lang) };
        r.status = "active";
        await save(row);
        let answer;
        try {
          answer = await respond(r.ndr, previous, text, (pin) =>
            tms.serviceable(pin),
          );
        } catch (e) {
          if (!(e instanceof TmsError)) throw e;
          r.status = "human";
          r.history.push(
            event("PIN check unavailable · sent to ops"),
            bot(say(r.state.lang, "handoff")),
          );
          await save(row);
          return [{ text: say(r.state.lang, "handoff") }];
        }
        r.state = answer.state;
        r.status =
          answer.close === "abuse"
            ? "closed"
            : answer.close === "handoff"
              ? "human"
              : "active";
        r.history.push(...answer.replies.map(bot));
        if (answer.close)
          r.history.push(
            event(
              answer.close === "abuse"
                ? "Conversation closed · abuse"
                : "Human help requested",
            ),
          );
        if (answer.action) {
          r.operation = { id: randomUUID(), action: answer.action, tries: 0 };
          r.history.push(event("Customer confirmed · " + answer.action.kind));
          await dispatch(row);
        } else await save(row);
      }
    } else throw new RequestError(409, "There is no pending operation.");
    return r.history
      .slice(before)
      .filter((m) => m.type === "agent")
      .map(({ text }) => ({ text }));
  });
}
// Process reminders in one transaction. Acquire the same contact locks used by
// inbound turns, then read a fresh snapshot so a concurrent STOP always wins.
async function remindersDue(tenant?: string) {
  return db.begin(async (tx) => {
    const candidates = await tx`
      with candidates as (
        select id,contact from rescue_cases
        where due<=now() and not (record ? 'operation')
          and (${tenant ?? null}::text is null or tenant=${tenant ?? null})
        order by due limit 500
      )
      select id from candidates where pg_try_advisory_xact_lock(hashtextextended(contact,0))`;
    if (!candidates.length) return 0;
    const rows = await tx`
      select id, record->>'status' as status, record#>>'{state,lang}' as lang,
        record ? 'reminded' as reminded,
        exists(select 1 from rescue_suppressed s where s.contact=c.contact) as stopped
      from rescue_cases c where id in ${tx(candidates.map((c) => c.id))}
        and due<=now() and not (record ? 'operation') for update skip locked`;
    const changes = rows.map((row) => {
      const update = {
        id: row.id,
        patch: {},
        extra: [] as Item[],
        due: null as Date | null,
      };
      if (row.stopped) update.patch = { status: "stopped" };
      else if (row.status === "waiting") {
        if (row.reminded) {
          update.patch = { status: "human" };
          update.extra.push(event("No reply after reminder · sent to ops"));
        } else {
          update.patch = { reminded: true };
          update.extra.push(event("Reminder sent"), bot(reminder(row.lang)));
          update.due = new Date(Date.now() + delay());
        }
      }
      return update;
    });
    await tx`
      update rescue_cases c set
        record = jsonb_set(c.record || x.patch, '{history}', (c.record->'history') || x.extra),
        updated = now(), due = x.due
      from jsonb_to_recordset(${JSON.stringify(changes)}::text::jsonb)
        x(id uuid,patch jsonb,extra jsonb,due timestamptz)
      where c.id=x.id`;
    return changes.length;
  });
}

export async function runDue(tenant?: string, deadline = Date.now() + 40000) {
  const processed = await remindersDue(tenant);
  // Bound network work separately so a TMS outage cannot starve reminders.
  const retries = await db`
    select id,contact from rescue_cases where due<=now() and record ? 'operation'
      and (${tenant ?? null}::text is null or tenant=${tenant ?? null})
    order by due limit 4`;
  await Promise.all(
    retries.map((task) =>
      serial(task.contact, async () => {
        const [row] = await db<Case[]>`
      select * from rescue_cases where id=${task.id} and due<=now() and record ? 'operation'`;
        if (!row) return;
        if (
          row.record.operation?.action.kind === "opt-out" ||
          !(await suppressed(row.contact))
        ) {
          return dispatch(row, deadline);
        }
        row.due = null;
        row.record.status = "stopped";
        await save(row);
      }),
    ),
  );
  return processed + retries.length;
}
