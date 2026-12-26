export type Address = {
  line1?: string;
  landmark?: string;
  city?: string;
  pincode?: string;
};

const pinLabel =
  /(?:\b(?:pin\s*code|pin|zip|postal\s*code)\b|पिन(?:\s*कोड)?|பின்கோடு|அஞ்சல் குறியீடு)\s*(?:is\b)?\s*[:=-]?\s*/i;
const landmarkLabel =
  /(?:\b(?:near(?:by)?|opposite|beside|next to|landmark(?: is)?)\b|पास में|लैंडमार्क|அடையாளம்)\s*[:=-]?\s*/i;
const landmarkSuffix = /\s+(?:ke paas|ke pass|के पास|அருகில்)\s*$/i;
const prefix =
  /^(?:(?:my |the |full |new |correct |updated |delivery )*address(?: is| to)?|it(?:'s| is)|पता|முகவரி)\s*[:=-]?\s+/i;

function trim(value: string) {
  return value.replace(/^[\s,;:.।-]+|[\s,;:.।-]+$/g, '').trim();
}

export function pinValid(pin?: string): pin is string {
  return !!pin && /^[1-9]\d{5}$/.test(pin);
}

export function readAddress(input: string, previous: Address): Address {
  const draft = { ...previous };
  // Strip an introductory sentence, retaining punctuation within street names.
  let text = input
    .replace(/^.*?(?:[.।!]\s+)(?=[^.!।]*\d)/u, '')
    .replace(/^.*?\b(?:full address|new address|address is|correct address)\s*[:=-]\s*/i, '');
  text = trim(text).replace(prefix, '');
  const pin = text
    .match(/(?:^|[^0-9])(\d{4,6})(?!\d)/g)
    ?.at(-1)
    ?.replace(/\D/g, '');
  if (pin) {
    draft.pincode = pin;
    const start = text.lastIndexOf(pin);
    text = trim(text.slice(0, start).replace(pinLabel, '') + ' ' + text.slice(start + pin.length));
  } else if (pinLabel.test(text)) {
    delete draft.pincode;
    text = trim(text.split(pinLabel)[0]);
  }
  // A correction consisting only of a PIN should not overwrite earlier address fields.
  if (pin && !/\d/.test(text) && !landmarkLabel.test(text) && !landmarkSuffix.test(text)) return draft;

  const city = text.match(/(?:^|[,; ]+)(?:city|शहर|நகரம்)\s*[:=-]?\s+([^,;]+)/i);
  if (city) {
    draft.city = trim(city[1]);
    text = trim(text.replace(city[0], ''));
  }

  const label = landmarkLabel.exec(text);
  if (label) {
    draft.landmark = trim(text.slice(label.index + label[0].length));
    text = trim(text.slice(0, label.index));
  } else if (landmarkSuffix.test(text)) {
    const split = text.lastIndexOf(',');
    draft.landmark = trim(text.slice(split + 1).replace(landmarkSuffix, ''));
    text = split === -1 ? '' : trim(text.slice(0, split));
  } else if (draft.line1 && !draft.landmark && !/\d/.test(text)) {
    draft.landmark = text;
    text = '';
  }
  if (/\d/.test(text) && /\p{L}/u.test(text)) draft.line1 = trim(text.replace(prefix, ''));
  return draft;
}
