import type { Language } from '../types';
import { localIntent } from './local-intent';

export function language(text: string, fallback: Language): Language {
  if (/[\u0B80-\u0BFF]/.test(text)) return 'ta';
  if (/[\u0900-\u097F]/.test(text)) return 'hi';
  if (
    /\b(hai|hain|ghar|paas|kal|aaj|chahiye|nahi|nahin|nhi|abhi|tha|thi|kya|band|karo|bhejo|kijiye|karna|kar|bhai|subah|shaam|dopahar|haan|sahi|theek|wapas|kab|parson?|kaun|batao|hoon|bhej|bekaar|kiya|lunga)\b/i.test(
      text,
    )
  )
    return 'hinglish';
  if (
    /\b(the|you|my|i|please|yes|cash|link|address|tomorrow|today|delivery|deliver|refund|want|wrong|morning|afternoon|evening|return|cancel|sorry|can|this|send|never|what|pay|discount)\b/i.test(
      text,
    )
  )
    return 'en';
  return fallback;
}

export function isStop(text: string) {
  const clean = text
    .normalize('NFKC')
    .replace(/[’‘]/g, "'")
    .replace(/[\u200b\ufeff]/g, '')
    .replace(/^[\s\p{P}\p{S}\uFE0F]+/u, '')
    .replace(/\s+/g, ' ')
    .trim();
  // A standalone command can follow a complaint or a greeting. Keep ordinary
  // directions such as "near the bus stop" and "stop by" out of this rule.
  if (/(?:^|[,!.;।]\s*)(?:(?:please|pls|plz) )?stop(?: please)?[\s\p{P}\p{S}\uFE0F]*$/iu.test(clean))
    return true;
  if (/(?:मत भेजो|मत भेजें|बंद करो)\s+(?:मैसेज|संदेश)/.test(clean)) return true;
  if (
    /\b(?:no more|(?:don'?t|do not|never) send(?: me| us)?(?: any| any more| more)?) (?:whatsapp |delivery |order )?(?:updates|alerts|messages|texts|calls|notifications)\b/i.test(
      clean,
    )
  )
    return true;
  if (
    /\bstop (?:all |my |these |the )?(?:order |delivery |shipping |whatsapp )?(?:updates|alerts|messages|notifications)\b/i.test(
      clean,
    )
  )
    return true;
  return /^(?:please\s+)?stop\b(?!\s+(?:by|at|near|wasting|the delivery|delivery|payment|the order)\b)|\b(?:stop (?:sending|texting|calling|messag(?:ing|es)|contacting|notifications|it|now|bhejna)|unsubscribe|opt[ -]?out|(?:don'?t|do not|never) (?:message|text|contact|call)|(?:msg|messages?|calls?|sms|bhejna) (?:mat (?:karo|bhej\w*)|bandh? (?:kar\w*|kij\w*)))\b|(?:मैसेज|संदेश).{0,15}(?:बंद|मत)|(?:செய்தி|மெசேஜ்).{0,20}(?:வேண்டாம்|நிறுத்த|அனுப்பாத)/i.test(
    clean,
  );
}

// Keep concessions out of operator messages as well as automated replies.
export function financialOffer(text: string) {
  const normalized = text.normalize('NFKC').replace(/\s+/g, ' ');
  return (
    /discount|refund|cashback|coupon|rebate|chhoot|paise (?:wapas|vapas)|पैसे वापस|छूट|मुफ़?्त|रिफ़?ंड|தள்ளுபடி|இலவச|பணம் திரும்ப/i.test(
      normalized,
    ) ||
    /free (?:of cost )?(?:delivery|shipping)|(?:deliver|delivery|shipping) (?:is |will be |for )?free/i.test(
      normalized,
    ) ||
    /(?:delivery|shipping) (?:charges?|fees?) (?:are |will be )?waived|waive (?:the |your )?(?:delivery|shipping) (?:charges?|fees?)/i.test(
      normalized,
    ) ||
    /\d+\s*(?:%|percent|rupees?)\s*(?:off|back)|(?:₹|rs\.?)\s*\d+\s*(?:off|back)/i.test(normalized)
  );
}

export function isAffirmative(text: string) {
  if (/[?？¿‽⁇⁈⁉]|\p{Extended_Pictographic}/u.test(text)) return false;
  const words = text
    .toLowerCase()
    .replace(/[\p{P}\p{S}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
  if (/^(?:(?:please|thanks|thank you|नमस्ते|நன்றி)(?: |$))+$/.test(words)) return false;
  // Only complete affirmative replies can authorize a previously summarized action.
  return /^(?:(?:yes|yeah|yep|y|ok|okay|confirm|confirmed|correct|sure|right|perfect|go ahead|do it|please|proceed|that (?:is|s) (?:right|correct)|that works|sounds good|thanks|thank you|haan|han|haa|ji|sahi hai|theek hai|thik hai|kar do|karo|हाँ|हां|जी|सही है|ठीक है|कर दो|कर दीजिए|ஆம்|ஆமாம்|சரி|சரிதான்|சரியாக உள்ளது|உறுதி|நன்றி)(?: |$))+$/.test(
    words,
  );
}

// Never include customer-provided free text, digits or NDR fields in a model prompt.
// Only these generic delivery words survive. The model suggests a topic, never a write.
const vocabulary = new Set(
  (
    'i we it this that to on for my the was is a an not never do dont no can could please want need ' +
    'available another change instead amend correct typo wrong move different new this other late day time ' +
    'send pay link digital online card upi electronically cash cod prepaid payment money ' +
    'cancel refuse reject take back accept keep parcel package order delivery return deliver again ' +
    'address location house home number missing street building apartment flat reschedule slot missed ' +
    'speak someone team support person courier contact help human call ' +
    'mujhe mera nahi nhi nahin hai tha thi ghar paise mangaya do bhejo le jao pata badal do wapas ' +
    'ऑर्डर नहीं बदलना पता फिर भेजें चाहिए वापस पैसे समय घर भुगतान ' +
    'முகவரி மாற்ற வேண்டும் திரும்ப அனுப்ப பணம் கட்ட நேரம் இல்லை உதவி'
  ).split(' '),
);

export function safeTokens(text: string) {
  return (text.toLowerCase().match(/\p{L}[\p{L}\p{M}]*/gu) ?? [])
    .filter((word) => vocabulary.has(word))
    .slice(0, 30);
}

const topics = ['return', 'prepaid', 'address', 'reschedule', 'human', 'unknown'] as const;
export async function suggestTopic(text: string) {
  const inferred = localIntent(text);
  if (inferred) return inferred;
  const key = process.env.OPENROUTER_API_KEY;
  const model = process.env.OPENROUTER_MODEL || 'openrouter/free';
  const words = safeTokens(text);
  if (!key || words.length < 2 || !(model === 'openrouter/free' || model.endsWith(':free'))) return;
  try {
    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        max_tokens: 20,
        temperature: 0,
        messages: [
          {
            role: 'system',
            content:
              'Infer the requested delivery change from filtered keywords. Return exactly one label: ' +
              topics.join(', ') +
              '. Choose unknown if unclear.',
          },
          { role: 'user', content: words.join(' ') },
        ],
      }),
      signal: AbortSignal.timeout(3500),
    });
    if (!response.ok) return;
    const data = await response.json();
    const label = data.choices?.[0]?.message?.content?.trim().toLowerCase();
    return topics.find((topic) => topic === label);
  } catch {
    // Transient errors and exhausted quota follow the same local clarification path.
    return;
  }
}
