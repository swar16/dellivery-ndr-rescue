import postgres from "postgres";
import {
  createHmac,
  createCipheriv,
  createDecipheriv,
  randomBytes,
} from "node:crypto";
import { Tms, TmsError } from "./tms";

const connect = () =>
  postgres(process.env.DATABASE_URL!, {
    max: 6,
    idle_timeout: 10,
    connect_timeout: 8,
    prepare: false,
    onnotice: () => {},
  });
export const db = connect();
// Locks have a separate pool so a wave of simultaneous requests can't starve
// the durable writes that must commit before making the network call.
const locks = connect();

export async function serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
  return (await locks.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtextextended(${key},0))`;
    return await fn();
  })) as T;
}

function secret() {
  const value = process.env.RESCUE_SECRET;
  if (!value || value.length < 32) throw new Error("Missing RESCUE_SECRET");
  return value;
}
export function digest(input: string) {
  return createHmac("sha256", secret()).update(input).digest("hex");
}
function encryptionKey() {
  return Buffer.from(digest("tms-key-storage-v1"), "hex");
}
export function seal(key: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(key, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64");
}
export function unseal(token: string) {
  const data = Buffer.from(token, "base64");
  const decipher = createDecipheriv(
    "aes-256-gcm",
    encryptionKey(),
    data.subarray(0, 12),
  );
  decipher.setAuthTag(data.subarray(12, 28));
  return Buffer.concat([
    decipher.update(data.subarray(28)),
    decipher.final(),
  ]).toString("utf8");
}
export function client(key: string, deadline?: number) {
  const hash = digest(key);
  return new Tms(key, async (until) => {
    for (let i = 0; i < 3; i++) {
      if (Date.now() >= until) break;
      const [row] = await db`select rescue_reserve(${hash}) as wait`;
      if (!row.wait) return;
      const wait = row.wait + 50;
      if (i === 2 || Date.now() + wait >= until) break;
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
    throw new TmsError(429);
  }, deadline);
}
