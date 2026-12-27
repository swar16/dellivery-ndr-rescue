// Small nearest-neighbour classifier for delivery topics. Examples are hand-written
// and stay fixed: there is no training on customer messages or evaluation labels.
const examples = {
  human: [
    'speak with someone',
    'talk to real person',
    'connect to support',
    'team call back',
    'someone call me',
    'speak with representative',
    'talk to courier',
    'connect to person',
    'kisi se baat karni hai',
    'phone karo',
    'किसी से बात करनी है',
    'யாரிடமாவது பேச வேண்டும்',
  ],
  address: [
    'change location',
    'correct street name',
    'wrong location',
    'update delivery location',
    'wrong door number',
    'moved home',
    'new shipping details',
    'mistake in street number',
    'location badal do',
    'ghar ka number galat',
    'गली गलत है',
    'வீட்டு எண் தவறு',
  ],
  reschedule: [
    'different time',
    'change delivery date',
    'change time',
    'move the date',
    'another slot',
    'postpone delivery',
    'different day',
    'another time',
    'come back',
    'try once more',
    'samay badal do',
    'dusre din aana',
    'समय बदल दीजिए',
    'வேறு நாளில் வாருங்கள்',
  ],
  prepaid: [
    'pay with card',
    'use debit card',
    'credit card payment',
    'pay in advance',
    'transfer money',
    'digital payment',
    'pay electronically',
    'transfer amount',
    'card se bharu',
    'paise transfer karu',
    'कार्ड से भुगतान',
    'கார்டு மூலம் பணம்',
  ],
};

type Topic = keyof typeof examples;
const filler = new Set(
  'a an the it i you me my this can could please want like would by with to is for in on do hai se ka है से'.split(
    ' ',
  ),
);
function tokens(text: string) {
  const words =
    text
      .normalize('NFC')
      .toLowerCase()
      .match(/[\p{L}\p{M}]+/gu) ?? [];
  return [...new Set(words.filter((word) => !filler.has(word)))];
}

// Binary TF-IDF. Common terms like “change” carry less weight than specific terms.
// Keep unknown words in the query norm to lower the score for unrelated messages.
const topics = Object.keys(examples) as Topic[];
const corpus = topics.flatMap((topic) => examples[topic].map((phrase) => ({ topic, words: tokens(phrase) })));
const counts = new Map<string, number>();
for (const { words } of corpus) for (const word of words) counts.set(word, (counts.get(word) ?? 0) + 1);
function weight(word: string) {
  return (1 + Math.log(corpus.length / (counts.get(word) ?? 1))) ** 2;
}
function norm(words: string[]) {
  return Math.sqrt(words.reduce((sum, word) => sum + weight(word), 0));
}
const vectors = corpus.map((row) => ({ ...row, length: norm(row.words) }));

// Similarity is a hint for a follow-up question. No dates, fields, or consent are inferred.
export function localIntent(text: string): Topic | undefined {
  if (
    /\b(no|not|never|without|stop|cancel|return|don['’]?t|won['’]?t|can['’]?t|cannot|isn['’]?t|didn['’]?t|mat|nahi|nahin|nhi|wapas)\b|नहीं|मत |रद्द|வேண்டாம்|இல்லை|ரத்து/i.test(
      text,
    )
  )
    return;
  const words = tokens(text);
  if (words.length < 2) return;
  const size = norm(words);
  const scores = { human: 0, address: 0, reschedule: 0, prepaid: 0 };
  for (const row of vectors) {
    const common = row.words.filter((word) => words.includes(word));
    if (common.length < 2) continue;
    const similarity = common.reduce((sum, word) => sum + weight(word), 0) / (size * row.length);
    scores[row.topic] = Math.max(scores[row.topic], similarity);
  }
  const [first, second] = [...topics].sort((a, b) => scores[b] - scores[a]);
  if (scores[first] >= 0.65 && scores[first] - scores[second] >= 0.15) return first;
}
