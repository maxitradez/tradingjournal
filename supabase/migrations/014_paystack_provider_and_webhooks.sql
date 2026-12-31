-- Align the original billing foundation with the Paystack provider.
alter table public.billing_subscriptions alter column provider set default 'paystack';
alter table public.billing_subscriptions drop constraint if exists billing_subscriptions_provider_check;
alter table public.billing_subscriptions add constraint billing_subscriptions_provider_check check (provider = 'paystack');

alter table public.billing_payments alter column provider set default 'paystack';
alter table public.billing_payments drop constraint if exists billing_payments_provider_check;
alter table public.billing_payments add constraint billing_payments_provider_check check (provider = 'paystack');

create table if not exists public.billing_webhook_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null default 'paystack' check (provider = 'paystack'),
  event_id text not null unique,
  event_type text not null,
  provider_reference text,
  processed_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.billing_webhook_events enable row level security;
revoke all on public.billing_webhook_events from anon, authenticated;
