import overrides from '../../config/brands.json';
import { z } from 'zod';
import type { Language, Ndr } from '../types';

const schema = z.object({
  tone: z.enum(['friendly', 'formal', 'brief']).default('friendly'),
  languages: z.array(z.enum(['en', 'hi', 'hinglish', 'ta'])).min(1)
    .default(['en', 'hi', 'hinglish', 'ta']),
  actions: z.array(z.enum(['reattempt', 'address', 'rto', 'payment-mode']))
    .default(['reattempt', 'address', 'rto', 'payment-mode']),
}).strict();

const defaults = schema.parse({});
const brands = new Map(Object.entries(overrides).map(([brand, rule]) => [brand, schema.parse(rule)]));
export function policy(brand: string) {
  return brands.get(brand) ?? defaults;
}

export function firstContact(ndr: Ndr) {
  const { languages, actions, tone } = policy(ndr.brand);
  const preferred: Language = ndr.customer.preferred_language ?? languages[0];
  const lang = languages.includes(preferred) ? preferred : languages[0];
  // An opening must never advertise an action disabled by this brand.
  const eligible = ndr.reason_code === 'COD_NOT_READY'
    ? actions.includes('payment-mode') && actions.includes('reattempt')
    : ndr.reason_code === 'ADDRESS_ISSUE'
      ? actions.includes('address')
      : ndr.reason_code === 'CUSTOMER_REFUSED'
        ? actions.includes('rto') && actions.includes('reattempt')
        : actions.includes('reattempt');
  return { lang, tone, handoff: !eligible || lang !== preferred };
}
