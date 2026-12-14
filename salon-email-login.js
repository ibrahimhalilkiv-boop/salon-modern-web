(function(){
'use strict';
var input=document.getElementById('loginUsername'),field=input?.closest('label');
if(field){field.firstChild.textContent='E-posta';input.placeholder='E-posta adresiniz';input.autocomplete='username';input.removeAttribute('data-lpignore');input.removeAttribute('data-1p-ignore')}
var intro=document.querySelector('#loginForm > small');if(intro)intro.textContent='E-postanız tanımlanana kadar eski kullanıcı adınızla giriş yapabilirsiniz.';
var usernameField=document.getElementById('userUsername')?.closest('label');if(usernameField&&!document.getElementById('userEmail'))usernameField.insertAdjacentHTML('afterend','<label class="field">Giriş e-postası <small>(varsa)</small><input id="userEmail" type="email" autocomplete="off" placeholder="ad@ornek.com"></label>');
window.login=async function(event){event.preventDefault();var raw=input.value.trim().toLowerCase(),password=document.getElementById('loginPassword').value,remember=document.getElementById('loginRemember'),button=event.target.querySelector('button.save');if(!raw||!password)return window.remoteError?.('E-posta veya kullanıcı adı ve şifrenizi girin.');var email=raw.includes('@')?raw:raw+'@salon-modern.local';localStorage.setItem('salonModernRememberSessionV1',remember&&remember.checked?'true':'false');button.disabled=true;try{var result=await salonDb.auth.signInWithPassword({email:email,password:password});if(result.error)throw result.error;localStorage.removeItem('salonModernExplicitLogoutV1');await window.loadRemoteSession()}catch(ex){window.setRemoteAuth(false);window.remoteError?.('E-posta veya şifre hatalı. Yönetici çalışan hesabından yeni şifre belirleyebilir.')}finally{button.disabled=false}};

var changeBefore=window.changePassword;
window.changePassword=async function(event){
  event.preventDefault();var old=document.getElementById('oldPassword'),next=document.getElementById('newPassword'),error=document.getElementById('passwordError');
  error.style.display='none';
  if(!old.value||next.value.length<8){error.textContent='Mevcut ve en az 8 karakterli yeni şifreyi girin.';error.style.display='block';return}
  var button=event.target.querySelector('button.save');button.disabled=true;
  try{
    var user=await salonDb.auth.getUser();if(user.error||!user.data?.user?.email)throw new Error('Oturum açılamadı. Yeniden giriş yapın.');
    var confirmed=await salonDb.auth.signInWithPassword({email:user.data.user.email,password:old.value});
    if(confirmed.error)throw new Error('Mevcut şifre doğru değil.');
    var updated=await salonDb.auth.updateUser({password:next.value});
    if(updated.error)throw updated.error;
    event.target.reset();window.closePasswordModal();window.showAppToast?.('Şifre güncellendi','Yeni şifreniz artık geçerli.');
  }catch(ex){error.textContent=ex.message||'Şifre güncellenemedi.';error.style.display='block'}finally{button.disabled=false}
};

var members=[];
function safe(value){return String(value||'').replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})}
function isManager(){return typeof currentUser!=='undefined'&&currentUser?.role==='yonetici'}
async function call(body){var session=await salonDb.auth.getSession(),token=session.data?.session?.access_token;if(!token)throw Error('Yeniden giriş yapın.');var result=await salonDb.functions.invoke('manage-salon-members',{headers:{Authorization:'Bearer '+token},body:body});if(result.error||result.data?.error)throw Error(result.data?.error||result.error.message);return result.data}
function ensurePanel(){if(!isManager())return null;var controls=document.getElementById('adminControls');if(!controls)return null;var panel=document.getElementById('staffEmailPanel');if(panel)return panel;panel=document.createElement('section');panel.id='staffEmailPanel';panel.className='staff-email-panel';panel.innerHTML='<div class="section"><h2>Personel giriş e-postaları</h2></div><p>Her kişi için kendisine ait ve erişebildiği bir adres kullanın. Mevcut hesap ve randevu geçmişi korunur.</p><form id="staffEmailForm"><label class="field">Hesap<select id="staffEmailPerson"></select></label><label class="field">Giriş e-postası<input id="staffEmailValue" type="email" autocomplete="off" required placeholder="ad@ornek.com"></label><button type="submit" class="fab">E-postayı kaydet</button></form><small id="staffEmailStatus" role="status"></small>';controls.appendChild(panel);panel.querySelector('#staffEmailPerson').onchange=showSelected;panel.querySelector('form').onsubmit=save;return panel}
function showSelected(){var id=document.getElementById('staffEmailPerson')?.value,person=members.find(function(item){return item.id===id});var field=document.getElementById('staffEmailValue');if(field)field.value=person?.email||''}
async function load(){var panel=ensurePanel();if(!panel)return;try{var data=await call({action:'list_emails'});members=data.members||[];var select=panel.querySelector('#staffEmailPerson'),previous=select.value;select.innerHTML=members.map(function(item){return '<option value="'+safe(item.id)+'">'+safe(item.full_name)+' · '+safe(item.role==='manager'?'Yönetici':'Çalışan')+'</option>'}).join('');select.value=members.some(function(item){return item.id===previous})?previous:(members.some(function(item){return item.id===currentUser.id})?currentUser.id:members[0]?.id||'');showSelected();panel.querySelector('#staffEmailStatus').textContent=''}catch(ex){panel.querySelector('#staffEmailStatus').textContent=ex.message}}
async function save(event){event.preventDefault();var panel=ensurePanel(),button=event.target.querySelector('button'),id=panel.querySelector('#staffEmailPerson').value,email=panel.querySelector('#staffEmailValue').value.trim().toLowerCase();if(!id||!email)return;button.disabled=true;try{await call({action:'set_email',id:id,email:email});await load();panel.querySelector('#staffEmailStatus').textContent='E-posta güncellendi. Bu kişi artık yeni adresi ve mevcut şifresiyle giriş yapabilir.'}catch(ex){panel.querySelector('#staffEmailStatus').textContent=ex.message}finally{button.disabled=false}}
var oldEnter=window.enterApp;window.enterApp=function(){var result=oldEnter.apply(this,arguments);if(isManager())setTimeout(load,0);return result};
var oldShow=window.showPage;window.showPage=function(id){var result=oldShow.apply(this,arguments);if(id==='admin'&&isManager())load();return result};
if(isManager())setTimeout(load,0);
})();
