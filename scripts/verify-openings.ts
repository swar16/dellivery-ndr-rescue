// Offline check for the client-provided ndr_events.jsonl. Do not print row data.
import { readFileSync } from 'node:fs';
import { opening, reminder, respond } from '../lib/agent';
import { say } from '../lib/agent/copy';
import { firstContact } from '../lib/agent/policy';
import type { Ndr } from '../lib/types';

const reasons = {
  CUSTOMER_NOT_REACHABLE: 'missed',
  FUTURE_DELIVERY_REQUESTED: 'later',
  ADDRESS_ISSUE: 'address',
  COD_NOT_READY: 'cod',
  CUSTOMER_REFUSED: 'refused',
} as const;

async function check(path: string) {
  delete process.env.OPENROUTER_API_KEY;
  const rows = readFileSync(path, 'utf8').trim().split(/\r?\n/);
  const ids = new Set<string>();
  const counts = new Map<string, number>();
  let missing = 0;
  for (const [i, line] of rows.entries()) {
    try {
      const ndr: Ndr = JSON.parse(line);
      const { lang, handoff } = firstContact(ndr);
      const reason = reasons[ndr.reason_code as keyof typeof reasons];
      if (!reason || !ndr.ndr_id || ids.has(ndr.ndr_id)) throw new Error();
      ids.add(ndr.ndr_id);
      counts.set(reason, (counts.get(reason) ?? 0) + 1);
      const preferred = ndr.customer.preferred_language;
      if (!preferred) missing++;
      if (!handoff && lang !== (preferred ?? 'en')) throw new Error();
      const intro = opening(ndr);
      const followUp = reminder(lang);
      if (
        !intro.includes(ndr.brand) ||
        !intro.includes(say(lang, handoff ? 'handoff' : reason)) ||
        !followUp.trim() ||
        /undefined|null/.test(intro)
      )
        throw new Error();
      for (const value of [ndr.awb, ndr.customer.phone, ndr.address.line1, ndr.address.pincode]) {
        if (value && (intro.includes(value) || followUp.includes(value))) throw new Error();
      }
      const reply = await respond(ndr, { lang }, 'STOP', async () => {
        throw new Error();
      });
      if (reply.action?.kind !== 'opt-out') throw new Error();
    } catch {
      console.error('FAIL  Opening, reminder or opt-out on row', i + 1);
      process.exitCode = 1;
      return;
    }
  }
  console.log('PASS  Unique NDRs, reason and language, privacy, reminder copy and STOP', ids.size);
  console.log('No language preference', missing, 'by reason', Object.fromEntries(counts));
}

check(process.argv[2]).catch(() => {
  console.error('Usage: npx tsx scripts/verify-openings.ts /path/to/ndr_events.jsonl');
  process.exitCode = 1;
});
