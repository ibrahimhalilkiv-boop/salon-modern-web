const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(path.join(process.argv[2], 'node_modules', 'playwright'));

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage();
    await page.route('https://fixture.test/salon-email-login.js', route => route.fulfill({ status: 200, contentType: 'application/javascript; charset=utf-8', body: fs.readFileSync('salon-email-login.js') }));
    await page.route('https://fixture.test/', route => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: `<meta charset="utf-8"><form id="loginForm" onsubmit="login(event)"><small></small><label>Kullanıcı adı<input id="loginUsername"></label><label>Şifre<input id="loginPassword" type="password"></label><label><input id="loginRemember" type="checkbox"></label><button class="save">Giriş</button></form><form id="passwordForm" onsubmit="changePassword(event)"><input id="oldPassword"><input id="newPassword"><div id="passwordError"></div><button class="save">Kaydet</button></form><div id="adminControls"></div><script>window.currentUser=null;window.calls=[];window.salonDb={auth:{signInWithPassword:async x=>{calls.push(x);return x.password==='wrong'?{error:new Error('invalid')}:{error:null}},getUser:async()=>({data:{user:{email:'owner@example.com'}}}),updateUser:async x=>{calls.push(x);return{error:null}},getSession:async()=>({data:{session:{access_token:'token'}}})},functions:{invoke:async()=>({data:{members:[]}})}};window.login=function(){};window.changePassword=function(){};window.enterApp=function(){};window.showPage=function(){};window.setRemoteAuth=function(){};window.remoteError=function(){};window.loadRemoteSession=async function(){window.loaded=true};window.closePasswordModal=function(){};</script><script src="/salon-email-login.js"></script>` }));
    await page.goto('https://fixture.test/');
    await page.fill('#loginUsername', 'OWNER@EXAMPLE.COM');
    await page.fill('#loginPassword', 'secret123');
    await page.locator('#loginForm button').click();
    assert.equal(await page.evaluate(() => calls[0].email), 'owner@example.com');
    assert.equal(await page.evaluate(() => localStorage.getItem('salonModernRememberSessionV1')), 'false');
    await page.fill('#loginUsername', 'mehmet.safakoglu');
    await page.locator('#loginRemember').check();
    await page.locator('#loginForm button').click();
    assert.equal(await page.evaluate(() => calls[1].email), 'mehmet.safakoglu@salon-modern.local');
    assert.equal(await page.evaluate(() => localStorage.getItem('salonModernRememberSessionV1')), 'true');
    await page.fill('#oldPassword', 'wrong');
    await page.fill('#newPassword', 'newsecret123');
    await page.locator('#passwordForm button').click();
    assert.equal(await page.evaluate(() => calls.some(item => item.password === 'newsecret123')), false);
    await page.fill('#oldPassword', 'secret123');
    await page.locator('#passwordForm button').click();
    assert.equal(await page.evaluate(() => calls.some(item => item.password === 'newsecret123')), true);
    console.log('Email and legacy login, password verification passed');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
