-- Wallet login metadata. Auth credentials remain in Supabase Auth.
-- The application server uses the service role; browser clients get no table access.
create table if not exists public.wallet_accounts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique,
  role text not null default 'user' check (role in ('admin', 'user')),
  enabled boolean not null default true,
  duration_minutes integer not null default 1440 check (duration_minutes > 0),
  starts_at timestamptz,
  expires_at timestamptz,
  active_session_id uuid,
  last_login_at timestamptz,
  created_at timestamptz not null default now(),
  constraint wallet_account_expiry_order check (
    expires_at is null or starts_at is null or expires_at > starts_at
  )
);

create index if not exists wallet_accounts_active_session_idx
  on public.wallet_accounts (active_session_id)
  where active_session_id is not null;

alter table public.wallet_accounts enable row level security;

revoke all on table public.wallet_accounts from anon, authenticated;
grant all on table public.wallet_accounts to service_role;
