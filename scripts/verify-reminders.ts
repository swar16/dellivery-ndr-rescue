// node --env-file=.env.local --import tsx scripts/verify-reminders.ts
// Requires a migrated Postgres database. No calls to TMS or model providers.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ingest, runDue, scope, turn, type RecordData } from '../lib/cases';
import { db } from '../lib/db';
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
  } finally {
    await db`with removed as (delete from rescue_cases where tenant=${tenant} returning contact)
      delete from rescue_suppressed where contact in (select contact from removed)`;
  }
}

verify().then(() => {
  console.log('PASS  One reminder, operator takeover, opt-out suppression and handoff');
}).catch(() => {
  console.error('FAIL  Reminder check during', stage);
  process.exitCode = 1;
}).finally(() => db.end());
