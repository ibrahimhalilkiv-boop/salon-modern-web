# Cron night mode and history retention, 11 December 2026

## Production baseline

Measured before the migration at 11:59 Europe/Istanbul:

- Database: 347,876,499 bytes (331.76 MiB).
- `cron.job_run_details`: 281,804,800 bytes including indexes (268.75 MiB); 885,040 rows at the first measurement.
- Expired successful runs: 877,551 at the first measurement; expired failed runs: 0.
- `cron.timezone`: `GMT`; Istanbul is GMT+3 throughout the year.
- Existing `salon-modern-auto-complete`: `* * * * *`, command `select private.auto_complete_due_appointments()`.
- Existing `salon-modern-retry-pending-push`: `* * * * *`, command `select private.retry_pending_notification_pushes();`.
- Existing `salon-modern-web-push-dispatch`: `* * * * *`, existing Vault-backed HTTP command.
- Other active jobs: `salon-modern-auto-daily-cash-close` (`5 21 * * *`), `salon-modern-meta-reminder-queue` (`*/5 * * * *`), `salon-modern-meta-dispatch` (`* * * * *`), `salon-modern-one-hour-reminders` (`* * * * *`), `salon-modern-ycloud-balance-monitor` (`0 3,9,15 * * *`), `salon-modern-auto-return-marketing` (`0 8 * * *`), `salon-modern-customer-return-digest` (`0 6 * * *`), `salon-ai-action-retention` (`29 2 * * *`), `salon-ai-history-retention` (`17 2 * * *`).

The two push jobs stay at one minute because reminder delivery and online booking notifications depend on them. Appointment completion is idempotent for already completed appointments and locks due rows with `SKIP LOCKED`.

## Scheduling and retention

The original completion job runs every minute during 08:00–23:59 Istanbul. The morning companion runs 07:30–07:59. The night and dawn companions run every five minutes during 00:00–07:29. Each invocation checks due confirmed appointments directly, so date-specific hours and overnight appointments need no code change. A completion in the night window can be delayed by up to five minutes.

The history cleanup runs daily at 04:00 Istanbul (01:00 GMT), removes at most 10,000 completed expired runs per invocation, and keeps unfinished runs. One batch is enough for the normal daily volume; the initial historical backlog is removed with separate bounded transactions.

The minute web push cron remains active. Its database preflight calls the Edge Function only when a delivery is ready to retry or a notification from the last six hours has no delivery for an active subscription. On a preflight error it calls the Edge Function, preserving notification delivery. The deployed `web-push-dispatch` source matched the repository copy when inspected.

## Verified production result

- Live Supabase migrations: `20261211090556_cron_night_mode_and_history_retention` and `20261211091052_skip_idle_web_push_dispatch`. Repository filenames use these recorded versions.
- 877,592 expired runs were removed in 10,000-row transactions, followed by 5 more records that crossed the 24-hour cutoff during verification.
- `VACUUM FULL cron.job_run_details` ran as a standalone statement outside a migration transaction. No active long transaction or lock waiter was present before it started.
- Database after compaction: 68,381,843 bytes (65.21 MiB), down 279,494,656 bytes (266.55 MiB, 80.34%) from baseline.
- Cron history table after compaction: 2,301,952 bytes, down 279,502,848 bytes. 7,496 current rows remained at measurement, with zero expired completed or unfinished rows.
- Theoretical schedule volume is 7,496 runs per day before and 7,137 after, including the daily cleanup job; across 30 days it is 224,880 before and 214,110 after. Actual counts can vary with delayed or failed scheduler runs. Idle web push Edge calls are skipped but its cron run count remains one per minute.
- Tests: `node --test tests/cron-night-mode.test.mjs` passed; live cron schedules and the private function privileges were checked; a manual cleanup invocation removed a bounded batch and a later invocation found only 5 newly expired rows. The first scheduled 04:00 cleanup has not occurred yet. Live booking creation and push delivery were not simulated because they would create real customer messages.

## Rollback

Run the following SQL as a database administrator if the new schedule causes a problem. The cleanup function can remain in place harmlessly; unscheduling stops deletions. Deleted historical run records cannot be restored without a database backup.

```sql
select cron.alter_job(
  job_id := (select jobid from cron.job where jobname = 'salon-modern-auto-complete'),
  schedule := '* * * * *'
);
select cron.unschedule('salon-modern-auto-complete-morning');
select cron.unschedule('salon-modern-auto-complete-night');
select cron.unschedule('salon-modern-auto-complete-dawn');
select cron.unschedule('salon-modern-cron-history-cleanup');
```

To restore the previous unconditional web push Edge dispatch, run:

```sql
select cron.alter_job(
  job_id := (select jobid from cron.job where jobname = 'salon-modern-web-push-dispatch'),
  command := $$select net.http_post(
    url := 'https://oxuwwjsakhcqimjsfris.supabase.co/functions/v1/web-push-dispatch',
    headers := jsonb_build_object(
      'Content-Type','application/json',
      'x-salon-push-secret',
      (select decrypted_secret from vault.decrypted_secrets where name='web_push_dispatch_secret' limit 1)
    ),
    body := '{"action":"dispatch"}'::jsonb,
    timeout_milliseconds := 30000
  );$$
);
```

No application deploy is needed: all changes are database cron schedules and two private database functions.
