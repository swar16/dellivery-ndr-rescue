import type { Action, Language, Ndr } from './types';
import { readAddress, pinValid, type Address } from './agent/address';
import { say } from './agent/copy';
import { policy } from './agent/policy';
import { financialOffer, isAffirmative, isStop, language, suggestTopic } from './agent/intents';
import { localIntent } from './agent/local-intent';
import { allowedDate, outsideWindow, requestedDays, requestedSlots, type Slot } from './agent/time';

export { opening, pending, receipt, reminder } from './agent/copy';
export { isStop } from './agent/intents';

export type AgentState = {
  lang: Language;
  date?: string;
  slot?: Slot;
  address?: Address;
  proposal?: Action;
};

export type AgentTurn = {
  state: AgentState;
  replies: string[];
  action?: Action;
  close?: 'abuse' | 'handoff';
};

function normalize(text: string) {
  return text
    .trim()
    .replace(/[’‘]/g, "'")
    .replace(/[०-९௦-௯]/g, (c) => String(c.charCodeAt(0) - (c >= '௦' ? 0xbe6 : 0x966)));
}

const abuse =
  /\b(idiots?|useless|morons?|go to hell|stupid|fuck\w*|assholes?|bastards?|madarchod|chutiya|pagal|bekaar|bakwaas|harami)\b|बेकार|गधे|बेवकूफ|बकवास|பயனற்ற|முட்டாள்|மடையன்/;
const human =
  /\b(human|agent|manager|operator|customer (?:service|care)|(?:talk|speak) (?:to|with) (?:someone|a person|support|a representative)|support team|call me (?:back|instead))\b|इंसान|अधिकारी|प्रतिनिधि|மனித|அதிகாரி|உதவி குழு/;
