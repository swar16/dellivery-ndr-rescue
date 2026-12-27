// npm run test:integration against a migrated Postgres test database.
// Every scenario gets fresh tenant scopes. All TMS calls are mocked.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import { ingest, loadCase, present, runDue, scope, start, turn, type RecordData } from '../lib/cases';
import { client, db, digest, serial } from '../lib/db';
import { dashboard, deskState, syncFeed } from '../lib/inbox';
import type { Ndr } from '../lib/types';

assert(process.env.DATABASE_URL, 'Use a migrated PostgreSQL test database');
process.env.DEMO_MODE = 'true';
process.env.REMINDER_MINUTES = '30';
delete process.env.OPENROUTER_API_KEY;
after(() => db.end());

function fixture(awb: string, phone = 'synthetic-' + awb): Ndr {
  return {
    awb,
    ndr_id: 'NDR-' + awb,
    brand: 'Example',
    reason_code: 'CUSTOMER_NOT_REACHABLE',
    courier_remark: '',
    attempt_no: 1,
    attempted_at: new Date(Date.now() - 120_000).toISOString(),
    payment_mode: 'COD',
    cod_amount: 100,
    items: [],
    customer: { name: 'Example', phone, preferred_language: 'en' },
    address: { line1: '', city: 'Pune', pincode: '' },
  };
}

type Call = { method: string; url: URL; id: string | null; body?: Record<string, string> };
const unavailable = () => new Response(null, { status: 429, headers: { 'Retry-After': '120' } });
const returned = (awb: string) => Response.json({ awb, status: 'RTO_CONFIRMED' });
const optedOut = (awb: string) => Response.json({ awb, opted_out: true });
const agentCount = (r: RecordData) => r.history.filter((m) => m.type === 'agent').length;
const customer = (id: string, text: string) => turn(id, 'customer', text);
const record = async (id: string) => (await loadCase(id)).record;

function scenario(
  name: string,
  run: (args: {
    key: string;
    tenant: string;
    calls: Call[];
    reply: (fn: (call: Call) => Response | Promise<Response>) => void;
    due: (...ids: string[]) => Promise<void>;
  }) => Promise<void>,
) {
  test(name, async (t) => {
    const key = randomUUID();
    const tenant = scope(key);
    const tenants = [tenant, scope(key, true)];
    process.env.TMS_API_KEY = key;
    t.after(async () => {
      await db.begin(async (tx) => {
        await tx`delete from rescue_limits where key_hash=${digest(key)}`;
        await tx`delete from rescue_feeds where tenant in ${tx(tenants)}`;
        await tx`with removed as (delete from rescue_cases where tenant in ${tx(tenants)} returning contact)
          delete from rescue_suppressed where contact in (select contact from removed)`;
      });
    });
    const calls: Call[] = [];
    let respond: ((call: Call) => Response | Promise<Response>) | undefined;
    let unexpected = false;
    t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
      const headers = new Headers(init.headers);
      const call = {
        method: init.method!,
        url: new URL(url),
        id: headers.get('Idempotency-Key'),
        body: init.body ? JSON.parse(String(init.body)) : undefined,
      };
      calls.push(call);
      if (!respond || headers.get('Authorization') !== 'Bearer ' + key) {
        unexpected = true;
        return new Response(null, { status: 403 });
      }
      return respond(call);
    });
    await run({
      key,
      tenant,
      calls,
      reply: (fn) => {
        respond = fn;
      },
      due: async (...ids) => {
        await db`update rescue_cases set due=now() where tenant=${tenant} and id in ${db(ids)}`;
      },
    });
    assert(!unexpected, 'Unexpected fetch or incorrect synthetic tenant');
  });
}

