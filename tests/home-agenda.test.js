const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync('salon-phase2-1.8.0.js','utf8');
const agenda=source.slice(source.indexOf('function phase2SummaryHtml(){'),source.indexOf('function phase2AssistantHtml(){'));
const render=source.slice(source.indexOf('function phase2RenderHome(){'),source.indexOf('function phase2InstallPage('));
assert(agenda&&render);
const home={innerHTML:'',appendChild(){}};
const context={
  currentUser:{id:'manager',name:'Yönetici',role:'yonetici'},
  appts:[
    {id:'done',date:'2026-12-14',time:'09:00',customer:'Eski',operation:'Kesim',staff:'Mehmet',status:'completed'},
    {id:'next',date:'2026-12-14',time:'10:30',customer:'Ayşe',operation:'Saç kesim',staff:'Halil',status:'confirmed'},
    {id:'later',date:'2026-12-14',time:'11:00',customer:'Ali',operation:'Sakal',staff:'Mehmet',status:'confirmed'},
    {id:'cancelled',date:'2026-12-14',time:'12:00',customer:'İptal',status:'cancelled'}
  ],
  appointmentDate:item=>item.date,phase2Today:()=> '2026-12-14',phase2IsManager:()=>true,
  friendlyDate:()=> '14 Aralık Pazartesi',safe:value=>String(value),jsAttr:value=>JSON.stringify(value),
  document:{getElementById:id=>id==='home'?home:null},Intl,Date
};
vm.createContext(context);
vm.runInContext(agenda+'\n'+render,context);
vm.runInContext('phase2HomeNow=function(){return 600}',context);
context.phase2RenderHome();
assert.match(home.innerHTML,/Toplam randevu/);
assert.match(home.innerHTML,/>3<\/strong><span>Toplam randevu/);
assert.match(home.innerHTML,/>2<\/strong><span>Kalan/);
assert.match(home.innerHTML,/10:30 · Ayşe/);
assert.match(home.innerHTML,/11:00/);
assert.doesNotMatch(home.innerHTML,/İptal|MORİ|Riskli|AKILLI BOŞLUK ÖNERİSİ|AKILLI MÜŞTERİ UYARILARI/);
assert.doesNotMatch(home.innerHTML,/HIZLI İŞLEMLER|phase2-actions|Ne yapmak istersiniz\?|Randevu talepleri/);
context.currentUser={id:'staff',name:'Halil',role:'personel'};
context.phase2IsManager=()=>false;
context.phase2RenderHome();
assert.match(home.innerHTML,/Ayşe/);
assert.doesNotMatch(home.innerHTML,/Ali|Randevu talepleri|Kasa/);
console.log('PASS focused home agenda, role scoping, cancellation filtering and no quick actions');
