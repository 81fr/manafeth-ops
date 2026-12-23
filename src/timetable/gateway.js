import {initialPlan,valid,exchange,canSwap,active} from './roster.js?v=2026.12.23-2';
const failure=error=>({ok:false,error});
const retry='لم يتأكد الحفظ. حدّث الصفحة وتحقق من الجدول قبل إعادة المحاولة.';
const stale='تغيّر الجدول. حدّث الصفحة وراجع الجدولين من جديد.';
const wrong='اسم المستخدم أو كلمة المرور غير صحيحة.';
const key='timetableDec2026';
export function clean(value) {
  return JSON.parse(JSON.stringify(value,(k,v)=>/^(?:customPassword|newPassword|currentPassword|password|passwordHash|passwordSalt|sessionToken|token|__proto__|constructor|prototype)$/i.test(k)?undefined:v));
}
const SESSION_KEY='manafeth_ops_session_v1';
function defaultStorage(){
  try{return typeof sessionStorage!=='undefined'?sessionStorage:null;}catch{return null;}
}
export function createGateway(base,storage=defaultStorage()) {
  let token=null, userId=null, latest=null, mode='signedOut', sessionEnd=0, saving=false;
  // Persist only the opaque session token (never the password) in
  // sessionStorage so a page refresh keeps the sign-in until the server
  // session itself expires (4 hours); closing the tab drops it.
  function persist(){
    try{
      if(token&&userId&&sessionEnd>Date.now())
        storage?.setItem(SESSION_KEY,JSON.stringify({token,employeeId:userId,expiresAt:sessionEnd}));
      else storage?.removeItem(SESSION_KEY);
    }catch{}
  }
  function clearStored(){try{storage?.removeItem(SESSION_KEY);}catch{}}
  async function request(path,opts={},ms=12000,publicRequest=false) {
    if (!publicRequest && (!userId || Date.now()>=sessionEnd)) {
      if(userId) expire();
      return failure('سجّل الدخول من جديد.');
    }
    const ctl=new AbortController(), time=setTimeout(()=>ctl.abort(),ms);
    try {
      const response=await fetch(base+path,{...opts,cache:'no-store',credentials:'omit',redirect:'error',
        referrerPolicy:'no-referrer',signal:ctl.signal,headers:{
          ...(opts.body?{'Content-Type':'application/json'}:{}),
          ...(token&&!publicRequest?{Authorization:'Bearer '+token}:{})}});
      const body=await response.json().catch(()=>null);
      if(!publicRequest && response.status===401) expire();
      if(!response.ok || !body) return {ok:false,status:response.status,error:response.status===409?stale:response.status===403?'لا تملك صلاحية هذا الإجراء.':response.status===429?'محاولات كثيرة. انتظر قليلًا ثم أعد المحاولة.':response.status===401?wrong:'تعذر تنفيذ الطلب.'};
      return clean(body);
    } catch {return failure('تعذر الاتصال بالخادم. تحقق من الاتصال ثم أعد المحاولة.');}
    finally {clearTimeout(time);}
  }
  function expire(){
    token=null;userId=null;latest=null;mode='signedOut';sessionEnd=0;clearStored();
    if(typeof window!=='undefined') window.dispatchEvent(new Event('ops-session-ended'));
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
      expire(); return failure(wrong);
    }
    return {ok:true,employee,employees:rows,boot:first};
  }
  // Restore a persisted session after a page refresh. The server remains
  // the authority: bootstrap revalidates the token, and a must-change or
  // expired/revoked session (403/401) clears storage and fails closed.
  async function restore(defaults) {
    let saved=null;
    try{saved=JSON.parse(storage?.getItem(SESSION_KEY)||'null');}catch{}
    if(!saved||typeof saved.token!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(saved.token)
      ||typeof saved.employeeId!=='string'||!Number.isFinite(saved.expiresAt)
      ||saved.expiresAt<=Date.now()){clearStored();return failure(wrong);}
    mode='secure';token=saved.token;userId=saved.employeeId;sessionEnd=saved.expiresAt;
    const result=await finishLogin(defaults);
    if(!result.ok)expire();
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
  function logout() {
    if (token) void post('/api/logout',{});
    expire();
  }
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
    // A password change drops the persisted token; the in-memory session
    // continues, but the next refresh requires signing in again.
    if(result.ok&&data.newPassword)clearStored();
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