scenario(
  'simultaneous imports deduplicate, mask contact details and isolate desk from evaluation',
  async ({ key }) => {
    const item = fixture('shared', '0000001234');
    const ids = (await Promise.all(Array.from({ length: 8 }, () => ingest(key, [item, item])))).flat();
    assert.equal(ids.length, 1);
    const [evaluation] = await ingest(key, [item], true);
    const row = await loadCase(ids[0]);
    const other = await loadCase(evaluation, true);
    assert.notEqual(row.contact, other.contact);
    assert.notEqual(row.credential, other.credential);
    assert.notEqual(row.credential, key);
    assert.equal(row.record.ndr.customer.phone, '•••• 1234');
    assert(!JSON.stringify(row).includes(item.customer.phone));
    const thread = present(row);
    assert(!('contact' in thread || 'credential' in thread || 'tenant' in thread));
    assert.equal((await dashboard()).total, 1);
    await assert.rejects(loadCase(evaluation), { status: 404 });
    await assert.rejects(loadCase(ids[0], true), { status: 404 });
    await assert.rejects(turn(evaluation, 'take'), { status: 404 });
    await assert.rejects(loadCase(randomUUID(), true), { status: 404 });
    process.env.TMS_API_KEY = randomUUID();
    assert.equal((await dashboard()).total, 0);
    await assert.rejects(loadCase(ids[0]), { status: 404 });
  },
);

scenario(
  'stale desk polls follow a non-contiguous cursor once and keep existing conversations',
  async ({ tenant, calls, reply }) => {
    const empty = await dashboard();
    assert.deepEqual(await deskState(empty.revision), { changed: false, stale: true });
    const first = fixture('first');
    reply(({ url }) =>
      url.searchParams.get('page') === '1'
        ? Response.json({ data: [first, first, { ...fixture('closed'), status: 'closed' }], next_page: 7 })
        : Response.json({ data: [first, fixture('last')], next_page: null }),
    );
    const results = await Promise.all(Array.from({ length: 5 }, () => syncFeed(8, Date.now() + 40000, true)));
    assert.equal(
      results.reduce((a, b) => a + b),
      2,
    );
    assert.deepEqual(
      calls.map((c) => c.url.searchParams.get('page')),
      ['1', '7'],
    );
    const snapshot = await dashboard();
    assert.equal(snapshot.next, 1);
    assert.equal(snapshot.total, 2);
    assert.deepEqual(await deskState(snapshot.revision), { changed: false, stale: false });
    assert.equal((await deskState(empty.revision)).changed, true);
    const id = snapshot.rows.find((r) => r.awb === first.awb)!.id;
    await turn(id, 'take');
    await db`update rescue_feeds set next_sync=null where tenant=${tenant}`;
    assert.equal(await syncFeed(1, Date.now() + 40000, true), 0);
    assert.equal(calls.length, 2);
    await db`update rescue_feeds set synced_at=now()-interval '6 minutes' where tenant=${tenant}`;
    assert.equal(await syncFeed(1, Date.now() - 1), 0);
    assert.equal(calls.length, 2);
    assert.equal(await syncFeed(1, Date.now() + 40000, true), 0);
    assert.equal((await dashboard()).next, 7);
    assert.equal((await record(id)).status, 'taken');
  },
);

scenario(
  'a later page outage preserves cursor and earlier committed rows for the next sync',
  async ({ tenant, calls, reply }) => {
    reply(({ url }) =>
      url.searchParams.get('page') === '1'
        ? Response.json({ data: [fixture('first')], next_page: 4 })
        : unavailable(),
    );
    await assert.rejects(syncFeed(3), { status: 429 });
    const partial = await dashboard();
    assert.equal(partial.total, 1);
    assert.equal(partial.next, 4);
    await db`update rescue_feeds set next_sync=null where tenant=${tenant}`;
    reply(() => Response.json({ data: [fixture('last')], next_page: null }));
    assert.equal(await syncFeed(3), 1);
    assert.deepEqual(
      calls.map((c) => c.url.searchParams.get('page')),
      ['1', '4', '4'],
    );
    assert.equal((await dashboard()).total, 2);
  },
);

