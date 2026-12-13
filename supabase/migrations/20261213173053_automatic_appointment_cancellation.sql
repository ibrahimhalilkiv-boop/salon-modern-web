set lock_timeout = '5s';

-- Only the scheduled job changes an appointment into a realized service.
create or replace function private.require_automatic_appointment_outcome()
returns trigger language plpgsql security invoker
set search_path=pg_catalog,public,private as $$
begin
  if auth.uid() is not null and new.status in ('completed','no_show') then
    if tg_op='INSERT' then
      raise exception 'Randevular yalnız sistem tarafından otomatik işlenir.' using errcode='42501';
    elsif old.status is distinct from new.status then
      raise exception 'Randevular yalnız sistem tarafından otomatik işlenir.' using errcode='42501';
    end if;
  end if;
  return new;
end $$;
revoke all on function private.require_automatic_appointment_outcome() from public,anon,authenticated;
drop trigger if exists appointments_require_automatic_outcome on public.appointments;
create trigger appointments_require_automatic_outcome
before insert or update of status on public.appointments
for each row execute function private.require_automatic_appointment_outcome();

revoke all on function public.complete_appointment(uuid) from public,anon,authenticated;
revoke all on function public.mark_appointment_no_show(uuid) from public,anon,authenticated;
revoke all on function public.undo_appointment_no_show(uuid,text) from public,anon,authenticated;

-- Cancellation remains owner-scoped and works after the scheduled job has run.
create or replace function public.cancel_appointment(p_appointment_id uuid,p_reason text default null)
returns jsonb language plpgsql security definer
set search_path=pg_catalog,public,private as $function$
declare
  v_actor uuid:=auth.uid();
  v_row public.appointments%rowtype;
begin
  if v_actor is null or not private.is_active_salon_user() then
    raise exception 'Aktif personel oturumu gerekli.' using errcode='42501';
  end if;
  select * into v_row from public.appointments where id=p_appointment_id for update;
  if not found then raise exception 'Randevu bulunamadı.'; end if;
  if not private.is_manager() and v_row.employee_id is distinct from v_actor then
    raise exception 'Bu randevuyu iptal etme yetkiniz yok.' using errcode='42501';
  end if;
  if v_row.status='cancelled' then
    return jsonb_build_object('id',v_row.id,'status',v_row.status,'cancelled_at',v_row.cancelled_at,'replayed',true);
  end if;
  if v_row.status not in ('confirmed','completed') then
    raise exception 'Yalnız aktif veya tamamlanan randevu iptal edilebilir.';
  end if;
  update public.appointments set status='cancelled',staff_overlap_override=false,
    cancellation_reason=nullif(left(trim(coalesce(p_reason,'')),500),'')
  where id=v_row.id returning * into v_row;
  return jsonb_build_object('id',v_row.id,'status',v_row.status,
    'cancelled_at',v_row.cancelled_at,'cancellation_source',v_row.cancellation_source);
end $function$;
revoke all on function public.cancel_appointment(uuid,text) from public,anon;
grant execute on function public.cancel_appointment(uuid,text) to authenticated;
