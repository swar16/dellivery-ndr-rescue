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
  text = trim(text)
    .replace(
      /^(?:no[,\s]+)?(?:please )?(?:change (?:it )?to )?(?=(?:(?:my |the )?address|flat|house)\b)/i,
      '',
    )
    .replace(prefix, '');
  // A four-digit flat number is not a PIN. Multiple candidate PINs need
  // clarification, or the first one could be saved as part of the street.
  const candidates = text.match(/\d{5,}/g) ?? [];
  if (candidates.length > 1) {
    delete draft.pincode;
    return draft;
  }
  const pin = candidates[0];
  if (pin) {
    draft.pincode = pin;
    const start = text.lastIndexOf(pin);
    text = trim(text.slice(0, start).replace(pinLabel, '') + ' ' + text.slice(start + pin.length));
  } else if (pinLabel.test(text) || /^\d+$/.test(text)) {
    delete draft.pincode;
    text = trim(text.split(pinLabel)[0]);
  }
  // "Near City Mall" is a landmark, not a city field. Only accept a field
  // label at a component boundary, or a city after a marked landmark.
  const city = text.match(/(?:^|[,;]\s*)(?:city|शहर|நகரம்)(?:\s*[:=-]\s*|\s+)([^,;]+)/i);
  if (city) {
    draft.city = trim(city[1]);
    text = trim(text.replace(city[0], ''));
  } else if (!draft.city && draft.line1 && draft.landmark && !pin && isPlaceName(text)) {
    draft.city = text;
    return draft;
  }
  // A correction consisting only of a PIN or city should not overwrite a landmark.
  if ((pin || city) && !/\d/.test(text) && !landmarkLabel.test(text) && !landmarkSuffix.test(text))
    return draft;

  const label = landmarkLabel.exec(text);
  if (label) {
    const value = trim(text.slice(label.index + label[0].length));
    const parts = value.split(/[,;]\s*/);
    if (!city && pin && parts.length === 2 && isPlaceName(parts[1])) {
      draft.landmark = trim(parts[0]);
      draft.city = trim(parts[1]);
    } else {
      draft.landmark = value;
    }
    text = trim(text.slice(0, label.index));
    const split = text.lastIndexOf(',');
    if (split >= 0 && trim(text.slice(split + 1)).toLowerCase() === draft.city?.toLowerCase())
      text = trim(text.slice(0, split));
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

function isPlaceName(value: string) {
  return /^[\p{L}\p{M}][\p{L}\p{M} .'-]{1,59}$/u.test(value) && !landmarkLabel.test(value);
}
