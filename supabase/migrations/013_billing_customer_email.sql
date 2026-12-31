-- Store normalized customer email to safely correlate Paystack subscription events.
alter table public.billing_payments add column if not exists customer_email text;
alter table public.billing_subscriptions add column if not exists customer_email text;
