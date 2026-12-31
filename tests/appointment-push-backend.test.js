const assert = require('node:assert/strict');
const fs = require('node:fs');

const notifications = fs.readFileSync('supabase/migrations/20260921113000_harden_web_push_appointment_notifications.sql', 'utf8');
const delivery = fs.readFileSync('supabase/migrations/20260921114500_sync_web_push_delivery_status.sql', 'utf8');

assert.match(notifications, /v_actor is distinct from new\.employee_id/, 'Kendi kendine atamada bildirim üretilmemeli');
assert.match(notifications, /values\(new\.employee_id,new\.id,'appointment'/, 'Yeni atama yalnız atanan çalışana yazılmalı');
assert.match(notifications, /on conflict do nothing/, 'Reminder tekrarında duplicate engellenmeli');
assert.match(notifications, /a\.status='confirmed'/, 'İptal randevu reminder kapsamı dışında kalmalı');
assert.match(notifications, /grant execute on function public\.claim_web_push_subscription.*authenticated/, 'Subscription claim yalnız giriş yapmış kullanıcıya açık olmalı');
assert.match(delivery, /d\.status='sent'/, 'Başarılı Web Push notification kaydına yansıtılmalı');
assert.match(delivery, /last_push_error/, 'Teslimat hatası notification kaydına yansıtılmalı');

const assignedReminder = fs.readFileSync('supabase/migrations/20261231051442_route_reminders_to_assignee.sql', 'utf8');
assert.match(assignedReminder, /select assignee\.id,a\.id,'appointment_reminder'/, 'Bir saatlik hatırlatma atanan çalışana gitmeli');
assert.match(assignedReminder, /assignee\.id=a\.employee_id and assignee\.active/, 'Yalnız aktif atanmış çalışan hatırlatma almalı');

const pushDispatcher = fs.readFileSync('supabase/functions/send-assignment-push/index.ts', 'utf8');
assert.match(pushDispatcher, /notification:\s*\{\s*title: notification\.title,\s*body: notification\.body,/, 'Hatırlatma başlığı ve içeriği FCM bildiriminde korunmalı');
assert.match(pushDispatcher, /reminderDedupeKey = `appointment_reminder_/, 'Hatırlatma tekrar koruması korunmalı');
assert.match(pushDispatcher, /appointment\.employee_id !== notification\.recipient_id/, 'Android gönderici eski yanlış alıcılı hatırlatmayı atlamalı');
assert.doesNotMatch(pushDispatcher, /whatsapp_url|https:\/\/wa\.me\//, 'Çalışan push bildirimi WhatsApp adresi taşımamalı');

console.log('PASS appointment assignment and reminder push backend');
