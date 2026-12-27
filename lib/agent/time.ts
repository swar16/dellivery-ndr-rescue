export type Slot = 'morning' | 'afternoon' | 'evening';

const dayMs = 86_400_000;
function today() {
  // Shift the instant into IST, then use UTC methods on that wall clock date.
  return Math.floor((Date.now() + 330 * 60_000) / dayMs);
}
function iso(day: number) {
  return new Date(day * dayMs).toISOString().slice(0, 10);
}

export function allowedDate(date: string) {
  const start = today();
  const parsed = new Date(date + 'T00:00:00Z');
  return (
    date >= iso(start) &&
    date <= iso(start + 3) &&
    Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === date &&
    parsed.getUTCDay() !== 0
  );
}

const weekdays = [
  /\bsun(?:day)?\b|रविवार|ஞாயிறு/,
  /\bmon(?:day)?\b|सोमवार|திங்கள்/,
  /\btue(?:sday)?\b|मंगलवार|செவ்வாய்/,
  /\bwed(?:nesday)?\b|बुधवार|புதன்/,
  /\bthu(?:rsday)?\b|गुरुवार|வியாழன்/,
  /\bfri(?:day)?\b|शुक्रवार|வெள்ளி/,
  /\bsat(?:urday)?\b|शनिवार|சனி/,
];

const dayCounts = [
  ['zero'],
  ['a', 'one', 'ek', 'एक', 'ஒரு'],
  ['two', 'do', 'दो', 'இரண்டு'],
  ['three', 'teen', 'तीन', 'மூன்று'],
  ['four', 'chaar', 'char', 'चार', 'நான்கு'],
  ['five', 'paanch', 'पाँच', 'ஐந்து'],
  ['six'],
  ['seven'],
  ['eight'],
  ['nine'],
  ['ten'],
];
const relativeDays =
  /\b(?:in|after) (\d+|[a-z]+) days?\b|(?:^|\s)(\d+|[\p{L}\p{M}]+) (?:days? (?:later|from now)|din baad|दिन बाद|நாட்கள்? கழித்து)/gu;

export function outsideWindow(text: string) {
  return /\b(?:next (?:week|month|year)|(?:in|after) (?:\d+|a|one|two|three) (?:weeks?|months?)|last (?:week|monday|tuesday|wednesday|thursday|friday|saturday|sunday))\b/.test(
    text,
  );
}

export function requestedDays(text: string) {
  // Collect all distinct dates. “Tomorrow (Tuesday)” can agree, while
  // “today or Tuesday” needs a choice before asking for confirmation.
  const dates = new Set(text.match(/\b\d{4}-\d{2}-\d{2}\b/g) ?? []);
  const day = today();
  for (const offset of text.matchAll(relativeDays)) {
    const n = offset[1] ?? offset[2];
    const days = /^\d+$/.test(n) ? Number(n) : dayCounts.findIndex((words) => words.includes(n));
    if (days >= 0) dates.add(iso(day + Math.min(days, 365)));
  }
  // Consume compound expressions before looking for “tomorrow” inside them.
  const twoDays = /\b(day after (?:tomorrow|tmrw)|parso+n?|parson)\b|परसों?|(?:நாளை\s*)?மறுநாள்/g;
  const rest = text.replace(twoDays, ' ');
  if (rest !== text) dates.add(iso(day + 2));
  if (/\b(tomorrow|tmrw|tmr|tomoro+w?|kal|kall)\b|कल|நாளை/.test(rest)) dates.add(iso(day + 1));
  if (/\b(today|tonight|aaj|aj)\b|आज|இன்று/.test(rest)) dates.add(iso(day));
  const weekday = new Date(day * dayMs).getUTCDay();
  weekdays.forEach((pattern, target) => {
    const match = pattern.exec(text);
    if (!match) return;
    const offset = (target + 7 - weekday) % 7;
    // If today is Monday, "next Monday" must never map to today.
    const next = /\bnext\s+$/.test(text.slice(0, match.index));
    dates.add(iso(day + (next && offset === 0 ? 7 : offset)));
  });
  if (!dates.size && /\byesterday\b/.test(text)) dates.add(iso(day - 1));
  return [...dates];
}

export function requestedSlots(text: string): Slot[] {
  const slots: Slot[] = [];
  if (/\b(morning|subah|subha|savera|savere)\b|सुबह|सवेरे|காலை/.test(text)) slots.push('morning');
  if (/\b(afternoon|noon|dopahar|dophar|dopehar|dupehar)\b|दोपहर|மதியம்|பிற்பகல்/.test(text))
    slots.push('afternoon');
  if (/\b(evening|eve|shaam|sham|tonight)\b|शाम|மாலை/.test(text)) slots.push('evening');
  return slots;
}
