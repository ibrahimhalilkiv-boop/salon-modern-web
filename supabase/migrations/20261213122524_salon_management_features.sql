set lock_timeout = '5s';
-- Salon Modern management screens keep the existing Supabase records as source of truth.
alter table public.booking_settings
  add column if not exists salon_name text not null default 'Salon Modern',
  add column if not exists salon_address text not null default '',
  add column if not exists salon_phone text not null default '';

alter table public.profiles add column if not exists contact_phone text not null default '';
alter table public.appointments add column if not exists schedule_override_reason text;

alter table public.salon_audit_log drop constraint if exists salon_audit_log_action_check;
alter table public.salon_audit_log add constraint salon_audit_log_action_check
  check (action in ('insert','update','delete','save_staff_schedule','schedule_override'));
alter table public.salon_audit_log drop constraint if exists salon_audit_log_entity_type_check;
alter table public.salon_audit_log add constraint salon_audit_log_entity_type_check
  check (entity_type in ('appointment','client','product','product_sale','inventory_movement',
    'business_expense','cash_adjustment','finance_reserve_rule','daily_cash_closing',
    'salon_partner','reserve_ledger','profile'));

create table if not exists public.staff_work_hours (
  employee_id uuid not null references public.profiles(id) on delete cascade,
  weekday smallint not null check (weekday between 0 and 6),
  start_min smallint not null check (start_min between 0 and 1439),
  end_min smallint not null check (end_min between 1 and 1440 and end_min > start_min),
  primary key (employee_id,weekday,start_min),
  exclude using gist (employee_id with =, weekday with =, int4range(start_min,end_min,'[)') with &&)
);
create table if not exists public.staff_service_assignments (
  employee_id uuid not null references public.profiles(id) on delete cascade,
  service_id uuid not null references public.services(id) on delete cascade,
  primary key (employee_id,service_id)
);
create index if not exists staff_service_assignments_service_idx on public.staff_service_assignments(service_id);

-- Preserve current availability until a manager edits an employee's schedule.
insert into public.staff_work_hours(employee_id,weekday,start_min,end_min)
select p.id,d.weekday,
  extract(hour from coalesce(b.default_open_time,'08:30'::time))::int*60+extract(minute from coalesce(b.default_open_time,'08:30'::time))::int,
  extract(hour from coalesce(b.default_close_time,'20:00'::time))::int*60+extract(minute from coalesce(b.default_close_time,'20:00'::time))::int
from public.profiles p cross join generate_series(1,6) d(weekday)
cross join public.booking_settings b
where b.id=true and p.username is distinct from 'salon.modern'
  and b.default_close_time>b.default_open_time
on conflict do nothing;
insert into public.staff_service_assignments(employee_id,service_id)
select p.id,s.id from public.profiles p cross join public.services s
where p.username is distinct from 'salon.modern'
on conflict do nothing;

create or replace function private.seed_staff_management() returns trigger
language plpgsql security invoker set search_path=pg_catalog,public as $$
declare opening int; closing int;
begin
  if tg_table_name='profiles' then
    if new.username is distinct from 'salon.modern' then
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
      select id,new.id from public.profiles where username is distinct from 'salon.modern' on conflict do nothing;
  end if;
  return new;
end $$;
drop trigger if exists seed_staff_management_profile on public.profiles;
create trigger seed_staff_management_profile after insert on public.profiles
for each row execute function private.seed_staff_management();
drop trigger if exists seed_staff_management_service on public.services;
create trigger seed_staff_management_service after insert on public.services
for each row execute function private.seed_staff_management();

alter table public.staff_work_hours enable row level security;
alter table public.staff_service_assignments enable row level security;
revoke all on public.staff_work_hours,public.staff_service_assignments from public,anon,authenticated;
grant select,insert,delete on public.staff_work_hours,public.staff_service_assignments to authenticated;
grant all on public.staff_work_hours,public.staff_service_assignments to service_role;
create policy staff_hours_read on public.staff_work_hours for select to authenticated using (
  employee_id=(select auth.uid()) or exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.active and p.role='manager'));
create policy staff_hours_insert on public.staff_work_hours for insert to authenticated with check (
  exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.active and p.role='manager'));
create policy staff_hours_delete on public.staff_work_hours for delete to authenticated using (
  exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.active and p.role='manager'));
