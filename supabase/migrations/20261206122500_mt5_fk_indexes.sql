create index if not exists mt5_connection_secrets_user_connection_idx
  on pipbook_private.mt5_connection_secrets(user_id, connection_id);
create index if not exists mt5_deals_user_connection_idx
  on public.mt5_deals(user_id, connection_id);
create index if not exists mt5_sync_runs_user_connection_idx
  on public.mt5_sync_runs(user_id, connection_id);