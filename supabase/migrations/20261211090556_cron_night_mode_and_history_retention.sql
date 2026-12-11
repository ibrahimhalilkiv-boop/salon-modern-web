-- Cron runs in GMT on this project. 21:00-04:29 GMT is 00:00-07:29 Istanbul.
-- Keep push and reminder jobs unchanged: both carry time-sensitive notifications.

do $guard$
declare
  v_job cron.job%rowtype;
begin
  if current_setting('cron.timezone') not in ('GMT', 'UTC', 'Etc/UTC') then
    raise exception 'Unexpected cron timezone: %', current_setting('cron.timezone');
  end if;

  select * into v_job from cron.job where jobname = 'salon-modern-auto-complete';
  if not found or v_job.command not like '%private.auto_complete_due_appointments()%' then
    raise exception 'Existing appointment completion cron job differs from expected source';
  end if;
end
$guard$;

-- Each invocation deletes at most 10,000 completed runs in a short transaction.
-- The primary-key order avoids repeatedly scanning the newest rows first.
create or replace function private.cleanup_cron_job_run_details()
returns integer
language plpgsql
security definer
set search_path = pg_catalog, cron
as $function$
declare
  v_deleted integer := 0;
begin
  if not pg_try_advisory_xact_lock(431001, 1) then
    return 0;
  end if;

  with expired as (
    select runid
    from cron.job_run_details
    where end_time is not null
      and (
        (status = 'succeeded' and end_time < now() - interval '24 hours')
        or (status = 'failed' and end_time < now() - interval '7 days')
      )
    order by runid
    limit 10000
    for update skip locked
  )
  delete from cron.job_run_details d
  using expired e
  where d.runid = e.runid;

  get diagnostics v_deleted = row_count;
  return v_deleted;
end
$function$;

revoke all on function private.cleanup_cron_job_run_details() from public, anon, authenticated;

-- Existing minute job covers 08:00-23:59 Istanbul; the morning companion
-- covers 07:30-07:59. During the night, due appointments are checked every
-- five minutes. This also covers early openings and overnight appointments
-- regardless of later changes to booking schedule overrides.
select cron.alter_job(
  job_id := (select jobid from cron.job where jobname = 'salon-modern-auto-complete'),
  schedule := '* 5-20 * * *'
);

select cron.schedule(
  'salon-modern-auto-complete-morning',
  '30-59 4 * * *',
  'select private.auto_complete_due_appointments()'
);

select cron.schedule(
  'salon-modern-auto-complete-night',
  '*/5 0-3,21-23 * * *',
  'select private.auto_complete_due_appointments()'
);

select cron.schedule(
  'salon-modern-auto-complete-dawn',
  '0-25/5 4 * * *',
  'select private.auto_complete_due_appointments()'
);

-- 01:00 GMT = 04:00 Europe/Istanbul throughout the year.
select cron.schedule(
  'salon-modern-cron-history-cleanup',
  '0 1 * * *',
  'select private.cleanup_cron_job_run_details()'
);
