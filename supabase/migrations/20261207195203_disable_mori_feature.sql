-- Retire MORI without deleting historical alerts or customer data.
select cron.unschedule(jobname)
from cron.job
where jobname in ('mori-proactive-scan', 'mori-daily-tick', 'mori-proactive-retention');

update public.mori_follow_settings
set enabled = false
where enabled = true;

update public.notifications
set read_at = now()
where kind = 'mori_alert' and read_at is null;
