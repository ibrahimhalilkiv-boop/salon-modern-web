const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

const source=fs.readFileSync('salon-calendar-working-hours-2.4.9.js','utf8');
const legacySource=fs.readFileSync('booking-schedule-controls-2.4.3.js','utf8');
const legacyFit=legacySource.slice(legacySource.indexOf('function fitCalendar(){'),legacySource.indexOf('function removeAdminFromStaff(){'));
new Function(source); // Syntax check before exercising the calendar.
new Function(legacyFit);

function fixture(role='personel'){
  let date='2026-11-07',viewportHeight=980,gridTop=270,bottomNavTop=0,bottomNavHeight=0,nativeStart='';
  let appointments=[],renders=0;
  const requests=[],listeners={};
  const endLabel={textContent:'24.00',style:{gridRow:'66'},setAttribute(name,value){this[name]=value}};
  const heading={getBoundingClientRect(){return {height:36}}};
  const style={values:{},setProperty(name,value){this.values[name]=value}};
  const grid={
    style,dataset:{},
    getBoundingClientRect(){return {top:gridTop}},
    querySelector(selector){
      if(selector===':scope > .team-head')return heading;
      if(selector==='.duration-end'||selector===':scope > .duration-end')return endLabel;
      if(selector===':scope > .duration-cell[data-calendar-time]')return nativeStart?{dataset:{calendarTime:nativeStart}}:null;
      return null;
    },
    querySelectorAll(){return []},
    appendChild(){}
  };
  const document={
    head:{appendChild(){}},
    querySelector(selector){
      if(selector==='#calendarContent .duration-hour-grid')return grid;
      if(selector==='.salon-shell-bottom')return {getBoundingClientRect(){return {top:bottomNavTop,height:bottomNavHeight}}};
      return null;
    },
    createElement(){return {style:{},setAttribute(){}}},
    addEventListener(){}
  };
  const user={id:'staff-1',name:'Cengiz',role};
  const rows={
    '2026-11-08':{schedule_date:'2026-11-08',open_time:'08:30',close_time:'23:30',is_closed:false}
  };
  const db={from(table){
    let lookup;
    return {
      select(){return this},
      eq(field,value){lookup=value;return this},
      maybeSingle(){
        requests.push({table,lookup});
        return Promise.resolve({
          data:table==='booking_settings'
            ?{default_open_time:'09:00',default_close_time:'20:00'}
            :(rows[lookup]||null)
        });
      }
    };
  }};
  const window={
    innerHeight:980,visualViewport:{offsetTop:0,height:980,addEventListener(kind,fn){listeners['viewport-'+kind]=fn}},
    salonDb:db,renderCalendar(){renders++},
    addEventListener(kind,fn){listeners['window-'+kind]=fn}
  };
  const sandbox={
    window,document,currentUser:user,teamCalendarMode:'day',teamCalendarMember:undefined,
    get appts(){return appointments},
    appointmentDate(item){return item.date},
    selectedTeamDate(){return date},
    remoteClosedSlots:[],salonDb:db,
    Intl,Date,console
  };
  vm.runInNewContext(source,sandbox);
  const runLegacyFit=new Function('document','window',legacyFit+'return fitCalendar;')(document,window);
  async function render(){
    window.renderCalendar();
    await new Promise(resolve=>setImmediate(resolve));
    await new Promise(resolve=>setImmediate(resolve));
    return {rows:style.values['grid-template-rows'],height:style.values.height,
      end:endLabel['aria-label'],endText:endLabel.textContent,density:grid.dataset.density};
  }
  return {
    render,requests,runLegacyFit,
    get rows(){return style.values['grid-template-rows']},
    clearWorkingHours(){delete grid.dataset.workingHours},
    get renders(){return renders},
    setDate(next){date=next},
    setAppointments(next){appointments=next},
    setBottomNav(top,height){bottomNavTop=top;bottomNavHeight=height},
    setNativeRange(start,slots){nativeStart=start;endLabel.style.gridRow=String(slots+2);grid.dataset.nativeSchedule='1'},
    resize(nextHeight,nextTop){
      window.visualViewport.height=nextHeight;
      gridTop=nextTop;
      listeners['viewport-resize']();
      return {rows:style.values['grid-template-rows'],height:style.values.height};
    }
  };
}