create policy staff_services_read on public.staff_service_assignments for select to authenticated using (
  employee_id=(select auth.uid()) or exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.active and p.role='manager'));
create policy staff_services_insert on public.staff_service_assignments for insert to authenticated with check (
  exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.active and p.role='manager'));
create policy staff_services_delete on public.staff_service_assignments for delete to authenticated using (
  exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.active and p.role='manager'));

create or replace function public.save_staff_schedule(p_employee uuid,p_hours jsonb,p_services uuid[]) returns void
language plpgsql security invoker set search_path=pg_catalog,public as $$
declare h jsonb; weekday_value int; start_value int; end_value int;
begin
  if not exists(select 1 from public.profiles p where p.id=auth.uid() and p.active and p.role='manager')
    then raise exception 'Yönetici yetkisi gerekir.' using errcode='42501'; end if;
  if not exists(select 1 from public.profiles where id=p_employee and username is distinct from 'salon.modern')
    then raise exception 'Çalışan bulunamadı.'; end if;
  if jsonb_typeof(p_hours) is distinct from 'array' or jsonb_array_length(p_hours)>14
    then raise exception 'Çalışma saatleri geçersiz.'; end if;
  if p_services is null or cardinality(p_services)<>cardinality(array(select distinct unnest(p_services))) or
     exists(select 1 from unnest(p_services) service_id where not exists(select 1 from public.services s where s.id=service_id and s.active))
    then raise exception 'Hizmet atamaları geçersiz.'; end if;
  delete from public.staff_work_hours where employee_id=p_employee;
  for h in select value from jsonb_array_elements(p_hours) loop
    weekday_value:=(h->>'weekday')::int; start_value:=(h->>'startMin')::int; end_value:=(h->>'endMin')::int;
    if weekday_value not between 0 and 6 or start_value not between 0 and 1439 or end_value not between 1 and 1440 or end_value<=start_value
      then raise exception 'Çalışma saatleri geçersiz.'; end if;
    insert into public.staff_work_hours(employee_id,weekday,start_min,end_min)
      values(p_employee,weekday_value,start_value,end_value);
  end loop;
  if exists(select 1 from public.staff_work_hours where employee_id=p_employee group by weekday having count(*)>2)
    then raise exception 'Bir günde en fazla bir mola tanımlanabilir.'; end if;
  delete from public.staff_service_assignments where employee_id=p_employee;
  insert into public.staff_service_assignments(employee_id,service_id)
    select p_employee,service_id from unnest(p_services) service_id;
  insert into public.salon_audit_log(actor_id,action,entity_type,entity_id,after_data)
    values(auth.uid(),'save_staff_schedule','profile',p_employee,jsonb_build_object('hours',p_hours,'services',p_services));
end $$;
revoke all on function public.save_staff_schedule(uuid,jsonb,uuid[]) from public,anon;
grant execute on function public.save_staff_schedule(uuid,jsonb,uuid[]) to authenticated;

create or replace function private.staff_on_shift(p_employee uuid,p_start timestamptz,p_duration integer) returns boolean
language sql stable security invoker set search_path=pg_catalog,public as $$
  select exists(
    select 1 from public.staff_work_hours h
    where h.employee_id=p_employee and h.weekday=extract(dow from p_start at time zone 'Europe/Istanbul')::int
      and extract(hour from p_start at time zone 'Europe/Istanbul')::int*60+
          extract(minute from p_start at time zone 'Europe/Istanbul')::int>=h.start_min
      and extract(hour from p_start at time zone 'Europe/Istanbul')::int*60+
          extract(minute from p_start at time zone 'Europe/Istanbul')::int+p_duration<=h.end_min
  );
$$;
revoke all on function private.staff_on_shift(uuid,timestamptz,integer) from public,anon;
grant execute on function private.staff_on_shift(uuid,timestamptz,integer) to authenticated,service_role;

grant insert on public.salon_audit_log to authenticated;
create policy salon_management_audit_insert on public.salon_audit_log for insert to authenticated
  with check ((select private.is_manager()) and actor_id=(select auth.uid()));

