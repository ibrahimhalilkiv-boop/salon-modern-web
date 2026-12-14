const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(path.join(process.argv[2], 'node_modules', 'playwright'));

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    let submitted;
    await page.route('https://fixture.test/**', route => {
      const name = new URL(route.request().url()).pathname.split('/').pop() || 'index.html';
      if (name.endsWith('.png')) return route.fulfill({ status: 200, contentType: 'image/png', body: Buffer.alloc(0) });
      const file = `randevu/${name}`;
      return route.fulfill({ status: 200, contentType: name.endsWith('.js') ? 'application/javascript' : name.endsWith('.css') ? 'text/css' : 'text/html', body: fs.readFileSync(file) });
    });
    await page.route('https://oxuwwjsakhcqimjsfris.supabase.co/**', route => {
      const action = new URL(route.request().url()).searchParams.get('action');
      const data = action === 'catalogue' ? { services: [{ id: 'service-1', name: 'Saç kesimi', price: 500 }], employees: [] }
        : action === 'booking-identity' ? { employees: [{ id: 'staff-1', full_name: 'Mehmet' }] }
        : action === 'availability' ? { allSlots: [{ time: '14:00', available: false, status: 'busy' }, { time: '15:00', available: false, status: 'closed' }], slots: [] }
        : action === 'waitlist-create' ? { joined: true } : {};
      if (action === 'waitlist-create') submitted = JSON.parse(route.request().postData());
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
    });
    await page.goto('https://fixture.test/randevu/');
    await page.fill('#customerName', 'Ayşe Yılmaz');
    await page.fill('#customerPhone', '0555 111 22 33');
    await page.click('#continueCustomerButton');
    await page.click('#services button');
    await page.click('#nextButton');
    await page.click('#employees button[data-value=""]');
    await page.click('#nextButton');
    const tomorrow = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
    await page.fill('#bookingDate', tomorrow);
    await page.locator('.slot-waitable').waitFor();
    assert.equal(await page.locator('.slot-waitable').isEnabled(), true);
    assert.equal(await page.locator('.slot-unavailable:not(.slot-waitable)').isDisabled(), true);
    await page.click('.slot-waitable');
    assert.equal(await page.locator('#waitlistPanel').isVisible(), true);
    await page.click('#waitlistButton');
    await page.getByText('Bekleme listesine eklendiniz.', { exact: false }).waitFor();
    assert.deepEqual({ name: submitted.customerName, phone: submitted.customerPhone, service: submitted.serviceId, time: submitted.time },
      { name: 'Ayşe Yılmaz', phone: '05551112233', service: 'service-1', time: '14:00' });
    console.log('Waitlist booking flow passed');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
