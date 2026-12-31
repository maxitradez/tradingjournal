-- Exclude demo/example records from the Free trade allowance.
-- Existing real trades remain intact. Also prevent Free users from editing Pro playbooks.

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
  if request_user is null then return new; end if;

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
    if lower(coalesce(new.account_type, '')) = 'prop' then
      raise exception using message = 'PIPBOOK_PRO_PROP_FEATURE', errcode = 'P0001';
    end if;
    select count(*) into current_count
    from public.trading_accounts where user_id = request_user;
    if current_count >= 1 then
      raise exception using message = 'PIPBOOK_FREE_ACCOUNT_LIMIT', errcode = 'P0001';
    end if;
  elsif tg_table_name = 'trades' then
    select count(*) into current_count
    from public.trades
    where user_id = request_user and coalesce(is_example, false) = false;
    if current_count >= 30 then
      raise exception using message = 'PIPBOOK_FREE_TRADE_LIMIT', errcode = 'P0001';
    end if;
  elsif tg_table_name = 'playbooks' then
    raise exception using message = 'PIPBOOK_PRO_PLAYBOOK_FEATURE', errcode = 'P0001';
  end if;

  return new;
end;
$$;

drop trigger if exists pipbook_pro_playbook_limit on public.playbooks;
create trigger pipbook_pro_playbook_limit
before insert or update on public.playbooks
for each row execute function private.enforce_pipbook_insert_limits();
