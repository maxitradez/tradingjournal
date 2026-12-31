-- Store Paystack recurring plan codes for automatic card renewals.
alter table public.billing_plans
  add column if not exists provider_plan_code text;

create unique index if not exists billing_plans_provider_plan_code_uidx
  on public.billing_plans(provider_plan_code)
  where provider_plan_code is not null;
