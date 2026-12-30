-- PIPBOOK billing foundation. Prices are authoritative in this table; payment status is server-managed.
create table if not exists public.billing_plans (
  id text primary key,
  name text not null,
  interval_unit text not null check (interval_unit in ('month','year')),
  amount_kes integer not null check (amount_kes > 0),
  currency text not null default 'KES' check (currency = 'KES'),
  trial_days integer not null default 0 check (trial_days = 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
insert into public.billing_plans (id,name,interval_unit,amount_kes,currency,trial_days,is_active)
values ('pipbook_monthly','PIPBOOK Monthly','month',199,'KES',0,true),
       ('pipbook_annual','PIPBOOK Annual','year',1999,'KES',0,true)
on conflict (id) do update set name=excluded.name, interval_unit=excluded.interval_unit,
 amount_kes=excluded.amount_kes, currency=excluded.currency, trial_days=0,
 is_active=true, updated_at=now();

create table if not exists public.billing_subscriptions (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id) on delete cascade,
 plan_id text not null references public.billing_plans(id),
 provider text not null default 'intasend' check (provider='intasend'),
 payment_method text check (payment_method in ('mpesa','card')),
 status text not null default 'pending' check (status in ('pending','active','past_due','canceled','expired','failed','refunded')),
 provider_customer_id text,
 provider_subscription_id text unique,
 current_period_start timestamptz,
 current_period_end timestamptz,
 cancel_at_period_end boolean not null default false,
 canceled_at timestamptz,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create index if not exists billing_subscriptions_user_status_idx on public.billing_subscriptions(user_id,status,created_at desc);
create unique index if not exists billing_subscriptions_one_active_per_user on public.billing_subscriptions(user_id) where status='active';

create table if not exists public.billing_payments (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id) on delete cascade,
 subscription_id uuid references public.billing_subscriptions(id) on delete set null,
 plan_id text not null references public.billing_plans(id),
 provider text not null default 'intasend' check (provider='intasend'),
 payment_method text not null check (payment_method in ('mpesa','card')),
 amount_kes integer not null check (amount_kes > 0),
 currency text not null default 'KES' check (currency='KES'),
 status text not null default 'pending' check (status in ('pending','processing','complete','failed','canceled','refunded')),
 api_ref text not null unique,
 provider_invoice_id text unique,
 provider_checkout_id text,
 provider_subscription_id text,
 provider_reference text,
 failure_reason text,
 paid_at timestamptz,
 raw_provider_state text,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create index if not exists billing_payments_user_created_idx on public.billing_payments(user_id,created_at desc);
create index if not exists billing_payments_subscription_idx on public.billing_payments(subscription_id,created_at desc);

alter table public.billing_plans enable row level security;
alter table public.billing_subscriptions enable row level security;
alter table public.billing_payments enable row level security;
drop policy if exists "Active billing plans are readable" on public.billing_plans;
create policy "Active billing plans are readable" on public.billing_plans for select to anon, authenticated using (is_active=true);
drop policy if exists "Users read own billing subscriptions" on public.billing_subscriptions;
create policy "Users read own billing subscriptions" on public.billing_subscriptions for select to authenticated using ((select auth.uid())=user_id);
drop policy if exists "Users read own billing payments" on public.billing_payments;
create policy "Users read own billing payments" on public.billing_payments for select to authenticated using ((select auth.uid())=user_id);
revoke all on public.billing_plans from anon, authenticated;
grant select on public.billing_plans to anon, authenticated;
revoke all on public.billing_subscriptions from anon, authenticated;
grant select on public.billing_subscriptions to authenticated;
revoke all on public.billing_payments from anon, authenticated;
grant select on public.billing_payments to authenticated;
