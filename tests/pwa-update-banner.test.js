const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const source=fs.readFileSync('pwa-stability-2.3.20.js','utf8');
const workerSource=fs.readFileSync('sw.js','utf8');
const htmlSource=fs.readFileSync('salon-modern.html','utf8');
const snippet=source.slice(source.indexOf('  function formIsBusy()'),source.lastIndexOf('})();'));

const installBlock=workerSource.slice(workerSource.indexOf("self.addEventListener('install'"),workerSource.indexOf("self.addEventListener('message'"));
assert.doesNotMatch(installBlock,/skipWaiting/,'A new worker must wait for the explicit update action');
assert.match(workerSource,/type === 'SKIP_WAITING'\) self\.skipWaiting\(\)/,'Update action must still activate the waiting worker');
assert.ok(Number(workerSource.match(/salon-modern-shell-pwa-v(\d+)/)?.[1])>=111,'The corrected lifecycle must publish through a fresh shell cache');
const stabilityAsset=htmlSource.match(/pwa-stability-2\.3\.20\.js\?v=\d+/)?.[0];
assert.ok(stabilityAsset,'Update handler must be versioned in the page');
assert.ok(workerSource.includes('./'+stabilityAsset),'The worker must precache the page update handler');

let click,reloads=0,posted=0,removed=false,appended=0;
let busy=false, timeout;
const controllerChanges=[];
const worker={state:'installed',postMessage(message){assert.equal(message.type,'SKIP_WAITING');posted++},addEventListener(event,fn){if(event==='statechange')this.stateChange=fn},removeEventListener(){this.stateChange=null}};
const button={disabled:false,textContent:'Güncelle',addEventListener:(_,fn)=>click=fn};
const span={textContent:''};
const banner={style:{},innerHTML:'',querySelector:s=>s==='button'?button:span,remove(){removed=true}};
const registration={waiting:worker,installing:null,addEventListener(){},update:()=>Promise.resolve()};
const sw={controller:{},ready:Promise.resolve(registration),addEventListener(event,fn){if(event==='controllerchange')controllerChanges.push(fn)},removeEventListener(){}};
const document={
  getElementById:id=>id==='pwaUpdateBanner'&&!removed&&appended?banner:null,
  querySelector:selector=>busy||selector.includes('.modal:not(.hidden)')?{}:null,
  createElement:()=>banner,
  body:{appendChild(){appended++}}
};
const context={
  document,navigator:{serviceWorker:sw},location:{protocol:'https:',reload(){reloads++}},
  window:{confirm:()=>true},updateRequested:false,updateReloading:false,
  setTimeout:fn=>{timeout=fn;return 1},clearTimeout(){timeout=null}
};
vm.createContext(Object.assign(context,{registration}));
vm.runInContext(snippet+';showUpdate(registration);',context);
assert.equal(appended,1,'Banner appears only for a real waiting worker');
assert.equal(posted,1,'A closed modal does not prevent automatic activation');
click();
assert.equal(posted,1,'A second click does not repeat activation');
controllerChanges.slice().forEach(fn=>fn());
controllerChanges.slice().forEach(fn=>fn());
assert.equal(removed,true,'Controller replacement removes the banner');
assert.equal(reloads,1,'Controller replacement reloads exactly once');

removed=false;appended=0;registration.waiting=null;button.disabled=false;
assert.doesNotThrow(()=>click(),'A worker that already activated must not leave a stale banner');
assert.equal(removed,true,'Stale banner is removed when no worker is waiting');

removed=false;appended=0;registration.waiting={state:'activated'};
vm.runInContext('showUpdate(registration);',context);
assert.equal(appended,0,'Activated workers must not show an update banner');

registration.waiting=worker;
busy=true;
vm.runInContext('showUpdate(registration);',context);
assert.equal(posted,1,'An open form prevents automatic activation');
click();
assert.equal(posted,2,'Confirmed manual update activates the waiting worker');
timeout();
assert.equal(removed,true,'An activation that stalls cannot leave the update banner stuck');
console.log('PASS update banner: waiting-only display, click activation, dismissal and single reload');
