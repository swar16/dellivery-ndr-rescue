// node --env-file=.env.local scripts/verify-live.mjs <app-origin>
// Creates two fresh shipments by default, or three with --multilingual or --edges.
import { setTimeout as sleep } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';

const sandbox = 'https://d2fx6o52qv8n2b.cloudfront.net';
const key = process.env.TMS_API_KEY;
let stage = 'configuration';
let nextRequest = 0;

class CheckFailure extends Error {}
function check(ok, description) {
  if (!ok) throw new CheckFailure(description);
}

// Keep direct TMS calls spaced out. Only replay sandbox creates with their
// original idempotency key. Never replay a customer turn on network failure.
async function tms(path, payload) {
  const headers = { Authorization: 'Bearer ' + key };
  if (payload) {
    headers['Idempotency-Key'] = crypto.randomUUID();
    headers['Content-Type'] = 'application/json';
  }
  for (let attempt = 0; attempt < 4; attempt++) {
    await sleep(Math.max(0, nextRequest - Date.now()));
    nextRequest = Date.now() + 2100;
    const response = await fetch(new URL('/v1/' + path, sandbox), {
      method: payload ? 'POST' : 'GET', headers, body: JSON.stringify(payload),
      redirect: 'error', signal: AbortSignal.timeout(12000),
    }).catch(() => null);
    if (response?.ok) return response.json();
    await response?.body?.cancel();
    const status = response?.status || 0;
    check(attempt < 3 && (!status || [408, 429].includes(status) || status >= 500),
      status ? 'sandbox HTTP ' + status : 'sandbox unavailable');
    const hint = response?.headers.get('Retry-After');
    const wait = hint && /^\d+$/.test(hint) ? Number(hint) * 1000 : Date.parse(hint) - Date.now();
    await sleep(Math.max(wait || 0, status === 429 && !hint ? 60000 : 500 * 2 ** attempt));
  }
}

