-- Keep the minute schedule for time-critical online booking and reminder push.
-- Avoid invoking the Edge Function when it has no new delivery to create and
-- no queued or retryable delivery ready to send.

create or replace function private.web_push_dispatch_needed()
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
begin
  return
    exists (
      select 1
      from public.web_push_deliveries d
      where d.status in ('queued', 'failed')
        and d.next_attempt_at <= now()
        and d.attempt_count < 3
    )
    or exists (
      select 1
      from public.notifications n
      join public.web_push_subscriptions s
        on s.user_id = n.recipient_id and s.active
      where n.created_at >= now() - interval '6 hours'
        and not exists (
          select 1
          from public.web_push_deliveries d
          where d.notification_id = n.id
            and d.subscription_id = s.id
        )
    );
exception when others then
  -- A failed preflight must not suppress a critical notification.
  return true;
end
$function$;

revoke all on function private.web_push_dispatch_needed() from public, anon, authenticated;

do $guard$
begin
  if not exists (
    select 1 from cron.job
    where jobname = 'salon-modern-web-push-dispatch'
      and schedule = '* * * * *'
      and command like '%functions/v1/web-push-dispatch%'
      and command like '%web_push_dispatch_secret%'
  ) then
    raise exception 'Existing web push cron job differs from expected source';
  end if;
end
$guard$;

select cron.alter_job(
  job_id := (select jobid from cron.job where jobname = 'salon-modern-web-push-dispatch'),
  command := $$
    select case when private.web_push_dispatch_needed() then net.http_post(
      url := 'https://oxuwwjsakhcqimjsfris.supabase.co/functions/v1/web-push-dispatch',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-salon-push-secret',
        (select decrypted_secret from vault.decrypted_secrets where name = 'web_push_dispatch_secret' limit 1)
      ),
      body := '{"action":"dispatch"}'::jsonb,
      timeout_milliseconds := 30000
    ) end;
  $$
);
