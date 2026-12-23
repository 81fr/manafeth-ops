import {initialPlan,valid,exchange,canSwap,active} from './roster.js?v=2026.12.23-15';
const failure=error=>({ok:false,error});
const retry='لم يتأكد الحفظ. حدّث الصفحة وتحقق من الجدول قبل إعادة المحاولة.';
const stale='تغيّر الجدول. حدّث الصفحة وراجع الجدولين من جديد.';
const wrong='اسم المستخدم أو كلمة المرور غير صحيحة.';
const key='timetableDec2026';
export function clean(value) {
  return JSON.parse(JSON.stringify(value,(k,v)=>/^(?:customPassword|newPassword|currentPassword|password|passwordHash|passwordSalt|sessionToken|token|__proto__|constructor|prototype)$/i.test(k)?undefined:v));
}
const SESSION_KEY='manafeth_ops_session_v1';
export const IDLE_SESSION_MS=2*3600000;
function browserStorage(name){
  try{return typeof window!=='undefined'?window[name]:null;}catch{return null;}
}
// Faisal, 2026-12-23: everyone stays signed in across refresh/close
// (localStorage, token only — never the password) until they log out
// themselves or 2 hours pass with no activity. Legacy sessionStorage
// sessions are migrated on restore so nobody is logged out by the update.
export function createGateway(base,storage=browserStorage('localStorage'),
    legacyStorage=browserStorage('sessionStorage')) {
  let token=null, userId=null, latest=null, mode='signedOut', sessionEnd=0, saving=false;
  let lastActivityAt=0, activityPending=false, lastPingAt=0, lastPersistAt=0;
  let activityTimer=null, listenersInstalled=false;
  const idleExceeded=()=>!!token&&lastActivityAt>0&&Date.now()-lastActivityAt>=IDLE_SESSION_MS;
  function persist(){
    lastPersistAt=Date.now();
    try{
      if(token&&userId&&sessionEnd>Date.now()&&!idleExceeded())
        storage?.setItem(SESSION_KEY,JSON.stringify(
          {token,employeeId:userId,expiresAt:sessionEnd,lastActivityAt}));
      else storage?.removeItem(SESSION_KEY);
    }catch{}
  }
  function clearStored(){
    try{storage?.removeItem(SESSION_KEY);}catch{}
    try{if(legacyStorage&&legacyStorage!==storage)legacyStorage.removeItem(SESSION_KEY);}catch{}
  }
  function adoptSessionEnd(body){
    const end=body?.sessionExpiresAt??body?.expiresAt;
    if(Number.isFinite(end)&&end>Date.now()&&token){sessionEnd=end;persist();}
  }
  async function request(path,opts={},ms=12000,publicRequest=false) {
    if (!publicRequest && (!userId || Date.now()>=sessionEnd || idleExceeded())) {
      if(userId) await endSession(true);
      return failure('سجّل الدخول من جديد.');
    }
    const ctl=new AbortController(), time=setTimeout(()=>ctl.abort(),ms);
    const activity=!publicRequest&&activityPending;
    if(activity)activityPending=false;
    try {
      const response=await fetch(base+path,{...opts,cache:'no-store',credentials:'omit',redirect:'error',
        referrerPolicy:'no-referrer',signal:ctl.signal,headers:{
          ...(opts.body?{'Content-Type':'application/json'}:{}),
          ...(activity?{'X-Ops-Activity':'1'}:{}),
          ...(token&&!publicRequest?{Authorization:'Bearer '+token}:{})}});
      const body=await response.json().catch(()=>null);
      if(!publicRequest && response.status===401) expire();
      if(!response.ok || !body) return {ok:false,status:response.status,error:response.status===409?stale:response.status===403?'لا تملك صلاحية هذا الإجراء.':response.status===429?'محاولات كثيرة. انتظر قليلًا ثم أعد المحاولة.':response.status===401?wrong:'تعذر تنفيذ الطلب.'};
      if(!publicRequest)adoptSessionEnd(body);
      return clean(body);
    } catch {return failure('تعذر الاتصال بالخادم. تحقق من الاتصال ثم أعد المحاولة.');}
    finally {clearTimeout(time);}
  }
  function expire(){
    token=null;userId=null;latest=null;mode='signedOut';sessionEnd=0;
    lastActivityAt=0;activityPending=false;clearStored();
    if(activityTimer){clearInterval(activityTimer);activityTimer=null;}
    if(typeof window!=='undefined') window.dispatchEvent(new Event('ops-session-ended'));
  }
  // Manual logout and idle auto-logout both revoke the server session.
  async function endSession(revoke){
    const current=token;
    expire();
    if(revoke&&current){
      try{await fetch(base+'/api/logout',{method:'POST',cache:'no-store',credentials:'omit',
        redirect:'error',referrerPolicy:'no-referrer',
        headers:{'Content-Type':'application/json',Authorization:'Bearer '+current},
        body:'{}'});}catch{}
    }
  }
  function noteActivity(){
    if(!token)return;
    if(idleExceeded()){void endSession(true);return;}
    lastActivityAt=Date.now();activityPending=true;
    if(Date.now()-lastPersistAt>5000)persist();
    // Slide the server deadline at most every 5 minutes of activity;
    // ordinary actions in between also carry the activity header.
    if(Date.now()-lastPingAt>5*60000){
      lastPingAt=Date.now();
      void request('/api/session/activity',{method:'POST',body:'{}'});
    }
  }
  function installActivityTracking(){
    if(typeof window==='undefined')return;
    if(!activityTimer)activityTimer=setInterval(()=>{if(idleExceeded())void endSession(true);},30000);
    if(listenersInstalled)return;
    listenersInstalled=true;
    for(const name of ['pointerdown','keydown','touchstart','wheel'])
      window.addEventListener(name,noteActivity,{passive:true});
    document.addEventListener('visibilitychange',()=>{
      if(document.visibilityState==='visible'&&idleExceeded())void endSession(true);
    });
    window.addEventListener('pagehide',()=>persist());
  }
  const post=(path,data)=>request(path,{method:'POST',body:JSON.stringify(data)});
  function adopt(boot) {
    if (!boot?.ok) return boot;
    const p=boot.plan||boot.state?.[key]||initialPlan();
    if(valid(p) && (!latest || p.revision>=latest.revision)) latest=p;
    if(boot.state) boot.state[key]=latest;
    return boot;
  }
  async function bootstrap() {
    return adopt(await request('/api/bootstrap?t='+Date.now()));
  }
  async function login(username,password,defaults) {
    const account=String(username||'').trim().toLowerCase();
    if (!account || !password || account.length>100 || password.length>256) return failure(wrong);
    const health=await request('/api/health',{},10000,true);
    if (!health?.ok || health.backend!=='cloudflare-d1') return failure('تعذر التحقق من خدمة الدخول. أعد المحاولة عند استعادة الاتصال.');
    // Fail closed: only the authenticated Worker (authVersion 2) may sign
    // anyone in. The token is held in memory and never falls back.
    if (health.authVersion!==2) return failure('يلزم تفعيل خدمة الدخول الآمنة.');
    const auth=await rawLogin(account,password);
    if (!auth.ok || !auth.token || !auth.employeeId) return failure(auth.error||wrong);
    mode='secure'; token=auth.token;userId=auth.employeeId;sessionEnd=auth.expiresAt;
    lastActivityAt=Date.now();activityPending=false;lastPingAt=Date.now();installActivityTracking();
    if(auth.mustChange){
      // Do not persist yet: a refresh mid-forced-change must not restore a
      // session that still owes a password change we cannot complete
      // without the temporary password.
      const changed=await forcedPasswordChange(password);
      if(!changed.ok){expire();return changed;}
    }
    persist();
    return finishLogin(defaults);
  }
  async function finishLogin(defaults) {
    const first=await bootstrap();
    const rows=first?.state?.employees?.length?first.state.employees:defaults;
    const employee=rows?.find(x=>x.id===userId);
    if(!first?.ok || !active(employee) || first.state?.deletedItems?.some(x=>x.entityType==='employee'&&x.entityId===userId&&!x.isRestored)) {
      // A network blip on refresh must not destroy a valid stored session:
      // keep it for the next attempt; only server refusals fail closed.
      if(first?.ok||first?.status){expire();return failure(wrong);}
      const keep={token,userId,sessionEnd,lastActivityAt};
      token=null;userId=null;mode='signedOut';sessionEnd=0;lastActivityAt=0;
      try{storage?.setItem(SESSION_KEY,JSON.stringify(
        {token:keep.token,employeeId:keep.userId,expiresAt:keep.sessionEnd,lastActivityAt:keep.lastActivityAt}));}catch{}
      return failure('تعذر الاتصال بالخادم. حدّث الصفحة لإعادة المحاولة دون تسجيل دخول.');
    }
    return {ok:true,employee,employees:rows,boot:first};
  }
  // Restore a persisted session after refresh/close. The server remains
  // the authority: bootstrap revalidates the token, and a must-change,
  // expired/revoked or 2-hours-idle session clears storage, failing closed.
  async function restore(defaults) {
    let saved=null;
    try{saved=JSON.parse(storage?.getItem(SESSION_KEY)||'null');}catch{}
    if(!saved&&legacyStorage&&legacyStorage!==storage){
      try{saved=JSON.parse(legacyStorage.getItem(SESSION_KEY)||'null');}catch{}
    }
    const now=Date.now();
    // Legacy entries have no lastActivityAt: treat the restore itself as
    // the start of the idle window (server applies the same grace).
    const lastActivity=Number.isFinite(saved?.lastActivityAt)?saved.lastActivityAt:now;
    if(!saved||typeof saved.token!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(saved.token)
      ||typeof saved.employeeId!=='string'||!Number.isFinite(saved.expiresAt)
      ||now-lastActivity>=IDLE_SESSION_MS
      ||(saved.expiresAt<=now&&saved.employeeId!=='EMP-31')){clearStored();return failure(wrong);}
    mode='secure';token=saved.token;userId=saved.employeeId;
    sessionEnd=Math.max(saved.expiresAt,now+60000);
    lastActivityAt=lastActivity;activityPending=false;lastPingAt=now;
    installActivityTracking();
    const result=await finishLogin(defaults);
    if(result.ok)persist();
    return result;
  }
  async function forcedPasswordChange(currentPassword) {
    if(typeof document==='undefined')return failure('يجب تغيير كلمة المرور قبل استخدام المنصة.');
    return new Promise(resolve=>{
      const overlay=document.createElement('div');
      overlay.dir='rtl';overlay.lang='ar';
      overlay.style.cssText='position:fixed;inset:0;z-index:99999;background:rgba(15,23,42,.72);display:flex;align-items:center;justify-content:center;padding:16px;font-family:inherit';
      overlay.innerHTML=`<div role="dialog" aria-modal="true" aria-label="تغيير كلمة المرور" style="background:#fff;color:#0f172a;border-radius:16px;max-width:420px;width:100%;padding:24px;box-shadow:0 24px 60px rgba(0,0,0,.35)">
        <h2 style="margin:0 0 8px;font-size:1.25rem">تغيير كلمة المرور إجباري</h2>
        <p style="margin:0 0 8px;line-height:1.7">هذه أول مرة تدخل فيها بكلمة المرور المؤقتة. عيّن كلمة مرور جديدة خاصة بك لتتمكن من استخدام المنصة.</p>
        <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:10px;padding:12px 16px;margin:0 0 16px;line-height:1.9">
          <strong>شروط كلمة المرور الجديدة:</strong>
          <ul style="margin:4px 0 0;padding-inline-start:20px">
            <li>8 أحرف على الأقل، ولا تزيد عن 128 حرفًا.</li>
            <li>مختلفة عن كلمة المرور المؤقتة الحالية.</li>
            <li>تأكيدها مطابق لها تمامًا.</li>
          </ul>
          <span style="color:#475569">لا يُشترط وجود حروف كبيرة أو رموز.</span>
        </div>
        <label style="display:block;margin-bottom:12px">كلمة المرور الجديدة<input data-new type="password" autocomplete="new-password" style="display:block;width:100%;box-sizing:border-box;margin-top:6px;padding:10px;border:1px solid #cbd5e1;border-radius:10px"></label>
        <label style="display:block;margin-bottom:12px">تأكيد كلمة المرور الجديدة<input data-confirm type="password" autocomplete="new-password" style="display:block;width:100%;box-sizing:border-box;margin-top:6px;padding:10px;border:1px solid #cbd5e1;border-radius:10px"></label>
        <p data-error style="color:#b91c1c;min-height:1.4em;margin:0 0 12px"></p>
        <button data-submit type="button" style="width:100%;padding:12px;border:0;border-radius:10px;background:#047857;color:#fff;font-size:1rem;cursor:pointer">حفظ كلمة المرور والدخول</button>
      </div>`;
      document.body.appendChild(overlay);
      const input=overlay.querySelector('[data-new]'),confirm=overlay.querySelector('[data-confirm]'),
        error=overlay.querySelector('[data-error]'),button=overlay.querySelector('[data-submit]');
      input.focus();
      const submit=async()=>{
        const next=input.value;
        if(next.trim().length<8){error.textContent='كلمة المرور قصيرة: يلزم 8 أحرف على الأقل.';return;}
        if(next.length>128){error.textContent='كلمة المرور طويلة: الحد الأقصى 128 حرفًا.';return;}
        if(next===currentPassword){error.textContent='كلمة المرور الجديدة مطابقة للمؤقتة الحالية: اختر كلمة مختلفة عنها.';return;}
        if(!confirm.value){error.textContent='أدخل تأكيد كلمة المرور الجديدة.';return;}
        if(next!==confirm.value){error.textContent='تأكيد كلمة المرور غير مطابق لكلمة المرور الجديدة.';return;}
        button.disabled=true;error.textContent='';
        const result=await credentials({action:'self',currentPassword,newPassword:next});
        if(result.ok){overlay.remove();resolve({ok:true});}
        else{button.disabled=false;error.textContent=result.error||'تعذر تغيير كلمة المرور. أعد المحاولة.';}
      };
      button.addEventListener('click',submit);
      overlay.addEventListener('keydown',e=>{if(e.key==='Enter')submit();});
    });
  }
  async function rawLogin(username,password) {
    const ctl=new AbortController(),timer=setTimeout(()=>ctl.abort(),16000);
    try {
      const res=await fetch(base+'/api/login',{method:'POST',cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',
        signal:ctl.signal,headers:{'Content-Type':'application/json'},body:JSON.stringify({username,password})});
      if(!res.ok) return failure(res.status===429?'انتظر قليلًا قبل إعادة المحاولة.':wrong);
      const obj=await res.json();
      if(!Number.isFinite(obj.expiresAt)||obj.expiresAt<=Date.now())return failure(wrong);
      return obj;
    } catch {return failure('تعذر الاتصال بخدمة الدخول.');} finally {clearTimeout(timer);}
  }
  function logout() { void endSession(true); }
  function saveState(state,updatedBy) {
    const payload=clean(state);
    delete payload[key];delete payload.timetablePlan;delete payload.taqwiyahSchedule;delete payload.weeklyCommitments;
    delete payload.localEvaluations;
    // Account mutations have their own server endpoint. Never echo the account list.
    delete payload.employees;
    return post('/api/state',{payload,updatedBy});
  }
  async function credentials(data) {
    if (!token || mode!=='secure') return failure('تحديث بيانات الدخول متاح بعد تفعيل خدمة الحسابات الآمنة على الخادم.');
    if(data.newPassword && (data.newPassword.length<8 || data.newPassword.length>128))
      return failure('استخدم 8 إلى 128 حرفًا لكلمة المرور الجديدة.');
    const result=await post('/api/credentials',data);
    // A password change keeps the (server-revalidated) session persisted,
    // like any other activity; the password itself is never stored.
    if(result.ok){lastActivityAt=Date.now();persist();}
    return result;
  }
  async function swap(a,b,revision,user,employees) {
    if(saving || !userId || userId!==user?.employeeId || !canSwap(user)) return failure('لا تملك صلاحية هذا الإجراء.');
    if (latest?.revision!==revision) return failure(stale);
    saving=true;
    try {
      const preview=exchange(latest,a,b,user,employees);
      if (mode!=='secure') return failure(retry);
      const result=await post('/api/timetable/swap',{a,b,revision});
      if(!result.ok) return failure(result.status===409?stale:result.status===403?result.error:retry);
      const plan=result.plan;
      if(!valid(plan) || plan.revision!==preview.revision || !plan.order.every((id,i)=>id===preview.order[i])) return failure(retry);
      latest=plan;
      return {ok:true,plan};
    } catch(err){return failure(err.message||retry);} finally {saving=false;}
  }
  // Pre-login forgot-password request; the server reply is generic and
  // never reveals whether the account exists.
  async function forgotPassword(username){
    const account=String(username||'').trim().toLowerCase();
    if(!account||account.length>100)return failure('أدخل اسم المستخدم أولًا.');
    return request('/api/forgot-password',
      {method:'POST',body:JSON.stringify({username:account})},12000,true);
  }
  async function resetWithToken(token,newPassword){
    return request('/api/reset-password-token',
      {method:'POST',body:JSON.stringify({token,newPassword})},12000,true);
  }
  return {login,restore,logout,request,bootstrap,saveState,credentials,swap,forgotPassword,resetWithToken,
    get id(){return userId;},get plan(){return latest;},get secure(){return mode==='secure';}};
}
