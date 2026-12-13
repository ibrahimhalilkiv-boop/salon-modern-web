const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

const source=fs.readFileSync('booking-schedule-admin-2.4.1.js','utf8');
const helpers=source.split(/\r?\n/).filter(line=>
  /^function (minutes|label|effective|manager|range)\(/.test(line)
).join('\n');
const renderStart=source.indexOf('renderCalendar=function(){if(!manager()');
const renderEnd=source.indexOf('var renderScheduledDay=renderCalendar;',renderStart);
assert(renderStart>=0&&renderEnd>renderStart);
const renderer=helpers+'\n'+source.slice(renderStart,renderEnd);
const target={innerHTML:''};
let selectedDate='2027-03-07';
const sandbox={
  settings:{open:540,close:1170,enabled:true},
  overrides:new Map([['2027-03-07',{open_time:'09:00',close_time:'23:30',is_closed:false}]]),
  currentUser:{role:'yonetici'},teamCalendarMode:'day',teamCalendarMember:'',
  staff:[['Mehmet']],window:{remoteClosedSlots:[]},
  document:{getElementById(){return target},querySelector(){return {classList:{add(){}}}}},
  calendarAppointmentsForMember(){return []},selectedTeamDate(){return selectedDate},
  friendlyDate(){return '7 Mart Pazar'},safe(value){return String(value)},
  jsAttr(value){return '"'+value+'"'},profileForEmployeeName(){return {id:'employee'}},
  closedSlotFor(){return null},timeForCalendar(value){return value},
  renderCalendar(){},Date,Math,Number,String,Map
};
vm.runInNewContext(renderer,sandbox);
sandbox.renderCalendar();

const cells=[...target.innerHTML.matchAll(/<div class="duration-cell ([^"]*)" data-calendar-time="(23:00|23:30)"[^>]*>/g)];
assert.equal(cells.length,2,'23:00 and 23:30 each have a calendar cell');
for(const cell of cells){
  assert.match(cell[0],/\/ span 2/,'Last half-hours use the same two-row height');
  assert.match(cell[0],/onclick="openSlotChoice/,'Last half-hours open the appointment choice');
}
assert.match(target.innerHTML,/class="duration-time"[^>]*>23\.00<\/div>/,'The last hour has its ordinary full-hour label');
assert.match(target.innerHTML,/data-calendar-time="23:30"/);
selectedDate='2027-03-15';
sandbox.overrides.clear();
sandbox.settings.close=1200;
sandbox.renderCalendar();
assert.match(target.innerHTML,/data-calendar-time="19:00"[^>]*onclick="openSlotChoice/);
assert.match(target.innerHTML,/data-calendar-time="19:30"[^>]*onclick="openSlotChoice/);
assert.doesNotMatch(target.innerHTML,/data-calendar-time="20:00"/);
assert.match(target.innerHTML,/class="duration-time"[^>]*>19\.00<\/div>/);
console.log('PASS 23:00 and 23:30 calendar cells remain clickable before the 24:00 boundary');
