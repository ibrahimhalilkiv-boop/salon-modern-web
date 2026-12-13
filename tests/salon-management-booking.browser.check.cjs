const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require(path.join(process.argv[2],'playwright'));
(async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try{
    const page=await browser.newPage({viewport:{width:360,height:780}});
    await page.route('https://fixture.test/**',route=>{
      const name=new URL(route.request().url()).pathname.split('/').pop()||'index.html';
      if(name.endsWith('.png'))return route.fulfill({status:200,contentType:'image/png',body:Buffer.alloc(0)});
      return route.fulfill({status:200,contentType:name.endsWith('.js')?'application/javascript':name.endsWith('.css')?'text/css':'text/html',body:fs.readFileSync('randevu/'+name,'utf8')});
    });
    await page.route('https://oxuwwjsakhcqimjsfris.supabase.co/**',route=>{
      const action=new URL(route.request().url()).searchParams.get('action');
      if(action==='catalogue')return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({services:[{id:'s1',name:'Kesim',price:400}],employees:[],business:{salon_name:'Deneme Salon',salon_address:'Gaziantep',salon_phone:'05000000000'}})});
      if(action==='booking-identity')return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({employees:[{id:'e1',full_name:'Ayşe'},{id:'e2',full_name:'Ece'}],recommendedEmployeeId:'e1'})});
      assert.equal(action,'availability');
      const employee=new URL(route.request().url()).searchParams.get('employee');
      const ids=employee?[employee]:['e1','e2'];
      return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({allSlots:[{time:'10:00',available:true,status:'available'}],slots:[{time:'10:00',employeeIds:ids}],schedule:{closed:false}})});
    });
    await page.goto('https://fixture.test/randevu/');
    await page.locator('#services button').waitFor({state:'attached'});
    assert.equal(await page.locator('#bookingBrand').innerText(),'Deneme Salon');
    await page.locator('#customerName').fill('Test Müşteri');
    await page.locator('#customerPhone').fill('0555 111 22 33');
    await page.locator('#continueCustomerButton').click();
    await page.locator('#services button').click();
    await page.locator('#nextButton').click();
    await page.locator('#employees button').first().waitFor();
    assert.match(await page.locator('#employees button').first().innerText(),/Fark etmez/);
    await page.locator('#employees button').first().click();
    await page.locator('#nextButton').click();
    const date=new Date(Date.now()+4*86400000).toISOString().slice(0,10);
    await page.locator('#bookingDate').fill(date);
    await page.locator('.step[data-step="5"]').waitFor({state:'visible'});
    assert.equal(await page.locator('#slots button:not([disabled])').count(),2);
    await page.locator('#backButton').click();
    await page.locator('#backButton').click();
    await page.locator('#employees button[data-value="e1"]').click();
    await page.locator('#nextButton').click();
    await page.locator('#bookingDate').fill(date);
    await page.locator('.step[data-step="5"]').waitFor({state:'visible'});
    assert.equal(await page.locator('#slots button:not([disabled])').count(),1);
    console.log('PASS current booking flow: business details, all employees and selected employee');
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
