import type { Action, Language } from "./types";

export const reasons: Record<string, string> = {
  CUSTOMER_NOT_REACHABLE: "Unreachable",
  ADDRESS_ISSUE: "Address issue",
  FUTURE_DELIVERY_REQUESTED: "Reschedule requested",
  CUSTOMER_REFUSED: "Refused delivery",
  COD_NOT_READY: "COD not ready",
};
export const languages: Record<Language, string> = {
  en: "English",
  hi: "Hindi",
  hinglish: "Hinglish",
  ta: "Tamil",
};
export const outcomes: Record<Action["kind"], string> = {
  reattempt: "Reattempt scheduled",
  address: "Address updated",
  "payment-mode": "Payment link sent",
  rto: "Return confirmed",
  "opt-out": "Opted out",
};
export const statuses = {
  waiting: "Awaiting reply",
  active: "In progress",
  human: "Needs attention",
  taken: "Taken over",
  pending: "Checking TMS",
  resolved: "Resolved",
  closed: "Closed",
  stopped: "Opted out",
};
export type Status = keyof typeof statuses;
export type Item = {
  at: string;
  type: "customer" | "agent" | "operator" | "event";
  text: string;
};
export type Summary = {
  id: string;
  name: string;
  awb: string;
  brand: string;
  reason: string;
  status: Status;
  city: string;
  lang: Language;
  updated: string;
  outcome?: Action["kind"];
};
export type Thread = Summary & {
  reviewRequired: boolean;
  amount: number;
  payment: string;
  attempted: string;
  attempt: number;
  remark: string;
  items: string[];
  history: Item[];
  phone: string;
  next?: string;
};
export type Dashboard = {
  revision: string;
  rows: Summary[];
  total: number;
  contacted: number;
  resolved: number;
  rescued: number;
  median: number | null;
  synced: string | null;
  next: number | null;
};
