const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const html = fs.readFileSync('salon-modern.html','utf8');
const start = html.indexOf('function salonCalendarToday(){');
const end = html.indexOf('function installCalendarDaySwipe(){',start);
assert.ok(start>0 && end>start);

let today='2026-11-01',previews=0;
function dayButton(date,count){
  const row={disabled:false,removed:false,count:{textContent:count||'3 randevu'},getAttribute:()=>`selectTeamDay('${date}')`,classList:{add(){}},removeAttribute(){this.removed=true},querySelector:()=>row.count};
  return row;
}
const older=dayButton('2026-10-24','7 randevu');
const first=dayButton('2026-10-25','5 randevu');
const yesterday=dayButton('2026-10-31','11 randevu');
const current=dayButton('2026-11-01','2 randevu');
const ctx={Date,Intl:{DateTimeFormat:function(){return {format:()=>today}}},window:{salonPreviewCalendarMonth(){previews++}},document:{querySelectorAll:()=>[older,first,yesterday,current]},renderCalendar(){},teamCalendarDate:undefined,teamCalendarMode:'day'};
vm.createContext(ctx);
vm.runInContext(html.slice(start,end),ctx);
assert.equal(ctx.salonCalendarEarliestDay(),'2026-10-25','Istanbul seven-day boundary crosses month');
for(let i=0;i<7;i++)ctx.moveTeamCalendar(-1);
assert.equal(ctx.selectedTeamDate(),'2026-10-25','Seven days ago is navigable');
assert.equal(previews,7);
ctx.moveTeamCalendar(-1);
assert.equal(ctx.selectedTeamDate(),'2026-10-25','Eight days ago is blocked');
ctx.selectTeamDay('2026-10-24');
assert.equal(ctx.selectedTeamDate(),'2026-10-25','Direct selection cannot open older dates');
ctx.selectTeamDay('2026-10-31');
assert.equal(ctx.selectedTeamDate(),'2026-10-31','A day inside the week is selectable');
ctx.selectTeamDay('2026-11-01');
ctx.moveTeamMonth(-1);
assert.equal(ctx.selectedTeamDate(),'2026-10-25','Previous month opens at the first allowed day');
ctx.moveTeamMonth(-1);
assert.equal(ctx.selectedTeamDate(),'2026-10-25','Earlier month is blocked');
ctx.moveTeamMonth(1);
assert.equal(ctx.selectedTeamDate(),'2026-11-01','Current month returns to today');
ctx.teamCalendarMode='month';ctx.renderCalendar();
assert.equal(older.disabled,true);
assert.equal(older.count.textContent,'');
assert.equal(first.disabled,false);
assert.equal(yesterday.disabled,false);
assert.equal(current.disabled,false);
today='2026-11-02';
assert.equal(ctx.salonCalendarEarliestDay(),'2026-10-26');
ctx.teamCalendarDate='2026-10-25';
assert.equal(ctx.selectedTeamDate(),'2026-11-02','Stale day outside seven days resets to today');
today='2027-01-01';assert.equal(ctx.salonCalendarEarliestDay(),'2026-12-25');
today='2024-03-01';assert.equal(ctx.salonCalendarEarliestDay(),'2024-02-23');
today='2025-03-01';assert.equal(ctx.salonCalendarEarliestDay(),'2025-02-22');

assert.match(html,/SalonAppointmentData\.loadVisible\(salonDb,'\*',date,salonCalendarEarliestDay\(\)\)/,
 'Preview should fetch last-week appointments instead of clipping to today');
assert.match(html,/picker\.min=salonCalendarEarliestDay\(\)\.slice\(0,7\)/,
 'Month picker must allow prior month when the first allowed day belongs to it');
// Test the native month picker too: when the first allowed day is in the previous month,
// choosing that month must land on yesterday rather than silently reverting to today.
const pickerStart=html.indexOf('function pickTeamMonth(){');
const pickerEnd=html.indexOf('renderCalendar=function(){',pickerStart);
assert.ok(pickerStart>0&&pickerEnd>pickerStart);
const dom={};
const pickerCtx={
  document:{
    getElementById:id=>dom[id]||null,
    createElement:tag=>({tagName:tag,style:{},setAttribute(){},showPicker(){}}),
    body:{appendChild:node=>{dom[node.id]=node}}
  },
  salonCalendarToday:()=> '2026-11-01',
  salonCalendarEarliestDay:()=> '2026-10-25',
  selectedTeamDate:()=> '2026-11-01',
  window:{salonPreviewCalendarMonth(){previews++}},
  renderCalendar(){},teamCalendarDate:null,teamCalendarMode:'day'
};
vm.createContext(pickerCtx);
vm.runInContext(html.slice(pickerStart,pickerEnd),pickerCtx);
pickerCtx.pickTeamMonth();
assert.equal(dom.teamCalendarMonthPicker.min,'2026-10');
dom.teamCalendarMonthPicker.value='2026-10';
dom.teamCalendarMonthPicker.onchange();
assert.equal(pickerCtx.teamCalendarDate,'2026-10-25');
assert.equal(pickerCtx.teamCalendarMode,'month');
dom.teamCalendarMonthPicker.value='2026-09';
dom.teamCalendarMonthPicker.onchange();
assert.equal(pickerCtx.teamCalendarDate,'2026-10-25','Older months blocked in native picker');
dom.teamCalendarMonthPicker.value='2026-11';
dom.teamCalendarMonthPicker.onchange();
assert.equal(pickerCtx.teamCalendarDate,'2026-11-01');
console.log('PASS Istanbul seven-day boundary, native month picker, month/year rollover and preview records');
