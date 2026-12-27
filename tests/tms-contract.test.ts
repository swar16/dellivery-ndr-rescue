import assert from 'node:assert/strict';
import test from 'node:test';
import { Tms, TmsError } from '../lib/tms';
import type { Action } from '../lib/types';

const awb = 'A/W B+?%#';
const address = { line1: 'Flat 2', landmark: 'Near park', city: 'Pune', pincode: '411001' };
const link = 'https://pay.example.test/request?id=123&ref=456';
const examples: {
  action: Action;
  saved: Record<string, unknown>;
  mismatch: Record<string, unknown>;
}[] = [
  {
    action: { kind: 'address', body: address },
    saved: { address },
    mismatch: { address: { ...address, landmark: 'Near lake' } },
  },
  {
    action: { kind: 'rto', body: { reason: 'Refused' } },
    saved: { status: 'RTO_CONFIRMED' },
    mismatch: { status: 'RTO_REQUESTED' },
  },
  {
    action: { kind: 'opt-out', body: {} },
    saved: { opted_out: true },
    mismatch: { opted_out: 'true' },
  },
  {
    action: { kind: 'payment-mode', body: { mode: 'prepaid' } },
    saved: { payment_mode: 'PREPAID_PENDING', payment_link: link },
    mismatch: { payment_mode: 'COD', payment_link: link },
  },
  {
    action: { kind: 'reattempt', body: { date: '2027-01-01', slot: 'morning', note: 'OK' } },
    saved: { status: 'REATTEMPT_SCHEDULED', next_attempt: { date: '2027-01-01', slot: 'morning' } },
    mismatch: { status: 'REATTEMPT_SCHEDULED', next_attempt: { date: '2027-01-02', slot: 'morning' } },
  },
];

const createClient = () => new Tms('synthetic', async () => {});

for (const { action, saved, mismatch } of examples) {
  test(action.kind + ' checks the shipment and effect on both POST and readback', async t => {
    const requests: [string, RequestInit][] = [];
    let reply = { awb, ...saved };
    t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
      requests.push([url, options]);
      return Response.json(reply);
    });
    const client = createClient();
    const result = await client.write(awb, action, 'operation');
    assert.deepEqual(result, action.kind === 'payment-mode' ? { link } : {});
    assert.equal(await client.matches(awb, action), true);
    const [[url, post], [lookup, get]] = requests;
    const path = '/v1/shipments/' + encodeURIComponent(awb);
    assert.equal(new URL(url).pathname, path + '/' + action.kind);
    assert.equal(new URL(lookup).pathname, path);
    assert.equal(post.method, 'POST');
    assert.equal(new Headers(post.headers).get('Idempotency-Key'), 'operation');
    assert.equal(new Headers(post.headers).get('Content-Type'), 'application/json');
    assert.deepEqual(JSON.parse(String(post.body)), action.body);
    assert.equal(get.method, 'GET');
    assert.equal(get.body, undefined);
    assert.equal(new Headers(get.headers).has('Idempotency-Key'), false);
    for (const options of [post, get]) {
      assert.equal(options.cache, 'no-store');
      assert.equal(options.redirect, 'error');
      assert.equal(new Headers(options.headers).get('Authorization'), 'Bearer synthetic');
    }
    for (const invalid of [{ ...saved, awb: 'other' }, { awb, ...mismatch }, { awb }]) {
      reply = invalid;
      assert.equal(await client.matches(awb, action), false);
      await assert.rejects(client.write(awb, action, 'operation'), { status: 502, retryable: true });
    }
  });
}

test('invalid payment links cannot confirm conversion or reach chat', async t => {
  let payment_link: unknown;
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ awb, payment_mode: 'PREPAID_PENDING', payment_link }),
  );
  const client = createClient();
  const action: Action = { kind: 'payment-mode', body: { mode: 'prepaid' } };
  for (payment_link of [null, 42, {}, '', 'http://pay.test/', 'javascript:noop', 'https://',
    'https://pay.test/\nsecond message', 'https://bad domain.test/path']) {
    assert.equal(await client.matches(awb, action), false);
    await assert.rejects(client.write(awb, action, 'pay'), { status: 502, retryable: true });
  }
});

test('blank write keys and malformed PINs consume no slots or network calls', async t => {
  let reservations = 0;
  const client = new Tms('test', async () => { reservations++; });
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({}));
  for (const pin of ['', '012345', '12345', '4110012', '41 001', '41100a', '../123456']) {
    assert.equal(await client.serviceable(pin), false);
  }
  await assert.rejects(client.write(awb, examples[0].action, '  '), { status: 400 });
  assert.equal(reservations, 0);
  assert.equal(fetch.mock.callCount(), 0);
});

test('a PIN must be both valid and serviceable using strict booleans', async t => {
  let result = {};
  t.mock.method(globalThis, 'fetch', async () => Response.json(result));
  const client = createClient();
  for (result of [{}, { valid: false, serviceable: true }, { valid: true, serviceable: false },
    { valid: 'true', serviceable: true }, { valid: true, serviceable: 1 }]) {
    assert.equal(await client.serviceable('411001'), false);
  }
  result = { valid: true, serviceable: true };
  assert.equal(await client.serviceable('411001'), true);
});

test('HTTP-date Retry-After past the deadline defers without a second request', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () =>
    new Response(null, { status: 429, headers: { 'Retry-After': new Date(Date.now() + 120000).toUTCString() } }),
  );
  await assert.rejects(createClient().page(1), { status: 429, retryable: true });
  assert.equal(fetch.mock.callCount(), 1);
});

test('a lost write plus an unavailable readback retains the original safe error', async t => {
  const methods: string[] = [];
  t.mock.method(globalThis, 'fetch', async (_: string, init: RequestInit) => {
    methods.push(init.method!);
    return new Response('private data', {
      status: init.method === 'POST' ? 503 : 403, headers: { 'Retry-After': '0' },
    });
  });
  await assert.rejects(createClient().write(awb, examples[0].action, 'address'), e =>
    e instanceof TmsError && e.status === 503 && e.retryable && !e.message.includes('private data'),
  );
  assert.deepEqual(methods, ['POST', 'POST', 'POST', 'GET']);
});

test('feed filters closed rows and an AWB search cannot substitute another shipment', async t => {
  const requests: URL[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    requests.push(new URL(url));
    return Response.json({ data: [{ awb: 'other', status: 'open' }, { awb: 'closed', status: 'closed' }], next_page: null });
  });
  const client = createClient();
  assert.deepEqual((await client.page(3)).items.map(x => x.awb), ['other']);
  await assert.rejects(client.getNdr(awb), { status: 404 });
  assert.equal(requests[1].searchParams.get('awb'), awb);
  assert.equal(requests[0].searchParams.get('status'), 'open');
  assert.equal(requests[0].searchParams.get('per_page'), '50');
});
