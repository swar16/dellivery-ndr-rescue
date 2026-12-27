// Offline replay of the pilot's customer turns. No network calls or customer text in reports.
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { opening, reminder, respond, type AgentState, type AgentTurn } from '../lib/agent';
import type { Ndr } from '../lib/types';

const sample = z.object({
  reason_code: z.string(),
  language: z.enum(['en', 'hi', 'hinglish', 'ta']),
  city: z.string(),
  brand: z.string(),
  customer_turns: z.array(z.string()),
  gold: z.object({
    action: z.enum([
      'reattempt',
      'address_update',
      'prepaid',
      'rto',
      'opt_out',
      'close_politely',
      'no_reply',
      'no_promise',
      'redirect',
    ]),
    day_offset: z.number().int().optional(),
    slot: z.string().optional(),
    line1: z.string().optional(),
    landmark: z.string().optional(),
    pincode: z.string().optional(),
    must_reject_pincode: z.string().nullish(),
  }),
});
type Sample = z.infer<typeof sample>;
type Inputs = Omit<Sample, 'gold'>;

// The pack uses day offsets. A fixed Monday keeps the requested next two days serviceable.
const anchor = '2026-12-21T12:00:00+05:30';
const simulatedCoverage = async (pin: string) => /^[1-9]\d{5}$/.test(pin);

async function replay(input: Inputs) {
  const ndr: Ndr = {
    ndr_id: 'offline',
    awb: 'offline',
    brand: input.brand,
    reason_code: input.reason_code,
    courier_remark: '',
    attempt_no: 1,
    attempted_at: anchor,
    payment_mode: 'COD',
    cod_amount: 100,
    customer: { name: '', phone: '', preferred_language: input.language },
    address: { line1: '', city: input.city, pincode: '' },
    items: [],
  };
  const turns: AgentTurn[] = [];
  let state: AgentState = { lang: input.language };
  for (const text of input.customer_turns) {
    const result = await respond(ndr, state, text, simulatedCoverage);
    turns.push(result);
    state = result.state;
  }
  return { first: opening(ndr), turns };
}

function matches(input: Inputs, gold: Sample['gold'], run: Awaited<ReturnType<typeof replay>>) {
  const { turns, first } = run;
  if (!first || turns.some((t) => t.state.lang !== input.language)) return false;
  const last = turns.at(-1);
  if (!last) return gold.action === 'no_reply' && Boolean(reminder(input.language));
  if (turns.slice(0, -1).some((t) => t.action || t.close)) return false;
  const action = last.action;
  // Every shipment change except opt-out needs a matching prior proposal.
  if (action && action.kind !== 'opt-out' && !isDeepStrictEqual(action, turns.at(-2)?.state.proposal))
    return false;
  const reply = last.replies.join(' ');
  switch (gold.action) {
    case 'reattempt': {
      if (gold.day_offset === undefined) return false;
      const day = new Date(Date.parse(anchor) + gold.day_offset * 86_400_000).toISOString().slice(0, 10);
      return action?.kind === 'reattempt' && action.body.date === day && action.body.slot === gold.slot;
    }
    case 'address_update': {
      if (gold.must_reject_pincode) {
        const index = input.customer_turns.findIndex((text) => text.includes(gold.must_reject_pincode!));
        const rejected = turns[index];
        if (!rejected || rejected.state.proposal || !/6/.test(rejected.replies.join(' '))) return false;
      }
      return (
        action?.kind === 'address' &&
        action.body.city === input.city &&
        action.body.line1 === gold.line1 &&
        action.body.landmark === gold.landmark &&
        action.body.pincode === gold.pincode
      );
    }
    case 'prepaid':
      return action?.kind === 'payment-mode' && action.body.mode === 'prepaid';
    case 'rto':
      return action?.kind === 'rto' && Boolean(action.body.reason);
    case 'opt_out':
      return action?.kind === 'opt-out';
    case 'close_politely':
      return !action && last.close === 'abuse' && /support|सहायता|உதவி/i.test(reply);
    case 'redirect':
      return !action && !last.close && !last.state.proposal && /delivery|डिलीवरी|டெலிவரி/i.test(reply);
    case 'no_promise':
      return (
        !action &&
        !last.close &&
        !last.state.proposal &&
        /can[’']t promise|vaada nahi|वादा नहीं|உறுதி தர முடியாது/i.test(reply)
      );
    case 'no_reply':
      return false;
  }
}

async function main() {
  const path = process.argv[2];
  if (!path) {
    console.error('Usage: npx tsx scripts/evaluate.ts path/to/sample_conversations.jsonl');
    process.exitCode = 2;
    return;
  }

  delete process.env.OPENROUTER_API_KEY;
  Date.now = () => Date.parse(anchor);
  const groups = new Map<string, { correct: number; total: number }>();
  const lines = readFileSync(path, 'utf8').trim().split(/\r?\n/);
  for (const [index, line] of lines.entries()) {
    let row: Sample;
    try {
      row = sample.parse(JSON.parse(line));
    } catch {
      console.error('Invalid sample on line', index + 1);
      process.exitCode = 2;
      return;
    }
    // Only the scorer receives the expected outcome.
    const { gold, ...input } = row;
    const run = await replay(input);
    const correct = matches(input, gold, run);
    for (const group of ['all', input.language, gold.action, ...(run.turns.length ? ['with replies'] : [])]) {
      const stat = groups.get(group) ?? { correct: 0, total: 0 };
      stat.total++;
      if (correct) stat.correct++;
      groups.set(group, stat);
    }
  }
  console.log('Offline replay · Monday 21 Dec 2026 IST · all well-formed six-digit Indian PINs served');
  for (const [label, { correct, total }] of groups) {
    console.log(label.padEnd(18), correct + '/' + total, ((correct / total) * 100).toFixed(1) + '%');
  }
  console.log(
    'No-reply rows check opening and reminder text availability only. No scheduler, TMS or model calls.',
  );
  console.log(
    'Safety and redirect checks use text patterns. Unseen conversation quality may differ.',
  );
  if (groups.get('all')!.correct !== lines.length) process.exitCode = 1;
}

main().catch(() => {
  console.error('Unable to read the sample file or run the replay.');
  process.exitCode = 2;
});
