-- PIPBOOK Free and Pro server-side entitlements.
-- Free: one trading account and 30 trade records. Pro: unlimited.
-- Existing records are never deleted or hidden when a subscription expires.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create or replace function private.enforce_pipbook_insert_limits()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  request_user uuid := auth.uid();
  is_pro boolean := false;
  current_count bigint := 0;
begin
  if request_user is null then
    return new;
  end if;

  if new.user_id is distinct from request_user then
    raise exception using message = 'PIPBOOK_USER_MISMATCH', errcode = '42501';
  end if;

  perform 1 from auth.users where id = request_user for update;

  select exists (
    select 1 from public.billing_subscriptions s
    where s.user_id = request_user
      and s.status = 'active'
      and s.current_period_end > now()
      and s.plan_id in ('pipbook_monthly', 'pipbook_annual')
  ) into is_pro;

  if is_pro then return new; end if;

  if tg_table_name = 'trading_accounts' then
    select count(*) into current_count
    from public.trading_accounts where user_id = request_user;
    if current_count >= 1 then
      raise exception using message = 'PIPBOOK_FREE_ACCOUNT_LIMIT', errcode = 'P0001';
    end if;
  elsif tg_table_name = 'trades' then
    select count(*) into current_count
    from public.trades where user_id = request_user;
    if current_count >= 30 then
      raise exception using message = 'PIPBOOK_FREE_TRADE_LIMIT', errcode = 'P0001';
    end if;
  end if;

  return new;
end;
$$;

revoke all on function private.enforce_pipbook_insert_limits() from public, anon, authenticated;

drop trigger if exists pipbook_free_account_limit on public.trading_accounts;
create trigger pipbook_free_account_limit
before insert on public.trading_accounts
for each row execute function private.enforce_pipbook_insert_limits();

drop trigger if exists pipbook_free_trade_limit on public.trades;
create trigger pipbook_free_trade_limit
before insert on public.trades
for each row execute function private.enforce_pipbook_insert_limits();

comment on function private.enforce_pipbook_insert_limits() is
'Enforces PIPBOOK Free tier limits on authenticated inserts; active, unexpired Pro subscriptions are unlimited. Existing records remain readable.';
