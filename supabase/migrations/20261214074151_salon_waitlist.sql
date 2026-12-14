create table public.booking_waitlist (
  id uuid primary key default gen_random_uuid(),
  customer_name text not null check (length(trim(customer_name)) between 3 and 120),
  phone_normalized text not null check (phone_normalized ~ '^905[0-9]{9}$'),
  service_id uuid not null references public.services(id),
  employee_id uuid references public.profiles(id),
  desired_at timestamptz not null,
  status text not null default 'waiting' check (status in ('waiting', 'contacted', 'closed')),
  request_ip_hash text,
  created_at timestamptz not null default now(),
  contacted_at timestamptz,
  closed_at timestamptz
);

create unique index booking_waitlist_active_unique on public.booking_waitlist
  (phone_normalized, service_id, coalesce(employee_id, '00000000-0000-0000-0000-000000000000'::uuid), desired_at)
  where status = 'waiting';
create index booking_waitlist_status_date_idx on public.booking_waitlist(status, desired_at);
create index booking_waitlist_phone_created_idx on public.booking_waitlist(phone_normalized, created_at desc);
create index booking_waitlist_ip_created_idx on public.booking_waitlist(request_ip_hash, created_at desc);

alter table public.booking_waitlist enable row level security;
revoke all on public.booking_waitlist from public, anon, authenticated;
grant select, insert, update on public.booking_waitlist to service_role;
