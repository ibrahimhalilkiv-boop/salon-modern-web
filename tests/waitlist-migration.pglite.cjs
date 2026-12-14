const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require(path.join(process.argv[2], 'node_modules', '@electric-sql', 'pglite'));

(async () => {
  const db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create table public.services(id uuid primary key);
    create table public.profiles(id uuid primary key);`);
  await db.exec(fs.readFileSync('supabase/migrations/20261214074151_salon_waitlist.sql', 'utf8'));
  const row = `('Ayşe Yılmaz','905551112233','00000000-0000-0000-0000-000000000001','2027-01-10T14:00:00+03:00')`;
  await db.exec(`insert into public.services values ('00000000-0000-0000-0000-000000000001');
    insert into public.booking_waitlist(customer_name,phone_normalized,service_id,desired_at) values ${row};`);
  await assert.rejects(db.exec(`insert into public.booking_waitlist(customer_name,phone_normalized,service_id,desired_at) values ${row}`), /duplicate key/);
  await db.exec(`update public.booking_waitlist set status='closed' where phone_normalized='905551112233';
    insert into public.booking_waitlist(customer_name,phone_normalized,service_id,desired_at) values ${row};`);
  const result = await db.query(`select status from public.booking_waitlist order by created_at`);
  assert.deepEqual(result.rows.map(item => item.status).sort(), ['closed', 'waiting']);
  await db.close();
  console.log('Waitlist migration constraints passed');
})().catch(error => { console.error(error); process.exitCode = 1; });

