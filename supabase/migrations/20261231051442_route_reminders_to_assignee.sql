-- The appointment assignee owns the one-hour staff reminder for both manual
-- and online bookings. Keep the existing timing and per-recipient dedupe key.
create or replace function private.enqueue_due_appointment_reminders()
returns integer language plpgsql security definer
set search_path=pg_catalog,public,private as $$
declare
  v_inserted integer:=0;
  v_catchup integer:=30;
begin
  select coalesce(appointment_reminder_catchup_minutes,30) into v_catchup
    from public.booking_settings where id=true;
  v_catchup:=coalesce(v_catchup,30);
  insert into public.notifications(recipient_id,appointment_id,kind,title,body,reminder_for)
  select assignee.id,a.id,'appointment_reminder','Randevu Hatırlatması',
    a.client_name||'''ın bugün saat '||to_char(a.scheduled_at at time zone 'Europe/Istanbul','HH24:MI')||' randevusu yaklaşıyor.',
    a.scheduled_at
  from public.appointments a
  join public.profiles assignee on assignee.id=a.employee_id and assignee.active
  where a.status='confirmed' and a.reminder_eligible and a.reminder_target_at is not null
    and a.reminder_target_at<=now()
    and a.reminder_target_at>=now()-make_interval(mins=>v_catchup)
  on conflict do nothing;
  get diagnostics v_inserted=row_count;
  return v_inserted;
end $$;

-- The native push retry must not revive an older creator-addressed reminder
-- after a booking was assigned to someone else.
create or replace function private.retry_pending_notification_pushes()
returns integer language plpgsql security definer
set search_path=pg_catalog,public,net as $$
declare
  v_notification public.notifications%rowtype;
  v_queued integer:=0;
begin
  for v_notification in
    select n.* from public.notifications n
    where n.pushed_at is null and coalesce(n.push_attempts,0)<3
      and n.created_at<=now()-interval '20 seconds' and n.created_at>=now()-interval '6 hours'
      and n.kind in ('appointment','appointment_update','appointment_reminder')
      and (n.appointment_id is null or exists(
        select 1 from public.appointments a where a.id=n.appointment_id
          and a.scheduled_at>now() and a.status='confirmed'
          and (n.kind<>'appointment_reminder' or (a.reminder_eligible and n.reminder_for=a.scheduled_at
            and n.recipient_id=a.employee_id))
      ))
    order by n.created_at limit 50
  loop
    perform net.http_post(
      url:='https://oxuwwjsakhcqimjsfris.supabase.co/functions/v1/send-assignment-push',
      headers:=jsonb_build_object('Content-Type','application/json'),
      body:=jsonb_build_object('type','INSERT','table','notifications','schema','public','record',to_jsonb(v_notification)),
      timeout_milliseconds:=30000
    );
    v_queued:=v_queued+1;
  end loop;
  return v_queued;
end $$;

revoke all on function private.enqueue_due_appointment_reminders() from public,anon,authenticated;
revoke all on function private.retry_pending_notification_pushes() from public,anon,authenticated;

-- A not-yet-delivered reminder for a future appointment can be corrected in
-- place. Existing delivered history remains an audit record.
update public.notifications n
set recipient_id=a.employee_id,push_attempts=0,last_push_error=null
from public.appointments a
join public.profiles assignee on assignee.id=a.employee_id and assignee.active
where n.appointment_id=a.id and n.kind='appointment_reminder'
  and n.recipient_id is distinct from a.employee_id and n.pushed_at is null
  and a.status='confirmed' and a.reminder_eligible and n.reminder_for=a.scheduled_at
  and a.scheduled_at>now()
  and not exists (
    select 1 from public.web_push_deliveries d
    where d.notification_id=n.id and d.status='sent'
  )
  and not exists (
    select 1 from public.notifications current_note
    where current_note.recipient_id=a.employee_id and current_note.appointment_id=a.id
      and current_note.kind='appointment_reminder' and current_note.reminder_for=n.reminder_for
  );
