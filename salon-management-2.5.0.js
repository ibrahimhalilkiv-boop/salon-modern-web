(function () {
  'use strict';
  const db = window.salonDb;
  const labels = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'];
  const pageIds = { staff: 'managementStaff', services: 'managementServices', settings: 'managementSettings', reports: 'managementReports', notifications: 'managementNotifications' };
  const staffState = { people: [], services: [], hours: [], assignments: [], closures: [], emails: {}, selected: '' };
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  const money = (value) => new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY' }).format(Number(value || 0));
  const manager = () => typeof currentUser !== 'undefined' && currentUser?.role === 'yonetici';
  const toast = (title, detail) => window.showAppToast?.(title, detail);
  const currentDate = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul' }).format(new Date());
  const page = (id) => document.getElementById(id);
  const minutes = (clock) => { const parts = String(clock || '').split(':').map(Number); return parts[0] * 60 + parts[1]; };
  const clock = (value) => `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`;
  const requireOk = (result) => { if (result.error) throw result.error; return result.data; };
  const header = (title, description) => `<div class="management-heading"><div><small>SALON MODERN</small><h1 class="page-title">${title}</h1><p>${description}</p></div></div>`;

  async function scheduleWarning(dates, startTime, duration, employeeId) {
    const hours = requireOk(await db.from('staff_work_hours').select('weekday,start_min,end_min').eq('employee_id', employeeId)) || [];
    const start = minutes(startTime);
    const windows = dates.map((date) => ({ date, from: new Date(remoteSchedule(date, startTime)).getTime() }));
    const first = new Date(Math.min(...windows.map((item) => item.from))).toISOString();
    const last = new Date(Math.max(...windows.map((item) => item.from + duration * 60000))).toISOString();
    const closures = requireOk(await db.from('closed_time_slots').select('starts_at,ends_at').eq('employee_id', employeeId).lt('starts_at', last).gt('ends_at', first)) || [];
    for (const date of dates) {
      const weekday = new Date(`${date}T12:00:00+03:00`).getUTCDay();
      const onShift = hours.some((hour) => Number(hour.weekday) === weekday && start >= hour.start_min && start + duration <= hour.end_min);
      if (!onShift) return `${date} ${startTime}: çalışanın mesaisi veya molası dışında.`;
      const from = windows.find((item) => item.date === date).from;
      if (closures.some((slot) => from < new Date(slot.ends_at).getTime() && from + duration * 60000 > new Date(slot.starts_at).getTime())) return `${date} ${startTime}: çalışanın izinli / kapalı saati.`;
    }
    return '';
  }
  window.SalonManagement = { scheduleWarning };

  function installPages() {
    const app = page('app');
    if (!app) return;
    Object.entries(pageIds).forEach(([key, id]) => {
      if (page(id)) return;
      const section = document.createElement('section');
      section.id = id;
      section.className = 'page management-page';
      section.innerHTML = `<div class="content" id="${id}Content"></div>`;
      app.appendChild(section);
    });
    page('managementStaffContent').innerHTML = header('Çalışanlar', 'Profil, hizmet, mesai ve izin yönetimi.') + '<div class="management-loading">Çalışanlar yükleniyor…</div>';
    page('managementServicesContent').innerHTML = header('Hizmetler', 'Hizmet adları, süreleri ve ücretleri.');
    page('managementSettingsContent').innerHTML = header('Ayarlar', 'İşletme bilgileri ve randevu kuralları.') + '<div class="management-loading">Ayarlar yükleniyor…</div>';
    page('managementReportsContent').innerHTML = header('Raporlar', 'Randevu ve finans verilerini inceleyin.') + '<div class="management-loading">Raporlar yükleniyor…</div>';
    page('managementNotificationsContent').innerHTML = header('Bildirimler', 'Atamalar, değişiklikler ve hatırlatmalar.') + '<div class="management-loading">Bildirimler yükleniyor…</div>';
  }

  function menuButton(id, label, target) {
    let button = page(id);
    if (!button) {
      button = document.createElement('button'); button.id = id; button.type = 'button'; button.className = 'menu-item management-menu-item';
      button.addEventListener('click', () => { window.closeDrawer?.(); window.showPage(target); });
    }
    button.textContent = label;
    return button;
  }
  function installMenu() {
    const drawer = document.querySelector('#drawerLayer .drawer');
    if (!drawer) return;
    const account = drawer.querySelector("[onclick=\"drawerPage('admin')\"]");
    const existingStaff = drawer.querySelector("[onclick=\"drawerPage('team')\"]");
    const existingReports = drawer.querySelector("[onclick=\"drawerPage('statistics')\"]");
    existingStaff?.remove();
    existingReports?.remove();
    ['managementMenuReports', 'managementMenuNotifications'].forEach((id) => page(id)?.remove());
    const anchor = account || drawer.lastChild;
    drawer.insertBefore(menuButton('managementMenuSettings', '⚙   Salon Ayarları', pageIds.settings), anchor);
    page('managementMenuSettings').hidden = !manager();
    if (account) account.textContent = '♙   Hesabım';
    const services = menuButton('managementMenuServices', '✦   Hizmetler', pageIds.services);
    const staff = menuButton('managementMenuStaff', '♙   Çalışanlar', pageIds.staff);
    drawer.append(services, staff);
    services.hidden = staff.hidden = !manager();
    const home = document.querySelector('#home .phase2-home-top h1');
    if (home) home.textContent = 'Bugün';
  }

  function moveServices() {
    const target = page('managementServicesContent'), area = page('serviceAdminArea');
    if (target && area && area.parentElement !== target) target.appendChild(area);
  }
  const previousRenderUsers = window.renderUsers;
  if (previousRenderUsers) window.renderUsers = function () {
    const result = previousRenderUsers.apply(this, arguments);
    moveServices();
    return result;
  };
  const organizationStyle = document.createElement('style');
  organizationStyle.textContent = '#adminControls > .user-tools,#adminControls > .section:first-of-type,#adminControls > #usersList,#managementMenuServices[hidden],#managementMenuStaff[hidden]{display:none!important}';
  document.head.appendChild(organizationStyle);

  function selectedPerson() { return staffState.people.find((person) => person.id === staffState.selected); }
  function dayRows(day) {
    return staffState.hours.filter((row) => row.employee_id === staffState.selected && Number(row.weekday) === day).sort((a, b) => a.start_min - b.start_min);
  }
  function renderStaff() {
    const holder = page('managementStaffContent'); if (!holder) return;
    const person = selectedPerson();
    const directory = staffState.people.map((item) => `<button type="button" class="management-person ${item.id === staffState.selected ? 'selected' : ''}" data-person="${esc(item.id)}"><span class="management-avatar" style="background:${/^#[0-9a-f]{6}$/i.test(item.calendar_color || '') ? item.calendar_color : '#9c8062'}">${esc(item.full_name?.[0] || '?')}</span><span><strong>${esc(item.full_name)}</strong><small>${esc(item.role === 'manager' ? 'Yönetici' : 'Çalışan')} · ${item.active ? 'Aktif' : 'Pasif'}</small></span><span>›</span></button>`).join('');
    const days = person ? [1, 2, 3, 4, 5, 6, 0].map((day) => { const rows = dayRows(day); return `<div class="management-day" data-weekday="${day}"><label class="management-check"><input type="checkbox" class="day-enabled" ${rows.length ? 'checked' : ''}>${labels[day]}</label><input aria-label="${labels[day]} başlangıç" class="day-start" type="time" value="${clock(rows[0]?.start_min ?? 510)}"><input aria-label="${labels[day]} bitiş" class="day-end" type="time" value="${clock(rows.at(-1)?.end_min ?? 1200)}"><label class="management-break">Mola <input aria-label="${labels[day]} mola başlangıcı" class="break-start" type="time" value="${rows.length > 1 ? clock(rows[0].end_min) : ''}">–<input aria-label="${labels[day]} mola bitişi" class="break-end" type="time" value="${rows.length > 1 ? clock(rows[1].start_min) : ''}"></label></div>`; }).join('') : '';
    const services = person ? staffState.services.filter((item) => item.active).map((item) => `<label class="management-service"><input type="checkbox" value="${esc(item.id)}" ${staffState.assignments.some((row) => row.employee_id === person.id && row.service_id === item.id) ? 'checked' : ''}>${esc(item.name)}</label>`).join('') : '';
    const closures = person ? staffState.closures.filter((row) => row.employee_id === person.id).map((row) => `<div class="management-list-row"><span>${esc(new Date(row.starts_at).toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul' }))} – ${esc(new Date(row.ends_at).toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul' }))}<small>${esc(row.note || 'İzin / kapalı saat')}</small></span><button type="button" data-delete-closure="${esc(row.id)}">Kaldır</button></div>`).join('') : '';
    holder.innerHTML = header('Çalışanlar', 'Profil, hizmet, mesai ve izin yönetimi.') + `<div class="management-toolbar"><button type="button" id="managementAddStaff" class="management-primary">＋ Çalışan ekle</button><button type="button" id="managementReloadStaff">Yenile</button></div><div class="management-two-column"><div class="management-panel"><h2>${staffState.people.length} çalışan</h2>${directory || '<p>Henüz çalışan yok.</p>'}</div><div class="management-panel management-detail">${person ? `<h2>${esc(person.full_name)}</h2><p>${esc(staffState.emails[person.id] || 'E-posta tanımlı değil')} · ${person.active ? 'Aktif' : 'Pasif'}</p><form id="managementProfileForm" class="management-form"><label>Ad soyad<input name="fullName" value="${esc(person.full_name)}" required></label><label>Telefon<input name="phone" type="tel" value="${esc(person.contact_phone || '')}"></label><div class="management-fields"><label>Rol<select name="role"><option value="employee" ${person.role === 'employee' ? 'selected' : ''}>Çalışan</option><option value="manager" ${person.role === 'manager' ? 'selected' : ''}>Yönetici</option></select></label><label>Prim yüzdesi<input name="commission" type="number" min="0" max="100" step="0.01" value="${Number(person.commission_pct || 0)}"></label><label>Takvim rengi<input name="color" type="color" value="${/^#[0-9a-f]{6}$/i.test(person.calendar_color || '') ? person.calendar_color : '#9c8062'}"></label></div><label>Yeni şifre <small>(değişmeyecekse boş bırakın)</small><input name="password" type="password" minlength="8"></label><label class="management-check"><input name="active" type="checkbox" ${person.active ? 'checked' : ''}>Hesap aktif</label><button class="management-primary">Profili kaydet</button></form><h3>Hizmetler</h3><form id="managementScheduleForm"><div class="management-service-grid">${services || '<p>Aktif hizmet yok.</p>'}</div><h3>Haftalık mesai</h3><div class="management-days">${days}</div><button class="management-primary">Hizmetleri ve mesaiyi kaydet</button></form><h3>İzin ve kapalı saatler</h3><div>${closures || '<p>Gelecek izin yok.</p>'}</div><form id="managementClosureForm" class="management-form"><label>Tarih<input name="date" type="date" min="${currentDate()}" required></label><div class="management-fields"><label>Başlangıç<input name="start" type="time" value="09:00" required></label><label>Bitiş<input name="end" type="time" value="18:00" required></label></div><label>Not<input name="note" maxlength="200" placeholder="İzin nedeni"></label><button>İzin / kapalı saat ekle</button></form>` : '<p>Detaylarını görmek için bir çalışan seçin.</p>'}</div></div>`;
    if (person) {
      holder.querySelector('#managementProfileForm input[name="phone"]')?.closest('label')?.insertAdjacentHTML('afterend',
        `<label>Giriş e-postası <small>(hesaba ait gerçek adres)</small><input name="email" type="email" autocomplete="off" required placeholder="ad@ornek.com" value="${esc(staffState.emails[person.id] || '')}"></label>`);
    }
    if (person && person.id !== currentUser?.id) {
      holder.querySelector('#managementProfileForm')?.insertAdjacentHTML('afterend',
        '<div class="management-delete-zone"><p>Çalışan hesabını kalıcı olarak kaldırır. Geçmiş randevu ve finans kayıtları anonim olarak korunur.</p><button type="button" id="managementDeleteStaff" class="management-danger">Çalışanı kalıcı olarak sil</button></div>');
    }
  }
  async function loadStaff() {
    if (!manager()) return;
    const results = await Promise.all([
      db.from('profiles').select('id,username,full_name,role,commission_pct,active,calendar_color,contact_phone').neq('username', 'salon.modern').is('deleted_at', null).order('full_name'),
      db.from('services').select('id,name,active').order('name'), db.from('staff_work_hours').select('*'),
      db.from('staff_service_assignments').select('*'), db.from('closed_time_slots').select('id,employee_id,starts_at,ends_at,note').gte('ends_at', new Date().toISOString()).order('starts_at'),
    ]);
    staffState.people = requireOk(results[0]) || []; staffState.services = requireOk(results[1]) || [];
    staffState.hours = requireOk(results[2]) || []; staffState.assignments = requireOk(results[3]) || []; staffState.closures = requireOk(results[4]) || [];
    const session = requireOk(await db.auth.getSession())?.session;
    if (!session) throw Error('Oturum süresi doldu.');
    const emailResult = await db.functions.invoke('manage-salon-members', { headers: { Authorization: `Bearer ${session.access_token}` }, body: { action: 'list_emails' } });
    if (emailResult.error || emailResult.data?.error) throw Error(emailResult.data?.error || emailResult.error?.message || 'Giriş e-postaları yüklenemedi.');
    staffState.emails = Object.fromEntries((emailResult.data?.members || []).map((person) => [person.id, person.email || '']));
    if (!staffState.people.some((item) => item.id === staffState.selected)) staffState.selected = staffState.people[0]?.id || '';
    renderStaff();
  }
  async function saveProfile(form) {
    const person = selectedPerson(); if (!person) return;
    const fields = new FormData(form); const role = fields.get('role'); const active = fields.has('active');
    const email = String(fields.get('email') || '').trim().toLowerCase();
    if (staffState.emails[person.id] && !email) throw Error('Giriş e-postası boş bırakılamaz. Adresi değiştirebilirsiniz.');
    const session = requireOk(await db.auth.getSession())?.session;
    if (!session) throw Error('Oturum süresi doldu.');
    const result = await db.functions.invoke('manage-salon-members', { headers: { Authorization: `Bearer ${session.access_token}` }, body: {
      action: 'update', id: person.id, full_name: String(fields.get('fullName')).trim(), role,
      commission_pct: Number(fields.get('commission')), active, password: String(fields.get('password') || ''),
      contact_phone: String(fields.get('phone') || '').trim(), calendar_color: String(fields.get('color')),
    } });
    if (result.error || result.data?.error) throw Error(result.data?.error || result.error?.message || 'Profil kaydedilemedi.');
    if (email && email !== staffState.emails[person.id]) {
      const emailUpdate = await db.functions.invoke('manage-salon-members', { headers: { Authorization: `Bearer ${session.access_token}` }, body: { action: 'set_email', id: person.id, email } });
      if (emailUpdate.error || emailUpdate.data?.error) throw Error(emailUpdate.data?.error || emailUpdate.error?.message || 'Profil kaydedildi fakat e-posta değiştirilemedi.');
    }
    await loadStaff(); toast('Çalışan güncellendi', person.full_name);
  }
  async function deleteStaff(button) {
    const person = selectedPerson();
    if (!person || person.id === currentUser?.id) return;
    const confirmation = window.prompt(`${person.full_name} adlı çalışanın hesabı kalıcı olarak silinecek. Geçmiş randevu ve finans kayıtları anonim olarak korunacak. Onaylamak için çalışanın adını aynen yazın:`, '');
    if (confirmation === null) return;
    if (confirmation.trim() !== person.full_name.trim()) throw Error('Çalışan adı eşleşmedi; silme iptal edildi.');
    const session = requireOk(await db.auth.getSession())?.session;
    if (!session) throw Error('Oturum süresi doldu.');
    button.disabled = true;
    try {
      const result = await db.functions.invoke('manage-salon-members', { headers: { Authorization: `Bearer ${session.access_token}` }, body: { action: 'permanent_delete', id: person.id } });
      if (result.error || result.data?.error) throw Error(result.data?.error || result.error?.message || 'Çalışan silinemedi.');
      staffState.selected = '';
      await loadStaff();
      toast('Çalışan kalıcı olarak silindi', person.full_name);
    } finally { if (document.contains(button)) button.disabled = false; }
  }
  async function saveSchedule(form) {
    const person = selectedPerson(); if (!person) return;
    const hours = [];
    form.querySelectorAll('.management-day').forEach((row) => {
      if (!row.querySelector('.day-enabled').checked) return;
      const day = Number(row.dataset.weekday), start = minutes(row.querySelector('.day-start').value), end = minutes(row.querySelector('.day-end').value);
      const breakStartText = row.querySelector('.break-start').value, breakEndText = row.querySelector('.break-end').value;
      if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end || Boolean(breakStartText) !== Boolean(breakEndText)) throw Error(`${labels[day]} saatlerini kontrol edin.`);
      if (breakStartText) { const b1 = minutes(breakStartText), b2 = minutes(breakEndText); if (!(start < b1 && b1 < b2 && b2 < end)) throw Error(`${labels[day]} mola saatlerini kontrol edin.`); hours.push({ weekday: day, startMin: start, endMin: b1 }, { weekday: day, startMin: b2, endMin: end }); }
      else hours.push({ weekday: day, startMin: start, endMin: end });
    });
    const services = Array.from(form.querySelectorAll('.management-service input:checked')).map((input) => input.value);
    requireOk(await db.rpc('save_staff_schedule', { p_employee: person.id, p_hours: hours, p_services: services }));
    await loadStaff(); toast('Mesai kaydedildi', person.full_name);
  }
  async function saveClosure(form) {
    const person = selectedPerson(); if (!person) return;
    const fields = new FormData(form); const date = String(fields.get('date')), start = String(fields.get('start')), end = String(fields.get('end'));
    if (!date || !start || !end || start >= end) throw Error('İzin başlangıcı bitişten önce olmalı.');
    requireOk(await db.from('closed_time_slots').insert({ employee_id: person.id, starts_at: remoteSchedule(date, start), ends_at: remoteSchedule(date, end), note: String(fields.get('note') || '').trim(), created_by: currentUser.id }));
    await loadStaff(); toast('İzin eklendi', person.full_name);
  }

  async function loadSettings() {
    if (!manager()) return;
    const settings = requireOk(await db.from('booking_settings').select('salon_name,salon_address,salon_phone,online_booking_enabled,default_open_time,default_close_time,instagram_url,google_maps_url,google_review_url,appointment_reminder_minutes').eq('id', true).single());
    page('managementSettingsContent').innerHTML = header('Salon Ayarları', 'İşletme bilgileri ve çalışma saatleri.') + `<div class="management-two-column"><form id="managementSettingsForm" class="management-panel management-form"><h2>İşletme bilgileri</h2><label>Salon adı<input name="name" value="${esc(settings.salon_name)}" required maxlength="100"></label><label>Adres<input name="address" value="${esc(settings.salon_address)}" maxlength="300"></label><label>Telefon<input name="phone" type="tel" value="${esc(settings.salon_phone)}" maxlength="30"></label><label>Instagram bağlantısı<input name="instagram" type="url" value="${esc(settings.instagram_url)}"></label><label>Harita bağlantısı<input name="maps" type="url" value="${esc(settings.google_maps_url)}"></label><label>Google yorum bağlantısı<input name="review" type="url" value="${esc(settings.google_review_url)}"></label><button class="management-primary">Bilgileri kaydet</button></form><form id="managementBookingForm" class="management-panel management-form"><h2>Online randevu</h2><label class="management-check"><input name="enabled" type="checkbox" ${settings.online_booking_enabled ? 'checked' : ''}>Online randevu açık</label><label>Randevu hatırlatması <small>(mevcut sistem kuralı)</small><input value="${Number(settings.appointment_reminder_minutes || 60)} dakika" readonly></label><button class="management-primary">Randevu ayarlarını kaydet</button><div class="management-links"><button type="button" data-management-link="pushSettings">Bildirim ayarları ›</button></div></form></div>`;
  }
  async function saveSettings(form, booking) {
    const fields = new FormData(form); const update = booking ? {
      online_booking_enabled: fields.has('enabled'),
    } : { salon_name: String(fields.get('name')).trim(), salon_address: String(fields.get('address')).trim(), salon_phone: String(fields.get('phone')).trim(), instagram_url: String(fields.get('instagram')).trim(), google_maps_url: String(fields.get('maps')).trim(), google_review_url: String(fields.get('review')).trim() };
    if (!booking && update.salon_name.length < 2) throw Error('Salon adını kontrol edin.');
    if (!booking && ![update.instagram_url, update.google_maps_url, update.google_review_url].every((url) => /^https:\/\//i.test(url))) throw Error('Bağlantılar https:// ile başlamalı.');
    requireOk(await db.from('booking_settings').update({ ...update, updated_at: new Date().toISOString(), updated_by: currentUser.id }).eq('id', true).select('id').single());
    await loadSettings(); toast('Ayarlar kaydedildi', booking ? 'Randevu kuralları güncellendi.' : 'İşletme bilgileri güncellendi.');
  }

  async function loadReports() {
    if (!manager()) return;
    const holder = page('managementReportsContent'), previousFrom = holder.querySelector('[name=from]')?.value, previousTo = holder.querySelector('[name=to]')?.value, previousStaff = holder.querySelector('[name=employee]')?.value;
    const from = previousFrom || `${currentDate().slice(0, 7)}-01`, to = previousTo || currentDate();
    if (from > to) throw Error('Başlangıç tarihi bitişten sonra olamaz.');
    const people = requireOk(await db.from('profiles').select('id,full_name').neq('username', 'salon.modern').is('deleted_at', null).order('full_name')) || [];
    const report = requireOk(await db.rpc('salon_management_report', { p_start: from, p_end: to, p_employee: previousStaff || null }));
    const finance = report.finance || {}, staffRows = report.staff || [];
    const metric = (name, value, note) => `<div class="management-metric"><small>${name}</small><strong>${value}</strong>${note ? `<span>${note}</span>` : ''}</div>`;
    holder.innerHTML = header('Raporlar', 'Randevu, ekip ve salon finansı.') + `<form id="managementReportForm" class="management-filters"><label>Başlangıç<input name="from" type="date" value="${esc(from)}"></label><label>Bitiş<input name="to" type="date" value="${esc(to)}"></label><label>Çalışan<select name="employee"><option value="">Tüm ekip</option>${people.map((item) => `<option value="${esc(item.id)}" ${item.id === previousStaff ? 'selected' : ''}>${esc(item.full_name)}</option>`).join('')}</select></label><button class="management-primary">Göster</button></form><div class="management-metrics">${metric('Randevu', Number(report.appointmentTotal || 0), previousStaff ? 'Seçili çalışan' : 'Tüm ekip')}${metric('Hizmet cirosu', money(finance.service_turnover), 'Salon geneli')}${metric('Ürün cirosu', money(finance.product_turnover), 'Salon geneli')}${metric('Tahsilat', money(Number(finance.gross_turnover || 0) - Number(finance.unpaid_debt_amount || 0) + Number(finance.debt_collections || 0)), 'Salon geneli')}${metric('Açık borç', money(finance.unpaid_debt_amount), 'Salon geneli')}${metric('Prim', money(finance.commission_total), 'Salon geneli')}${metric('Gider', money(finance.all_expenses), 'Salon geneli')}${metric('Fon bakiyesi', money(finance.fund_closing_balance), 'Salon geneli')}</div><div class="management-two-column"><section class="management-panel"><h2>Çalışan performansı</h2>${staffRows.map((row) => `<div class="management-list-row"><span><strong>${esc(row.name)}</strong><small>${Number(row.appointmentCount)} randevu · ${Math.round(Number(row.bookedMinutes) / 60)} saat / ${Math.round(Number(row.capacityMinutes) / 60)} saat mesai</small></span><b>%${Number(row.capacityMinutes) ? Math.round(Number(row.bookedMinutes) / Number(row.capacityMinutes) * 100) : 0}</b></div>`).join('') || '<p>Bu aralıkta çalışan yok.</p>'}</section><section class="management-panel"><h2>Randevu durumları</h2>${(report.statuses || []).map((row) => `<div class="management-list-row"><span>${esc(row.name)}</span><b>${Number(row.count)}</b></div>`).join('') || '<p>Randevu yok.</p>'}<h2>Hizmetler</h2>${(report.services || []).map((row) => `<div class="management-list-row"><span>${esc(row.name)}</span><b>${Number(row.count)}</b></div>`).join('') || '<p>Hizmet yok.</p>'}</section></div>`;
  }

  async function loadNotifications() {
    if (!currentUser) return;
    const notes = requireOk(await db.from('notifications').select('id,title,body,kind,read_at,created_at,appointment_id').eq('recipient_id', currentUser.id).order('created_at', { ascending: false }).limit(100)) || [];
    const unread = notes.filter((note) => !note.read_at).length;
    page('managementNotificationsContent').innerHTML = header('Bildirimler', 'Atamalar, değişiklikler ve hatırlatmalar.') + `<div class="management-toolbar"><span>${unread} okunmamış bildirim</span><button type="button" data-management-link="pushSettings">Telefon bildirimleri</button></div><div class="management-panel management-notes">${notes.map((note) => `<button type="button" class="management-note ${note.read_at ? '' : 'unread'}" data-note="${esc(note.id)}"><strong>${esc(note.title)}</strong><span>${esc(note.body)}</span><small>${esc(new Date(note.created_at).toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul' }))}</small></button>`).join('') || '<p>Henüz bildirim yok.</p>'}</div>`;
    const nav = page('managementMenuNotifications'); if (nav) nav.textContent = `◉   Bildirimler${unread ? ` (${unread})` : ''}`;
  }

  document.addEventListener('click', async (event) => {
    const target = event.target.closest('button'); if (!target) return;
    try {
      if (target.dataset.person) { staffState.selected = target.dataset.person; renderStaff(); }
      if (target.id === 'managementAddStaff') window.openUserModal?.();
      if (target.id === 'managementReloadStaff') await loadStaff();
      if (target.id === 'managementDeleteStaff') await deleteStaff(target);
      if (target.dataset.managementLink) window.showPage(target.dataset.managementLink);
      if (target.dataset.deleteClosure) {
        if (!window.confirm('Bu izin / kapalı saat kaldırılsın mı?')) return;
        requireOk(await db.from('closed_time_slots').delete().eq('id', target.dataset.deleteClosure));
        await loadStaff();
      }
      if (target.dataset.note) {
        requireOk(await db.from('notifications').update({ read_at: new Date().toISOString() }).eq('id', target.dataset.note).eq('recipient_id', currentUser.id));
        await loadNotifications();
      }
    } catch (error) { toast('İşlem tamamlanamadı', error.message); }
  });
  document.addEventListener('submit', async (event) => {
    const form = event.target, id = form.id;
    if (!['managementProfileForm', 'managementScheduleForm', 'managementClosureForm', 'managementSettingsForm', 'managementBookingForm', 'managementReportForm'].includes(id)) return;
    event.preventDefault(); const button = form.querySelector('button[type=submit],button:not([type])'); if (button) button.disabled = true;
    try {
      if (id === 'managementProfileForm') await saveProfile(form);
      if (id === 'managementScheduleForm') await saveSchedule(form);
      if (id === 'managementClosureForm') await saveClosure(form);
      if (id === 'managementSettingsForm') await saveSettings(form, false);
      if (id === 'managementBookingForm') await saveSettings(form, true);
      if (id === 'managementReportForm') await loadReports();
    } catch (error) { toast('Kaydedilemedi', error.message); }
    finally { if (button && document.contains(button)) button.disabled = false; }
  });

  installPages(); installMenu();
  const previousShowPage = window.showPage;
  window.showPage = function (id) {
    if (manager() === false && [pageIds.staff, pageIds.services, pageIds.settings, pageIds.reports].includes(id)) id = 'home';
    const result = previousShowPage.call(this, id);
    if (id === pageIds.staff) loadStaff().catch((error) => toast('Çalışanlar yüklenemedi', error.message));
    if (id === pageIds.services) { window.renderUsers?.(); moveServices(); }
    if (id === pageIds.settings) loadSettings().catch((error) => toast('Ayarlar yüklenemedi', error.message));
    if (id === pageIds.reports) loadReports().catch((error) => toast('Raporlar yüklenemedi', error.message));
    if (id === pageIds.notifications) loadNotifications().catch((error) => toast('Bildirimler yüklenemedi', error.message));
    installMenu(); return result;
  };
  const previousEnterApp = window.enterApp;
  if (previousEnterApp) window.enterApp = function () { const result = previousEnterApp.apply(this, arguments); installMenu(); return result; };
  const previousToggleDrawer = window.toggleDrawer;
  if (previousToggleDrawer) window.toggleDrawer = function () { const result = previousToggleDrawer.apply(this, arguments); installMenu(); return result; };
  const previousAddUser = window.addUser;
  if (previousAddUser) window.addUser = async function () {
    const result = await previousAddUser.apply(this, arguments);
    if (manager() && page(pageIds.staff)?.classList.contains('active') && !page('userModal')?.classList.contains('show')) await loadStaff();
    return result;
  };
})();
