-- A case is one NDR, including its ordered, append-only messages and events.
-- The credential is authenticated ciphertext. The phone is a keyed digest.
create table if not exists rescue_cases (
  id uuid primary key,
  tenant text not null,
  ndr_id text not null,
  contact text not null,
  credential text not null,
  record jsonb not null,
  due timestamptz,
  updated timestamptz not null default now(),
  unique (tenant, ndr_id)
);
create index if not exists rescue_inbox on rescue_cases(tenant, updated desc);
create index if not exists rescue_due on rescue_cases(due) where due is not null;
create table if not exists rescue_suppressed (
  contact text primary key, stopped_at timestamptz default now()
);
create table if not exists rescue_feeds (
  tenant text primary key, page integer not null default 1,
  synced_at timestamptz, next_sync timestamptz
);
create table if not exists rescue_limits (
  key_hash text primary key, hits timestamptz[] not null default '{}'
);

-- Serialize reservations for the same TMS key across concurrent server instances.
create or replace function rescue_reserve(k text) returns int language plpgsql as $$
declare
  recent timestamptz[];
  stamp timestamptz;
begin
  insert into rescue_limits(key_hash) values(k) on conflict do nothing;
  select hits into recent from rescue_limits where key_hash=k for update;
  stamp := clock_timestamp();
  recent := array(select t from unnest(recent) as t where t > stamp - interval '60 seconds');
  if cardinality(recent) >= 30 then
    return ceil(extract(epoch from (recent[1] + interval '60 seconds' - stamp)) * 1000);
  end if;
  update rescue_limits set hits=array_append(recent, stamp) where key_hash=k;
  return 0;
end $$;
