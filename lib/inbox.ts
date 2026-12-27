import { db, client, serial } from "./db";
import { demoKey, scope, ingest } from "./cases";
import type { Dashboard, Summary } from "./view";

const cadence = 5 * 60_000;
const stale = (last?: Date) => !last || Date.now() - +last >= cadence;

export async function syncFeed(
  pages = 1,
  deadline = Date.now() + 40000,
  onlyIfStale = false,
) {
  const key = demoKey(),
    tenant = scope(key);
  return serial("feed:" + tenant, async () => {
    const [feed] = await db`select * from rescue_feeds where tenant=${tenant}`;
    if (feed?.next_sync > new Date()) return 0;
    // A second operator may have refreshed the feed while this request waited.
    if (onlyIfStale && !stale(feed?.synced_at)) return 0;
    let page = feed?.page ?? 1;
    let added = 0;
    const tms = client(key, deadline);
    for (let i = 0; i < pages; i++) {
      if (Date.now() + 1000 >= deadline) break;
      const { items, next } = await tms.page(page);
      added += (await ingest(key, items)).length;
      await db`insert into rescue_feeds(tenant,page,synced_at,next_sync)
        values(${tenant},${next ?? 1},now(),now()+interval '3 seconds')
        on conflict(tenant) do update set page=excluded.page,synced_at=excluded.synced_at,next_sync=excluded.next_sync`;
      if (!next) break;
      page = next;
    }
    return added;
  });
}
// The desk polls often. Read just the newest change and feed timestamp when
// the browser already has a snapshot, avoiding repeated transfers of 2,000 rows.
export async function deskState(revision: string | null) {
  const tenant = scope(demoKey());
  const [row] = await db`
    select (select max(updated) from rescue_cases where tenant=${tenant}) as latest,
           (select synced_at from rescue_feeds where tenant=${tenant}) as synced`;
  return {
    changed: revision !== [Number(row.latest), Number(row.synced)].join("-"),
    stale: stale(row.synced),
  };
}

export async function dashboard(): Promise<Dashboard> {
  const tenant = scope(demoKey());
  const [rows, [feed]] = await Promise.all([
    db<(Summary & { seconds: number | null })[]>`
    select id,record#>>'{ndr,customer,name}' as name,record#>>'{ndr,awb}' as awb,
      record#>>'{ndr,brand}' as brand,record#>>'{ndr,reason_code}' as reason,
      record->>'status' as status,record#>>'{ndr,address,city}' as city,
      record#>>'{state,lang}' as lang,updated,
      record->>'outcome' as outcome,
      extract(epoch from ((record->>'finished')::timestamptz - (record#>>'{ndr,attempted_at}')::timestamptz))::int as seconds
    from rescue_cases where tenant=${tenant}
    order by (record->>'status' in ('active','taken','pending')) desc,
      updated desc,record#>>'{ndr,attempted_at}' desc,id`,
    db`select page,synced_at from rescue_feeds where tenant=${tenant}`,
  ]);
  const resolved = rows.filter((r) => r.outcome && r.outcome !== "opt-out");
  const seconds = resolved
    .map((r) => Math.max(0, r.seconds ?? 0))
    .sort((a, b) => a - b);
  const middle = Math.floor(seconds.length / 2);
  const median = seconds.length
    ? (seconds[middle] + seconds[Math.floor((seconds.length - 1) / 2)]) / 2
    : null;
  return {
    revision: [
      rows.reduce((latest, row) => Math.max(latest, Number(row.updated)), 0),
      Number(feed?.synced_at ?? null),
    ].join("-"),
    total: rows.length,
    contacted: rows.length,
    resolved: resolved.length,
    median,
    rescued: resolved.filter(
      (r) =>
        r.outcome === "address" ||
        r.outcome === "reattempt" ||
        r.outcome === "payment-mode",
    ).length,
    synced: feed?.synced_at ?? null,
    next: feed?.page ?? null,
    rows: rows.map(({ seconds, ...summary }) => summary),
  };
}