scenario(
  'concurrent confirmations persist the precise operation before sending and return one receipt',
  async ({ key, calls, reply }) => {
    const [id] = await ingest(key, [fixture('return')]);
    await customer(id, 'Return this parcel');
    assert.equal(calls.length, 0);
    const stored: RecordData[] = [];
    reply(async () => {
      stored.push(await record(id));
      return returned('return');
    });
    const replies = await Promise.all(Array.from({ length: 10 }, () => customer(id, 'yes')));
    assert.equal(replies.flat().length, 1);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url.pathname, '/v1/shipments/return/rto');
    assert.equal(stored[0].status, 'pending');
    assert.ok(calls[0].id);
    assert.deepEqual(stored[0].operation, {
      id: calls[0].id,
      tries: 1,
      action: { kind: 'rto', body: calls[0].body },
    });
    const final = await loadCase(id);
    assert.equal(final.record.outcome, 'rto');
    assert.equal(final.record.operation, undefined);
    assert.equal(final.record.history.filter((m) => m.type === 'customer').length, 2);
    assert.equal(final.due, null);
    assert.deepEqual(await customer(id, 'cancel'), []);
  },
);

scenario(
  'lost POST acknowledgements recover from readback without repeating a committed delivery change',
  async ({ key, calls, reply }) => {
    const [id] = await ingest(key, [fixture('slot')]);
    const tomorrow = new Date(Date.now() + 330 * 60000 + 86400000);
    if (tomorrow.getUTCDay() === 0) tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
    const date = tomorrow.toISOString().slice(0, 10);
    await customer(id, date + ' morning');
    await customer(id, 'evening instead');
    assert.equal(calls.length, 0);
    reply(({ method }) =>
      method === 'POST'
        ? new Response(null, { status: 503, headers: { 'Retry-After': '0' } })
        : Response.json({
            awb: 'slot',
            status: 'REATTEMPT_SCHEDULED',
            next_attempt: { date, slot: 'evening' },
          }),
    );
    const receipt = await customer(id, 'yes');
    assert.equal(receipt.length, 1);
    assert.deepEqual(
      calls.map((c) => c.method),
      ['POST', 'POST', 'POST', 'GET'],
    );
    assert.equal(new Set(calls.slice(0, 3).map((c) => c.id)).size, 1);
    assert.ok(calls[0].id);
    for (const { body } of calls.slice(0, 3)) {
      assert.equal(body?.slot, 'evening');
      assert.equal(body?.date, date);
    }
    const done = await record(id);
    assert.equal(done.next, date + ' · evening');
    assert.equal(done.outcome, 'reattempt');
    assert.equal((await dashboard()).rescued, 1);
  },
);

scenario(
  'concurrent retry workers reuse the stored operation after a lost reply and failed lookup',
  async ({ key, tenant, calls, due, reply }) => {
    const [id] = await ingest(key, [fixture('return')]);
    reply(({ method }) =>
      method === 'POST'
        ? new Response(null, { status: 503, headers: { 'Retry-After': '120' } })
        : unavailable(),
    );
    await customer(id, 'Return this');
    await customer(id, 'yes');
    const saved = await loadCase(id);
    assert.equal(saved.record.status, 'pending');
    assert(saved.due);
    assert.equal(saved.record.outcome, undefined);
    assert.equal(saved.record.operation?.id, calls[0].id);
    await assert.rejects(turn(id, 'take'), { status: 409 });
    await customer(id, 'yes');
    assert.equal(calls.length, 2);
    reply(() => returned('return'));
    await due(id);
    await Promise.all(Array.from({ length: 4 }, () => runDue(tenant)));
    assert.deepEqual(
      calls.map((c) => c.method),
      ['POST', 'GET', 'POST'],
    );
    assert.equal(calls[2].id, calls[0].id);
    assert.deepEqual(calls[2].body, calls[0].body);
    assert.equal((await record(id)).outcome, 'rto');
    assert.equal(await runDue(tenant), 0);
  },
);

