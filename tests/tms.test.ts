import assert from 'node:assert/strict';
import test from 'node:test';
import { Tms, TmsError } from '../lib/tms';

const action = {
  kind: 'reattempt' as const,
  body: { date: '2027-01-07', slot: 'morning', note: 'confirmed' },
};
const saved = {
  awb: 'TEST', status: 'REATTEMPT_SCHEDULED',
  next_attempt: { date: '2027-01-07', slot: 'morning' },
};

test('rate limit, then a lost reply after commit, produce a single booking', async t => {
  let slots = 0;
  const bookings = new Map<string, string>();
  const client = new Tms('test', async () => { slots++; });
  t.mock.method(globalThis, 'fetch', async (_: string, init: RequestInit) => {
    if (slots === 1) return new Response(null, { status: 429, headers: { 'Retry-After': '0' } });
    const id = new Headers(init.headers).get('Idempotency-Key');
    assert.ok(id);
    if (!bookings.has(id)) {
      bookings.set(id, String(init.body));
      throw new TypeError('Response lost');
    }
    assert.equal(bookings.get(id), init.body);
    return Response.json(saved);
  });
  await client.write('TEST', action, 'one-booking');
  assert.equal(slots, 3);
  assert.deepEqual([...bookings.keys()], ['one-booking']);
});

test('defer a long Retry-After without sleeping or replaying the write', async t => {
  const client = new Tms('test', async () => {});
  const fetch = t.mock.method(globalThis, 'fetch', async () =>
    new Response(null, { status: 429, headers: { 'Retry-After': '60' } }),
  );
  await assert.rejects(client.write('TEST', action, 'deferred'), { status: 429, retryable: true });
  assert.equal(fetch.mock.callCount(), 1);
});

test('slot waits and reconciliation share the original deadline', async t => {
  let now = 1_000;
  t.mock.method(Date, 'now', () => now);
  const client = new Tms('test', async deadline => {
    assert.equal(deadline, 41_000);
    now += 39_000;
  });
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    now += 1_000;
    throw new TypeError('Response lost at deadline');
  });
  await assert.rejects(client.write('TEST', action, 'uncertain'), { retryable: true });
  assert.equal(fetch.mock.callCount(), 1);
  await assert.rejects(client.page(1), { status: 408 });
});

test('a delayed rate reservation cannot start a write past a shorter caller deadline', async t => {
  let now = 1_000;
  t.mock.method(Date, 'now', () => now);
  const client = new Tms('test', async () => { now += 2_000; }, now + 1_500);
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json(saved));
  await assert.rejects(client.write('TEST', action, 'deferred'), { status: 408, retryable: true });
  assert.equal(fetch.mock.callCount(), 0);
});

test('when every write returns 500, reconcile only an exact slot match', async t => {
  const client = new Tms('test', async () => {});
  let reads = 0;
  t.mock.method(globalThis, 'fetch', async (_: string, init: RequestInit) => {
    if (init.method === 'POST') return new Response(null, { status: 500, headers: { 'Retry-After': '0' } });
    reads++;
    return Response.json(saved);
  });
  await client.write('TEST', action, 'one-booking');
  await assert.rejects(client.write('TEST', {
    ...action, body: { ...action.body, slot: 'evening' },
  }, 'another-booking'), { status: 502, retryable: true });
  assert.equal(reads, 2);
});

test('a rejected write does not retry or leak upstream error details', async t => {
  const client = new Tms('test', async () => {});
  const fetch = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ error: { message: 'customer details' } }, { status: 422 }),
  );
  await assert.rejects(client.write('TEST', action, 'one-booking'), error =>
    error instanceof TmsError && !error.retryable &&
    error.status === 422 && !error.message.includes('customer details'),
  );
  assert.equal(fetch.mock.callCount(), 1);
});

test('follow the feed cursor and reject closed NDRs from AWB lookup', async t => {
  const client = new Tms('test', async () => {});
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    const query = new URL(url).searchParams;
    if (query.get('awb')) return Response.json({ data: [{ awb: 'TEST', status: 'closed' }] });
    if (query.get('page') === '1') return Response.json({ data: [{ awb: 'FIRST' }], next_page: 4 });
    return Response.json({ data: [{ awb: query.get('page') }], next_page: null });
  });
  const first = await client.page(1);
  assert.equal(first.next, 4);
  const last = await client.page(first.next);
  assert.equal(last.items[0].awb, '4');
  assert.equal(last.next, null);
  await assert.rejects(client.getNdr('TEST'), { status: 409 });
});
