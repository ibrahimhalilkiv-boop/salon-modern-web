// Isolated browser fixture. No production login or customer data is used.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require(path.join(process.argv[2], 'playwright'));

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage();
    await page.route('https://salon.test/**', route => route.fulfill({
      contentType: 'text/html',
      body: '<div id="auth" class="hidden"><div id="loginForm"></div><div id="setupForm"></div></div><div id="app" class="hidden"></div>'
    }));
    await page.goto('https://salon.test/salon-modern.html');
    await page.addScriptTag({ content: `
      var currentUser = null, signouts = 0, retryDelays = [];
      var mode = { profileError: { status: 401, code: 'PGRST303', message: 'JWT issued at future' } };
      var nativeSetTimeout = window.setTimeout;
      window.setTimeout = function (callback, delay) {
        if (delay >= 15000) retryDelays.push(delay);
        return nativeSetTimeout(callback, delay);
      };
      localStorage.setItem('sb-fixture-auth-token', JSON.stringify({ access_token: 'fixture', refresh_token: 'fixture' }));
      var salonDb = {
        auth: {
          getSession: async () => ({ data: { session: { user: { id: 'u1' }, access_token: 'fixture', refresh_token: 'fixture' } }, error: null }),
          getUser: async () => ({ data: { user: { id: 'u1' } }, error: null }),
          signOut: async () => { signouts++; return { error: null }; }
        },
        from: () => {
          var query = { select() { return query; }, eq() { return query; }, maybeSingle: async () => ({
            data: mode.profileError ? null : { id: 'u1', full_name: 'Fixture', role: 'manager', active: true },
            error: mode.profileError
          }) };
          return query;
        }
      };
      function profileToUser(profile) { return { id: profile.id, name: profile.full_name, remote: true }; }
      function enterApp() { document.getElementById('app').classList.remove('hidden'); document.getElementById('auth').classList.add('hidden'); }
      function showPage() {}
      function subscribeSalon() {}
      async function reloadRemoteData() {}
      function setRemoteAuth() {}
      function remoteError() {}
    ` });
    await page.addScriptTag({ content: fs.readFileSync('pwa-stability-2.3.20.js', 'utf8') });

    await page.evaluate(() => startRemoteApp());
    assert.equal(await page.evaluate(() => getSalonAuthState()), 'TEMPORARY_NETWORK_ERROR');
    assert.match(await page.locator('#pwaConnectionState').innerText(), /PGRST303/);
    assert.equal(await page.evaluate(() => signouts), 0);
    assert.deepEqual(await page.evaluate(() => retryDelays), [15000]);

    await page.evaluate(async () => { mode.profileError = null; await startRemoteApp(); });
    assert.equal(await page.evaluate(() => getSalonAuthState()), 'AUTHENTICATED');
    assert.equal(await page.evaluate(() => signouts), 0);
    assert.equal(await page.locator('#pwaConnectionState').isVisible(), false);
    console.log('PASS PGRST303 shows the real service error, preserves session, retries, and recovers');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
