create or replace function public.pipbook_store_mt5_connection_secret(
  p_connection_id uuid,
  p_user_id uuid,
  p_token_hash text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into pipbook_private.mt5_connection_secrets(connection_id, user_id, token_hash)
  values (p_connection_id, p_user_id, p_token_hash);
end;
$$;

revoke all on function public.pipbook_store_mt5_connection_secret(uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function public.pipbook_store_mt5_connection_secret(uuid, uuid, text)
  to service_role;

create or replace function public.pipbook_lookup_mt5_connection_token(p_token_hash text)
returns table(connection_id uuid, user_id uuid)
language sql
security definer
set search_path = ''
as $$
  select s.connection_id, s.user_id
  from pipbook_private.mt5_connection_secrets s
  where s.token_hash = p_token_hash
  limit 1;
$$;

revoke all on function public.pipbook_lookup_mt5_connection_token(text)
  from public, anon, authenticated;
grant execute on function public.pipbook_lookup_mt5_connection_token(text)
  to service_role;