import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const migration = readFileSync(new URL('../supabase/migrations/20261211130000_cron_night_mode_and_history_retention.sql', import.meta.url), 'utf8');
const pushMigration = readFileSync(new URL('../supabase/migrations/20261211131000_skip_idle_web_push_dispatch.sql', import.meta.url), 'utf8');
const schedules = [
  ['day', '*', '5-20'],
  ['morning', '30-59', '4'],
  ['night', '*/5', '0-3,21-23'],
  ['dawn', '0-25/5', '4'],
];

function fieldMatches(spec, value) {
  return spec.split(',').some((segment) => {
    const [range, stepText] = segment.split('/');
    const step = stepText ? Number(stepText) : 1;
    if (range === '*') return value % step === 0;
    const [start, end] = range.includes('-') ? range.split('-').map(Number) : [Number(range), Number(range)];
    return value >= start && value <= end && (value - start) % step === 0;
  });
}

function jobsAtIstanbulTime(time) {
  const [hour, minute] = time.split(':').map(Number);
  const utcHour = (hour + 21) % 24;
  return schedules.filter(([, minutes, hours]) => fieldMatches(hours, utcHour) && fieldMatches(minutes, minute)).map(([name]) => name);
}

test('boundary and overnight schedule covers Istanbul time without duplicate jobs', () => {
  assert.deepEqual(jobsAtIstanbulTime('23:59'), ['day']);
  assert.deepEqual(jobsAtIstanbulTime('00:00'), ['night']);
  assert.deepEqual(jobsAtIstanbulTime('03:00'), ['night']);
  assert.deepEqual(jobsAtIstanbulTime('04:00'), ['night']);
  assert.deepEqual(jobsAtIstanbulTime('07:29'), []);
  assert.deepEqual(jobsAtIstanbulTime('07:30'), ['morning']);
  assert.deepEqual(jobsAtIstanbulTime('06:00'), ['night']);
  assert.deepEqual(jobsAtIstanbulTime('01:15'), ['night']);

  let runs = 0;
  for (let hour = 0; hour < 24; hour++) {
    for (let minute = 0; minute < 60; minute++) {
      const localTime = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
      const count = jobsAtIstanbulTime(localTime).length;
      assert.ok(count <= 1, `${localTime} has overlapping jobs`);
      runs += count;
    }
  }
  assert.equal(runs, 1080);
});

test('early and overnight appointments reach completion within five minutes', () => {
  const dueTimes = ['00:01', '01:02', '03:59', '06:01', '07:29', '07:30', '23:59'];
  for (const due of dueTimes) {
    const [hour, minute] = due.split(':').map(Number);
    const start = hour * 60 + minute;
    const delay = Array.from({ length: 5 }, (_, minutes) => minutes)
      .find((minutes) => {
        const at = (start + minutes) % 1440;
        return jobsAtIstanbulTime(`${String(Math.floor(at / 60)).padStart(2, '0')}:${String(at % 60).padStart(2, '0')}`).length > 0;
      });
    assert.ok(delay !== undefined, `${due} was not completed within five minutes`);
  }
});

test('retention and push gates preserve unfinished jobs and critical dispatch', () => {
  assert.match(migration, /end_time is not null/);
  assert.match(migration, /status = 'succeeded' and end_time < now\(\) - interval '24 hours'/);
  assert.match(migration, /status = 'failed' and end_time < now\(\) - interval '7 days'/);
  assert.match(migration, /limit 10000/);
  assert.match(migration, /'salon-modern-cron-history-cleanup',\s*'0 1 \* \* \*'/);
  assert.match(pushMigration, /d\.status in \('queued', 'failed'\)/);
  assert.match(pushMigration, /n\.created_at >= now\(\) - interval '6 hours'/);
  assert.match(pushMigration, /exception when others then\s*-- A failed preflight must not suppress a critical notification\.\s*return true;/);
});