(async()=>{
  const employee=fixture();
  const normal=await employee.render();
  assert.equal(normal.height,'705px','Calendar must occupy the remaining viewport (980 - 270 - 5)');
  assert.match(normal.rows,/repeat\(48,minmax\(0,1fr\)\)/,'Both half-hours of the closing hour remain calendar slots');
  assert.equal(normal.end,'Son randevu saati 20.30');
  assert.equal(normal.endText,'20.30','The calendar shows its final selectable time');
  assert(!normal.rows.includes('19px'),'Do not cap individual calendar rows');
  employee.setBottomNav(910,70);
  assert.equal((await employee.render()).height,'635px','Mobile calendar must end above the shortcut bar');
  employee.setBottomNav(0,0);
  employee.runLegacyFit();
  assert.equal(employee.rows,normal.rows,'Late legacy viewport repaint must preserve employee working-hour rows');
  employee.clearWorkingHours();
  employee.runLegacyFit();
  assert.equal(employee.rows,normal.rows,'Late viewport repaint restores the working-hour layout after a grid replacement');
  assert.equal((await employee.render()).rows,normal.rows,'Working-hour layout restores rows when it loads after the legacy fit');

  employee.setDate('2026-11-08');
  const holiday=await employee.render();
  assert.equal(holiday.height,'705px','A longer future workday still fills the same viewport');
  assert.match(holiday.rows,/repeat\(62,minmax\(0,1fr\)\)/,'08:30 to 24:00 includes the 23:30 cell');
  assert.equal(holiday.end,'Son randevu saati 23.30','23:30 remains selectable without a 24:00 label');
  assert.equal(holiday.endText,'23.30','The next hour does not appear below the calendar');
  assert.match(holiday.rows,/22px$/,'Closing label has its own row inside the viewport');
  assert(employee.requests.some(request=>request.table==='booking_schedule_overrides'&&request.lookup==='2026-11-08'));

  const rotated=employee.resize(610,170);
  assert.equal(rotated.height,'435px','Viewport rotation recalculates the available height');
  assert.match(rotated.rows,/repeat\(62,minmax\(0,1fr\)\)/,'Rotation preserves the 23:30 cell');

  employee.setDate('2026-11-07');
  employee.setAppointments([{date:'2026-11-07',time:'21:30',duration:60,employeeId:'staff-1',staff:'Cengiz'}]);
  const late=await employee.render();
  assert.equal(late.end,'Son randevu saati 22.00','Existing after-hours appointment remains visible');
  assert.equal(late.height,'435px','Late appointment must not reintroduce blank space');

  const manager=fixture('yonetici');
  const managerNormal=await manager.render();
  assert.equal(managerNormal.rows,normal.rows,'Manager and employee use the same working-hour layout');
  assert.equal(managerNormal.height,normal.height);
  manager.runLegacyFit();
  assert.equal(manager.rows,managerNormal.rows,'Late legacy viewport repaint must preserve manager working-hour rows');
  manager.setNativeRange('09:00',48);
  const managedDay=await manager.render();
  assert.equal(managedDay.rows,'auto repeat(48,minmax(0,1fr)) 22px','Closing boundary follows the last selectable half-hour');
  assert.equal(managedDay.end,'Son randevu saati 20.30','Manager grid keeps 20:30 selectable');
  manager.setDate('2026-11-08');
  manager.setNativeRange('08:30',62);
  const managedOverride=await manager.render();
  assert.equal(managedOverride.rows,'auto repeat(62,minmax(0,1fr)) 22px','Future override keeps 23:30 and midnight boundary inside the viewport');
  assert.equal(managedOverride.end,'Son randevu saati 23.30');

  console.log('PASS employee/manager full-height calendars, future overrides, rotation and after-hours appointments');
})().catch(error=>{console.error(error);process.exitCode=1});
