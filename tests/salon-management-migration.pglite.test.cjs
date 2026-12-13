const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require(path.join(process.argv[2], '@electric-sql/pglite'));

// PGlite does not bundle btree_gist; the exclusion constraint is exercised by PostgreSQL in production.
const migration = fs.readFileSync(path.join(__dirname, '../supabase/migrations/20261213122524_salon_management_features.sql'), 'utf8')
  .replace(/,\s*exclude using gist \(employee_id with =, weekday with =, int4range\(start_min,end_min,'\[\)'\) with &&\)/, '');
const employee = '11111111-1111-4111-8111-111111111111';
const manager = '22222222-2222-4222-8222-222222222222';
const service = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

async function run() {
  const db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create schema private;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    create function auth.role() returns text language sql stable as $$ select current_setting('request.jwt.claim.role',true) $$;
    create function private.is_manager() returns boolean language plpgsql stable as $$ begin return exists(select 1 from public.profiles where id=auth.uid() and active and role='manager'); end $$;
    create function private.normalize_tr_phone(text) returns text language sql stable as $$ select $1 $$;
    create table public.profiles(id uuid primary key,username text,full_name text,active boolean,role text,commission_pct numeric,calendar_color text);
    create table public.services(id uuid primary key,name text,active boolean,duration_minutes int,online_duration_minutes int);
    create table public.booking_settings(id boolean primary key,default_open_time time,default_close_time time,online_booking_enabled boolean);
    create table public.booking_schedule_overrides(schedule_date date primary key,is_closed boolean,open_time time,close_time time);
    create table public.closed_time_slots(id uuid primary key default gen_random_uuid(),employee_id uuid,starts_at timestamptz,ends_at timestamptz);
    create table public.appointments(id uuid primary key default gen_random_uuid(),employee_id uuid,service_id uuid,
      scheduled_at timestamptz,scheduled_end timestamptz,online_reserved_end timestamptz,
      duration_minutes int,online_protection_minutes int,status text,source text,staff_overlap_override boolean default false,
      client_id uuid,client_phone text,service_name text,amount numeric);
    create table public.salon_audit_log(id uuid primary key default gen_random_uuid(),actor_id uuid,
      action text constraint salon_audit_log_action_check check (action in ('insert','update','delete')),
      entity_type text constraint salon_audit_log_entity_type_check check (entity_type in ('appointment','client')),
      entity_id uuid,after_data jsonb);
    alter table public.salon_audit_log enable row level security;
    create function private.online_booking_duration(uuid) returns int language sql stable as $$ select online_duration_minutes from public.services where id=$1 and active $$;
    create function public.calculate_cash_period_summary(date,date) returns jsonb language sql stable as $$ select '{}'::jsonb $$;
    insert into public.booking_settings values(true,'08:30','20:00',true);
    insert into public.profiles values('${employee}','worker','Worker',true,'employee',20,'#123456'),
      ('${manager}','boss','Manager',true,'manager',0,'#654321');
    insert into public.services values('${service}','Cut',true,60,60);
    grant usage on schema auth,private,public to authenticated,service_role;
    grant select on public.profiles,public.services,public.booking_settings,public.booking_schedule_overrides,
      public.closed_time_slots,public.appointments to authenticated,service_role;
    grant select,insert,update,delete on public.appointments to authenticated,service_role;
    grant execute on all functions in schema auth,private to authenticated,service_role;
  `);
  await db.exec(migration);
  const one = async (sql) => (await db.query(sql)).rows;
  assert.equal((await one(`select count(*)::int n from public.staff_work_hours where employee_id='${employee}'`))[0].n, 6);
  assert.equal((await one(`select count(*)::int n from public.staff_service_assignments where employee_id='${employee}'`))[0].n, 1);
  assert.equal((await one(`select private.staff_on_shift('${employee}','2026-12-14 10:00+03',60) ok`))[0].ok, true);
  assert.equal((await one(`select private.staff_on_shift('${employee}','2026-12-13 10:00+03',60) ok`))[0].ok, false);
  await db.exec(`select set_config('request.jwt.claim.sub','${manager}',false); select set_config('request.jwt.claim.role','service_role',false);`);
  const slots = (await one(`select public.online_booking_slots('${service}',(now() at time zone 'Europe/Istanbul')::date+
    ((8-extract(dow from (now() at time zone 'Europe/Istanbul')::date)::int)%7)+1,null,null,null) value`))[0].value;
  assert(slots.slots.length > 0, 'Online slots must be generated');
  await db.exec(`select set_config('request.jwt.claim.role','authenticated',false);`);
  await db.exec('set role authenticated');
  const report = (await one(`select public.salon_management_report('2026-12-13','2026-12-15',null) value`))[0].value;
  assert.equal(report.staff.length, 2);
  await db.query(`select public.save_staff_schedule($1,$2,$3)`, [employee, JSON.stringify([{ weekday: 1, startMin: 600, endMin: 720 }]), [service]]);
  assert.equal((await one(`select private.staff_on_shift('${employee}','2026-12-14 09:00+03',60) ok`))[0].ok, false);
  assert.equal((await one(`select private.staff_on_shift('${employee}','2026-12-14 10:00+03',60) ok`))[0].ok, true);
  const insertAppointment = (reason) => db.query(`insert into public.appointments(employee_id,service_id,scheduled_at,duration_minutes,status,source,staff_overlap_override,client_phone,schedule_override_reason)
    values($1,$2,'2026-12-14 09:00+03',60,'confirmed','manual',false,$3,$4)`, [employee, service, reason ? '05000000001' : '05000000002', reason]);
  await assert.rejects(insertAppointment(null), /gerekçesi gerekir/);
  await insertAppointment('Müşteri için özel mesai');
  await db.exec('reset role');
  assert.equal((await one(`select count(*)::int n from public.salon_audit_log where action='schedule_override'`))[0].n, 1);
  await db.exec('set role authenticated');
  await db.exec(`select set_config('request.jwt.claim.sub','${employee}',false);`);
  await assert.rejects(db.query(`select public.save_staff_schedule($1,$2,$3)`, [employee, '[]', [service]]));
  await assert.rejects(insertAppointment('Yetkisiz deneme'), /yalnız yöneticiye/);
  await db.exec('reset role');
  console.log('PASS management SQL migration, seeded hours, online slots, schedule RPC and manager guard');
}
run().catch((error) => { console.error(error.message); process.exitCode = 1; });
