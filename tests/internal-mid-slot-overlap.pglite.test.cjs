const assert=require('node:assert/strict');
const fs=require('node:fs');
const {PGlite}=require(process.argv[2]||'@electric-sql/pglite');

(async()=>{
  const db=new PGlite();
  await db.exec(`
    create schema private; create schema auth;
    create function auth.uid() returns uuid language sql as $$select null::uuid$$;
    create table profiles(id uuid primary key,active boolean,role text);
    create table closed_time_slots(employee_id uuid,starts_at timestamptz,ends_at timestamptz);
    create table appointments(id uuid primary key,employee_id uuid,status text default 'confirmed',
      source text default 'staff',staff_overlap_override boolean default false,
      scheduled_at timestamptz,duration_minutes int,online_protection_minutes int,
      scheduled_end timestamptz,online_reserved_end timestamptz,
      completed_at timestamptz,completed_by uuid,auto_completed_at timestamptz,
      auto_completion_suppressed boolean default false);
    create function set_ends() returns trigger language plpgsql as $$begin
      new.scheduled_end:=new.scheduled_at+make_interval(mins=>new.duration_minutes);
      new.online_reserved_end:=new.scheduled_at+make_interval(mins=>greatest(new.duration_minutes,coalesce(new.online_protection_minutes,new.duration_minutes)));
      return new; end$$;
    create trigger appointments_set_ends before insert or update of scheduled_at,duration_minutes,online_protection_minutes
      on appointments for each row execute function set_ends();
    create function private.online_slot_available(p_employee uuid,p_start timestamptz,p_duration integer,p_exclude uuid default null)
    returns boolean language sql as $$select not exists(select 1 from appointments a
      where a.employee_id=p_employee and a.id is distinct from p_exclude and a.status<>'cancelled'
        and a.scheduled_at<p_start+make_interval(mins=>p_duration)
        and coalesce(a.online_reserved_end,a.scheduled_end)>p_start)$$;
  `);
  const migration=fs.readFileSync('supabase/migrations/20261205075841_internal_appointments_use_actual_online_end.sql','utf8');
  await db.exec(migration);
  await db.exec(`create trigger appointments_reopen_auto_completed_future
    before update of scheduled_at on appointments for each row
    execute function private.reopen_auto_completed_future_appointment();`);
  await db.exec(`create trigger appointments_validate_schedule before insert or update of scheduled_at,duration_minutes,online_protection_minutes,employee_id,source,status,staff_overlap_override
    on appointments for each row execute function private.reject_appointment_during_closed_time();`);
  const employee='00000000-0000-4000-8000-000000000001';
  const second='00000000-0000-4000-8000-000000000002';
  const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
  const add=(n,time,duration,protection,source='staff',staff=employee)=>db.query(
    'insert into appointments(id,employee_id,scheduled_at,duration_minutes,online_protection_minutes,source) values($1,$2,$3,$4,$5,$6)',
    [id(n),staff,`2026-12-05T${time}:00+03:00`,duration,protection,source]);
  await add(1,'11:00',30,60,'online');
  await add(2,'11:30',30,30); // real service ends at 11:30; online buffer lasts to 12:00
  await assert.rejects(add(3,'11:15',30,30),/zaten dolu/);
  await assert.rejects(add(4,'11:30',30,60,'online'),/müsait değil/);
  await db.exec(`update appointments set status='cancelled' where id='${id(2)}'`);
  await add(5,'10:00',30,30);
  await db.exec(`update appointments set scheduled_at='2026-12-05T11:30:00+03:00' where id='${id(5)}'`);
  await add(6,'12:00',30,60,'online');
  await add(7,'11:15',30,30,'staff',second);
  await db.exec(`insert into closed_time_slots values ('${employee}','2026-12-05T13:00:00+03:00','2026-12-05T13:30:00+03:00')`);
  await assert.rejects(add(8,'13:00',30,30),/kapalıdır/);
  await db.exec(`insert into appointments(id,employee_id,scheduled_at,duration_minutes,
    status,completed_at,auto_completed_at) values
    ('${id(9)}','${employee}',now()-interval '1 hour',30,'completed',now()-interval '40 minutes',now()-interval '40 minutes')`);
  await db.exec(`update appointments set scheduled_at=now()+interval '1 day' where id='${id(9)}'`);
  const reopened=(await db.query(`select status,completed_at,auto_completed_at from appointments where id='${id(9)}'`)).rows[0];
  assert.equal(reopened.status,'confirmed');
  assert.equal(reopened.completed_at,null);
  assert.equal(reopened.auto_completed_at,null);
  await db.close();
  console.log('PASS manual 11:30 create/move, online buffer, true overlap, auto-completion reopening and closed slots');
})().catch(error=>{console.error(error);process.exitCode=1});
