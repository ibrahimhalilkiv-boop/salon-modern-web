(function(){
'use strict';

var PHASE2_VERSION='1.8.1';
var phase2Intelligence=[];
var phase2LoadedAt=0;
var phase2Unmatched=[];
var phase2SelectedUnmatchedId=null;
var phase2HistoryCache={};
var phase2TodaySnapshot=[];
var phase2PreviousShowPage=showPage;
var phase2PreviousSimplifyNavigation=simplifyNavigation;
var phase2PreviousReloadRemoteData=reloadRemoteData;
var phase2PreviousRenderCalendar=renderCalendar;
var phase2PreviousRenderCustomerDetail=renderCustomerDetail;
var phase2PreviousApplyCustomerHistory=applyCustomerHistory;

function phase2IsManager(){return currentUser&&currentUser.role==='yonetici'}
function phase2Today(){return localDate(0)}
function phase2DayDiff(later,earlier){
  if(!later||!earlier)return null;
  return Math.max(0,Math.round((Date.parse(String(later).slice(0,10)+'T12:00:00')-Date.parse(String(earlier).slice(0,10)+'T12:00:00'))/86400000));
}
function phase2DateAdd(date,days){
  if(!date||days==null)return null;
  var value=new Date(String(date).slice(0,10)+'T12:00:00');value.setDate(value.getDate()+Number(days));
  return value.getFullYear()+'-'+String(value.getMonth()+1).padStart(2,'0')+'-'+String(value.getDate()).padStart(2,'0');
}
function phase2Status(row){
  if(!row||Number(row.distinct_visit_days||0)<3||!Number(row.average_visit_days))return {key:'insufficient',label:'Yeterli veri yok',rank:0};
  var elapsed=phase2DayDiff(phase2Today(),row.last_visit_date),average=Number(row.average_visit_days),ratio=elapsed/average;
  if(ratio>=1.25)return {key:'overdue',label:'Gecikti',rank:3};
  if(ratio>=1)return {key:'due',label:'Zamanı Geldi',rank:2};
  if(ratio>=0.75)return {key:'approaching',label:'Yaklaşıyor',rank:1};
  return {key:'regular',label:'Zamanı Var',rank:0};
}
function phase2Rows(){
  return phase2Intelligence.map(function(row){
    var status=phase2Status(row);return Object.assign({},row,{status:status.key,status_label:status.label,status_rank:status.rank,elapsed_days:phase2DayDiff(phase2Today(),row.last_visit_date)});
  }).filter(function(row){return Number(row.visit_count||0)>0}).sort(function(a,b){return b.status_rank-a.status_rank||(b.elapsed_days||0)-(a.elapsed_days||0)});
}
function phase2Client(id){return remoteClients.find(function(client){return String(client.id)===String(id)})}
function phase2Profile(id){return remoteProfiles.find(function(profile){return String(profile.id)===String(id)})}
function phase2Service(id){return remoteServices.find(function(service){return String(service.id)===String(id)})}
function phase2Money(value){return formatTry(Number(value||0))}
function phase2StatusBadge(row){return '<span class="phase2-status phase2-'+safe(row.status)+'">'+safe(row.status_label)+'</span>'}
function phase2CanUseNote(clientId){
  return phase2IsManager()||appts.some(function(item){return String(item.clientId)===String(clientId)&&String(item.employeeId)===String(currentUser&&currentUser.id)});
}

async function phase2LoadIntelligence(force){
  if(!currentUser||(!force&&phase2LoadedAt&&Date.now()-phase2LoadedAt<60000))return phase2Rows();
  var result;
  if(currentUser.role==='yonetici'){
    result=await salonDb.from('client_visit_intelligence').select('client_id,full_name,phone,note,visit_count,distinct_visit_days,last_visit_date,average_visit_days,expected_next_visit_date,preferred_employee_id,preferred_service_id,preferred_service_name,recorded_spend,spend_reliable');
  }else{
    var rows=[],after=null,batch=[];
    do{
      result=await salonDb.rpc('staff_client_intelligence',{p_after:after,p_limit:500});
      if(result.error)break;
      batch=result.data||[];rows.push.apply(rows,batch);
      after=batch.length?batch[batch.length-1].client_id:null;
    }while(batch.length===500);
    if(!result.error)result={data:rows,error:null};
  }
  if(result.error){
    console.warn('Salon intelligence could not be loaded',result.error.message||result.error);
    phase2Intelligence=(window.SalonSmartTest&&SalonSmartTest.analyses?SalonSmartTest.analyses().map(function(item){return {client_id:item.client.id,full_name:item.client.full_name,phone:item.client.phone,note:item.client.note,visit_count:item.count,distinct_visit_days:item.count,last_visit_date:item.last,average_visit_days:item.average,expected_next_visit_date:phase2DateAdd(item.last,item.average),preferred_employee_id:item.preferredEmployeeId,preferred_service_id:null,preferred_service_name:null,recorded_spend:null,spend_reliable:false}}):[]);
  }else phase2Intelligence=result.data||[];
  phase2LoadedAt=Date.now();return phase2Rows();
}

function phase2TodayAppointments(){
  var live=appts.filter(function(item){return appointmentDate(item)===phase2Today()&&item.status!=='cancelled'});
  if(live.length)phase2TodaySnapshot=live.slice();
  return live.length?live:phase2TodaySnapshot.slice();
}
function phase2FreeSlots(date){return window.SalonSmartTest&&SalonSmartTest.freeSlots?SalonSmartTest.freeSlots(date):[]}
function phase2Actionable(includeApproaching){
  var allowed=includeApproaching?['approaching','due','overdue']:['due','overdue'];
  return phase2Rows().filter(function(row){return allowed.includes(row.status)});
}
function phase2GapSuggestions(limit){
  var candidates=phase2Actionable(true),used={},servicesById={};
  remoteServices.forEach(function(service){servicesById[String(service.id)]=service});
  return phase2FreeSlots(phase2Today()).map(function(slot){
    var capacity=Number(slot.end)-Number(slot.start);
    var matching=candidates.filter(function(row){
      var service=servicesById[String(row.preferred_service_id||'')],duration=Number(service&&service.duration_minutes||30);
      return !used[row.client_id]&&duration<=capacity&&(!row.preferred_employee_id||String(row.preferred_employee_id)===String(slot.employeeId));
    }).slice(0,5);
    matching.forEach(function(row){used[row.client_id]=true});
    var reliable=matching.filter(function(row){return servicesById[String(row.preferred_service_id||'')]});
    var revenue=reliable.length===matching.length&&matching.length?reliable.reduce(function(sum,row){return sum+Number(servicesById[String(row.preferred_service_id)].price||0)},0):null;
    return {slot:slot,candidates:matching,revenue:revenue};
  }).filter(function(group){return group.candidates.length}).slice(0,limit||6);
}

function phase2SummaryMetrics(){
  var today=phase2TodayAppointments(),gaps=phase2FreeSlots(phase2Today()),rows=phase2Rows(),suggestions=phase2GapSuggestions(8);
  return {
    appointments:today.length,
    gaps:gaps,
    approaching:rows.filter(function(row){return row.status==='approaching'}).length,
    due:rows.filter(function(row){return row.status==='due'}).length,
    overdue:rows.filter(function(row){return row.status==='overdue'}).length,
    candidates:suggestions.reduce(function(sum,group){return sum+group.candidates.length},0),
    suggestions:suggestions
  };
}
function phase2OccupancyCards(){
  var appointments=phase2TodayAppointments();
  return remoteProfiles.filter(function(profile){return profile.active&&profile.username!=='salon.modern'&&(phase2IsManager()||String(profile.id)===String(currentUser.id))}).map(function(profile){
    var count=appointments.filter(function(item){return String(item.employeeId)===String(profile.id)}).length;
    return '<div class="phase2-occupancy"><strong>'+safe(profile.full_name.split(' ')[0])+'</strong><span>'+count+' randevu</span></div>';
  }).join('');
}
function phase2SummaryHtml(){
  var appointments=phase2HomeAppointments(),now=phase2HomeNow(),remaining=appointments.filter(function(item){return item.status==='confirmed'&&phase2HomeMinute(item)>=now}),completed=appointments.filter(function(item){return item.status==='completed'}),next=remaining[0];
  return '<section class="phase2-card phase2-summary"><small>BUGÜN · '+safe(friendlyDate(phase2Today()))+'</small><h2>'+(phase2IsManager()?'Salonun bugünkü akışı':'Bugünkü randevularım')+'</h2><div class="phase2-today-stats"><div><strong>'+appointments.length+'</strong><span>Toplam randevu</span></div><div><strong>'+remaining.length+'</strong><span>Kalan</span></div><div><strong>'+completed.length+'</strong><span>Tamamlanan</span></div></div><div class="phase2-next">'+(next?'Sıradaki: <strong>'+safe(next.time)+' · '+safe(next.customer||'Müşteri')+'</strong>':'Bugün yaklaşan randevu yok.')+'</div></section>';
}
function phase2HomeMinute(item){var parts=String(item.time||'').split(':');return Number(parts[0]||0)*60+Number(parts[1]||0)}
function phase2HomeNow(){var parts=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Istanbul',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date());return Number(parts.find(function(part){return part.type==='hour'})?.value||0)*60+Number(parts.find(function(part){return part.type==='minute'})?.value||0)}
function phase2HomeAppointments(){return appts.filter(function(item){return appointmentDate(item)===phase2Today()&&item.status!=='cancelled'&&(phase2IsManager()||String(item.employeeId)===String(currentUser.id)||item.staff===currentUser.name)}).sort(function(left,right){return phase2HomeMinute(left)-phase2HomeMinute(right)})}
function phase2AgendaHtml(){
  var now=phase2HomeNow(),upcoming=phase2HomeAppointments().filter(function(item){return item.status==='confirmed'&&phase2HomeMinute(item)>=now}).slice(0,5);
  return '<section class="phase2-card phase2-agenda"><div class="phase2-section-title"><div><small>GÜNLÜK AJANDA</small><h2>Yaklaşan randevular</h2></div><button type="button" onclick="showPage(\'calendar\')">Takvimi aç ›</button></div>'+(upcoming.length?upcoming.map(function(item){return '<button type="button" class="phase2-agenda-item" onclick="appointmentClick('+jsAttr(item.id)+')"><span class="phase2-agenda-time">'+safe(item.time)+'</span><span class="phase2-agenda-details"><strong>'+safe(item.customer||'Müşteri')+'</strong><small>'+safe(item.operation||'İşlem')+(phase2IsManager()?' · '+safe(item.staff||'Çalışan'):'')+'</small></span><span aria-hidden="true">›</span></button>'}).join(''):'<p class="phase2-agenda-empty">Bugün yaklaşan randevu yok. Yeni randevu ekleyebilir veya takvimi açabilirsiniz.</p>')+'</section>';
}
function phase2AssistantHtml(){
  return '';
}
function phase2AttentionCards(rows,limit,withWhatsapp){
  return rows.slice(0,limit||20).map(function(row){
    var client=phase2Client(row.client_id)||row;
    return '<div class="phase2-customer" onclick="openCustomerDetail('+jsAttr(row.client_id)+')"><div class="item-main"><strong>'+safe(row.full_name||client.full_name)+'</strong><small>Son geliş: '+safe(row.last_visit_date?friendlyDate(row.last_visit_date):'Yeterli veri yok')+(row.average_visit_days?' · Ortalama '+Number(row.average_visit_days)+' gün':'')+(row.elapsed_days!=null?' · '+row.elapsed_days+' gündür gelmedi':'')+'</small></div>'+phase2StatusBadge(row)+(withWhatsapp?'<button type="button" class="phase2-wa" onclick="event.stopPropagation();openSmartCustomerWhatsApp('+jsAttr(row.client_id)+')">WhatsApp</button>':'')+'</div>';
  }).join('')||'<div class="empty">Bu grupta müşteri yok.</div>';
}
function phase2MoneyCard(){
  if(!phase2IsManager())return '';
  var groups=phase2GapSuggestions(1),group=groups[0],count=groups.reduce(function(sum,item){return sum+item.candidates.length},0);
  return '<section class="phase2-card phase2-money"><small>AKILLI BOŞLUK ÖNERİSİ</small><h2>Bugün Sana Para Kazandırabilecek Müşteriler</h2><p>'+(group?'Bugün '+safe(group.slot.employeeName)+' için '+safe(String(Math.floor(group.slot.start/60)).padStart(2,'0')+':'+String(group.slot.start%60).padStart(2,'0'))+'–'+safe(String(Math.floor(group.slot.end/60)).padStart(2,'0')+':'+String(group.slot.end%60).padStart(2,'0'))+' arasında boşluk var. ':'Bugün uygun boşluk görünmüyor. ')+count+' uygun müşteri bulundu.'+(group&&group.revenue!=null?' Güvenilir tarife karşılığı: '+phase2Money(group.revenue)+'.':'')+'</p><button onclick="showPage(\'recoveryCenter\')">Müşterileri Göster</button></section>';
}

function phase2RenderHome(){
  var home=document.getElementById('home');if(!home||!currentUser)return;
  // Legacy renderers still update these hidden bindings after this page redraws.
  var legacyBindings=document.getElementById('legacyHomeBindings');
  home.innerHTML='<div class="phase2-home"><div class="phase2-home-top"><div><small>SALON MODERN</small><h1>Bugün</h1><p>Randevular ve günlük ajanda.</p></div></div>'+phase2SummaryHtml()+phase2AgendaHtml()+'</div>';
  if(legacyBindings)home.appendChild(legacyBindings);
}

function phase2InstallPage(id,title,managerOnly){
  var page=document.getElementById(id);if(page)return page;
  page=document.createElement('section');page.id=id;page.className='page';page.dataset.managerOnly=managerOnly?'1':'0';page.innerHTML='<div class="content"><button class="back" onclick="showPage(\'home\')">‹ Ana Sayfa</button><h1 class="page-title">'+safe(title)+'</h1><div id="'+id+'Content"></div></div>';
  document.querySelector('main').appendChild(page);return page;
}
function phase2AddDrawerButton(id,label,target,afterId,managerOnly){
  if(document.getElementById(id))return;
  var drawer=document.querySelector('#drawerLayer .drawer'),after=document.getElementById(afterId)||document.getElementById('drawerSmartAnalysis');if(!drawer)return;
  var button=document.createElement('button');button.id=id;button.type='button';button.className='menu-item'+(managerOnly?' manager-menu':'');button.textContent=label;button.onclick=function(){drawerPage(target)};
  if(after)after.insertAdjacentElement('afterend',button);else drawer.appendChild(button);
}
function phase2InstallShell(){
  phase2InstallPage('recoveryCenter','Kayıp / Geciken Müşteri Merkezi',true);
  phase2InstallPage('employeePerformance','Çalışan Performansı',false);
  phase2AddDrawerButton('drawerRecoveryCenter','↻   Müşteri Geri Kazanım','recoveryCenter','drawerSmartAnalysis',true);
  phase2AddDrawerButton('drawerEmployeePerformance','▥   Çalışan Performansı','employeePerformance','drawerRecoveryCenter',false);
  var performanceTitle=phase2IsManager()?'Çalışan Performansı':'Performansım';
  var performanceHeading=document.querySelector('#employeePerformance .page-title');
  if(performanceHeading)performanceHeading.textContent=performanceTitle;
  var performanceMenu=document.getElementById('drawerEmployeePerformance');
  if(performanceMenu)performanceMenu.textContent='▥   '+performanceTitle;
  document.getElementById('drawerAuditHistory')?.remove();
}

function phase2RenderRecovery(){
  var holder=document.getElementById('recoveryCenterContent');if(!holder)return;if(!phase2IsManager()){holder.innerHTML='<div class="empty">Bu bölüm yalnızca yöneticilere açıktır.</div>';return}
  var rows=phase2Rows(),groups=[
    {title:'Zamanı Gelenler',items:rows.filter(function(r){return r.status==='due'})},
    {title:'Gecikenler',items:rows.filter(function(r){return r.status==='overdue'})},
    {title:'20+ gündür gelmeyenler',items:rows.filter(function(r){return r.elapsed_days>=20})},
    {title:'30+ gündür gelmeyenler',items:rows.filter(function(r){return r.elapsed_days>=30})},
    {title:'45+ gündür gelmeyenler',items:rows.filter(function(r){return r.elapsed_days>=45})},
    {title:'Kaybedilme Riski',items:rows.filter(function(r){return r.status==='risk'})}
  ];
  holder.innerHTML='<div class="notice">20/30/45 gün grupları yalnızca ek görünüm sağlar. Asıl risk durumu her müşterinin kendi ortalama geliş aralığına göre hesaplanır. WhatsApp yalnızca düğmeye dokunduğunuzda açılır.</div>'+groups.map(function(group){return '<section class="phase2-recovery-group"><div class="phase2-section-title"><h2>'+safe(group.title)+'</h2><span class="role">'+group.items.length+'</span></div>'+phase2AttentionCards(group.items,100,true)+'</section>'}).join('');
}

function phase2Periods(){
  var today=new Date(phase2Today()+'T12:00:00'),weekStart=new Date(today);weekStart.setDate(today.getDate()-((today.getDay()+6)%7));
  return {today:phase2Today(),week:weekStart.getFullYear()+'-'+String(weekStart.getMonth()+1).padStart(2,'0')+'-'+String(weekStart.getDate()).padStart(2,'0'),month:phase2Today().slice(0,7)};
}
// Appointment amounts booked in the same period as the displayed count (not cash collected).
function phase2PerformanceTotal(items,profile){
  if(items.some(function(item){return item.amount==null||item.amount===''||!Number.isFinite(Number(item.amount))}))return null;
  var isEmployee=profile.role==='employee',rate=Number(profile.commission_pct);
  if(isEmployee&&(profile.commission_pct==null||profile.commission_pct===''||!Number.isFinite(rate)||rate<0||rate>100))return null;
  return items.reduce(function(sum,item){
    var amount=Number(item.amount);
    // Same commission method as calculate_daily_cash_summary: round per appointment.
    return sum+(isEmployee?Math.round((amount*rate/100+Number.EPSILON)*100)/100:amount);
  },0);
}
function phase2PerformanceOrder(profile){
  if(profile.role!=='employee')return 10;
  if(profile.username==='cengiz.bavkir')return 0;
  if(profile.username==='talip.kose')return 1;
  return 2;
}
function phase2WeekEnd(start){
  var day=new Date(start+'T12:00:00');day.setDate(day.getDate()+6);
  return day.getFullYear()+'-'+String(day.getMonth()+1).padStart(2,'0')+'-'+String(day.getDate()).padStart(2,'0');
}
var phase2PerformanceRequest=0;
var phase2SelectedDay='', phase2DayOwner='';
function phase2DayOffset(day, delta){
  var date=new Date(day+'T12:00:00Z');
  date.setUTCDate(date.getUTCDate()+delta);
  return date.toISOString().slice(0,10);
}
function phase2DayControls(holder,day,today){
  var nav=document.getElementById('performanceDayNav');
  if(!nav){
    nav=document.createElement('div');
    nav.id='performanceDayNav';
    nav.style.cssText='display:flex;align-items:center;gap:6px;margin:12px 0';
    nav.innerHTML='<button type="button" aria-label="Önceki gün">‹</button>'+
      '<input type="date" aria-label="Performans tarihi" style="min-width:0;flex:1;height:44px;font-size:16px">'+
      '<button type="button" aria-label="Sonraki gün">›</button><button type="button">Bugün</button>';
    nav.querySelectorAll('button').forEach(function(button){
      button.style.cssText='min-width:42px;height:44px;background:var(--green,#236d57);color:white;border:0;border-radius:10px;font-size:16px';
    });
    holder.before(nav);
  }
  var [prev,input,next,reset]=nav.children;
  function select(value){
    if(!value || value>today){input.value=day;return}
    phase2SelectedDay=value===today?'':value;
    phase2RenderEmployeePerformance();
  }
  input.max=today;
  input.value=day;
  input.onchange=function(){select(input.value)};
  prev.onclick=function(){select(phase2DayOffset(day,-1))};
  next.onclick=function(){select(phase2DayOffset(day,1))};
  next.disabled=day>=today;
  next.style.opacity=next.disabled?'0.4':'1';
  reset.onclick=function(){phase2SelectedDay='';phase2RenderEmployeePerformance()};
}
async function phase2RenderEmployeePerformance(){
  var holder=document.getElementById('employeePerformanceContent');
  if(!holder||!currentUser)return;
  var request=++phase2PerformanceRequest,actor=String(currentUser.id),isManager=phase2IsManager();
  var today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Istanbul'}).format(new Date());
  if(phase2DayOwner!==actor)phase2SelectedDay='';
  phase2DayOwner=actor;
  var day=phase2SelectedDay||today;
  phase2DayControls(holder,day,today);
  holder.innerHTML='<div class="empty">Çalışan performansı hesaplanıyor…</div>';
  try{
    // Complete server-side report, independent of calendar paging and old appts cache.
    var response=await salonDb.rpc('staff_performance_overview',{p_day:day});
    if(request!==phase2PerformanceRequest || !currentUser || String(currentUser.id)!==actor)return;
    if(response.error)throw response.error;
    var report=response.data;
    if(!report || report.is_manager!==isManager || !Array.isArray(report.employees))
      throw new Error('Yetkili çalışan performansı verisi alınamadı.');
    if(!isManager && (report.employees.length!==1 || String(report.employees[0].id)!==actor))
      throw new Error('Performans erişim denetimi başarısız.');
    var label=new Intl.DateTimeFormat('tr-TR',{month:'long',year:'numeric',timeZone:'UTC'})
      .format(new Date(report.month+'-01T12:00:00Z'));
    label=label.charAt(0).toLocaleUpperCase('tr-TR')+label.slice(1);
    var rows=report.employees.slice().sort(function(a,b){
      var pa=remoteProfiles.find(function(p){return String(p.id)===String(a.id)})||a;
      var pb=remoteProfiles.find(function(p){return String(p.id)===String(b.id)})||b;
      return phase2PerformanceOrder(pa)-phase2PerformanceOrder(pb)||
        String(a.name||'').localeCompare(String(b.name||''),'tr');
    });
    holder.innerHTML='<div class="notice"><strong>'+safe(label)+' tamamlanan randevular</strong>'+
      '<p>Günlük, haftalık, aylık ve tüm zamanların işlem sayıları farklı dönemleri gösterir. '+
      'Ciro ve prim yalnızca tamamlanmış, zamanı geçmiş randevular üzerinden hesaplanır. '+
      'Doluluk: seçilen ayda tamamlanan randevuların kayıtlı süresi / salonun ay içindeki açık saatleri.</p>'+
      '<button type="button" class="back" onclick="openSalonStaffPerformance(this.dataset.day)" data-day="'+safe(day)+'">Ay seçerek ayrıntılı raporu aç</button></div>'+
      rows.map(function(profile){
        var isEmployee=profile.role==='employee',amountLabel=isEmployee?'Prim toplamı':'Toplam tutar';
        var count=function(key){return Number(profile[key]||0).toLocaleString('tr-TR')};
        var metric=function(value,title,extra){
          return '<div><strong>'+safe(value)+'</strong><span>'+safe(title)+'</span>'+
            (extra?'<small class="phase2-period-total">'+safe(extra)+'</small>':'')+'</div>';
        };
        var todayAmount=phase2Money(profile.today_amount),weekAmount=phase2Money(profile.week_amount);
        var monthAmount=phase2Money(profile.month_amount);
        var hourly=profile.busiest_hour_month?
          'Seçilen ayda en yoğun saat: '+safe(profile.busiest_hour_month):'Seçilen ay için yoğun saat verisi yok.';
        return '<section class="phase2-card"><div class="phase2-section-title"><h2>'+
          safe(profile.name)+'</h2><span class="role">'+(isEmployee?'Çalışan':'Yönetici')+
          '</span></div><div class="phase2-metrics phase2-performance">'+
          metric(count('today_count'),day===today?'Bugün tamamlanan':'Seçilen gün tamamlanan',amountLabel+': '+todayAmount)+
          metric(count('week_count'),day===today?'Bu hafta tamamlanan':'Seçilen hafta tamamlanan',amountLabel+': '+weekAmount)+
          metric(count('month_count'),day===today?'Bu ay tamamlanan':'Seçilen ay tamamlanan',label)+
          metric(count('lifetime_count'),'Toplam tamamlanan','Tüm zamanlar')+
          metric(count('customers_lifetime'),'Müşteri','Tüm zamanlar, benzersiz')+
          metric(count('repeat_pct')+'%','Tekrar oranı','Tüm zamanlar')+
          metric(count('occupancy_pct')+'%','Doluluk',label+' · gerçekleşen süre bazlı')+
          metric(monthAmount,isEmployee?'Aylık prim':'Aylık gerçekleşen ciro',label)+
          '</div><div class="notice">'+hourly+'</div></section>';
      }).join('') || '<div class="empty">Aktif çalışan kaydı bulunamadı.</div>';
  }catch(error){
    if(request===phase2PerformanceRequest && currentUser && String(currentUser.id)===actor)
      holder.innerHTML='<div class="security">'+safe(error.message||'Performans hesaplanamadı.')+'</div>';
  }
}

function phase2AuditText(row){
  var before=row.before_data||{},after=row.after_data||{},actor=phase2Profile(row.actor_id),who=actor?actor.full_name:'Sistem';
  if(row.entity_type==='appointment'&&row.action==='update'&&before.scheduled_at!==after.scheduled_at)return who+' → '+safe(after.client_name||before.client_name||'Müşteri')+' randevusunu '+safe(toIstanbul(before.scheduled_at).time)+' saatinden '+safe(toIstanbul(after.scheduled_at).time)+' saatine değiştirdi.';
  if(row.entity_type==='client'&&row.action==='update'&&before.note!==after.note)return who+' → '+safe(after.full_name||before.full_name||'Müşteri')+' müşteri notunu güncelledi.';
  var actions={insert:'oluşturdu',update:'güncelledi',delete:'sildi'};return who+' → '+(row.entity_type==='appointment'?'randevu':'müşteri')+' kaydını '+(actions[row.action]||row.action)+'.';
}
async function phase2RenderAudit(){
  var holder=document.getElementById('auditHistoryContent');if(!holder)return;if(!phase2IsManager()){holder.innerHTML='<div class="empty">Bu bölüm yalnızca yöneticilere açıktır.</div>';return}
  holder.innerHTML='<div class="empty">Yükleniyor…</div>';var result=await salonDb.from('salon_audit_log').select('id,actor_id,action,entity_type,entity_id,before_data,after_data,created_at').order('created_at',{ascending:false}).limit(150);
  if(result.error){holder.innerHTML='<div class="notice">'+safe(result.error.message||'İşlem geçmişi yüklenemedi.')+'</div>';return}
  holder.innerHTML=(result.data||[]).map(function(row){return '<div class="history-row"><strong>'+safe(phase2AuditText(row))+'</strong><small style="display:block;color:var(--muted)">'+safe(new Date(row.created_at).toLocaleString('tr-TR'))+' · '+safe(row.action)+'</small></div>'}).join('')||'<div class="empty">Henüz işlem kaydı yok.</div>';
}

function phase2EnsureUnmatchedModal(){
  if(document.getElementById('phase2UnmatchedModal'))return;var modal=document.createElement('div');modal.id='phase2UnmatchedModal';modal.className='modal';modal.innerHTML='<div class="sheet"><h2>Eski kaydı müşteriye bağla</h2><div id="phase2UnmatchedSummary" class="notice"></div><label class="field">Doğru müşteri<select id="phase2UnmatchedClient"></select></label><button class="save" onclick="phase2ConfirmUnmatchedLink()">Kontrol et ve bağla</button><button class="back" style="display:block;margin:14px auto 0" onclick="phase2CloseUnmatchedModal()">Vazgeç</button></div>';document.body.appendChild(modal);
}
async function phase2RenderUnmatched(){
  var holder=document.getElementById('unmatchedHistoryContent');if(!holder)return;if(!phase2IsManager()){holder.innerHTML='<div class="empty">Bu bölüm yalnızca yöneticilere açıktır.</div>';return}
  holder.innerHTML='<div class="empty">Yükleniyor…</div>';var result=await salonDb.from('appointments').select('id,client_name,client_phone,service_name,employee_id,scheduled_at,amount').is('client_id',null).order('scheduled_at',{ascending:false}).limit(200);
  if(result.error){holder.innerHTML='<div class="notice">'+safe(result.error.message||'Kayıtlar yüklenemedi.')+'</div>';return}phase2Unmatched=result.data||[];
  holder.innerHTML='<div class="notice">Bu '+phase2Unmatched.length+' kayıt otomatik eşleştirilmez. Doğru müşteriyi siz seçip onaylamadan hiçbir değişiklik yapılmaz.</div>'+phase2Unmatched.map(function(item){var slot=toIstanbul(item.scheduled_at);return '<div class="staff"><div class="item-main"><strong>'+safe(item.client_name)+'</strong><small>'+safe(friendlyDate(slot.date))+' · '+safe(slot.time)+' · '+safe(item.service_name)+'</small></div><button class="link" onclick="phase2OpenUnmatchedModal('+jsAttr(item.id)+')">Eşleştir</button></div>'}).join('');
}
window.phase2OpenUnmatchedModal=function(id){
  if(!phase2IsManager())return;var item=phase2Unmatched.find(function(row){return String(row.id)===String(id)});if(!item)return;phase2SelectedUnmatchedId=item.id;
  var slot=toIstanbul(item.scheduled_at);document.getElementById('phase2UnmatchedSummary').textContent=item.client_name+' · '+friendlyDate(slot.date)+' · '+slot.time+' · '+item.service_name;
  document.getElementById('phase2UnmatchedClient').innerHTML=remoteClients.filter(function(c){return c.active!==false}).map(function(c){return '<option value="'+safe(c.id)+'">'+safe(c.full_name)+' · '+safe(c.phone||'Telefon yok')+'</option>'}).join('');document.getElementById('phase2UnmatchedModal').classList.add('show');
};
window.phase2CloseUnmatchedModal=function(){phase2SelectedUnmatchedId=null;document.getElementById('phase2UnmatchedModal')?.classList.remove('show')};
window.phase2ConfirmUnmatchedLink=async function(){
  if(!phase2IsManager()||!phase2SelectedUnmatchedId)return;var item=phase2Unmatched.find(function(row){return String(row.id)===String(phase2SelectedUnmatchedId)}),client=phase2Client(document.getElementById('phase2UnmatchedClient').value);if(!item||!client)return;
  if(!confirm(item.client_name+' eski kaydı '+client.full_name+' müşterisine bağlansın mı?\n\nBu işlem ziyaret, analiz ve harcama geçmişini etkiler ve işlem geçmişine kaydedilir.'))return;
  var result=await salonDb.from('appointments').update({client_id:client.id,client_name:client.full_name,client_phone:client.phone||null,updated_by:currentUser.id}).eq('id',item.id).is('client_id',null).select('id,client_id');
  if(result.error||!result.data?.length){showAppToast('Eşleştirme yapılamadı',result.error?.message||'Kayıt daha önce eşleştirilmiş olabilir.');return}
  phase2CloseUnmatchedModal();phase2LoadedAt=0;await reloadRemoteData();await phase2LoadIntelligence(true);await phase2RenderUnmatched();showAppToast('Eski kayıt eşleştirildi',client.full_name);
};

async function phase2LoadClientHistory(clientId){
  var key=String(clientId);if(phase2HistoryCache[key])return phase2HistoryCache[key];
  phase2HistoryCache[key]=(async function(){var result=await salonDb.from('appointments').select('id,client_id,client_name,service_id,service_name,amount,employee_id,scheduled_at,duration_minutes,status').eq('client_id',clientId).order('scheduled_at',{ascending:false}).limit(5);return result.error?[]:(result.data||[])})();
  return phase2HistoryCache[key];
}
async function phase2LoadClientProducts(clientId){
  if(!phase2IsManager())return[];var key='products:'+String(clientId);if(phase2HistoryCache[key])return phase2HistoryCache[key];
  phase2HistoryCache[key]=(async function(){var result=await salonDb.from('product_sales').select('id,client_id,sold_at,total_amount,status,payment_status,product_sale_items(product_name,quantity,unit_price)').eq('client_id',clientId).eq('status','completed').order('sold_at',{ascending:false}).limit(20);return result.error?[]:(result.data||[])})();
  return phase2HistoryCache[key];
}
function phase2ProductHistoryHtml(sales){if(!phase2IsManager())return'';var rows=(sales||[]).map(function(sale){var slot=toIstanbul(sale.sold_at),items=(sale.product_sale_items||[]).map(function(item){return Number(item.quantity||1)+'× '+safe(item.product_name||'Ürün')+' · '+phase2Money(item.unit_price)}).join(', ');return '<div class="history-row"><strong>'+safe(items||'Ürün satışı')+'</strong><small style="display:block;color:var(--muted)">'+safe(friendlyDate(slot.date))+' · '+phase2Money(sale.total_amount)+(sale.payment_status==='debt'?' · Borca yazıldı':' · Ödendi')+'</small></div>'}).join('');return '<div class="section"><h2>Aldığı ürünler</h2><span class="role">'+Number((sales||[]).length)+' satış</span></div>'+(rows||'<div class="empty">Henüz ürün satın alımı yok.</div>')}
function phase2NormalizeTrPhone(value){var digits=String(value||'').replace(/[^0-9]/g,'');if(/^905[0-9]{9}$/.test(digits))return digits;if(/^00905[0-9]{9}$/.test(digits))return digits.slice(2);if(/^05[0-9]{9}$/.test(digits))return '90'+digits.slice(1);if(/^5[0-9]{9}$/.test(digits))return '90'+digits;return''}
function phase2NoShowCount(client,nowValue){
  if(!client)return 0;var phone=phase2NormalizeTrPhone(client.phone),now=nowValue instanceof Date?nowValue:new Date(nowValue||Date.now()),since=new Date(now);since.setMonth(since.getMonth()-6);
  return appts.filter(function(item){if(item.status!=='no_show')return false;var at=Date.parse(item.scheduledAt||remoteSchedule(appointmentDate(item),item.time));if(!Number.isFinite(at)||at<since.getTime()||at>now.getTime())return false;return String(item.clientId||'')===String(client.id)||(phone&&phase2NormalizeTrPhone(item.clientPhone||item.phone)===phone)}).length;
}
function phase2NoShowTotal(client){
  if(!client)return 0;var phone=phase2NormalizeTrPhone(client.phone);
  return appts.filter(function(item){return item.status==='no_show'&&(String(item.clientId||'')===String(client.id)||(phone&&phase2NormalizeTrPhone(item.clientPhone||item.phone)===phone))}).length;
}
function phase2NoShowDetailText(count){return count>=2?'⚠️ Gelmedi: '+count+' — Online randevu engelli':'Gelmedi: '+count}
function phase2NoShowAppointmentText(count){if(count>=2)return '⚠️ Son 6 ayda '+count+' kez randevusuna gelmedi. Online randevu engelli.';if(count===1)return 'Son 6 ayda 1 kez randevusuna gelmedi.';return 'Gelmedi: 0'}
async function phase2RenderCustomerDetail(){
  var holder=document.getElementById('customerDetailContent'),client=phase2Client(selectedCustomerId);if(!holder||!client)return;
  holder.innerHTML='<div class="empty">Müşteri bilgileri yükleniyor…</div>';var row=phase2Rows().find(function(item){return String(item.client_id)===String(client.id)}),history=await phase2LoadClientHistory(client.id),productHistory=await phase2LoadClientProducts(client.id),openDebt=phase2IsManager()?remoteDebts.filter(function(debt){return String(debt.client_id)===String(client.id)&&debt.status==='open'}).reduce(function(sum,debt){return sum+Number(debt.amount||0)},0):null;
  if(String(selectedCustomerId)!==String(client.id))return;
  row=row||{client_id:client.id,full_name:client.full_name,phone:client.phone,note:client.note,visit_count:0,status:'insufficient',status_label:'Yeterli veri yok'};
  var employee=phase2Profile(row.preferred_employee_id),canNote=phase2CanUseNote(client.id),noShowCount=phase2NoShowCount(client),noShowTotal=phase2NoShowTotal(client);
  holder.innerHTML='<div class="phase2-section-title"><div><small>MÜŞTERİ KARTI</small><h1 class="page-title">'+safe(client.full_name)+'</h1></div>'+phase2StatusBadge(row)+'</div><button class="fab" onclick="newAppointmentForCustomer('+jsAttr(client.id)+')">＋ Yeni Randevu</button><div class="customer-metrics phase2-detail-grid"><div class="stat-box"><small>Telefon</small><strong>'+safe(client.phone||'—')+'</strong></div><div class="stat-box phase2-no-show-stat '+(noShowCount>=2?'is-blocked':'')+'"><small>Son 6 ay</small><strong>'+safe(phase2NoShowDetailText(noShowCount))+'</strong></div><div class="stat-box"><small>Toplam gelmeme</small><strong>'+noShowTotal+'</strong></div><div class="stat-box"><small>Toplam ziyaret</small><strong>'+Number(row.visit_count||0)+'</strong></div><div class="stat-box"><small>Son geliş</small><strong>'+safe(row.last_visit_date?friendlyDate(row.last_visit_date):'Yeterli veri yok')+'</strong></div><div class="stat-box"><small>Geçen gün</small><strong>'+(row.elapsed_days==null?'Yeterli veri yok':row.elapsed_days+' gün')+'</strong></div><div class="stat-box"><small>Ortalama periyot</small><strong>'+(row.average_visit_days?row.average_visit_days+' gün':'Yeterli veri yok')+'</strong></div><div class="stat-box"><small>Tahmini sonraki geliş</small><strong>'+safe(row.expected_next_visit_date?friendlyDate(row.expected_next_visit_date):'Yeterli veri yok')+'</strong></div><div class="stat-box"><small>Tercih ettiği çalışan</small><strong>'+safe(employee?employee.full_name:'Yeterli veri yok')+'</strong></div><div class="stat-box"><small>En sık hizmet</small><strong>'+safe(row.preferred_service_name||'Yeterli veri yok')+'</strong></div><div class="stat-box"><small>Toplam harcama</small><strong>'+(row.spend_reliable?phase2Money(row.recorded_spend):'Yeterli veri yok')+'</strong></div>'+(phase2IsManager()?'<div class="stat-box"><small>Açık borç</small><strong>'+phase2Money(openDebt)+'</strong></div><div class="stat-box"><small>Ürün alışverişi</small><strong>'+Number(productHistory.length)+' satış</strong></div>':'')+'</div>'+(canNote?'<section class="phase2-card"><div class="phase2-section-title"><h2>Müşteri Notları</h2><small>customer_id ile saklanır</small></div><textarea id="phase2CustomerNote" maxlength="1000" placeholder="Örn. Sakalı kısa seviyor.">'+safe(client.note||row.note||'')+'</textarea><button class="save" onclick="phase2SaveCustomerNote('+jsAttr(client.id)+')">Notu Kaydet</button></section>':'')+'<div class="section"><h2>Son 5 randevu</h2></div>'+(history.map(function(item){var slot=toIstanbul(item.scheduled_at),profile=phase2Profile(item.employee_id);return '<div class="history-row"><strong>'+safe(item.service_name)+'</strong><small style="display:block;color:var(--muted)">'+safe(friendlyDate(slot.date))+' · '+safe(slot.time)+' · '+safe(profile?profile.full_name:'Çalışan')+' · '+(item.status==='no_show'?'Gelmedi':phase2Money(item.amount))+'</small></div>'}).join('')||'<div class="empty">Henüz ziyaret kaydı yok.</div>')+phase2ProductHistoryHtml(productHistory)+(phase2IsManager()?'<section class="phase2-card"><h2>Bilgileri düzenle</h2><label class="field">Müşteri adı<input id="customerNameEdit" value="'+safe(client.full_name)+'"></label><label class="field">Telefon<input id="customerPhoneEdit" value="'+safe(client.phone||'')+'"></label><div class="customer-phone-actions"><button class="back" onclick="pickCustomerContact()">Rehberden seç</button><button class="save" onclick="saveCustomerPhone()">Bilgileri kaydet</button><button class="back" style="color:#a9514d" onclick="openDeleteCustomerModal('+jsAttr(client.id)+')">Müşteriyi pasifleştir</button></div></section>':'');
  holder.dispatchEvent(new CustomEvent('salon:customer-detail-rendered',{bubbles:true,detail:{clientId:client.id}}));
}
window.phase2SaveCustomerNote=async function(clientId){
  var input=document.getElementById('phase2CustomerNote');if(!input)return;var button=input.parentElement.querySelector('.save');button.disabled=true;button.textContent='Kaydediliyor…';
  var result=await salonDb.rpc('save_client_note',{p_client_id:clientId,p_note:input.value});button.disabled=false;button.textContent='Notu Kaydet';
  if(result.error||!result.data?.length){showAppToast('Not kaydedilemedi',result.error?.message||'Yetkiniz olmayabilir.');return}
  var client=phase2Client(clientId);if(client)client.note=result.data[0].note;var intel=phase2Intelligence.find(function(row){return String(row.client_id)===String(clientId)});if(intel)intel.note=result.data[0].note;showAppToast('Müşteri notu kaydedildi',client?client.full_name:'Müşteri');
};

function phase2ShowAppointmentNote(){
  var modal=document.querySelector('#appointmentModal .sheet');if(!modal)return;var panel=document.getElementById('phase2AppointmentNote'),selected=window.SalonSmartTest&&SalonSmartTest.selectedClient?SalonSmartTest.selectedClient():null,client=selected?phase2Client(selected):null;
  if(!panel){panel=document.createElement('div');panel.id='phase2AppointmentNote';panel.className='phase2-appointment-note';var customerField=document.getElementById('appointmentCustomer')?.closest('.field');if(customerField)customerField.insertAdjacentElement('afterend',panel)}
  panel.innerHTML=client&&client.note?'<strong>📝 Müşteri notu</strong><span>'+safe(client.note)+'</span>':'';panel.classList.toggle('hidden',!(client&&client.note));
}
function phase2ShowAppointmentNoShow(client){
  var customerField=document.getElementById('appointmentCustomer')?.closest('.field');if(!customerField)return;var panel=document.getElementById('phase2AppointmentNoShow');if(!panel){panel=document.createElement('div');panel.id='phase2AppointmentNoShow';panel.className='phase2-appointment-no-show';customerField.insertAdjacentElement('afterend',panel)}
  if(!client){panel.textContent='';panel.className='phase2-appointment-no-show hidden';return}var count=phase2NoShowCount(client);panel.textContent=phase2NoShowAppointmentText(count);panel.className='phase2-appointment-no-show '+(count>=2?'is-blocked':count===1?'is-warning':'is-clear');
}
applyCustomerHistory=function(client){var result=phase2PreviousApplyCustomerHistory(client);setTimeout(function(){phase2ShowAppointmentNote();phase2ShowAppointmentNoShow(client)},0);return result};
var phase2PreviousOpenAppointment=openAppointmentModal;
openAppointmentModal=function(){phase2ShowAppointmentNoShow(null);return phase2PreviousOpenAppointment.apply(this,arguments)};

function phase2ActivateHome(){
  document.querySelectorAll('.page').forEach(function(page){page.classList.remove('active')});document.getElementById('home').classList.add('active');phase2RenderHome();window.scrollTo(0,0);
}
showPage=function(id){
  phase2InstallShell();
  if(id==='home'){phase2ActivateHome();return}
  if(currentUser&&!phase2IsManager()&&['recoveryCenter','auditHistory'].includes(id)){phase2ActivateHome();return}
  phase2PreviousShowPage(id);
  if(id==='calendar')document.querySelectorAll('#calendarContent .smart-daily-block').forEach(function(node){node.remove()});
  if(id==='recoveryCenter')phase2RenderRecovery();
  if(id==='employeePerformance')phase2RenderEmployeePerformance();
  if(id==='auditHistory')phase2RenderAudit();
};
renderCalendar=function(){phase2PreviousRenderCalendar();document.querySelectorAll('#calendarContent .smart-daily-block').forEach(function(node){node.remove()})};
renderCustomerDetail=function(){return phase2RenderCustomerDetail()};
simplifyNavigation=function(){
  phase2PreviousSimplifyNavigation();phase2InstallShell();
  document.querySelector("[onclick=\"drawerPage('home')\"]")?.classList.remove('hidden');
  document.querySelector("[onclick=\"drawerPage('calendar')\"]")?.classList.remove('hidden');
  document.getElementById('drawerRecoveryCenter')?.classList.toggle('hidden',!phase2IsManager());
   document.getElementById('drawerEmployeePerformance')?.classList.remove('hidden','manager-menu');
};
var phase2ReloadSequence=0;
reloadRemoteData=async function(){
  var sequence=++phase2ReloadSequence;
  phase2HistoryCache={};var result=await phase2PreviousReloadRemoteData();
  if(sequence!==phase2ReloadSequence)return result;
  var refreshedToday=appts.filter(function(item){return appointmentDate(item)===phase2Today()&&item.status!=='cancelled'});
  if(refreshedToday.length)phase2TodaySnapshot=refreshedToday.slice();
  phase2LoadedAt=0;await phase2LoadIntelligence(true);
  if(sequence!==phase2ReloadSequence)return result;
  if(document.getElementById('home')?.classList.contains('active'))phase2RenderHome();
  if(document.getElementById('customerDetail')?.classList.contains('active'))phase2RenderCustomerDetail();
   if(document.getElementById('employeePerformance')?.classList.contains('active'))phase2RenderEmployeePerformance();return result;
};
window.reloadRemoteData=reloadRemoteData;
window.showPage=showPage;
window.renderCalendar=renderCalendar;
window.renderCustomerDetail=renderCustomerDetail;
window.salonPhase2RenderHome=phase2RenderHome;
window.salonPhase2SummaryMetrics=phase2SummaryMetrics;

var phase2Style=document.createElement('style');phase2Style.textContent='\
 .phase2-home{padding:16px 14px 92px;max-width:760px;margin:0 auto}.phase2-home-top{display:flex;align-items:center;gap:12px;margin-bottom:14px}.phase2-home-top small,.phase2-card>small,.phase2-section-title small{font-size:10px;font-weight:850;letter-spacing:.09em;color:var(--gold)}.phase2-home-top h1{font-size:24px;margin:2px 0 0}.phase2-card{margin:0 0 12px;padding:14px;border:1px solid var(--line);border-radius:17px;background:#fff}.phase2-card h2{font-size:17px;margin:4px 0 10px}.phase2-summary{color:#fff;border:0;background:linear-gradient(135deg,#123b34,#082a26)}.phase2-summary>small,.phase2-money>small{color:#e8bd76}.phase2-metrics{display:grid;grid-template-columns:repeat(4,1fr);gap:7px}.phase2-metrics>div{padding:9px 6px;border-radius:12px;background:rgba(255,255,255,.1);text-align:center}.phase2-metrics strong,.phase2-metrics span{display:block}.phase2-metrics strong{font-size:18px}.phase2-metrics span{font-size:10px;margin-top:3px;opacity:.85}.phase2-gapline{display:flex;justify-content:space-between;gap:10px;margin-top:10px;padding-top:10px;border-top:1px solid rgba(255,255,255,.16);font-size:12px}.phase2-occupancies{display:flex;gap:6px;overflow:auto;margin-top:9px}.phase2-occupancy{min-width:84px;border-radius:9px;background:rgba(255,255,255,.1);padding:7px}.phase2-occupancy strong,.phase2-occupancy span{display:block;font-size:10px}.phase2-query{display:flex;gap:7px}.phase2-query input{width:100%;min-width:0;border:1px solid var(--line);border-radius:12px;padding:12px}.phase2-query button,.phase2-money button{border:0;border-radius:12px;background:var(--dark);color:#fff;padding:0 16px;font-weight:800}.phase2-chips{display:flex;gap:7px;overflow:auto;padding-top:9px}.phase2-chips button{white-space:nowrap;border:1px solid var(--line);border-radius:999px;background:#f8f5ef;padding:8px 10px}.phase2-money{background:#fff7e7;border-color:#e8c98e}.phase2-money p{font-size:13px;line-height:1.5}.phase2-money button{min-height:42px}.phase2-section-title{display:flex;align-items:flex-start;justify-content:space-between;gap:10px}.phase2-section-title h1,.phase2-section-title h2{margin:2px 0 8px}.phase2-section-title>button{border:0;background:transparent;color:var(--gold);font-weight:800}.phase2-countline{font-size:12px;color:var(--muted);margin-bottom:5px}.phase2-customer{display:flex;align-items:center;gap:8px;padding:10px 0;border-bottom:1px solid var(--line)}.phase2-customer:last-child{border-bottom:0}.phase2-customer .item-main{min-width:0}.phase2-customer small{display:block;color:var(--muted);margin-top:3px;line-height:1.35}.phase2-status{font-size:9px;font-weight:850;padding:5px 7px;border-radius:999px;white-space:nowrap}.phase2-approaching{background:#e6f1ed;color:#286b58}.phase2-due{background:#fff0c7;color:#896000}.phase2-overdue{background:#fde0c8;color:#9f4d20}.phase2-risk{background:#f5d3d1;color:#963630}.phase2-insufficient,.phase2-regular{background:#eee;color:#666}.phase2-wa{border:0;border-radius:9px;background:#1d7b58;color:#fff;padding:7px;font-weight:750}.phase2-recovery-group{margin:18px 0}.phase2-performance{grid-template-columns:repeat(4,1fr)}.phase2-performance>div{background:#f5f2eb;color:var(--ink)}.phase2-period-total{display:block;margin-top:5px;font-size:10px;line-height:1.35;color:var(--muted);overflow-wrap:anywhere}.phase2-detail-grid{grid-template-columns:1fr 1fr}.phase2-card textarea{display:block;width:100%;min-height:88px;resize:vertical;border:1px solid var(--line);border-radius:12px;padding:11px;margin:10px 0}.phase2-appointment-note{margin:0 0 12px;padding:10px;border-radius:12px;background:#fff3c9;color:#6f5316}.phase2-appointment-note strong,.phase2-appointment-note span{display:block}.phase2-appointment-note span{margin-top:4px;font-size:13px}.phase2-appointment-note.hidden{display:none}.phase2-no-show-stat.is-blocked{border-color:#d99b94;background:#fff0ee;color:#8f302b}.phase2-appointment-no-show{margin:-4px 0 12px;padding:9px 11px;border-radius:11px;font-size:13px;line-height:1.4}.phase2-appointment-no-show.is-clear{padding:3px 1px;background:transparent;color:var(--muted);font-size:12px}.phase2-appointment-no-show.is-warning{background:#fff3c9;color:#6f5316}.phase2-appointment-no-show.is-blocked{background:#fff0ee;border:1px solid #e5aaa4;color:#8f302b;font-weight:750}.phase2-appointment-no-show.hidden{display:none}.smart-daily-block{display:none!important}@media(max-width:520px){.phase2-home{padding:12px 10px 84px}.phase2-metrics{grid-template-columns:repeat(2,1fr)}.phase2-performance{grid-template-columns:repeat(2,1fr)}.phase2-customer{align-items:flex-start;flex-wrap:wrap}.phase2-customer .item-main{flex:1 1 58%}.phase2-wa{margin-left:auto}}';document.head.appendChild(phase2Style);

phase2InstallShell();
var phase2AgendaStyle=document.createElement('style');
phase2AgendaStyle.textContent='.phase2-home-top{margin-bottom:12px}.phase2-home-top p{margin:3px 0 0;color:var(--muted)}'+
  '.phase2-home .phase2-summary{background:#fff!important;color:var(--ink)!important;border:1px solid var(--line)!important}'+
  '.phase2-today-stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin:13px 0}'+
  '.phase2-today-stats>div{padding:11px 5px;border-radius:12px;background:#f4f0e8;text-align:center}'+
  '.phase2-today-stats strong,.phase2-today-stats span{display:block}.phase2-today-stats strong{font-size:23px;line-height:1.1}.phase2-today-stats span{font-size:10px;margin-top:5px;color:#59615e}'+
  '.phase2-next{padding-top:10px;border-top:1px solid var(--line);font-size:12px}.phase2-next strong{font-size:14px}'+
  '.phase2-agenda .phase2-section-title{display:flex;justify-content:space-between;align-items:center}.phase2-agenda .phase2-section-title button{border:0;background:none;color:var(--gold);font-weight:750}'+
  '.phase2-agenda-item{width:100%;display:flex;align-items:center;gap:11px;padding:11px 2px;border:0;border-top:1px solid var(--line);background:transparent;text-align:left;color:var(--ink);font:inherit}'+
  '.phase2-agenda-item:active{background:var(--cream)}.phase2-agenda-time{min-width:49px;color:#9a6c2f;font-weight:800}.phase2-agenda-details{flex:1;min-width:0}'+
  '.phase2-agenda-details strong,.phase2-agenda-details small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.phase2-agenda-details small{color:var(--muted);font-size:11px;margin-top:2px}'+
  '.phase2-agenda-empty{color:var(--muted);margin:7px 0 0}';
document.head.appendChild(phase2AgendaStyle);
document.querySelectorAll('#appVersion').forEach(function(node){node.textContent='v'+PHASE2_VERSION});
document.querySelectorAll('.auth small').forEach(function(node){if(/^v1\./.test(node.textContent))node.textContent='v'+PHASE2_VERSION});
setTimeout(async function(){if(currentUser){await phase2LoadIntelligence(true);simplifyNavigation();phase2ActivateHome()}},0);

window.SalonPhase2Test={status:phase2Status,rows:phase2Rows,gapSuggestions:phase2GapSuggestions,summaryMetrics:phase2SummaryMetrics,noShowCount:phase2NoShowCount,noShowDetailText:phase2NoShowDetailText,noShowAppointmentText:phase2NoShowAppointmentText};
})();
