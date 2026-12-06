-- PIPBOOK MT5 synchronization foundation
-- Additive only: preserves all existing journal tables and records.

create schema if not exists pipbook_private;
revoke all on schema pipbook_private from public, anon, authenticated;
grant usage on schema pipbook_private to service_role;

create table public.mt5_connections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  account_id uuid not null,
  connection_name text not null default 'MT5 connection',
  broker_name text,
  server_name text,
  mt5_login text,
  terminal_build integer,
  status text not null default 'pending'
    check (status in ('pending', 'active', 'revoked', 'error')),
  last_seen_at timestamptz,
  last_sync_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  revoked_at timestamptz,
  constraint mt5_connections_user_id_id_key unique (user_id, id),
  constraint mt5_connections_user_account_fkey
    foreign key (user_id, account_id)
    references public.trading_accounts(user_id, id)
    on delete restrict
);

create index mt5_connections_user_account_idx
  on public.mt5_connections(user_id, account_id);

alter table public.mt5_connections enable row level security;
create policy "Owner access" on public.mt5_connections
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- Credential material is isolated from the exposed public schema.
-- Only trusted Edge Functions using the service role may access token hashes.
create table pipbook_private.mt5_connection_secrets (
  connection_id uuid primary key,
  user_id uuid not null,
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  rotated_at timestamptz,
  constraint mt5_connection_secrets_connection_fkey
    foreign key (user_id, connection_id)
    references public.mt5_connections(user_id, id)
    on delete cascade
);

revoke all on pipbook_private.mt5_connection_secrets from public, anon, authenticated;
grant select, insert, update, delete
  on pipbook_private.mt5_connection_secrets to service_role;

create table public.mt5_deals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  account_id uuid not null,
  connection_id uuid not null,
  deal_ticket bigint not null,
  order_ticket bigint,
  position_id bigint,
  symbol text not null,
  deal_type text,
  entry_type text,
  volume numeric(24, 8) not null default 0 check (volume >= 0),
  price numeric(24, 10),
  profit numeric(24, 8) not null default 0,
  commission numeric(24, 8) not null default 0,
  swap numeric(24, 8) not null default 0,
  fee numeric(24, 8) not null default 0,
  occurred_at timestamptz not null,
  occurred_at_msc bigint,
  magic_number bigint,
  deal_comment text,
  reason text,
  raw_payload jsonb not null default '{}'::jsonb,
  received_at timestamptz not null default now(),
  constraint mt5_deals_connection_ticket_key unique (connection_id, deal_ticket),
  constraint mt5_deals_user_account_fkey
    foreign key (user_id, account_id)
    references public.trading_accounts(user_id, id)
    on delete restrict,
  constraint mt5_deals_user_connection_fkey
    foreign key (user_id, connection_id)
    references public.mt5_connections(user_id, id)
    on delete restrict
);

create index mt5_deals_account_time_idx
  on public.mt5_deals(user_id, account_id, occurred_at desc);
create index mt5_deals_position_idx
  on public.mt5_deals(connection_id, position_id)
  where position_id is not null;
create index mt5_deals_connection_time_idx
  on public.mt5_deals(connection_id, occurred_at desc);

alter table public.mt5_deals enable row level security;
create policy "Owner access" on public.mt5_deals
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create table public.mt5_sync_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  account_id uuid not null,
  connection_id uuid not null,
  status text not null default 'started'
    check (status in ('started', 'completed', 'partial', 'failed')),
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  last_deal_ticket bigint,
  records_received integer not null default 0 check (records_received >= 0),
  records_inserted integer not null default 0 check (records_inserted >= 0),
  records_skipped integer not null default 0 check (records_skipped >= 0),
  error_message text,
  metadata jsonb not null default '{}'::jsonb,
  constraint mt5_sync_runs_user_account_fkey
    foreign key (user_id, account_id)
    references public.trading_accounts(user_id, id)
    on delete restrict,
  constraint mt5_sync_runs_user_connection_fkey
    foreign key (user_id, connection_id)
    references public.mt5_connections(user_id, id)
    on delete restrict
);

create index mt5_sync_runs_connection_started_idx
  on public.mt5_sync_runs(connection_id, started_at desc);
create index mt5_sync_runs_user_account_idx
  on public.mt5_sync_runs(user_id, account_id, started_at desc);

alter table public.mt5_sync_runs enable row level security;
create policy "Owner access" on public.mt5_sync_runs
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