scenario(
  'retry budget exhaustion routes to review, preserves the payload and never fabricates a receipt',
  async ({ key, tenant, calls, reply, due }) => {
    const [id] = await ingest(key, [fixture('retry')]);
    reply(unavailable);
    await customer(id, 'Please return it');
    await customer(id, 'yes');
    for (let tries = 2; tries <= 4; tries++) {
      await due(id);
      await runDue(tenant);
      assert.equal((await record(id)).operation?.tries, tries);
    }
    const row = await loadCase(id);
    assert.equal(row.record.status, 'human');
    assert(present(row).reviewRequired);
    assert.equal(row.due, null);
    assert.equal(row.record.outcome, undefined);
    assert.equal(agentCount(row.record), 3);
    assert.equal(calls.length, 4);
    assert.equal(new Set(calls.map((c) => c.id)).size, 1);
    assert.deepEqual(await customer(id, 'yes'), []);
    assert.equal(await runDue(tenant), 0);
    assert.equal(calls.length, 4);
  },
);

scenario(
  'a permanent rejection requires operator review and an exact read, without repeating the write',
  async ({ key, calls, reply }) => {
    const [id] = await ingest(key, [fixture('reject')]);
    reply(() => new Response('sensitive upstream details', { status: 422 }));
    await customer(id, 'Return this');
    await customer(id, 'yes');
    const failed = await loadCase(id);
    assert.equal(failed.due, null);
    assert.equal(failed.record.status, 'human');
    assert(!JSON.stringify(failed.record).includes('sensitive upstream details'));
    await assert.rejects(turn(id, 'reconcile'), { status: 409 });
    await turn(id, 'take');
    await assert.rejects(turn(id, 'release'), { status: 409 });
    reply(() => returned('different'));
    await assert.rejects(turn(id, 'reconcile'), { status: 409 });
    assert.equal((await record(id)).status, 'taken');
    reply(() => returned('reject'));
    assert.deepEqual(await turn(id, 'reconcile'), []);
    assert.equal((await record(id)).outcome, 'rto');
    assert.deepEqual(
      calls.map((c) => c.method),
      ['POST', 'GET', 'GET'],
    );
  },
);

scenario(
  'takeover cancels a proposal and a reminder, enforces operator policy and retains inbound text',
  async ({ key, tenant, calls, due }) => {
    const [id] = await ingest(key, [fixture('take')]);
    await assert.rejects(turn(id, 'operator', 'Hello'), { status: 409 });
    await customer(id, 'Return my parcel');
    assert.equal((await record(id)).state.proposal?.kind, 'rto');
    await turn(id, 'take');
    await due(id);
    await runDue(tenant);
    assert.equal((await loadCase(id)).due, null);
    assert.deepEqual(await customer(id, 'yes'), []);
    await assert.rejects(turn(id, 'operator', 'Here is a 30% discount'), { status: 422 });
    await turn(id, 'operator', 'Checking with dispatch');
    const owned = await record(id);
    assert.deepEqual(
      owned.history.slice(-2).map((m) => [m.type, m.text]),
      [
        ['customer', 'yes'],
        ['operator', 'Checking with dispatch'],
      ],
    );
    assert.equal(owned.state.proposal, undefined);
    await turn(id, 'release');
    await customer(id, 'yes');
    assert.equal((await record(id)).status, 'active');
    assert.equal(calls.length, 0);
  },
);

scenario(
  'a locked contact is skipped without blocking other reminders, then handed off exactly once',
  async ({ key, tenant, due }) => {
    const [locked] = await ingest(key, [fixture('busy')]);
    const [ready] = await ingest(key, [fixture('ready')]);
    await due(locked, ready);
    await serial((await loadCase(locked)).contact, async () => {
      assert.equal(await runDue(tenant), 1);
      assert.equal(agentCount(await record(locked)), 1);
    });
    const batches = () => Promise.all(Array.from({ length: 5 }, () => runDue(tenant)));
    await batches();
    for (const id of [locked, ready]) {
      const row = await loadCase(id);
      assert(row.due);
      assert.equal(row.record.reminded, true);
      assert.equal(agentCount(row.record), 2);
    }
    await due(locked, ready);
    await batches();
    for (const id of [locked, ready]) {
      const row = await loadCase(id);
      assert.equal(row.record.status, 'human');
      assert.equal(row.due, null);
      assert.equal(agentCount(row.record), 2);
      assert.deepEqual(await customer(id, 'please return it'), []);
    }
  },
);