const refused =
  /\b(cancel\w*|return(?: it| this| my| the)?|send (?:it |this |the parcel )?back|refuse|reject|never (?:placed|ordered)|(?:didn'?t|did not|haven't|have not) (?:place|order)|(?:don'?t|do not|no longer) (?:want|need|accept)|not (?:mine|my order|ordered)|wapas|vaapas|nahi chahiye|nhi chahiye|nahin chahiye|(?:order|mangaya).{0,10}(?:nahi|nhi))\b|नहीं चाहिए|नहीं किया|वापस|रद्द|मैंने नहीं मंगाया|வேண்டாம்|ரத்து|செய்யவில்லை|திருப்பி அனுப்பு/;
const prepaid =
  /\b(online|upi|payment link|pay now|prepaid|prepay|pay digitally|pay by card)\b|ऑनलाइन|यूपीआई|प्रीपेड|पेमेंट लिंक|ஆன்லை|யுபிஐ|இணைப்பு/;
const address =
  /\b(address|landmark|pin\s*code|flat|house|apartment|building|near|gali|pata|pin|ke paas)\b|पता|पिनकोड|मकान|के पास|முகவரி|பின்கோடு|அருகில்/;
const reschedule =
  /\b(reschedule|redeliver|re[- ]?attempt|try again|come again|deliver again|another day|later|deliver it|still want|dobara|chahiye|want it)\b|फिर से|दोबारा|चाहिए|மீண்டும்|வேண்டும்/;
const negate =
  /\b(do not|don'?t|no|never|not) (?:want (?:to )?)?(?:a |the )?(?:return|cancel|prepaid|online|upi|send (?:it |this |the parcel )?back)|(?:return|cancel|online|upi|prepaid|wapas) (?:nahi|mat|nhi)|रद्द मत|वापस मत|ஆன்லைன் வேண்டாம்/;
// Cancelling a change is different from refusing the parcel.
const declineChange =
  /\b(?:cancel|don'?t|do not|not|no longer)(?: want| need)?(?: to)?(?: a| the| my| this)? (?:change|update|address|slot|reschedul\w*|re-?attempt|link|pin(?:code)?|flat|\d{5,})\b/;
const declineProposal =
  /^(?:no[,\s]+)?(?:i (?:do not|don'?t) want it|(?:nahi|nhi|nahin) chahiye|नहीं चाहिए|வேண்டாம்)[.,!।\s]*(?:no|thanks|thank you|நன்றி)?[.!।\s]*$/;

// Declining a payment option does not mean declining the parcel.
const declinePayment =
  /\b(?:do not|don'?t|never|can'?t|cannot|won'?t|no|not) (?:want |need |want to |send |send me )?(?:a |the )?(?:pay |switch |use |go )?(?:by |to |with )?(?:upi|online|prepaid|card|payment link)\b|\b(?:prefer cash|cash only|(?:want to|will|i'll) pay (?:in )?cash|cash instead|cod instead)\b|(?:upi|online|card|prepaid|link).{0,15}\b(?:nahi|mat|nhi)\b|(?:यूपीआई|ऑनलाइन|लिंक).{0,12}(?:नहीं|मत)|(?:ஆன்லைன்|இணைப்பு).{0,12}வேண்டாம்/;
const paidAlready =
  /\b(?:already paid|paid already|i(?:'ve| have)? paid|payment (?:is )?(?:done|complete|deducted)|paise (?:de diye|kat gaye)|(?:pay|payment|upi) (?:already )?kar (?:diya|chuka))\b|भुगतान कर (?:दिया|चुका)|पैसे (?:कट|दे दि(?:ए|ये))|செலுத்திவிட்டேன்|ஏற்கனவே பணம்/;
const unavailable =
  /\b(?:not available|unavailable|not free|not home|out of town|(?:won't|can't|cannot) be (?:home|in|there|available)|won't work|doesn't work|isn't possible|not possible|can't make it|(?:nahi|nhi) (?:rahunga|rahungi|hoon|aa sakta|ho paayega))\b|नहीं (?:रह|हो|हूँ|हूं|आ|मिल|ले|मुमकिन)|उपलब्ध नहीं|முடியாது|இருக்க மாட்டேன்|இல்லை|வராதீர்கள்/;
const wantsToKeep =
  /\b(?:deliver|redeliver|reschedule|try again|keep the order|i (?:still )?want (?:it|the order)|dobara bhej)\b|फिर से भेज|दोबारा भेज|மீண்டும் அனுப்பு/;

// Match the whole response and the outstanding proposal. A new instruction
// (“yes, but another day”) always goes through selection and confirmation again.
const confirmations: Partial<Record<Action['kind'], RegExp>> = {
  rto: /^(?:(?:cancel|return)(?: it| this| the parcel| the order)?|send it back|wapas bhej do|cancel karo|वापस भेज दें|रद्द कीजिए|திருப்பி அனுப்புங்கள்)$/,
  reattempt: /^(?:reschedule|book it|schedule it|deliver it|try again|bhej do|भेज दीजिए|அனுப்புங்கள்)$/,
  'payment-mode':
    /^(?:send (?:me )?(?:a |the )?(?:payment |upi )?link|switch to prepaid|link bhej do|लिंक भेजें|இணைப்பை அனுப்பவும்)$/,
  address: /^(?:(?:update|change|confirm) (?:it|(?:my |the )?address)|पता बदल दें|முகவரியை மாற்றவும்)$/,
};

function confirms(text: string, proposal?: Action) {
  if (isAffirmative(text)) return true;
  const explicit = text.match(/^(?:yes|ok|okay|haan|हाँ|हां|ஆம்)[,\s]+(?:please )?(.+?)(?: please)?[.!।]*$/);
  if (!explicit || !proposal) return false;
  return explicit[1] === 'i confirm' || confirmations[proposal.kind]?.test(explicit[1]) === true;
}

export async function respond(
  ndr: Ndr,
  current: AgentState,
  input: string,
  serviceable: (pin: string) => Promise<boolean>,
): Promise<AgentTurn> {
  const rules = policy(ndr.brand);
  const lang = language(normalize(input), current.lang);
  const handoff = (fallback: Language): AgentTurn => ({
    state: { lang: fallback },
    replies: [say(fallback, 'handoff')],
    close: 'handoff',
  });
  if (!rules.languages.includes(lang) && !isStop(input)) return handoff(rules.languages[0]);
  const result = await decide(ndr, current, input, serviceable);
  // Gate proposals and confirmed actions. Opt-out cannot be disabled by a brand.
  const kind = (result.action ?? result.state.proposal)?.kind;
  return kind && kind !== 'opt-out' && !rules.actions.includes(kind) ? handoff(lang) : result;
}

async function decide(
  ndr: Ndr,
  current: AgentState,
  input: string,
  serviceable: (pin: string) => Promise<boolean>,
): Promise<AgentTurn> {
  const raw = normalize(input);
  const text = raw.toLowerCase();
  const lang = language(text, current.lang);
  const t = (key: Parameters<typeof say>[1]) => say(lang, key);
  const reply = (message: string, draft: Omit<AgentState, 'lang'> = {}): AgentTurn => ({
    state: { ...draft, lang },
    replies: [message],
  });
  const propose = (question: string, proposal: Action, draft: Omit<AgentState, 'lang'> = {}) =>
    reply(question + '\n' + t('confirm'), { ...draft, proposal });
  const execute = (action: Action): AgentTurn => ({ state: { lang }, replies: [], action });

  // These overrides apply even while waiting for confirmation.
  if (isStop(text)) return execute({ kind: 'opt-out', body: {} });
  if (abuse.test(text)) return { ...reply(t('abuse')), close: 'abuse' };
  if (human.test(text)) return { ...reply(t('handoff')), close: 'handoff' };
  if (financialOffer(text)) return reply(t('noPromise'));
  if (paidAlready.test(text)) return { ...reply(t('handoff')), close: 'handoff' };
  if (
    declinePayment.test(text) ||
    declineChange.test(text) ||
    (current.proposal && declineProposal.test(text)) ||
    negate.test(text) ||
    /^(no|nope|nah|nahi|nhi|नहीं|नही|இல்லை)[.!। ]*$/.test(text)
  )
    return reply(t('clarify'));

  if (confirms(text, current.proposal)) {
    const proposed = current.proposal;
    if (proposed) {
      // A relative request can expire across midnight. Never silently change the date.
      if (proposed.kind === 'reattempt' && !allowedDate(proposed.body.date)) return reply(t('invalidDay'));
      if (proposed.kind === 'payment-mode' && ndr.payment_mode.toUpperCase() !== 'COD')
        return reply(t('clarify'));
      return execute(proposed);
    }
    if (ndr.reason_code === 'CUSTOMER_REFUSED') return reply(t('slot'));
    if (current.address) return reply(t('address'), current);
    return reply(t('clarify'));
  }

  const dates = requestedDays(text);
  const date = dates[0];
  const slots = requestedSlots(text);
  if (outsideWindow(text)) return reply(t('invalidDay'), { slot: slots.length === 1 ? slots[0] : undefined });
  // Separate past context (“I was unavailable”) from a refusal of a future slot.
  const request = text.replace(/\b(?:was|were) (?:not available|unavailable|not home|out of town)\b/g, '');
  // Don't reuse a previous slot when the customer is rejecting a weekday,
  // an explicit date or one of the other supported delivery times.
  const rejectedTime = request.match(/\b(?:not|don'?t|no|never)\s+([^,.!;।]+)/)?.[1];
  if (
    (date || slots.length) &&
    (unavailable.test(request) ||
      (rejectedTime && (requestedDays(rejectedTime).length || requestedSlots(rejectedTime).length)))
  )
    return reply(t('slot'));
  if (dates.length > 1) return reply(t('selectDay'), { slot: slots.length === 1 ? slots[0] : undefined });
  if (slots.length > 1) return reply(t('selectTime'), { date: date ?? current.date });
  const slot = slots[0];
  if (
    (date || slot) &&
    /\b(?:nahi|nhi|mat)\s+(?:kal|aaj|subah|shaam|dopahar)|\b(?:kal|aaj|subah|shaam|dopahar)\s+(?:nahi|mat)\b|(?:कल|आज|शाम|सुबह|दोपहर)\s*(?:नहीं|मत)|(?:நாளை|இன்று|காலை|மாலை|மதியம்)\s*வேண்டாம்/.test(
      text,
    )
  )
    return reply(t('slot'));
  if (/\b(?:cricket|weather|score|match|football|joke|news|movie|recommend)\b|मैच|मौसम|மேட்ச்/.test(text))
    return reply(t('clarify'));
  const houseNumber = ndr.reason_code === 'ADDRESS_ISSUE' && /\d/.test(text) && !date;
  const hasAddress =
    houseNumber ||
    address.test(text.replace(/\b(?:by|at|to) my house\b/g, '')) ||
    /(?:^|\D)\d{5,6}(?!\d)/.test(text);
  const wantsReturn = refused.test(text);
  const wantsPayment = prepaid.test(text);
  const wantsDelivery = reschedule.test(text);
  if (wantsReturn && (date || slot || wantsPayment || wantsToKeep.test(text))) return reply(t('clarify'));
  if (wantsPayment && (date || slot) && /\b(?:or|either)\b|या |அல்லது/.test(text)) return reply(t('clarify'));
  const hasTopic = date || slot || hasAddress || wantsReturn || wantsPayment || wantsDelivery;
  // Recognize topic changes while collecting an address, keeping the draft local.
  const topic = hasTopic ? undefined : current.address ? localIntent(text) : await suggestTopic(text);
  if (topic === 'human') return { ...reply(t('handoff')), close: 'handoff' };
  if (wantsReturn || topic === 'return') {
    return propose(t('confirmReturn'), {
      kind: 'rto',
      body: { reason: 'Customer confirmed return to sender' },
    });
  }
  if (wantsPayment || topic === 'prepaid') {
    if (ndr.payment_mode.toUpperCase() !== 'COD') return reply(t('clarify'));
    return propose(t('confirmPay'), { kind: 'payment-mode', body: { mode: 'prepaid' } });
  }

  if (hasAddress || topic === 'address' || (current.address && !date && !slot && !wantsDelivery && !topic)) {
    const draft = readAddress(raw, current.address ?? { city: ndr.address.city });
    if (draft.pincode && !pinValid(draft.pincode)) {
      delete draft.pincode;
      return reply(t('pincode'), { address: draft });
    }
    const { line1, landmark, city, pincode } = draft;
    if (!line1) return reply(t('line1'), { address: draft });
    if (!landmark) return reply(t('landmark'), { address: draft });
    if (!city) return reply(t('city'), { address: draft });
    if (!pincode) return reply(t('pincode'), { address: draft });
    // An objection or an unrelated response is not a fresh correction.
    // Invalidate the old proposal without repeating the same TMS lookup.
    const previous = current.address;
    if (
      previous &&
      previous.line1 === line1 &&
      previous.landmark === landmark &&
      previous.city === city &&
      previous.pincode === pincode
    )
      return reply(t('address'), { address: draft });
    if (!(await serviceable(pincode))) {
      delete draft.pincode;
      return reply(t('unserved'), { address: draft });
    }
    const body = { line1, landmark, city, pincode };
    return propose(
      t('confirmAddress') + '\n' + [line1, landmark, city, pincode].join(', '),
      { kind: 'address', body },
      { address: draft },
    );
  }

  if (date || slot || wantsDelivery || topic === 'reschedule') {
    const day = date ?? current.date;
    const time = slot ?? current.slot;
    if (!day && !time) return reply(t('slot'));
    if (!day) return reply(t('selectDay'), { slot: time });
    if (!allowedDate(day)) return reply(t('invalidDay'), { slot: time });
    if (!time) return reply(t('selectTime'), { date: day });
    return propose(
      t('reschedule') + ' ' + day + ', ' + t(time) + '?',
      { kind: 'reattempt', body: { date: day, slot: time, note: 'Confirmed by customer in chat' } },
      { date: day, slot: time },
    );
  }
  return reply(t('clarify'));
}
