import type { Action, Language, Ndr } from './types';

const BASE = 'https://d2fx6o52qv8n2b.cloudfront.net/v1';
type Feed = { data: (Ndr & { status?: string })[]; next_page: number | null };
type Shipment = {
  awb: string;
  status: string;
  address: Ndr['address'];
  next_attempt: { date: string; slot: string } | null;
  payment_mode: string;
  payment_link?: string | null;
  opted_out: boolean;
  timeline: { at: string; event: string; detail: string }[];
};

export class TmsError extends Error {
  readonly status: number;
  readonly retryable: boolean;
  constructor(status: number) {
    // Never propagate upstream response bodies, request URLs or credentials.
    super(status ? 'TMS request failed (' + status + ')' : 'TMS connection failed');
    this.status = status;
    this.retryable = status === 0 || status === 408 || status === 429 || status >= 500;
  }
}

function retryDelay(header: string | null, attempt: number) {
  if (header) {
    const ms = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - Date.now();
    if (Number.isFinite(ms) && ms >= 0) return ms;
  }
  return 250 * 2 ** attempt + Math.floor(Math.random() * 150);
}

function applied(s: Shipment, { kind, body }: Action) {
  switch (kind) {
    case 'reattempt':
      return s.status === 'REATTEMPT_SCHEDULED' &&
        s.next_attempt?.date === body.date && s.next_attempt.slot === body.slot;
    case 'address':
      return (['line1', 'landmark', 'city', 'pincode'] as const).every(
        key => Boolean(body[key]) && s.address?.[key] === body[key],
      );
    case 'payment-mode':
      return s.payment_mode === 'PREPAID_PENDING' && s.payment_link?.startsWith('https://');
    case 'opt-out': return s.opted_out === true;
    case 'rto': return s.status === 'RTO_CONFIRMED';
  }
}

export class Tms {
  readonly #key: string;
  readonly #takeSlot: () => Promise<void>;

  constructor(key: string, takeSlot: () => Promise<void>) {
    this.#key = key;
    this.#takeSlot = takeSlot;
  }

  private async request<T>(path: string, write?: { id: string; body: Record<string, string> }): Promise<T> {
    const headers: Record<string, string> = { Authorization: 'Bearer ' + this.#key };
    if (write) {
      if (!write.id.trim()) throw new TmsError(400);
      headers['Content-Type'] = 'application/json';
      headers['Idempotency-Key'] = write.id;
    }
    const body = write && JSON.stringify(write.body);
    for (let attempt = 0; ; attempt++) {
      await this.#takeSlot(); // Each attempt, including retries, uses a slot.
      let retryAfter: string | null = null;
      try {
        const res = await fetch(BASE + path, {
          method: write ? 'POST' : 'GET', headers, body, cache: 'no-store',
          signal: AbortSignal.timeout(8_000), redirect: 'error',
        });
        if (res.ok) return await res.json() as T;
        retryAfter = res.headers.get('Retry-After');
        await res.body?.cancel();
        throw new TmsError(res.status);
      } catch (cause) {
        const error = cause instanceof TmsError ? cause : new TmsError(0);
        if (attempt >= 2 || !error.retryable) throw error;
        await new Promise(resolve => setTimeout(resolve, retryDelay(retryAfter, attempt)));
      }
    }
  }

  async page(page: number): Promise<{ items: Ndr[]; next: number | null }> {
    const feed = await this.request<Feed>(`/ndr?status=open&page=${page}&per_page=50`);
    return { items: feed.data.filter(item => item.status !== 'closed'), next: feed.next_page };
  }

  async getNdr(awb: string): Promise<Ndr> {
    const feed = await this.request<Feed>('/ndr?status=open&awb=' + encodeURIComponent(awb));
    const match = feed.data.find(row => row.awb === awb);
    if (!match) throw new TmsError(404);
    // The AWB lookup sometimes returns a closed NDR despite the status filter.
    if (match.status === 'closed') throw new TmsError(409);
    return match;
  }

  shipment(awb: string) {
    return this.request<Shipment>('/shipments/' + encodeURIComponent(awb));
  }

  async serviceable(pin: string): Promise<boolean> {
    if (!/^[1-9]\d{5}$/.test(pin)) return false;
    const result = await this.request<{ valid: boolean; serviceable: boolean }>('/pincodes/' + pin);
    return result.valid === true && result.serviceable === true;
  }

  async write(awb: string, action: Action, idempotencyKey: string): Promise<{ link?: string }> {
    const path = '/shipments/' + encodeURIComponent(awb) + '/' + action.kind;
    let result: Shipment;
    try {
      result = await this.request<Shipment>(path, { id: idempotencyKey, body: action.body });
    } catch (error) {
      if (!(error instanceof TmsError) || !error.retryable || error.status === 429) throw error;
      // A timeout can follow a successful write. Check the desired effect without
      // issuing a second business operation. Keep unresolved writes retryable.
      result = await this.shipment(awb).catch(() => { throw error; });
    }
    if (result?.awb !== awb || !applied(result, action)) throw new TmsError(502);
    return action.kind === 'payment-mode' ? { link: result.payment_link! } : {};
  }

  fresh(reason: string, lang: Language) {
    return this.request<Ndr>('/sandbox/ndr', {
      id: crypto.randomUUID(), body: { reason_code: reason, language: lang, customer_name: 'Demo' },
    });
  }
}