scenario(
  'STOP suppresses active, taken and pending siblings immediately, including during a TMS outage',
  async ({ key, tenant, due, calls, reply }) => {
    const add = async (awb: string) => (await ingest(key, [fixture(awb, 'same-contact')]))[0];
    const stop = await add('stop');
    const active = await add('active');
    const owned = await add('owned');
    const pending = await add('pending');
    reply(unavailable);
    await customer(active, 'Return my order');
    await turn(owned, 'take');
    await customer(pending, 'Return my order');
    await customer(pending, 'yes');
    assert.equal((await record(pending)).status, 'pending');
    const replies = await Promise.all(Array.from({ length: 5 }, () => customer(stop, 'STOP')));
    assert.equal(replies.flat().length, 1);
    assert.equal((await loadCase(stop)).record.status, 'stopped');
    for (const id of [active, owned, pending]) {
      const row = await loadCase(id);
      assert.equal(row.record.status, 'stopped');
      assert.equal(row.due, null);
      assert.deepEqual(await customer(id, 'yes'), []);
      assert.deepEqual(await turn(id, 'operator', 'Hello'), []);
    }
    assert.equal(await add('later'), undefined);
    assert.equal((await ingest(key, [fixture('later', 'same-contact')], true)).length, 1);
    reply(() => optedOut('stop'));
    await due(stop);
    await runDue(tenant);
    assert.deepEqual(
      calls.map((c) => c.url.pathname.split('/').pop()),
      ['rto', 'opt-out', 'opt-out'],
    );
    assert.equal(calls[1].id, calls[2].id);
    assert.notEqual(calls[0].id, calls[1].id);
    const final = await loadCase(stop);
    assert.equal(final.record.outcome, 'opt-out');
    assert.equal(final.due, null);
    assert.equal(agentCount(final.record), 2);
    assert.equal((await dashboard()).resolved, 0);
  },
);

scenario(
  'STOP during takeover cancels reminder work before transport responds',
  async ({ key, tenant, calls, reply, due }) => {
    const [id] = await ingest(key, [fixture('stop', 'same')]);
    const [waiting] = await ingest(key, [fixture('sibling', 'same')]);
    await turn(id, 'take');
    await due(waiting);
    let processed: number | undefined;
    reply(async () => {
      processed = await runDue(tenant);
      return optedOut('stop');
    });
    await customer(id, 'STOP');
    assert.equal(processed, 0);
    assert.equal(agentCount(await record(waiting)), 1);
    assert.equal(await runDue(tenant), 0);
    assert.equal(calls.length, 1);
    assert.equal((await record(id)).outcome, 'opt-out');
  },
);

scenario(
  'sandbox fixtures sharing a placeholder phone remain independently reachable',
  async ({ key, reply }) => {
    const sandbox = (suffix: string) => ({
      ...fixture('DLVS' + suffix, '0000000000'),
      ndr_id: 'NDRS' + suffix,
    });
    const [id] = await ingest(key, [sandbox('1')]);
    reply(() => optedOut('DLVS1'));
    await customer(id, 'STOP');
    assert.equal((await ingest(key, [sandbox('2')])).length, 1);
    assert.equal((await ingest(key, [{ ...sandbox('1'), ndr_id: 'NDRS3' }])).length, 0);
  },
);

