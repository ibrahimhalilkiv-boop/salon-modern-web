(function(){
'use strict';
// Keep manager and employee calendars on the same date-specific working-hour range.
// This changes only the visible grid, not appointment validation or permissions.
var normal={default_open_time:'09:00',default_close_time:'19:00'};
var dayOverride=null,overrideDate='',lastFetch=0,lastFetchedDate='',fetchingDate='',requestId=0;
var FIRST=8*60,LAST=24*60,CLOSING_ROW=22;

function actor(){return typeof currentUser==='undefined'?null:currentUser}
function selectedDate(){return typeof selectedTeamDate==='function'?selectedTeamDate():''}
function minute(value){
  var match=String(value||'').match(/^(\d{1,2}):(\d{2})/);
  if(!match)return NaN;
  var result=Number(match[1])*60+Number(match[2]);
  return Number(match[2])<60&&result>=0&&result<=LAST?result:NaN;
}
function formatMinute(value){return String(Math.floor(value/60)).padStart(2,'0')+'.'+String(value%60).padStart(2,'0')}
function relevantAppointments(date){
  var user=actor(),isManager=user&&user.role==='yonetici';
  return (typeof appts!=='undefined'&&Array.isArray(appts)?appts:[]).filter(function(item){
    if(!user||item.status==='cancelled'||typeof appointmentDate!=='function'||appointmentDate(item)!==date)return false;
    if(isManager)return !teamCalendarMember||item.staff===teamCalendarMember;
    return String(item.employeeId)===String(user.id)||item.staff===user.name;
  });
}
function rangeFor(date){
  var override=overrideDate===date?dayOverride:null;
  var start=minute(override&&!override.is_closed?override.open_time:normal.default_open_time);
  var end=minute(override&&!override.is_closed?override.close_time:normal.default_close_time);
  if(!Number.isFinite(start))start=9*60;
  if(!Number.isFinite(end))end=19*60;
  if(override&&override.is_closed)end=start+60;
  else end=Math.min(LAST,end+60); // Keep both half-hours of the selected closing hour bookable.
  if(end<=start)end=start+60;
  relevantAppointments(date).forEach(function(item){
    var at=minute(item.time);
    if(!Number.isFinite(at))return;
    var duration=Math.max(15,Math.min(240,Number(item.duration||item.duration_minutes||30)));
    start=Math.min(start,at);
    end=Math.max(end,at+duration);
  });
  // Closed blocks are visible for both roles, including exceptional days.
  if(typeof remoteClosedSlots!=='undefined'&&Array.isArray(remoteClosedSlots)&&typeof toIstanbul==='function'){
    remoteClosedSlots.forEach(function(slot){
      var startPart=toIstanbul(slot.starts_at),endPart=toIstanbul(slot.ends_at);
      if(startPart.date!==date)return;
      var user=actor();
      if(user&&user.role!=='yonetici'&&String(slot.employee_id)!==String(user.id))return;
      if(user&&user.role==='yonetici'&&teamCalendarMember&&typeof profileForEmployeeName==='function'){
        var profile=profileForEmployeeName(teamCalendarMember);
        if(profile&&String(slot.employee_id)!==String(profile.id))return;
      }
      var blockStart=minute(startPart.time);
      var blockEnd=endPart.date===date?minute(endPart.time):LAST;
      if(Number.isFinite(blockStart))start=Math.min(start,blockStart);
      if(Number.isFinite(blockEnd))end=Math.max(end,blockEnd);
    });
  }
  start=Math.max(FIRST,Math.min(LAST-60,Math.floor(start/15)*15));
  end=Math.min(LAST,Math.max(start+60,Math.ceil(end/15)*15));
  return {start:start,end:end};
}
function apply(){
  if(!actor()||(typeof teamCalendarMode!=='undefined'&&teamCalendarMode!=='day'&&teamCalendarMode!=null))return;
  var grid=document.querySelector('#calendarContent .duration-hour-grid');
  if(!grid||!grid.getBoundingClientRect)return;
  var nativeStartNode=grid.dataset.nativeSchedule==='1'
    ?grid.querySelector(':scope > .duration-cell[data-calendar-time]'):null;
  var nativeEndNode=grid.dataset.nativeSchedule==='1'
    ?grid.querySelector(':scope > .duration-end'):null;
  var nativeStart=minute(nativeStartNode?.dataset.calendarTime);
  var nativeSlots=parseInt(nativeEndNode?.style.gridRow,10)-2;
  var nativeRange=Number.isFinite(nativeStart)&&Number.isFinite(nativeSlots)&&nativeSlots>0;
  // The manager renderer already starts at the configured opening hour and
  // ends at closing (or after the last appointment). Do not crop it again.
  var range=nativeRange
    ?{start:nativeStart,end:nativeStart+nativeSlots*15}
    :rangeFor(selectedDate());
  var from=(range.start-FIRST)/15,to=(range.end-FIRST)/15;
  var slots=nativeRange?nativeSlots:Math.max(1,to-from);
  var before=nativeRange?0:Math.max(0,from),after=nativeRange?0:Math.max(0,64-to);
  // Fit the active hours to the *remaining* viewport, not to a capped pixel
  // height per slot. A 9–20 day and an extended holiday day fill alike.
  var viewport=window.visualViewport;
  var viewportBottom=viewport?viewport.offsetTop+viewport.height:window.innerHeight;
  var bottomNav=document.querySelector('.salon-shell-bottom');
  if(bottomNav&&bottomNav.getBoundingClientRect){
    var navBounds=bottomNav.getBoundingClientRect();
    if(navBounds.height>0&&navBounds.top>grid.getBoundingClientRect().top)
      viewportBottom=Math.min(viewportBottom,navBounds.top);
  }
  var gridTop=grid.getBoundingClientRect().top;
  if(!Number.isFinite(viewportBottom)||!Number.isFinite(gridTop))return;
  var available=Math.max(80,Math.floor(viewportBottom-gridTop-5));
  var rows=['auto'];
  if(before)rows.push('repeat('+before+',0px)');
  rows.push('repeat('+slots+',minmax(0,1fr))');
  if(after)rows.push('repeat('+after+',0px)');
  // Reserve space for the closing label inside the viewport; it is not a bookable slot.
  rows.push(CLOSING_ROW+'px');
  grid.dataset.workingHours='1';
  grid.style.setProperty('grid-template-rows',rows.join(' '),'important');
  grid.style.setProperty('height',available+'px','important');
  grid.style.setProperty('min-height','0px','important');
  grid.style.setProperty('max-height','none','important');
  var heading=grid.querySelector(':scope > .team-head');
  var headingHeight=heading&&heading.getBoundingClientRect?heading.getBoundingClientRect().height:35;
  var rowHeight=Math.max(0,(available-headingHeight-CLOSING_ROW)/slots);
  grid.dataset.density=rowHeight<13?'tight':'normal';
  grid.querySelectorAll('.duration-time:not(.duration-end)').forEach(function(node){
    var value=minute(node.textContent.replace('.',':'));
    node.style.display=Number.isFinite(value)&&value>=range.start&&value<range.end?'':'none';
  });
  grid.querySelectorAll('[data-calendar-time]').forEach(function(node){
    var value=minute(node.dataset.calendarTime);
    node.style.display=value>=range.start&&value<range.end?'':'none';
  });
  var end=grid.querySelector('.duration-end');
  if(end){var lastSlot=formatMinute(Math.max(range.start,range.end-30));end.textContent=lastSlot;end.setAttribute('aria-label','Son randevu saati '+lastSlot)}
  grid.querySelectorAll('.current-time-line').forEach(function(node){node.remove()});
  var nowParts=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Istanbul',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date()),parts={};
  nowParts.forEach(function(part){parts[part.type]=part.value});
  var today=parts.year+'-'+parts.month+'-'+parts.day,now=Number(parts.hour)*60+Number(parts.minute);
  if(selectedDate()===today&&now>=range.start&&now<range.end){
    var step=Math.floor((now-(nativeRange?range.start:FIRST))/15),offset=((now-FIRST)%15)/15*rowHeight,line=document.createElement('div');
    line.className='current-time-line';
    line.setAttribute('aria-label','Şu an '+parts.hour+':'+parts.minute);
    line.style.cssText='grid-column:2 / -1;grid-row:'+(step+2)+';align-self:start;transform:translateY('+offset+'px);border-top:2px solid #d1594f;z-index:30;pointer-events:none';
    grid.appendChild(line);
  }
}
window.salonFitWorkingHoursCalendar=apply;
function refresh(){
  if(!actor()||!window.salonDb)return;
  if(actor().role==='yonetici'&&document.querySelector('#calendarContent .duration-hour-grid')?.dataset.nativeSchedule==='1')return;
  var date=selectedDate(),now=Date.now();
  // A new date must fetch its own hours immediately, even when dates are
  // switched rapidly. Re-rendering the same day must not cause fetch loops.
  if(!date||fetchingDate===date||(lastFetchedDate===date&&now-lastFetch<6000))return;
  fetchingDate=date;lastFetchedDate=date;lastFetch=now;
  var id=++requestId,userId=String(actor().id);
  Promise.all([
    salonDb.from('booking_settings').select('default_open_time,default_close_time').eq('id',true).maybeSingle(),
    salonDb.from('booking_schedule_overrides').select('schedule_date,open_time,close_time,is_closed').eq('schedule_date',date).maybeSingle()
  ]).then(function(results){
    if(id!==requestId||!actor()||String(actor().id)!==userId)return;
    if(!results[0].error&&results[0].data)normal=results[0].data;
    if(!results[1].error){overrideDate=date;dayOverride=results[1].data||null}
    if(selectedDate()===date&&typeof window.renderCalendar==='function')window.renderCalendar();
  }).catch(function(error){console.warn('Takvim çalışma saatleri yüklenemedi:',error.message||error)})
    .finally(function(){if(id===requestId)fetchingDate=''});
}
var style=document.createElement('style');
style.textContent='#calendar .team-calendar.duration-hour-grid.single[data-working-hours="1"]{min-width:0!important;width:100%!important}'+
  '#calendar .team-calendar.duration-hour-grid[data-working-hours="1"]>.duration-end-cell{min-height:22px!important;height:22px!important;padding:0!important;box-sizing:border-box!important;border-top:1px solid #ded8cd!important;overflow:hidden!important}'+
  '#calendar .team-calendar.duration-hour-grid[data-working-hours="1"]>.duration-end{min-height:22px!important;height:22px!important;box-sizing:border-box!important;padding:3px 2px!important;border-top:1px solid #ded8cd!important;overflow:visible!important;white-space:nowrap;font-size:11px!important;line-height:15px!important}';
document.head.appendChild(style);
var previousRender=window.renderCalendar;
if(typeof previousRender==='function')window.renderCalendar=function(){
  var result=previousRender.apply(this,arguments);
  apply();refresh();
  return result;
};
window.addEventListener('resize',apply);
window.visualViewport&&window.visualViewport.addEventListener('resize',apply);
document.addEventListener('visibilitychange',function(){if(!document.hidden){lastFetch=0;refresh();apply()}});
})();
