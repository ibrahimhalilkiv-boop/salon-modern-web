const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(path.join(process.argv[2], 'node_modules', 'playwright'));

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage();
    let status = 'waiting', checks = 0;
    await page.route('https://fixture.test/booking-waitlist-admin.js', route => route.fulfill({ status: 200, contentType: 'application/javascript; charset=utf-8', body: fs.readFileSync('booking-waitlist-admin.js') }));
    await page.route('https://oxuwwjsakhcqimjsfris.supabase.co/**', route => {
      const action = new URL(route.request().url()).searchParams.get('action');
      let body = {};
      if (action === 'admin-waitlist') body = { entries: [{ id: '00000000-0000-0000-0000-000000000010', customer_name: 'Ayşe Yılmaz', phone_normalized: '905551112233', desired_at: '2027-01-10T11:00:00Z', status, services: { name: 'Saç kesimi' }, profiles: null }] };
      if (action === 'waitlist-availability') { checks++; body = { available: true }; }
      if (action === 'waitlist-update') { status = JSON.parse(route.request().postData()).status; body = { updated: true }; }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    });
    await page.route('https://fixture.test/', route => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: `<meta charset="utf-8"><main id="app"><section id="bookingRequests"><div class="content"></div></section></main><script>window.currentUser={role:'yonetici'};window.salonDb={auth:{getSession:async()=>({data:{session:{access_token:'test'}}})}};window.enterApp=function(){};window.showPage=function(){};</script><script src="/booking-waitlist-admin.js"></script>` }));
    await page.goto('https://fixture.test/');
    await page.getByText('Ayşe Yılmaz').waitFor();
    await page.getByText('Müsaitliği kontrol et').click();
    await page.getByText('WhatsApp ile haber ver').waitFor();
    assert.equal(checks, 1);
    await page.getByText('Haber verildi').click();
    await page.getByText('Gelecek tarihler için bekleyen müşteri yok.').waitFor();
    assert.equal(status, 'contacted');
    console.log('Waitlist manager flow passed');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