scenario(
  'a stale open lookup cannot replay greetings on resolved, closed or stopped evaluation cases',
  async ({ key, reply }) => {
    reply(({ method, url }) => {
      if (method === 'GET') return Response.json({ data: [fixture(url.searchParams.get('awb')!)] });
      return url.pathname.endsWith('/rto') ? returned('resolved') : optedOut('stopped');
    });
    for (const status of ['resolved', 'closed', 'stopped']) {
      const first = await start(key, status);
      const id = first.conversation_id;
      assert.equal(first.messages.length, 1);
      const texts = status === 'resolved' ? ['Return this', 'yes'] : [status === 'closed' ? 'idiot' : 'STOP'];
      for (const text of texts) await turn(id, 'customer', text, true);
      assert.equal((await loadCase(id, true)).record.status, status);
      assert.deepEqual(await start(key, status), { conversation_id: id, messages: [] });
    }
  },
);

scenario(
  'PIN validation precedes confirmation and only the corrected address is committed',
  async ({ key, calls, reply }) => {
    const [id] = await ingest(key, [fixture('address')]);
    reply(({ method, url, body }) =>
      method === 'GET'
        ? Response.json({ valid: true, serviceable: url.pathname.endsWith('411001') })
        : Response.json({ awb: 'address', address: body }),
    );
    await customer(id, 'Flat 21, Sample Road, near Park, city Pune, PIN 411009');
    assert.equal((await record(id)).state.proposal, undefined);
    await customer(id, 'yes');
    assert.equal(calls.length, 1);
    await customer(id, 'PIN 411001');
    const proposal = (await record(id)).state.proposal;
    assert.equal(proposal?.kind, 'address');
    assert.equal(proposal?.body.pincode, '411001');
    await customer(id, 'yes');
    const saved = await record(id);
    assert.deepEqual(
      calls.map((c) => c.method),
      ['GET', 'GET', 'POST'],
    );
    assert.deepEqual(calls[2].body, proposal?.body);
    assert.deepEqual(saved.ndr.address, proposal?.body);
    assert.equal(saved.outcome, 'address');
  },
);

scenario(
  'only a verified prepaid link reaches the customer, STOP retains the confirmed outcome and timestamp',
  async ({ key, reply }) => {
    const [id] = await ingest(key, [fixture('pay')]);
    const link = 'https://payments.example.test/orders/1';
    reply(({ url }) =>
      url.pathname.endsWith('/opt-out')
        ? optedOut('pay')
        : Response.json({ awb: 'pay', payment_mode: 'PREPAID_PENDING', payment_link: link }),
    );
    await customer(id, 'Send me a payment link');
    const response = await customer(id, 'yes');
    assert(response[0].text.endsWith(link));
    const paid = await record(id);
    assert.equal(paid.ndr.payment_mode, 'PREPAID_PENDING');
    await customer(id, 'STOP');
    const stopped = await record(id);
    assert.equal(stopped.status, 'stopped');
    assert.equal(stopped.outcome, 'payment-mode');
    assert.equal(stopped.finished, paid.finished);
    const metrics = await dashboard();
    assert.deepEqual([metrics.resolved, metrics.rescued], [1, 1]);
  },
);

scenario(
  'parallel requests share thirty reservations, reject the next request and reclaim expired capacity',
  async ({ key, calls, reply }) => {
    const hash = digest(key);
    const waits = await Promise.all(
      Array.from({ length: 38 }, async () => {
        const [row] = await db`select rescue_reserve(${hash}) as wait`;
        return row.wait as number;
      }),
    );
    assert.equal(waits.filter((wait) => wait === 0).length, 30);
    assert.equal(waits.filter((wait) => wait > 0).length, 8);
    await assert.rejects(client(key, Date.now() + 3000).page(1), { status: 429 });
    assert.equal(calls.length, 0);
    await db`update rescue_limits set hits[1]=now()-interval '61 seconds' where key_hash=${hash}`;
    reply(() => Response.json({ data: [], next_page: null }));
    await client(key).page(1);
    assert.equal(calls.length, 1);
    const [row] = await db`select cardinality(hits) as used from rescue_limits where key_hash=${hash}`;
    assert.equal(row.used, 30);
  },
);