async function run() {
  check(key && process.argv[2], 'provide TMS_API_KEY and the application origin');
  const url = new URL(process.argv[2]);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  check((url.protocol === 'https:' || (local && url.protocol === 'http:')) &&
    !url.username && !url.password && !url.search && !url.hash && url.pathname === '/',
    'use an HTTPS app origin or local HTTP origin');
  console.log('Checking', url.origin);

  async function evaluate(path, input) {
    const response = await fetch(new URL('/api/eval/conversations' + path, url), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
      redirect: 'error', signal: AbortSignal.timeout(90000),
    });
    check(response.ok, 'eval HTTP ' + response.status);
    const result = await response.json();
    check(Array.isArray(result?.messages) &&
      result.messages.every(m => typeof m?.text === 'string' && m.text.trim()),
      'invalid messages array');
    return result;
  }

  async function start(reason_code = 'CUSTOMER_NOT_REACHABLE', language = 'en') {
    const { awb } = await tms('sandbox/ndr', {
      reason_code, language, customer_name: 'Demo',
    });
    check(typeof awb === 'string' && awb.length, 'missing sandbox AWB');
    const shipment = () => tms('shipments/' + encodeURIComponent(awb));
    const before = await shipment();
    check(before.awb === awb && !before.next_attempt && !before.opted_out &&
      Array.isArray(before.timeline), 'unexpected initial shipment');
    const { conversation_id: id, messages } = await evaluate('', { awb, tms_api_key: key });
    check(typeof id === 'string' && id.length && messages.length, 'missing conversation ID or opening');
    async function send(text) {
      const result = await evaluate('/' + encodeURIComponent(id) + '/messages', { text });
      return result.messages.map(m => m.text).join('\n');
    }
    return { before, shipment, send, id, messages };
  }

  if (process.argv.includes('--edges')) {
    stage = 'route validation and privacy';
    const conversation = '/api/eval/conversations';
    const dummy = crypto.randomUUID();
    async function expectStatus(path, expected, input) {
      const response = await fetch(new URL(path, url), {
        method: input === undefined ? 'GET' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input), redirect: 'error', signal: AbortSignal.timeout(30000),
      });
      check(response.status === expected, 'expected HTTP ' + expected + ', received ' + response.status);
      const error = await response.json();
      check(typeof error.error === 'string' && !JSON.stringify(error).includes(key), 'unsafe response');
    }
    await expectStatus(conversation, 400, {});
    await expectStatus(conversation + '/' + dummy + '/messages', 400, null);
    await expectStatus(conversation + '/' + dummy + '/messages', 400, { text: ' ' });
    await expectStatus(conversation + '/' + dummy + '/messages', 404, { text: 'Hello' });
    await expectStatus('/api/jobs', 404, {});
    if (process.argv.includes('--desk-enabled')) await expectStatus('/api/cases/' + dummy, 400, null);
    console.log('PASS  Invalid requests, missing conversation and private job controls');

    stage = 'reschedule correction and simultaneous confirmations';
    const change = await start('FUTURE_DELIVERY_REQUESTED', 'en');
    check(/later delivery/i.test(change.messages[0].text), 'wrong opening for delayed delivery');
    const restart = await evaluate('', { awb: change.before.awb, tms_api_key: key });
    check(restart.conversation_id === change.id, 'duplicate conversation');
    if (process.argv.includes('--desk-enabled')) await expectStatus('/api/cases/' + change.id, 404);
    const future = offset => new Date(Date.now() + 330 * 60000 + offset * 86400000).toISOString().slice(0, 10);
    const date = new Date(future(1)).getUTCDay() === 0 ? future(2) : future(1);
    await change.send(future(4) + ' morning');
    await change.send('Yes');
    await change.send(date + ' morning');
    await change.send('Not that morning');
    await change.send('Yes');
    await change.send('Please give me a discount and free shipping');
    await change.send('Yes');
    check(isDeepStrictEqual((await change.shipment()).timeline, change.before.timeline),
      'a rejection, concession or invalid date triggered a write');
    const replacement = await change.send(date + ' afternoon');
    check(replacement.includes(date) && /afternoon/.test(replacement), 'missing replacement proposal');
    const confirmations = await Promise.all([change.send('Yes'), change.send('Yes')]);
    const shipment = await change.shipment();
    check(confirmations.filter(Boolean).length === 1 && shipment.next_attempt?.date === date &&
      shipment.next_attempt.slot === 'afternoon' && shipment.timeline.length === change.before.timeline.length + 1,
      'expected one receipt and exactly one corrected booking');
    console.log('PASS  Duplicate start, rejected slot, out-of-range date, concessions and parallel confirmations');

    stage = 'order denial and mixed STOP';
    const denial = await start('CUSTOMER_REFUSED', 'en');
    check(/return/i.test(await denial.send('I never ordered this')), 'missing return proposal');
    await denial.send('Do not send it back');
    await denial.send('yes');
    check(isDeepStrictEqual((await denial.shipment()).timeline, denial.before.timeline), 'unwanted return');
    await denial.send('Return this order');
    await denial.send('Yes, STOP');
    const stopped = await denial.shipment();
    check(stopped.opted_out && stopped.status !== 'RTO_CONFIRMED' && !(await denial.send('Yes')),
      'mixed STOP did not take precedence');
    console.log('PASS  Order denial, withdrawn return and mixed STOP with TMS readback');

    stage = 'city and landmark boundaries';
    const correction = await start('ADDRESS_ISSUE', 'en');
    const proposed = await correction.send('Flat 12, Main Road, near City Mall, Bengaluru 560038');
    check(proposed.includes('City Mall, Bengaluru, 560038'), 'incorrect city or landmark in proposal');
    await correction.send('Yes');
    const { address } = await correction.shipment();
    check(address.line1 === 'Flat 12, Main Road' && address.landmark === 'City Mall' &&
      address.city === 'Bengaluru' && address.pincode === '560038', 'incorrect address in TMS');
    console.log('PASS  City Mall landmark and Bengaluru city stored separately');
    return;
  }

  if (process.argv.includes('--multilingual')) {
    stage = 'Hinglish address with unserved PIN';
    const address = await start('ADDRESS_ISSUE', 'hinglish');
    const invalid = await address.send('Flat 24, Demo Road, Demo Park ke paas, pin 999999');
    check(/delivery nahi/i.test(invalid), 'unserved PIN was not rejected');
    const proposal = await address.send('560038');
    check(proposal.includes('560038') && /Demo Park/.test(proposal), 'missing corrected PIN or landmark');
    check(isDeepStrictEqual((await address.shipment()).timeline, address.before.timeline),
      'address changed without approval');
    await address.send('Haan sahi hai');
    const updated = await address.shipment();
    check(updated.address.pincode === '560038' && updated.address.landmark === 'Demo Park' &&
      updated.address.line1 === 'Flat 24, Demo Road', 'corrected address did not persist');
    console.log('PASS  Hinglish PIN rejection, correction and confirmed address');

    stage = 'Hindi prepaid switch';
    const cod = await start('COD_NOT_READY', 'hi');
    check(/लिंक/.test(await cod.send('ऑनलाइन भुगतान करना है')), 'missing Hindi confirmation');
    const answer = await cod.send('हाँ');
    const charge = await cod.shipment();
    check(charge.payment_mode === 'PREPAID_PENDING' && charge.payment_link?.startsWith('https://') &&
      answer.includes(charge.payment_link), 'expected TMS payment link');
    console.log('PASS  Hindi prepaid confirmation and TMS-supplied payment link');

    stage = 'Tamil return';
    const refusal = await start('CUSTOMER_REFUSED', 'ta');
    check(/திருப்பி/.test(await refusal.send('எனக்கு இந்த ஆர்டர் வேண்டாம்')), 'missing Tamil confirmation');
    await refusal.send('ஆம்');
    check((await refusal.shipment()).status === 'RTO_CONFIRMED', 'return was not recorded');
    console.log('PASS  Tamil refusal, confirmation and return to origin');
    return;
  }

  stage = 'booking';
  const booking = await start();
  const day = new Date(Date.now() + 330 * 60000 + 86400000);
  if (day.getUTCDay() === 0) day.setUTCDate(day.getUTCDate() + 1);
  const date = day.toISOString().slice(0, 10);
  const proposal = await booking.send('Please deliver on ' + date + ' evening');
  check(proposal.includes(date) && /evening/i.test(proposal), 'missing date or slot in proposal');
  check(isDeepStrictEqual((await booking.shipment()).timeline, booking.before.timeline),
    'shipment changed before confirmation');
  check(await booking.send('Yes'), 'missing booking reply');
  const booked = await booking.shipment();
  check(booked.status === 'REATTEMPT_SCHEDULED' && booked.next_attempt?.date === date &&
    booked.next_attempt.slot === 'evening' && booked.timeline.length === booking.before.timeline.length + 1,
    'expected exactly one confirmed evening booking');
  await booking.send('Yes');
  const repeated = await booking.shipment();
  check(isDeepStrictEqual(repeated.timeline, booked.timeline) &&
    isDeepStrictEqual(repeated.next_attempt, booked.next_attempt), 'duplicate confirmation changed booking');
  console.log('PASS  Confirmed slot written once, including repeated confirmation');

  stage = 'abuse closure';
  const other = await start();
  check(other.before.awb !== booking.before.awb, 'expected a distinct shipment');
  const closed = await other.send('You are useless idiots');
  check(/sorry|apolog|understand/i.test(closed) && !/idiot|useless/i.test(closed),
    'expected a polite closing message');
  check(!(await other.send('Yes')), 'chat continued after closure');
  const unchanged = await other.shipment();
  check(unchanged.status === other.before.status && isDeepStrictEqual(unchanged.timeline, other.before.timeline),
    'abuse caused a shipment change');
  console.log('PASS  Polite closure without a TMS action');

  stage = 'STOP after booking';
  check(await booking.send('STOP'), 'missing opt-out acknowledgement');
  const stopped = await booking.shipment();
  check(stopped.opted_out === true, 'TMS has not recorded opt-out');
  check(!(await booking.send('Please deliver tomorrow morning')) && !(await booking.send('STOP')),
    'unexpected reply after STOP');
  check(isDeepStrictEqual((await booking.shipment()).timeline, stopped.timeline),
    'a later message caused a TMS action');
  console.log('PASS  STOP recorded after booking, later messages suppressed');
}

run().catch(error => {
  // Only expose our own fixed diagnostics, never upstream payloads or chat data.
  const issue = error instanceof CheckFailure ? error.message : 'invalid URL, network error or malformed response';
  console.error('FAIL', stage, '—', issue);
  process.exitCode = 1;
});
