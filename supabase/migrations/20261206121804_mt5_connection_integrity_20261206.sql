create unique index if not exists mt5_connections_one_active_per_account
  on public.mt5_connections(user_id, account_id)
  where status = 'active';

drop trigger if exists mt5_connections_set_updated_at on public.mt5_connections;
create trigger mt5_connections_set_updated_at
  before update on public.mt5_connections
  for each row execute function public.set_updated_at();