scenario(
  'a changed instruction while pending suspends delivery writes through customer and worker retries',
  async ({ key, tenant, calls, reply }) => {
    const [id] = await ingest(key, [fixture('pause')]);
    reply(unavailable);
    await customer(id, 'Return my order');
    await customer(id, 'yes');
    const pending = await record(id);
    await customer(id, 'No, I want to keep this');
    const paused = await loadCase(id);
    assert.equal(paused.record.status, 'human');
    assert.equal(paused.due, null);
    assert.deepEqual(paused.record.operation, pending.operation);
    assert.equal(present(paused).reviewRequired, true);
    assert.deepEqual(await customer(id, 'yes'), []);
    assert.equal(await runDue(tenant), 0);
    await turn(id, 'take');
    await assert.rejects(turn(id, 'release'), { status: 409 });
    reply(() => Response.json({ awb: 'pause', status: 'OPEN' }));
    await assert.rejects(turn(id, 'reconcile'), { status: 409 });
    assert.equal((await record(id)).outcome, undefined);
    reply(() => returned('pause'));
    await turn(id, 'reconcile');
    assert.equal((await record(id)).outcome, 'rto');
    assert.deepEqual(
      calls.map((c) => c.method),
      ['POST', 'GET', 'GET'],
    );
  },
);

scenario(
  'a PIN lookup outage during an address correction cannot leave an older return ready to confirm',
  async ({ key, calls, reply }) => {
    const [id] = await ingest(key, [fixture('correction')]);
    await customer(id, 'Please return this order');
    assert.equal((await record(id)).state.proposal?.kind, 'rto');
    let inFlight: RecordData | undefined;
    reply(async () => {
      inFlight = await record(id);
      return unavailable();
    });
    const correction = 'Flat 21, Sample Road, near Park, city Pune, PIN 411001';
    await customer(id, correction);
    assert.equal(inFlight?.state.proposal, undefined);
    assert.equal(inFlight?.history.at(-1)?.text, correction);
    const paused = await loadCase(id);
    assert.equal(paused.record.status, 'human');
    assert.equal(paused.due, null);
    assert.deepEqual(await customer(id, 'yes'), []);
    assert.deepEqual(
      calls.map((c) => c.method),
      ['GET'],
    );
  },
);

scenario(
  'unsupported brand language or payment hands off with no reminder and STOP still takes priority',
  async ({ key, calls, reply }) => {
    const unsupported = fixture('language');
    unsupported.customer.preferred_language = 'ta';
    const [language] = await ingest(key, [{ ...unsupported, brand: 'Example Store' }]);
    const [payment] = await ingest(key, [
      { ...fixture('payment'), brand: 'Example Store', reason_code: 'COD_NOT_READY' },
    ]);
    for (const id of [language, payment]) {
      const row = await loadCase(id);
      assert.equal(row.record.status, 'human');
      assert.equal(row.due, null);
      assert.deepEqual(await customer(id, 'Yes, send the payment link'), []);
    }
    assert.equal(calls.length, 0);
    reply(() => optedOut('language'));
    await customer(language, 'STOP');
    assert.equal((await record(language)).outcome, 'opt-out');
    assert.equal((await record(payment)).status, 'human');
  },
);

scenario(
  'dashboard counts returns separately from rescued deliveries and excludes STOP and unfinished work from median',
  async ({ key, tenant }) => {
    const add = async (awb: string) => (await ingest(key, [fixture(awb)]))[0];
    assert.equal((await dashboard()).median, null);
    await add('waiting');
    const finish = async (outcome: string, seconds: number) => {
      const id = await add(outcome);
      const patch = {
        status: outcome === 'opt-out' ? 'stopped' : 'resolved',
        outcome,
        finished: new Date(
          new Date((await record(id)).ndr.attempted_at).getTime() + seconds * 1000,
        ).toISOString(),
      };
      await db`update rescue_cases set record=record || ${JSON.stringify(patch)}::text::jsonb, due=null
      where tenant=${tenant} and id=${id}`;
    };
    await finish('opt-out', 3);
    assert.equal((await dashboard()).median, null);
    await finish('rto', -5);
    assert.equal((await dashboard()).median, 0);
    await finish('reattempt', 45);
    assert.equal((await dashboard()).median, 22.5);
    await finish('address', 20);
    assert.equal((await dashboard()).median, 20);
    await finish('payment-mode', 90);
    const result = await dashboard();
    assert.deepEqual(
      [result.total, result.contacted, result.resolved, result.rescued, result.median],
      [6, 6, 4, 3, 32.5],
    );
    assert(result.rows.every((r) => !('seconds' in r || 'credential' in r)));
  },
);

