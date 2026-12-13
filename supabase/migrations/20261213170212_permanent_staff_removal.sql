set lock_timeout = '5s';

-- Keep historical foreign keys intact after a staff account is irreversibly removed.
alter table public.profiles add column if not exists deleted_at timestamptz;

create or replace function private.seed_staff_management() returns trigger
language plpgsql security invoker set search_path=pg_catalog,public as $$
declare opening int; closing int;
begin
  if tg_table_name='profiles' then
    if new.username is distinct from 'salon.modern' and new.active and new.deleted_at is null then
      select extract(hour from default_open_time)::int*60+extract(minute from default_open_time)::int,
             extract(hour from default_close_time)::int*60+extract(minute from default_close_time)::int
        into opening,closing from public.booking_settings where id=true;
      opening:=coalesce(opening,510); closing:=coalesce(closing,1200);
      if closing>opening then
        insert into public.staff_work_hours(employee_id,weekday,start_min,end_min)
          select new.id,weekday,opening,closing from generate_series(1,6) weekday on conflict do nothing;
      end if;
      insert into public.staff_service_assignments(employee_id,service_id)
        select new.id,id from public.services on conflict do nothing;
    end if;
  elsif tg_table_name='services' then
    insert into public.staff_service_assignments(employee_id,service_id)
      select id,new.id from public.profiles
      where username is distinct from 'salon.modern' and active and deleted_at is null
      on conflict do nothing;
  end if;
  return new;
end $$;
