const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const source=fs.readFileSync('pwa-stability-2.3.20.js','utf8');
const workerSource=fs.readFileSync('sw.js','utf8');
const htmlSource=fs.readFileSync('salon-modern.html','utf8');
const snippet=source.slice(source.indexOf('  function formIsBusy()'),source.lastIndexOf('})();'));

const installBlock=workerSource.slice(workerSource.indexOf("self.addEventListener('install'"),workerSource.indexOf("self.addEventListener('message'"));
assert.doesNotMatch(installBlock,/skipWaiting/,'A new worker must wait for the idle activation');
assert.match(workerSource,/type === 'SKIP_WAITING'\) self\.skipWaiting\(\)/,'Update action must still activate the waiting worker');
assert.ok(Number(workerSource.match(/salon-modern-shell-pwa-v(\d+)/)?.[1])>=111,'The corrected lifecycle must publish through a fresh shell cache');
const stabilityAsset=htmlSource.match(/pwa-stability-2\.3\.20\.js\?v=\d+/)?.[0];
assert.ok(stabilityAsset,'Update handler must be versioned in the page');
assert.ok(workerSource.includes('./'+stabilityAsset),'The worker must precache the page update handler');

const listeners = {};
let busy = true, posted = 0, reloads = 0;
const worker = {state:'installed', postMessage(message) {
  assert.equal(message.type, 'SKIP_WAITING');
  posted++;
}};
const registration = {waiting:worker, addEventListener(){}, update:async()=>{}};
const context = {
  window: {addEventListener(name, fn){listeners[name]=fn}},
  document: {
    querySelector(){return busy ? {} : null},
    addEventListener(name, fn){listeners[name]=fn},
    createElement(){assert.fail('Update UI must stay silent')}
  },
  navigator:{serviceWorker:{
    ready:Promise.resolve(registration),
    addEventListener(name, fn){listeners[name]=fn}
  }},
  location:{protocol:'https:',reload(){reloads++}},
  sessionStorage:{getItem(){return this.value},setItem(key,value){this.value=value}}
};
(async()=>{
  vm.createContext(context);
  vm.runInContext(snippet,context);
  const recovery=fs.readFileSync('pwa-recovery-2.3.21.js','utf8');
  vm.runInContext(recovery.slice(recovery.indexOf("  if ('serviceWorker' in navigator)"),recovery.lastIndexOf('})();')),context);
  await Promise.resolve();
  const event={data:{type:'SALON_SHELL_UPDATED',cache:'fixture'}};
  listeners.message(event);
  assert.equal(reloads,0);
  assert.equal(posted,0);
  busy=false;
  listeners.focus();
  listeners.visibilitychange();
  assert.equal(posted,1);
  listeners.message(event);
  listeners.message(event);
  assert.equal(reloads,1);
  console.log('PASS silent updates, form protection and single reload');
})().catch(error=>{console.error(error);process.exitCode=1});