create or replace function public.salon_management_report(p_start date,p_end date,p_employee uuid default null)
returns jsonb language plpgsql stable security invoker set search_path=pg_catalog,public as $$
declare result jsonb;
begin
  if not (select private.is_manager()) then raise exception 'Yönetici yetkisi gerekir.' using errcode='42501'; end if;
  if p_start is null or p_end is null or p_start>p_end or p_end-p_start>366 then
    raise exception 'Rapor tarih aralığını kontrol edin.'; end if;
  select jsonb_build_object(
    'finance',public.calculate_cash_period_summary(p_start,p_end),
    'appointmentTotal',(select count(*) from public.appointments a where
      (a.scheduled_at at time zone 'Europe/Istanbul')::date between p_start and p_end
      and (p_employee is null or a.employee_id=p_employee) and a.status<>'cancelled'),
    'statuses',coalesce((select jsonb_agg(jsonb_build_object('name',status,'count',total) order by status)
      from (select a.status,count(*) total from public.appointments a where
        (a.scheduled_at at time zone 'Europe/Istanbul')::date between p_start and p_end
        and (p_employee is null or a.employee_id=p_employee) group by a.status) grouped),'[]'::jsonb),
    'services',coalesce((select jsonb_agg(jsonb_build_object('name',service_name,'count',total) order by total desc)
      from (select coalesce(a.service_name,'Hizmet') service_name,count(*) total from public.appointments a where
        (a.scheduled_at at time zone 'Europe/Istanbul')::date between p_start and p_end
        and (p_employee is null or a.employee_id=p_employee) and a.status<>'cancelled'
        group by coalesce(a.service_name,'Hizmet')) grouped),'[]'::jsonb),
    'staff',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',full_name,'bookedMinutes',booked_minutes,
      'capacityMinutes',capacity_minutes,'appointmentCount',appointment_count,'estimatedCommission',estimated_commission) order by full_name)
      from (select p.id,p.full_name,
        (select coalesce(sum(a.duration_minutes),0) from public.appointments a where a.employee_id=p.id
          and a.status<>'cancelled' and (a.scheduled_at at time zone 'Europe/Istanbul')::date between p_start and p_end) booked_minutes,
        (select count(*) from public.appointments a where a.employee_id=p.id
          and a.status<>'cancelled' and (a.scheduled_at at time zone 'Europe/Istanbul')::date between p_start and p_end) appointment_count,
        (select coalesce(sum(a.amount*p.commission_pct/100),0) from public.appointments a where a.employee_id=p.id
          and a.status='completed' and (a.scheduled_at at time zone 'Europe/Istanbul')::date between p_start and p_end) estimated_commission,
        (select coalesce(sum(h.end_min-h.start_min),0) from generate_series(p_start::timestamp,p_end::timestamp,interval '1 day') d
          join public.staff_work_hours h on h.employee_id=p.id and h.weekday=extract(dow from d)::int) capacity_minutes
      from public.profiles p where p.username is distinct from 'salon.modern'
        and (p_employee is null or p.id=p_employee)) grouped),'[]'::jsonb)
  ) into result;
  return result;
end $$;
revoke all on function public.salon_management_report(date,date,uuid) from public,anon;
grant execute on function public.salon_management_report(date,date,uuid) to authenticated;


-- Preserve current production hourly slots, Friday break and internal overlap rules.
CREATE OR REPLACE FUNCTION private.online_slot_available(p_employee uuid, p_start timestamp with time zone, p_duration integer, p_exclude uuid DEFAULT NULL::uuid)
 RETURNS boolean
 LANGUAGE sql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  select p_start is not null and p_duration>0
    and not (
      extract(isodow from (p_start at time zone 'Europe/Istanbul')::date)=5
      and (p_start at time zone 'Europe/Istanbul') <
        (p_start at time zone 'Europe/Istanbul')::date + time '14:00'
      and (p_start at time zone 'Europe/Istanbul') + make_interval(mins=>p_duration) >
        (p_start at time zone 'Europe/Istanbul')::date + time '12:00'
    )
    and exists(select 1 from public.profiles p where p.id=p_employee and p.active and p.username is distinct from 'salon.modern')
    and private.staff_on_shift(p_employee,p_start,p_duration)
    and not exists(
      select 1 from public.appointments a left join public.services s on s.id=a.service_id
      where a.employee_id=p_employee and a.id is distinct from p_exclude and a.status<>'cancelled'
        and a.scheduled_at<p_start+make_interval(mins=>p_duration)
        and coalesce(a.online_reserved_end,
          a.scheduled_at+make_interval(mins=>greatest(a.duration_minutes,coalesce(s.online_duration_minutes,a.duration_minutes))),
          a.scheduled_end)>p_start
    )
    and not exists(
      select 1 from public.closed_time_slots c where c.employee_id=p_employee
        and c.starts_at<p_start+make_interval(mins=>p_duration) and c.ends_at>p_start
    )
