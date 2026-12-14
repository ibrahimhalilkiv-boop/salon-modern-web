const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(path.join(process.argv[2], 'node_modules', 'playwright'));

async function run() {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    for (const width of [1280, 360]) {
      const page = await browser.newPage({ viewport: { width, height: 820 } });
      await page.setContent(`<main id="app"><section id="home" class="page active"><div class="phase2-home-top"><h1>Home</h1></div></section><section id="admin" class="page"><div class="content"><h1 class="page-title">Hesabım</h1><div class="total"><strong id="accountName">Manager</strong><small id="accountRole">Yönetici</small></div><div id="adminControls"><div class="user-tools">Legacy staff</div><div class="section"><h2>Legacy staff</h2></div><div id="usersList"></div><div id="closedSlotAdminArea">Legacy closed slots</div></div></div></section></main><div id="drawerLayer"><div class="drawer"><button onclick="drawerPage('team')">Old team</button><button onclick="drawerPage('statistics')">Old reports</button><button id="drawerSmartAnalysis">Smart analysis</button><button id="drawerBookingRequests">Booking requests</button><button onclick="drawerPage('admin')">Account</button><hr class="drawer-separator"><button id="drawerLogout">Logout</button></div></div>`);
      await page.addStyleTag({ content: '.page{display:none}.page.active{display:block}.drawer{display:flex;flex-direction:column}.drawer button{display:block}' + fs.readFileSync('salon-management-2.5.0.css', 'utf8') });
      await page.evaluate(() => {
        window.currentUser = { id: 'm1', role: 'yonetici', name: 'Manager' };
        window.remoteSchedule = (date, time) => `${date}T${time}:00+03:00`;
        window.showPage = (id) => { document.querySelectorAll('.page').forEach((node) => node.classList.toggle('active', node.id === id)); };
        window.showAppToast = () => {};
        window.openPasswordModal = () => { window.passwordOpened = true; };
        window.renderUsers = () => {
          let area = document.getElementById('serviceAdminArea');
          if (!area) { area = document.createElement('div'); area.id = 'serviceAdminArea'; document.getElementById('adminControls').appendChild(area); }
          area.textContent = 'Kesim · 450 TL';
        };
        const records = {
          profiles: [{ id: 'e1', username: 'worker', full_name: 'Worker', role: 'employee', active: true, commission_pct: 20, calendar_color: '#9c8062', contact_phone: '' }],
          services: [{ id: 's1', name: 'Kesim', active: true }],
          staff_work_hours: [{ employee_id: 'e1', weekday: 1, start_min: 540, end_min: 1080 }],
          staff_service_assignments: [{ employee_id: 'e1', service_id: 's1' }],
          closed_time_slots: [],
          booking_settings: [{ id: true, salon_name: 'Salon Modern', salon_address: 'Gaziantep', salon_phone: '05000000000', online_booking_enabled: true, default_open_time: '09:00', default_close_time: '20:00', instagram_url: 'https://example.com/a', google_maps_url: 'https://example.com/b', google_review_url: 'https://example.com/c', appointment_reminder_minutes: 60 }],
          notifications: [{ id: 'n1', recipient_id: 'm1', title: 'Randevu', body: 'Yeni randevu', kind: 'assignment', read_at: null, created_at: '2026-12-13T10:00:00Z' }],
        };
        window.salonDb = {
          from(table) {
            let rows = records[table] || [];
            const chain = {
              select() { return chain; }, eq(field, value) { rows = rows.filter((row) => row[field] === value); return chain; },
              neq(field, value) { rows = rows.filter((row) => row[field] !== value); return chain; },
              is() { return chain; },
              gte() { return chain; }, order() { return chain; }, limit() { return chain; },
              single() { return Promise.resolve({ data: rows[0], error: null }); },
              then(resolve) { return Promise.resolve({ data: rows, error: null }).then(resolve); },
            };
            return chain;
          },
          rpc(name, args) { window.lastManagementRpc = { name, args }; return Promise.resolve({ data: name === 'save_staff_schedule' ? null : { finance: {}, appointmentTotal: 1, staff: [{ id: 'e1', name: 'Worker', bookedMinutes: 60, capacityMinutes: 540, appointmentCount: 1 }], statuses: [], services: [] }, error: null }); },
          auth: { getSession: async () => ({ data: { session: { access_token: 'test' } }, error: null }), getUser: async () => ({ data: { user: { email: 'manager@example.com' } }, error: null }) },
          functions: { invoke: async (_, options) => ({ data: options.body.action === 'list_emails' ? { members: [{ id: 'e1', email: 'worker@example.com' }] } : { updated: true }, error: null }) },
        };
      });
      await page.addScriptTag({ content: fs.readFileSync('salon-management-2.5.0.js', 'utf8') });
      for (const [id, heading] of [['managementStaff', 'Çalışanlar'], ['managementServices', 'Hizmetler'], ['managementSettings', 'Salon Ayarları'], ['managementReports', 'Raporlar'], ['managementNotifications', 'Bildirimler']]) {
        await page.evaluate((target) => window.showPage(target), id);
        await page.locator(`#${id} .management-heading h1`).getByText(heading).waitFor();
      }
      assert.equal(await page.locator('#managementMenuReports, #managementMenuNotifications').count(), 0);
      assert.equal(await page.locator('#managementMenuStaff, #managementMenuServices').count(), 2);
      assert.equal(await page.locator('#drawerLayer [onclick="drawerPage(\'admin\')"]').count(), 0);
      assert.equal(await page.locator('#managementMenuPassword').count(), 1);
      assert.deepEqual(await page.locator('#drawerLayer .drawer > button').evaluateAll((nodes) => nodes.slice(-6).map((node) => node.id)), ['managementMenuServices', 'managementMenuStaff', 'managementMenuPassword', 'drawerSmartAnalysis', 'drawerBookingRequests', 'drawerLogout']);
      await page.locator('#managementMenuPassword').click();
      assert.equal(await page.evaluate(() => window.passwordOpened), true);
      assert.deepEqual(await page.locator('#drawerLayer .drawer > button').evaluateAll((nodes) => nodes.filter((node) => node.id.startsWith('managementMenu')).map((node) => node.id)), ['managementMenuSettings', 'managementMenuServices', 'managementMenuStaff', 'managementMenuPassword']);
      assert.equal(await page.locator('#managementMenuSettings').isVisible(), true);
      await page.evaluate(() => window.showPage('admin'));
      assert.equal(await page.locator('#adminControls').isVisible(), false);
      await page.locator('#accountEmail').getByText('manager@example.com').waitFor();
      assert.equal(await page.locator('#closedSlotAdminArea').isVisible(), false);
      await page.evaluate(() => window.showPage('managementServices'));
      assert.equal(await page.locator('#managementServicesContent #serviceAdminArea').textContent(), 'Kesim · 450 TL');
      assert.equal(await page.locator('#adminControls #serviceAdminArea').count(), 0);
      assert.equal(await page.locator('#managementNotifications .management-note').count(), 1);
      await page.evaluate(() => window.showPage('managementStaff'));
      await page.locator('#managementProfileForm input[name="email"]').waitFor();
      assert.equal(await page.locator('#managementProfileForm input[name="email"]').inputValue(), 'worker@example.com');
      assert.equal(await page.locator('#managementProfileForm input[name="color"], #managementStaff .management-days').count(), 0);
      assert.equal(await page.locator('#managementStaff #managementClosureForm').count(), 1);
      assert.equal(await page.locator('#managementStaff #managementScheduleForm .management-service input').count(), 1);
      await page.locator('#managementScheduleForm button').click();
      await page.waitForFunction(() => window.lastManagementRpc?.name === 'save_staff_schedule');
      assert.deepEqual(await page.evaluate(() => window.lastManagementRpc.args.p_hours), [{ weekday: 1, startMin: 540, endMin: 1080 }]);
      await page.evaluate(() => window.showPage('managementSettings'));
      assert.equal(await page.locator('#managementBookingForm input[name="open"], #managementBookingForm input[name="close"]').count(), 0);
      const widths = await page.evaluate(() => ({ document: document.documentElement.scrollWidth, viewport: innerWidth }));
      assert(widths.document <= widths.viewport + 2, `Management view overflows at ${width}px: ${JSON.stringify(widths)}`);
      await page.close();
    }
    console.log('PASS management pages and navigation at desktop/mobile widths');
  } finally { await browser.close(); }
}
run().catch((error) => { console.error(error); process.exitCode = 1; });
