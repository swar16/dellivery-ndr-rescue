export type Language = 'en' | 'hi' | 'hinglish' | 'ta';
export type Ndr = {
  ndr_id: string;
  awb: string;
  brand: string;
  reason_code: string;
  courier_remark: string;
  attempt_no: number;
  attempted_at: string;
  payment_mode: string;
  cod_amount: number;
  customer: { name: string; phone: string; preferred_language: Language | null };
  address: { line1: string; city: string; pincode: string; landmark?: string };
  items: { sku: string; name: string; qty: number }[];
};
export type Action = {
  kind: 'reattempt' | 'address' | 'rto' | 'payment-mode' | 'opt-out';
  body: Record<string, string>;
};