$function$;

CREATE OR REPLACE FUNCTION public.online_booking_slots(p_service uuid, p_day date, p_employee uuid DEFAULT NULL::uuid, p_exclude uuid DEFAULT NULL::uuid, p_duration_override integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'private'
AS $function$
declare
  duration integer;
  settings public.booking_settings%rowtype;
  special public.booking_schedule_overrides%rowtype;
  opening time; closing time;
  opening_minute integer; closing_minute integer;
  minute integer; starts timestamptz; local_time timestamp;
  employee_ids uuid[];
  slots jsonb := '[]'::jsonb;
  all_slots jsonb := '[]'::jsonb;
  slot_status text;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Yetkisiz işlem.' using errcode='42501'; end if;
  if p_day is null or p_day < (now() at time zone 'Europe/Istanbul')::date or
    p_day > (now() at time zone 'Europe/Istanbul')::date + 90 then
    raise exception 'Geçersiz tarih.';
  end if;
  if p_duration_override is not null and p_exclude is not null then
    duration := p_duration_override;
  else
    duration := private.online_booking_duration(p_service);
  end if;
  if duration is null or duration <= 0 then raise exception 'Hizmet süresi tanımlı değil.'; end if;
  select * into settings from public.booking_settings where id=true;
  select * into special from public.booking_schedule_overrides where schedule_date=p_day;
  if settings.online_booking_enabled=false or special.is_closed=true or
    (special.schedule_date is null and extract(dow from p_day)=0) then
    return jsonb_build_object('durationMinutes',duration,'slots',slots,'allSlots',all_slots);
  end if;
  opening:=coalesce(special.open_time,settings.default_open_time,'09:00'::time);
  closing:=coalesce(special.close_time,settings.default_close_time,'20:00'::time);
  opening_minute := extract(hour from opening)::integer*60 + extract(minute from opening)::integer;
  closing_minute := extract(hour from closing)::integer*60 + extract(minute from closing)::integer;
  -- Show every clock-hour start in the working window, including booked/closed ones.
  for minute in select generate_series(((opening_minute+59)/60)*60,closing_minute-1,60) loop
    local_time := p_day + make_interval(mins=>minute);
    starts := local_time at time zone 'Europe/Istanbul';
    employee_ids := '{}'::uuid[];
    slot_status := 'available';
    if minute+duration > closing_minute or
      (extract(isodow from p_day)=5 and local_time < p_day+time '14:00'
        and local_time+make_interval(mins=>duration) > p_day+time '12:00') then
      slot_status := 'closed';
    elsif starts<=now() or starts>now()+interval '90 days' then
      slot_status := 'past';
    else
      select coalesce(array_agg(p.id order by p.id),'{}'::uuid[]) into employee_ids
      from public.profiles p
      join public.staff_service_assignments ss on ss.employee_id=p.id and ss.service_id=p_service
      where p.active and p.username is distinct from 'salon.modern'
        and (p_employee is null or p.id=p_employee)
        and private.online_slot_available(p.id,starts,duration,p_exclude);
      if cardinality(employee_ids)=0 then slot_status := 'busy'; end if;
    end if;
    all_slots := all_slots || jsonb_build_array(jsonb_build_object(
      'time',to_char(local_time,'HH24:MI'),'available',slot_status='available','status',slot_status));
    if slot_status='available' then
      slots := slots || jsonb_build_array(jsonb_build_object(
        'time',to_char(local_time,'HH24:MI'),'employeeIds',employee_ids));
    end if;
  end loop;
  return jsonb_build_object('durationMinutes',duration,'slots',slots,'allSlots',all_slots);
end $function$;

CREATE OR REPLACE FUNCTION private.reject_appointment_during_closed_time()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  new_busy_end timestamptz;
  outside_schedule boolean;
begin
  perform pg_advisory_xact_lock(hashtextextended(new.employee_id::text, 93));

  if tg_op = 'UPDATE' and old.source = 'online' and new.source is distinct from 'online' then
    raise exception 'Online randevunun kaynağı değiştirilemez.';
  end if;

  if new.source = 'online' and (new.staff_overlap_override or nullif(trim(new.schedule_override_reason),'') is not null) then
    raise exception 'Online randevuda çakışma istisnası kullanılamaz.';
  end if;

  if new.staff_overlap_override and (
    tg_op = 'INSERT'
    or not old.staff_overlap_override
    or (new.employee_id, new.scheduled_at, new.duration_minutes)
      is distinct from (old.employee_id, old.scheduled_at, old.duration_minutes)
  ) then
    if not exists (
      select 1 from public.profiles
      where id = auth.uid() and active
        and (role = 'manager' or (role = 'employee' and id = new.employee_id and (tg_op = 'INSERT' or id = old.employee_id)))
    ) then
      raise exception 'Çakışma istisnası yalnız yetkili personele açıktır.' using errcode = '42501';
    end if;
  end if;

  if new.status = 'cancelled' then
    return new;
  end if;

  if tg_op = 'UPDATE' and old.status <> 'cancelled'
    and (new.employee_id, new.service_id, new.scheduled_at, new.duration_minutes, new.online_protection_minutes, new.source, new.schedule_override_reason)
      is not distinct from
        (old.employee_id, old.service_id, old.scheduled_at, old.duration_minutes, old.online_protection_minutes, old.source, old.schedule_override_reason)
  then
    return new;
  end if;

  if new.source = 'online' then
    if not exists(select 1 from public.staff_service_assignments ss where ss.employee_id=new.employee_id and ss.service_id=new.service_id)
      or not private.online_slot_available(
      new.employee_id,
      new.scheduled_at,
      greatest(new.duration_minutes, coalesce(new.online_protection_minutes, new.duration_minutes)),
      new.id
    ) then
      raise exception 'Seçilen saat artık müsait değil.' using errcode = '23P01';
    end if;
  else
    outside_schedule := not private.staff_on_shift(new.employee_id,new.scheduled_at,new.duration_minutes)
      or exists(select 1 from public.closed_time_slots c where c.employee_id=new.employee_id
        and c.starts_at<new.scheduled_at+make_interval(mins=>new.duration_minutes) and c.ends_at>new.scheduled_at);
    if outside_schedule then
      if nullif(trim(new.schedule_override_reason),'') is null then
        raise exception 'Mesai veya izin dışı randevu için yönetici gerekçesi gerekir.'; end if;
      if not private.is_manager() then
        raise exception 'Mesai istisnası yalnız yöneticiye açıktır.' using errcode='42501'; end if;
      insert into public.salon_audit_log(actor_id,action,entity_type,entity_id,after_data)
        values(auth.uid(),'schedule_override','appointment',new.id,
          jsonb_build_object('reason',new.schedule_override_reason,'employee_id',new.employee_id,'scheduled_at',new.scheduled_at));
    end if;

    if not new.staff_overlap_override then
      -- Salon içi ekleme ve taşımada iki işlemin gerçek hizmet sürelerini karşılaştır.
      -- Online müşteriye sunulan saatler ayrı online_slot_available kuralıyla korunur.
      new_busy_end := new.scheduled_at + make_interval(mins => new.duration_minutes);

      if exists (
        select 1
        from public.appointments a
        where a.id is distinct from new.id
          and a.employee_id = new.employee_id
          and a.status <> 'cancelled'
          and a.scheduled_at < new_busy_end
          and coalesce(a.scheduled_end,
            a.scheduled_at + make_interval(mins => a.duration_minutes)) > new.scheduled_at
      ) then
        raise exception 'Bu çalışan seçilen saat aralığında zaten dolu.' using errcode = '23P01';
      end if;
    end if;

    -- Intentionally no client-level duplicate check for salon-created appointments:
    -- the same client may be served by different employees at the same time.
    -- The online branch above is untouched and continues to use online_slot_available().
  end if;

  return new;
end
$function$;

drop trigger if exists appointments_validate_schedule on public.appointments;
create trigger appointments_validate_schedule before insert or update of scheduled_at,duration_minutes,service_id,
  employee_id,source,status,staff_overlap_override,online_protection_minutes,schedule_override_reason
  on public.appointments for each row execute function private.reject_appointment_during_closed_time();
