(function(){
'use strict';
var API='https://oxuwwjsakhcqimjsfris.supabase.co/functions/v1/customer-booking-request',rows=[],busy=new Set(),channel=null;
function activeUser(){return typeof currentUser!=='undefined'&&currentUser?currentUser:null}
function manager(){var user=activeUser();return !!user&&user.role==='yonetici'}
function esc(value){return typeof window.safe==='function'?window.safe(String(value||'')):String(value||'').replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
function toast(a,b){if(typeof window.showAppToast==='function')window.showAppToast(a,b)}
function fmt(iso){try{return new Intl.DateTimeFormat('tr-TR',{timeZone:'Europe/Istanbul',day:'numeric',month:'long',hour:'2-digit',minute:'2-digit'}).format(new Date(iso))}catch(_){return iso}}
function istanbulParts(iso){var parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Istanbul',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(iso)),values={};parts.forEach(function(part){values[part.type]=part.value});return {date:values.year+'-'+values.month+'-'+values.day,time:values.hour+':'+values.minute}}
async function token(){var result=await window.salonDb.auth.getSession();return result.data&&result.data.session&&result.data.session.access_token||''}
async function call(action,options){options=options||{};var response=await fetch(API+'?action='+encodeURIComponent(action),Object.assign({},options,{headers:Object.assign({'Authorization':'Bearer '+await token(),'Content-Type':'application/json'},options.headers||{})})),data=await response.json().catch(function(){return {}});if(!response.ok)throw new Error(data.error||'İşlem tamamlanamadı.');return data}
function ensureMenu(){
  var drawer=document.querySelector('#drawerLayer .drawer'),button=document.getElementById('drawerBookingRequests');
  if(!manager()){button?.remove();return}
  if(!drawer)return;
  if(!button){button=document.createElement('button');button.id='drawerBookingRequests';button.type='button';button.className='menu-item manager-menu';button.innerHTML='◷ &nbsp; Randevu Talepleri <span id="drawerBookingRequestBadge" aria-live="polite"></span>';button.onclick=function(){drawerPage('bookingRequests')};drawer.appendChild(button)}
  button.classList.remove('hidden');
}
function ensure(){
  ensureMenu();
  if(document.getElementById('bookingRequests'))return;
  var app=document.getElementById('app'),nav=app&&app.querySelector('.nav'),page=document.createElement('section');page.id='bookingRequests';page.className='page';page.innerHTML='<div class="content"><button class="back" onclick="showPage(\'home\')">‹ Ana sayfa</button><div class="section"><h1 class="page-title">Randevu Talepleri</h1><span class="role" id="bookingRequestCount">0</span></div><div class="booking-request-tabs"><button class="active" data-filter="pending">Bekleyen</button><button data-filter="approved">Onaylanan</button><button data-filter="rejected">Reddedilen</button></div><div id="bookingRequestList"><div class="empty">Talepler yükleniyor…</div></div></div>';
  if(nav)app.insertBefore(page,nav);else app.appendChild(page);
  var style=document.createElement('style');style.textContent='.booking-request-tabs{display:flex;gap:6px;background:#eee9df;padding:4px;border-radius:12px;margin-bottom:14px}.booking-request-tabs button{flex:1;border:0;border-radius:9px;padding:9px 4px;background:transparent;color:var(--muted);font:600 12px inherit}.booking-request-tabs button.active{background:var(--paper);color:var(--ink)}.booking-request-card{background:var(--paper);border-radius:16px;padding:15px;margin-bottom:12px;border-left:4px solid var(--gold)}.booking-request-card.resolved{border-left-color:#82928c}.booking-request-card h3{margin:0 0 5px}.booking-request-card p{margin:4px 0;color:var(--muted);font-size:12px}.booking-request-card .request-actions{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-top:12px}.booking-request-card select,.booking-request-card input{width:100%;min-width:0;border:1px solid var(--line);border-radius:10px;padding:10px;background:white;margin-top:5px}.booking-request-card .request-fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin-top:10px}.booking-request-card .request-fields label{font-size:12px;color:var(--muted)}.booking-request-card .request-actions button{border:0;border-radius:10px;padding:11px 5px;font:600 13px inherit;background:var(--dark);color:white}.booking-request-card .request-actions .reject{background:#fff0ee;color:#a9514d}.booking-request-card .request-actions .whatsapp{background:#e8f3ed;color:#28634f}.pending-conflict{color:#a9514d!important;font-weight:700}';document.head.appendChild(style);
  page.querySelector('.booking-request-tabs').onclick=function(event){var button=event.target.closest('button');if(!button)return;page.querySelectorAll('.booking-request-tabs button').forEach(function(item){item.classList.toggle('active',item===button)});render(button.dataset.filter)};
}
function installPublicLink(){var card=document.querySelector('#auth .login-card')||document.querySelector('.auth .login-card');if(!card||document.getElementById('publicBookingLink'))return;var link=document.createElement('a');link.id='publicBookingLink';link.href='randevu/';link.textContent='Randevu Al';link.style.cssText='display:block;text-align:center;margin-top:16px;color:#a36e29;font-weight:700;text-decoration:none';card.appendChild(link)}
function currentFilter(){return document.querySelector('#bookingRequests .booking-request-tabs button.active')?.dataset.filter||'pending'}
function conflictCount(row){return rows.filter(function(other){return other.status==='pending'&&other.id!==row.id&&other.requested_start_at===row.requested_start_at&&(other.requested_employee_id===row.requested_employee_id||!other.requested_employee_id||!row.requested_employee_id)}).length}
function employees(row){return (window.remoteProfiles||[]).filter(function(profile){return profile.active&&profile.username!=='salon.modern'}).map(function(profile){return '<option value="'+esc(profile.id)+'"'+(String(profile.id)===String(row.employee_id)?' selected':'')+'>'+esc(profile.full_name)+'</option>'}).join('')}
function services(row){var list=(window.remoteServices||[]).filter(function(item){return item.active});if(!list.length)list=[{id:row.service_id,name:row.service_name}];return list.map(function(item){return '<option value="'+esc(item.id)+'"'+(String(item.id)===String(row.service_id)?' selected':'')+'>'+esc(item.name)+'</option>'}).join('')}
function cards(filter){return rows.filter(function(row){return row.status===filter}).map(function(row){var clash=conflictCount(row),service=row.services&&row.services.name||row.service_name||'Hizmet',preferred=row.requested_profile&&row.requested_profile.full_name||'Çalışan',assigned=row.assigned_profile&&row.assigned_profile.full_name||preferred,resolved=row.status!=='pending',parts=istanbulParts(row.requested_start_at);return '<article class="booking-request-card '+(resolved?'resolved':'')+'"><h3>'+esc(row.customer_name)+'</h3><p><b>'+esc(row.customer_phone)+'</b></p><p>'+esc(service)+' · '+esc(resolved?assigned:preferred)+'</p><p>'+esc(fmt(row.requested_start_at))+'</p>'+(row.note?'<p>Not: '+esc(row.note)+'</p>':'')+'<p>Talep: '+esc(fmt(row.created_at))+'</p>'+(clash?'<p class="pending-conflict">⚠ Aynı saat için '+clash+' başka bekleyen talep var</p>':'')+(row.status==='rejected'&&row.rejection_reason?'<p>Red nedeni: '+esc(row.rejection_reason)+'</p>':'')+(row.status==='pending'?'<div class="request-fields"><label>Hizmet<select id="bookingService_'+esc(row.id)+'">'+services(row)+'</select></label><label>Çalışan<select id="bookingEmployee_'+esc(row.id)+'">'+employees(row)+'</select></label><label>Tarih<input id="bookingDate_'+esc(row.id)+'" type="date" value="'+esc(parts.date)+'"></label><label>Saat<input id="bookingTime_'+esc(row.id)+'" type="time" step="1800" value="'+esc(parts.time)+'"></label></div><div class="request-actions"><button type="button" onclick="SalonBookingRequests.update(\''+esc(row.id)+'\')">Güncelle</button><button type="button" onclick="SalonBookingRequests.approve(\''+esc(row.id)+'\')">Onayla</button><button type="button" class="reject" onclick="SalonBookingRequests.reject(\''+esc(row.id)+'\')">İptal et</button></div>':'')+'</article>'}).join('')||'<div class="empty">Bu durumda talep yok.</div>'}
function render(filter){var holder=document.getElementById('bookingRequestList');if(holder)holder.innerHTML=cards(filter);var managed=document.getElementById('managedOnlineRequestsList');if(managed)managed.innerHTML=cards('pending')}
let revision=0, checking=false, loaded=false;
async function checkPending(){
  if(!manager()||document.hidden||!navigator.onLine||checking||!window.salonDb?.from)return;
  checking=true;
  const before=revision;
  try{
    const query=window.salonDb.from('online_booking_requests').select('id').eq('status','pending').order('created_at',{ascending:false}).limit(250);
    if(window.AbortSignal?.timeout&&query.abortSignal)query.abortSignal(AbortSignal.timeout(10000));
    const result=await query;
    if(before!==revision||!manager())return;
    if(result.error)throw result.error;
    const pending=new Set(rows.filter(row=>row.status==='pending').map(row=>row.id));
    if(!loaded||pending.size!==result.data.length||result.data.some(row=>!pending.has(row.id)))await load(true);
  }catch(error){if(before===revision&&manager())await load(true)}
  finally{checking=false}
}
function reconnect(){if(manager()&&!document.hidden&&navigator.onLine){realtime();load(true)}}
document.addEventListener('visibilitychange',reconnect);
window.addEventListener('online',reconnect);
window.addEventListener('pageshow',reconnect);
setInterval(checkPending,15000);
async function load(background=false){if(!manager())return;ensure();
const seq=++revision, actor=activeUser().id;
try{var data=await call('admin-list',{cache:'no-store',signal:window.AbortSignal?.timeout?.(12000)});
if(seq!==revision||!manager()||activeUser().id!==actor)return;
if(!Array.isArray(data.requests))throw new Error('Talepler alınamadı.');
if(background&&loaded&&JSON.stringify(rows)===JSON.stringify(data.requests))return;
loaded=true;
const drafts=[];
if(background)document.querySelectorAll('#bookingRequestList input,#bookingRequestList select,#managedOnlineRequestsList input,#managedOnlineRequestsList select').forEach(field=>{
  if(field.tagName==='INPUT'?field.value!==field.defaultValue:field.selectedOptions[0]&&!field.selectedOptions[0].defaultSelected)
    drafts.push([field.parentElement.closest('article').parentElement.id,field.id,field.value]);
});
rows=data.requests;var pending=rows.filter(function(row){return row.status==='pending'}).length;document.getElementById('bookingRequestCount').textContent=pending;var managedCount=document.getElementById('managedOnlineRequestCount');if(managedCount)managedCount.textContent=pending;var badge=document.getElementById('drawerBookingRequestBadge');if(badge)badge.textContent=pending?'('+pending+')':'';render(currentFilter());
for(const [root,id,value] of drafts){
  const field=document.getElementById(root)?.querySelector('#'+CSS.escape(id));
  if(field)field.value=value;
}
}catch(error){if(seq!==revision||!manager()||activeUser().id!==actor||background&&loaded)return;loaded=false;var holder=document.getElementById('bookingRequestList');if(holder)holder.innerHTML='<div class="empty">'+esc(error.message)+'</div>';var managed=document.getElementById('managedOnlineRequestsList');if(managed)managed.innerHTML='<div class="empty">'+esc(error.message)+'</div>'}}
function changes(id){var root=document.getElementById('managedAppointments')?.classList.contains('active')?document.getElementById('managedOnlineRequestsList'):document.getElementById('bookingRequestList'),field=function(name){return root?.querySelector('[id="booking'+name+'_'+id+'"]')},date=field('Date')?.value,time=field('Time')?.value,employeeId=field('Employee')?.value,serviceId=field('Service')?.value;if(!date||!/^\d{2}:\d{2}$/.test(time||'')||!employeeId||!serviceId)throw new Error('Hizmet, çalışan, tarih ve saat seçin.');return {requestId:id,startAt:new Date(date+'T'+time+':00+03:00').toISOString(),employeeId:employeeId,serviceId:serviceId}}
async function update(id){if(busy.has(id))return;busy.add(id);try{await call('update',{method:'POST',body:JSON.stringify(changes(id))});toast('Talep güncellendi','Onaydan önce yeni bilgiler kaydedildi.');await load()}catch(error){toast('Talep güncellenemedi',error.message)}finally{busy.delete(id)}}
async function approve(id){if(busy.has(id))return;busy.add(id);try{await call('update',{method:'POST',body:JSON.stringify(changes(id))});await call('approve',{method:'POST',body:JSON.stringify({requestId:id})});toast('Randevu onaylandı','Takvime işlendi; onay mesajı şimdi işleme alınacak.');await load();if(typeof window.reloadRemoteData==='function')await window.reloadRemoteData()}catch(error){toast('Talep onaylanamadı',error.message);await load()}finally{busy.delete(id)}}
async function reject(id){if(busy.has(id))return;var reason=window.prompt('Red nedeni (isteğe bağlı):','Saat doldu');if(reason===null)return;busy.add(id);try{await call('reject',{method:'POST',body:JSON.stringify({requestId:id,reason:reason})});toast('Talep reddedildi','Kayıt silinmedi; reddedildi olarak saklandı.');await load()}catch(error){toast('Talep reddedilemedi',error.message)}finally{busy.delete(id)}}
function realtime(){if(!manager()||!window.salonDb||channel)return;channel=window.salonDb.channel('salon-booking-requests-admin').on('postgres_changes',{event:'*',schema:'public',table:'online_booking_requests'},function(){load(true)}).subscribe(function(status){if(status==='SUBSCRIBED')checkPending();if(status==='CLOSED')channel=null})}
const previousLogout=window.logout;
window.logout=function(){
  revision++;loaded=false;rows=[];
  if(channel){window.salonDb.removeChannel(channel);channel=null}
  document.getElementById('drawerBookingRequests')?.remove();
  document.getElementById('bookingRequestList')?.replaceChildren();
  return previousLogout.apply(this,arguments);
};
var priorEnter=window.enterApp;window.enterApp=function(){var result=priorEnter.apply(this,arguments);ensureMenu();if(manager()){ensure();load();realtime()}return result};
var priorShow=window.showPage;window.showPage=function(id){if(id==='bookingRequests'&&!manager())id='home';var result=priorShow.call(this,id);if(id==='bookingRequests')load();return result};
async function openPending(){if(!manager())return;ensure();var tabs=document.querySelectorAll('#bookingRequests .booking-request-tabs button');tabs.forEach(function(button){button.classList.toggle('active',button.dataset.filter==='pending')});showPage('bookingRequests')}
window.SalonBookingRequests={load:load,approve:approve,update:update,reject:reject,openPending:openPending};
installPublicLink();
if(activeUser()&&manager()){ensure();load();realtime()}
if(!document.querySelector('script[data-booking-schedule="v105"]')){var scheduleScript=document.createElement('script');scheduleScript.dataset.bookingSchedule='v105';scheduleScript.src='booking-schedule-admin-2.4.1.js?v=105';scheduleScript.onload=function(){var controlsScript=document.createElement('script');controlsScript.src='booking-schedule-controls-2.4.3.js?v=107';document.body.appendChild(controlsScript)};document.body.appendChild(scheduleScript)}
})();