scenario(
  'an invalid payment link stays pending without being saved or sent and the exact request can recover',
  async ({ key, tenant, calls, reply, due }) => {
    const [id] = await ingest(key, [fixture('prepaid')]);
    const invalid = 'https://invalid.example.test/\nsecond message';
    const valid = 'https://pay.example.test/order/1';
    const response = (payment_link: string) =>
      Response.json({ awb: 'prepaid', payment_mode: 'PREPAID_PENDING', payment_link });
    reply(() => response(invalid));
    await customer(id, 'Please pay online');
    await customer(id, 'yes');
    const pending = await record(id);
    assert.equal(pending.status, 'pending');
    assert.equal(pending.ndr.payment_mode, 'COD');
    assert(!JSON.stringify(pending).includes('invalid.example.test'));
    assert.equal((await dashboard()).rescued, 0);
    reply(() => response(valid));
    await due(id);
    await runDue(tenant);
    const done = await record(id);
    assert.equal(done.outcome, 'payment-mode');
    assert.equal(done.history.filter((m) => m.text.includes(valid)).length, 1);
    assert.equal(calls.length, 2);
    assert.equal(calls[0].id, calls[1].id);
  },
);

scenario(
  'STOP overrides a pending return on the same shipment without replaying either action',
  async ({ key, tenant, calls, reply }) => {
    const [id] = await ingest(key, [fixture('pending')]);
    reply(unavailable);
    await customer(id, 'Return this');
    await customer(id, 'yes');
    assert.equal((await record(id)).status, 'pending');
    reply(() => optedOut('pending'));
    await customer(id, 'STOP');
    const row = await loadCase(id);
    assert.equal(row.record.status, 'stopped');
    assert.equal(row.record.outcome, 'opt-out');
    assert.equal(row.record.operation, undefined);
    assert.equal(row.due, null);
    assert.deepEqual(await customer(id, 'yes'), []);
    assert.deepEqual(await customer(id, 'STOP'), []);
    assert.equal(await runDue(tenant), 0);
    assert.deepEqual(
      calls.map((c) => c.url.pathname.split('/').pop()),
      ['rto', 'opt-out'],
    );
    assert.notEqual(calls[0].id, calls[1].id);
  },
);

scenario(
  'five overdue operations drain in bounded batches without starving a reminder',
  async ({ key, tenant, calls, due, reply }) => {
    const [waiting] = await ingest(key, [fixture('waiting')]);
    const ids = await ingest(
      key,
      Array.from({ length: 5 }, (_, n) => fixture('delayed-' + n)),
    );
    reply(unavailable);
    await Promise.all(
      ids.map(async (id) => {
        await customer(id, 'Return it');
        await customer(id, 'yes');
      }),
    );
    assert.equal(calls.length, 5);
    reply(({ url }) => returned(url.pathname.split('/').at(-2)!));
    await due(waiting, ...ids);
    await runDue(tenant);
    assert.equal(agentCount(await record(waiting)), 2);
    assert.equal(calls.length, 9);
    assert.equal((await dashboard()).resolved, 4);
    await runDue(tenant);
    assert.equal(calls.length, 10);
    assert.equal((await dashboard()).resolved, 5);
    for (const call of calls.slice(0, 5)) {
      assert.equal(calls.filter((c) => c.id === call.id).length, 2);
    }
  },
);
