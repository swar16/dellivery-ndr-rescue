// node --env-file=.env.local --import tsx scripts/verify-reminders.ts
// Requires a migrated Postgres database. No calls to TMS or model providers.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ingest, runDue, scope, turn, loadCase, type RecordData } from '../lib/cases';
import { db, digest } from '../lib/db';
import type { Ndr } from '../lib/types';

function fixture(id: string): Ndr {
  return {
    ndr_id: id, awb: id, brand: 'Example', reason_code: 'CUSTOMER_NOT_REACHABLE',
    courier_remark: '', attempt_no: 1, attempted_at: new Date().toISOString(),
    payment_mode: 'COD', cod_amount: 100, items: [],
    customer: { name: 'Example', phone: id, preferred_language: 'en' },
    address: { line1: '', city: '', pincode: '' },
  };
}

let stage = 'configuration';
async function verify() {
  assert(process.env.DATABASE_URL);
  const key = randomUUID();
  const tenant = scope(key, true);
  const originalFetch = globalThis.fetch;
  const rows = () => db<{ id: string; record: RecordData; due: Date | null }[]>`
    select id, record, due from rescue_cases where tenant=${tenant} order by ndr_id`;
  const agents = (r: RecordData) => r.history.filter(m => m.type === 'agent').length;
  try {
    stage = 'synthetic cases';
    await ingest(key, ['blocked', 'taken', 'waiting'].map(fixture), true);
    const [blocked, taken] = await rows();
    await turn(taken.id, 'take', '', true);
    await db`insert into rescue_suppressed(contact)
      select contact from rescue_cases where tenant=${tenant} and id=${blocked.id}`;
    assert.equal(await runDue(tenant), 0);

    stage = 'concurrent reminder delivery and suppression';
    // Simulate stale scheduler entries even for the operator-owned case.
    await db`update rescue_cases set due=now() where tenant=${tenant}`;
    await Promise.all([runDue(tenant), runDue(tenant)]);
    const [stopped, owned, waiting] = await rows();
    assert.deepEqual([stopped.record.status, stopped.due, agents(stopped.record)], ['stopped', null, 1]);
    assert.deepEqual([owned.record.status, owned.due, agents(owned.record)], ['taken', null, 1]);
    assert.equal(waiting.record.status, 'waiting');
    assert.equal(agents(waiting.record), 2);
    assert(waiting.due);
    assert.equal(await runDue(tenant), 0);
    const repeat = { ...fixture('blocked'), ndr_id: 'later', awb: 'later' };
    assert.equal((await ingest(key, [repeat], true)).length, 0);

    stage = 'handoff without another reminder';
    await db`update rescue_cases set due=now() where tenant=${tenant} and id=${waiting.id}`;
    assert.equal(await runDue(tenant), 1);
    const [, , handedOff] = await rows();
    assert.deepEqual([handedOff.record.status, handedOff.due, agents(handedOff.record)], ['human', null, 2]);
    assert.equal(await runDue(tenant), 0);

    // All transport requests below are simulated, even in a local run.
    stage = 'inbound correction during PIN outage';
    let writes = 0;
    let landed = false;
    const unavailable = () => new Response(null, { status: 429, headers: { 'Retry-After': '120' } });
    globalThis.fetch = async (url, options) => {
      if (String(url).includes('/pincodes/')) return unavailable();
      if (options?.method === 'POST') {
        writes++;
        if (String(url).endsWith('/opt-out')) return Response.json({ awb: 'paused', opted_out: true });
        return unavailable();
      }
      return Response.json({ awb: 'paused', status: landed ? 'RTO_CONFIRMED' : 'OPEN' });
    };
    const [pin] = await ingest(key, [fixture('pin')], true);
    await turn(pin, 'customer', 'Please return the parcel', true);
    const correction = 'Flat 21, Sample Road, near Park, city Pune, PIN 411001';
    await turn(pin, 'customer', correction, true);
    const corrected = await loadCase(pin, true);
    assert.equal(corrected.record.status, 'human');
    assert.equal(corrected.due, null);
    assert(!corrected.record.state.proposal);
    assert(corrected.record.history.some(m => m.type === 'customer' && m.text === correction));
    await turn(pin, 'customer', 'yes', true);
    assert.equal(writes, 0);

    stage = 'read-only reconciliation after a change of mind';
    const [paused] = await ingest(key, [fixture('paused')], true);
    await turn(paused, 'customer', 'Return this order', true);
    await turn(paused, 'customer', 'yes', true);
    assert.equal((await loadCase(paused, true)).record.status, 'pending');
    await turn(paused, 'customer', 'Wait, I changed my mind', true);
    await turn(paused, 'take', '', true);
    await assert.rejects(turn(paused, 'release', '', true), { status: 409 });
    await assert.rejects(turn(paused, 'reconcile', '', true), { status: 409 });
    landed = true;
    await turn(paused, 'reconcile', '', true);
    const verified = (await loadCase(paused, true)).record;
    assert.equal(verified.outcome, 'rto');
    assert.equal(writes, 1);
    assert.equal(verified.operation, undefined);
    stage = 'preserving a confirmed outcome on opt-out';
    await turn(paused, 'customer', 'STOP', true);
    const final = (await loadCase(paused, true)).record;
    assert.deepEqual([final.status, final.outcome, final.finished], ['stopped', 'rto', verified.finished]);
    assert.equal(writes, 2);
  } finally {
    globalThis.fetch = originalFetch;
    await db`delete from rescue_limits where key_hash=${digest(key)}`;
    await db`with removed as (delete from rescue_cases where tenant=${tenant} returning contact)
      delete from rescue_suppressed where contact in (select contact from removed)`;
  }
}

verify().then(() => {
  console.log('PASS  Reminder, takeover, opt-out, handoff, PIN outage and read-only recovery');
}).catch(() => {
  console.error('FAIL  Reminder check during', stage);
  process.exitCode = 1;
}).finally(() => db.end());
