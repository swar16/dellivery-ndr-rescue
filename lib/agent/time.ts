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
  return date >= iso(start) && date <= iso(start + 3) && new Date(date + 'T00:00:00Z').getUTCDay() !== 0;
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

export function requestedDay(text: string) {
  const date = text.match(/\b\d{4}-\d{2}-\d{2}\b/);
  if (date) return date[0];
  const day = today();
  const offset = text.match(/\b(?:in|after) (\d+) days?\b/);
  if (offset) return iso(day + Math.min(Number(offset[1]), 365));
  if (/\b(day after (?:tomorrow|tmrw)|parso+n?|parson)\b|परसों?|மறுநாள்/.test(text)) return iso(day + 2);
  if (/\b(tomorrow|tmrw|tmr|tomoro+w?|kal|kall)\b|कल|நாளை/.test(text)) return iso(day + 1);
  if (/\b(today|tonight|aaj|aj)\b|आज|இன்று/.test(text)) return iso(day);
  const target = weekdays.findIndex((pattern) => pattern.test(text));
  if (target !== -1) return iso(day + ((target + 7 - new Date(day * dayMs).getUTCDay()) % 7));
}

export function requestedSlots(text: string): Slot[] {
  const slots: Slot[] = [];
  if (/\b(morning|subah|subha|savera|savere)\b|सुबह|सवेरे|காலை/.test(text)) slots.push('morning');
  if (/\b(afternoon|noon|dopahar|dophar|dopehar|dupehar)\b|दोपहर|மதியம்|பிற்பகல்/.test(text)) slots.push('afternoon');
  if (/\b(evening|eve|shaam|sham|tonight)\b|शाम|மாலை/.test(text)) slots.push('evening');
  return slots;
}
