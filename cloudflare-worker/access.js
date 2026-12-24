import {active,canSwap,exchange,valid,initialPlan,TERM,OPERATORS} from '../src/timetable/roster.js';

const doc='ops_overlay_v1';
const enc=new TextEncoder();
const b64url=bytes=>btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
const fromB64url=value=>{try{const b=atob(String(value).replaceAll('-','+').replaceAll('_','/'));return Uint8Array.from(b,c=>c.charCodeAt(0));}catch{return new Uint8Array();}};
const randomToken=bytes=>b64url(crypto.getRandomValues(new Uint8Array(bytes)));
async function sha(value){const d=await crypto.subtle.digest('SHA-256',enc.encode(value));return [...new Uint8Array(d)].map(b=>b.toString(16).padStart(2,'0')).join('');}
const blank=()=>({ok:false,error:'تعذر تنفيذ الطلب.'});
export function safeguard(obj) {
 return JSON.parse(JSON.stringify(obj,(key,value)=>
   /^(?:__proto__|constructor|prototype|password|newPassword|currentPassword|customPassword|passwordHash|passwordSalt|password_secret|salt|verifier|sessionToken|token|access_token|refresh_token)$/i.test(key)?undefined:value));
}
// Cloudflare Workers (free plan) caps WebCrypto PBKDF2 at 100,000 iterations
// and 10ms CPU per request; 100k is the platform maximum and fits the budget.
export const PBKDF2_ITERATIONS=100000;
export async function derive(value,salt) {
 const key=await crypto.subtle.importKey('raw',enc.encode(value),'PBKDF2',false,['deriveBits']);
 const bits=await crypto.subtle.deriveBits({name:'PBKDF2',salt:enc.encode(salt),iterations:PBKDF2_ITERATIONS,hash:'SHA-256'},key,256);
 return new Uint8Array(bits);
}
export async function verifier(value) {
 const salt=randomToken(24);
 return {salt,verifier:b64url(await derive(value,salt))};
}
async function verify(password,row) {
 const bytes=await derive(password,row?.salt||'invalid-username');
 const expected=fromB64url(row?.verifier||'');
 if(expected.length!==bytes.length)return false;
 let diff=0;for(let i=0;i<bytes.length;i++)diff|=bytes[i]^expected[i];
 return diff===0;
}
export async function stateRow(db) {
 const row=await db.prepare('SELECT payload, updated_at FROM ops_state WHERE doc_key=?').bind(doc).first();
 if(!row?.payload) throw new Error('Uninitialized state');
 const state=safeguard(JSON.parse(row.payload));
 if(!Array.isArray(state.employees))throw new Error('Missing staff');
 return {state,version:row.updated_at};
}
function employee(state,id) {
 const found=state.employees.filter(e=>e?.id===id);
 if(found.length!==1 || !active(found[0]) || state.deletedItems?.some(t=>!t.isRestored&&t.entityType==='employee'&&t.entityId===id))return null;
 return found[0];
}
export function permitted(actor,key){
 return !!actor && (actor.role==='full_admin'||actor.systemRole==='full_admin'||actor.permissions?.[key]===true);
}
export async function attempt(db,tag,max) {
 const now=Date.now(),bucket=await sha(tag+'-'+Math.floor(now/600000));
 const row=await db.prepare('INSERT INTO ops_attempts(bucket,hits,expires) VALUES(?,1,?) ON CONFLICT(bucket) DO UPDATE SET hits=hits+1 RETURNING hits')
   .bind(bucket,now+600000).first();
 return row?.hits<=max;
}
// Faisal, 2026-12-23: every employee stays signed in across refresh/close
// until they log out themselves or 2 hours pass with no activity. The
// session expiry therefore slides with real user activity only (explicit
// activity ping / X-Ops-Activity header / non-GET action), never with
// background polling. created_at is the login time and is what login
// alerts watch; last_seen_at is the last activity; expires is always
// last activity + 2h. The old EMP-31-only exception is gone.
export const IDLE_SESSION_MS=2*3600000;
const SESSION_MS=IDLE_SESSION_MS;
export async function login(db,req,data,reply) {
 const user=String(data.username||'').trim().toLowerCase();
 if(!user||user.length>100||typeof data.password!=='string'||!data.password||data.password.length>256)return reply(blank(),401);
 const ip=req.headers.get('CF-Connecting-IP')||'unknown';
 if(!await attempt(db,'ip:'+ip,100)||!await attempt(db,'account:'+user,10))return reply(blank(),429);
 const row=await db.prepare('SELECT employee_id,username,version,salt,verifier,must_change FROM ops_auth WHERE username=?').bind(user).first();
 if(!await verify(data.password,row)) return reply(blank(),401);
 const {state}=await stateRow(db);
 const actor=employee(state,row.employee_id);
 if(!actor||String(actor.username).toLowerCase()!==user)return reply(blank(),401);
 const now=Date.now(),token=randomToken(32),expiresAt=now+SESSION_MS;
 await db.batch([
  db.prepare('DELETE FROM ops_sessions WHERE expires<=? AND (last_seen_at IS NOT NULL OR employee_id<>?)').bind(now,'EMP-31'),
  db.prepare('DELETE FROM ops_attempts WHERE expires<=? OR bucket=?').bind(now,await sha('account:'+user+'-'+Math.floor(now/600000))),
  db.prepare('INSERT INTO ops_sessions(digest,employee_id,version,expires,created_at,last_seen_at) VALUES(?,?,?,?,?,?)').bind(await sha(token),actor.id,row.version,expiresAt,now,now)
 ]);
 return reply({ok:true,token,employeeId:actor.id,expiresAt,
  sessionExpiresAt:expiresAt,idleTimeoutMs:IDLE_SESSION_MS,
  mustChange:row.must_change===1});
}
// Pre-login "forgot password": no email/phone on file, so this only
// records a reset request for the manager. The reply is identical whether
// or not the account exists, and rate limits (per IP and per username)
// keep it from being used to spam the manager. No password is changed here.
export const FORGOT_REPLY='إذا كان اسم المستخدم مسجلًا لدينا، فقد وصل طلب إعادة تعيين كلمة السر إلى المدير، وسيتواصل معك بكلمة مؤقتة جديدة.';
export async function forgotPassword(db,req,data,reply,env={}){
 const user=String(data?.username||'').trim().toLowerCase();
 const generic=(status=200)=>reply({ok:true,message:FORGOT_REPLY},status);
 if(!user||user.length>100||/[\s<>\x00-\x1f]/.test(user))return generic();
 const ip=req.headers.get('CF-Connecting-IP')||'unknown';
 if(!await attempt(db,'forgot-ip:'+ip,20)||!await attempt(db,'forgot-account:'+user,3))
  return reply({ok:false,message:FORGOT_REPLY,error:'محاولات كثيرة. انتظر قليلًا ثم أعد المحاولة.'},429);
 try{
  const account=await db.prepare('SELECT employee_id,username,email FROM ops_auth WHERE username=?').bind(user).first();
  if(account){
   const {state}=await stateRow(db);
   const target=employee(state,account.employee_id);
   if(target&&String(target.username).toLowerCase()===user){
    const now=Date.now();
    // With an email on file and a configured mailer, send a short-lived
    // single-use reset link instead of a manager request. Without either,
    // fall back to the manager request below. Reply stays generic.
    let emailed=false;
    if(account.email&&env.RESEND_API_KEY){
     const token=randomToken(32),expires=now+30*60000;
     await db.batch([
      db.prepare('DELETE FROM ops_reset_tokens WHERE employee_id=? OR expires<=?').bind(account.employee_id,now),
      db.prepare('INSERT INTO ops_reset_tokens(digest,employee_id,expires) VALUES(?,?,?)')
       .bind(await sha(token),account.employee_id,expires)
     ]);
     emailed=await sendResetEmail(env,account.email,target.name,token);
     if(!emailed)await db.prepare('DELETE FROM ops_reset_tokens WHERE digest=?').bind(await sha(token)).run();
    }
    if(!emailed)await db.batch([
     db.prepare("DELETE FROM ops_reset_requests WHERE status='closed' AND closed_at<?").bind(now-30*86400000),
     db.prepare(`INSERT INTO ops_reset_requests(id,employee_id,username,status,hits,requested_at)
      VALUES(?,?,?,'open',1,?)
      ON CONFLICT(employee_id) WHERE status='open'
      DO UPDATE SET hits=hits+1,requested_at=excluded.requested_at,username=excluded.username`)
      .bind('RST-'+crypto.randomUUID(),account.employee_id,account.username,now)
    ]);
   }
  }
 }catch{/* never reveal account existence or backend state */}
 return generic();
}
// Resend (free tier) sender. RESEND_API_KEY is a Worker secret and
// RESET_FROM_EMAIL a verified sender; without them nothing is emailed and
// forgot-password falls back to a manager request. env.fetchFn is a test seam.
export async function sendResetEmail(env,to,name,token){
 const from=env.RESET_FROM_EMAIL||'onboarding@resend.dev';
 const site=env.RESET_SITE_URL||'https://81fr.github.io/manafeth-ops/';
 const link=site+'#reset='+encodeURIComponent(token);
 try{
  const res=await (env.fetchFn||fetch)('https://api.resend.com/emails',{
   method:'POST',
   headers:{'Content-Type':'application/json',Authorization:'Bearer '+env.RESEND_API_KEY},
   body:JSON.stringify({from,to:[to],subject:'إعادة تعيين كلمة سر منصة منافذ',
    text:`مرحبًا ${name||''}،\n\nطلبت إعادة تعيين كلمة سر منصة منافذ. افتح الرابط التالي خلال 30 دقيقة لتعيين كلمة جديدة (يُستخدم مرة واحدة):\n${link}\n\nإن لم تطلب ذلك فتجاهل هذه الرسالة.`})});
  return !!res?.ok;
 }catch{return false;}
}
export async function resetWithToken(db,req,data,reply){
 const token=String(data?.token||''),pwd=data?.newPassword;
 const invalid=()=>reply({ok:false,error:'رابط إعادة التعيين غير صالح أو منتهٍ. اطلب رابطًا جديدًا من «نسيت كلمة السر؟».'},400);
 if(!/^[A-Za-z0-9_-]{43}$/.test(token))return invalid();
 if(typeof pwd!=='string'||pwd.trim().length<8||pwd.length>128)
  return reply({ok:false,error:'كلمة المرور الجديدة يجب أن تكون 8 إلى 128 حرفًا.'},400);
 const ip=req.headers.get('CF-Connecting-IP')||'unknown';
 if(!await attempt(db,'reset-token-ip:'+ip,20))return reply(blank(),429);
 const digest=await sha(token),now=Date.now();
 const row=await db.prepare('SELECT employee_id,expires,used_at FROM ops_reset_tokens WHERE digest=?').bind(digest).first();
 if(!row||row.used_at||row.expires<=now)return invalid();
 const account=await db.prepare('SELECT employee_id,username,version FROM ops_auth WHERE employee_id=?').bind(row.employee_id).first();
 if(!account||pwd.toLowerCase()===account.username.toLowerCase())return invalid();
 const {state}=await stateRow(db);
 const target=employee(state,row.employee_id);
 if(!target)return invalid();
 const hashed=await verifier(pwd),revision=account.version+1;
 const log={id:'AUD-'+crypto.randomUUID(),timestamp:new Date().toISOString(),
  entityType:'password_reset',actionType:'إعادة تعيين كلمة المرور بالبريد',
  actorName:target.name,actorUsername:account.username,actorRole:target.role,
  actorEmployeeId:target.id,entityId:target.id,entityTitle:target.name,
  summary:`إعادة تعيين كلمة مرور ${target.name} (${account.username}) عبر رابط البريد.`,
  newValue:{employeeId:target.id,username:account.username,viaEmail:true}};
 const guard='EXISTS(SELECT 1 FROM ops_auth WHERE employee_id=? AND version=? AND verifier=?)';
 const result=await db.batch([
  db.prepare('UPDATE ops_reset_tokens SET used_at=? WHERE digest=? AND used_at IS NULL AND expires>?')
   .bind(now,digest,now),
  db.prepare(`UPDATE ops_auth SET salt=?,verifier=?,version=?,must_change=0 WHERE employee_id=? AND version=?
   AND EXISTS(SELECT 1 FROM ops_reset_tokens WHERE digest=? AND used_at=?)`)
   .bind(hashed.salt,hashed.verifier,revision,row.employee_id,account.version,digest,now),
  db.prepare(`DELETE FROM ops_sessions WHERE employee_id=? AND ${guard}`)
   .bind(row.employee_id,row.employee_id,revision,hashed.verifier),
  db.prepare(`UPDATE ops_reset_requests SET status='closed',closed_at=?,closed_by='email'
   WHERE employee_id=? AND status='open' AND ${guard}`)
   .bind(now,row.employee_id,row.employee_id,revision,hashed.verifier),
  db.prepare(`INSERT INTO audit_logs(id,timestamp,payload) SELECT ?,?,? WHERE ${guard}`)
   .bind(log.id,log.timestamp,JSON.stringify(log),row.employee_id,revision,hashed.verifier)
 ]);
 if(result[0].meta.changes!==1||result[1].meta.changes!==1)return invalid();
 return reply({ok:true,username:account.username});
}
const EMAIL_RE=/^[^\s@<>]{1,64}@[^\s@<>]{1,190}\.[^\s@<>]{2,}$/;
export function maskEmail(email){
 const [local,domain]=String(email||'').split('@');
 return domain?`${(local||'')[0]||''}***@${domain}`:null;
}
export async function setEmployeeEmail(db,ctx,body,reply){
 const {actor,state}=ctx;
 if(!permitted(actor,'manage_permissions'))return reply(blank(),403);
 const employeeId=body?.employeeId;
 if(typeof employeeId!=='string'||!/^EMP-[0-9]{2,12}$/.test(employeeId))return reply(blank(),400);
 const target=employee(state,employeeId);
 if(!target)return reply(blank(),400);
 const email=String(body?.email||'').trim().toLowerCase();
 if(email&&(email.length>254||!EMAIL_RE.test(email)))
  return reply({ok:false,error:'صيغة البريد الإلكتروني غير صحيحة.'},400);
 const account=await db.prepare('SELECT employee_id,username FROM ops_auth WHERE employee_id=?').bind(employeeId).first();
 if(!account)return reply(blank(),400);
 const log=auditEntry(actor,'employee_email',email?'ربط بريد إلكتروني':'إزالة بريد إلكتروني',
  employeeId,target.name,
  email?`ربط بريد إلكتروني (${maskEmail(email)}) بحساب ${target.name} (${account.username}).`
       :`إزالة البريد الإلكتروني من حساب ${target.name} (${account.username}).`,
  {employeeId,username:account.username,emailMasked:maskEmail(email)});
 await db.batch([
  db.prepare('UPDATE ops_auth SET email=? WHERE employee_id=?').bind(email||null,employeeId),
  db.prepare('INSERT INTO audit_logs(id,timestamp,payload) VALUES(?,?,?)')
   .bind(log.id,log.timestamp,JSON.stringify(log))
 ]);
 return reply({ok:true,employeeId,username:account.username,email:email||null});
}

// Employee mobile (manager-managed, for free wa.me schedule links only;
// never shown to other staff, audit log keeps only the last 4 digits).
export function normalizePhone(raw){
 let digits=String(raw||'').replace(/\D/g,'');
 if(digits.startsWith('00'))digits=digits.slice(2);
 if(/^05\d{8}$/.test(digits))digits='966'+digits.slice(1);
 else if(/^5\d{8}$/.test(digits))digits='966'+digits;
 return /^9665\d{8}$/.test(digits)?digits:null;
}
export const maskPhone=phone=>phone?'****'+String(phone).slice(-4):null;
export async function setEmployeePhone(db,ctx,body,reply){
 const {actor,state}=ctx;
 if(!permitted(actor,'manage_permissions'))return reply(blank(),403);
 const employeeId=body?.employeeId;
 if(typeof employeeId!=='string'||!/^EMP-[0-9]{2,12}$/.test(employeeId))return reply(blank(),400);
 const target=employee(state,employeeId);
 if(!target)return reply(blank(),400);
 const raw=String(body?.phone||'').trim();
 const phone=raw?normalizePhone(raw):null;
 if(raw&&!phone)return reply({ok:false,error:'رقم الجوال غير صحيح: أدخل رقمًا سعوديًا بصيغة 05xxxxxxxx.'},400);
 const account=await db.prepare('SELECT employee_id,username FROM ops_auth WHERE employee_id=?').bind(employeeId).first();
 if(!account)return reply(blank(),400);
 const log=auditEntry(actor,'employee_phone',phone?'ربط رقم جوال':'إزالة رقم جوال',
  employeeId,target.name,
  phone?`ربط رقم جوال (${maskPhone(phone)}) بحساب ${target.name} (${account.username}).`
       :`إزالة رقم الجوال من حساب ${target.name} (${account.username}).`,
  {employeeId,username:account.username,phoneMasked:maskPhone(phone)});
 await db.batch([
  db.prepare('UPDATE ops_auth SET phone=? WHERE employee_id=?').bind(phone,employeeId),
  db.prepare('INSERT INTO audit_logs(id,timestamp,payload) VALUES(?,?,?)')
   .bind(log.id,log.timestamp,JSON.stringify(log))
 ]);
 return reply({ok:true,employeeId,username:account.username,phone});
}
export async function importPhones(db,ctx,body,reply){
 const {actor,state}=ctx;
 if(!permitted(actor,'manage_permissions'))return reply(blank(),403);
 const rows=body?.rows;
 if(!Array.isArray(rows)||!rows.length||rows.length>500)return reply(blank(),400);
 const byKey=new Map();
 for(const e of state.employees||[]){
  if(e?.id)byKey.set(String(e.id).toLowerCase(),e);
  if(e?.username)byKey.set(String(e.username).toLowerCase(),e);
 }
 const clean=new Map();
 for(const row of rows){
  const key=String(row?.key??row?.employeeId??row?.username??'').trim().toLowerCase();
  const target=byKey.get(key);
  const phone=normalizePhone(row?.phone);
  if(!target||!employee(state,target.id)||!phone)return reply(blank(),400);
  clean.set(target.id,{target,phone});
 }
 const entries=[...clean.values()];
 const accounts=await db.prepare('SELECT employee_id,username FROM ops_auth').all();
 const accountIds=new Set((accounts?.results||[]).map(r=>r.employee_id));
 if(entries.some(({target})=>!accountIds.has(target.id)))return reply(blank(),400);
 const log=auditEntry(actor,'employee_phone_import','استيراد أرقام جوال الموظفين','ops_auth','أرقام الجوال',
  `استيراد أرقام جوال ${entries.length} موظفًا (مقنّعة في التدقيق).`,
  {imported:entries.length,phonesMasked:Object.fromEntries(entries.map(({target,phone})=>[target.id,maskPhone(phone)]))});
 await db.batch([
  ...entries.map(({target,phone})=>
   db.prepare('UPDATE ops_auth SET phone=? WHERE employee_id=?').bind(phone,target.id)),
  db.prepare('INSERT INTO audit_logs(id,timestamp,payload) VALUES(?,?,?)')
   .bind(log.id,log.timestamp,JSON.stringify(log))
 ]);
 return reply({ok:true,imported:entries.length,
  phones:Object.fromEntries(entries.map(({target,phone})=>[target.id,phone]))});
}

export async function authenticate(req,db) {
 const header=/^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.get('Authorization')||'');
 if(!header)return null;
 const digest=await sha(header[1]),now=Date.now();
 const row=await db.prepare(`SELECT a.employee_id, a.username, a.version, a.must_change,
   s.expires, s.created_at, s.last_seen_at
   FROM ops_sessions s JOIN ops_auth a ON a.employee_id=s.employee_id AND s.version=a.version
   WHERE s.digest=?`).bind(digest).first();
 if(!row)return null;
 let expires=row.expires,lastSeen=row.last_seen_at,created=row.created_at;
 if(lastSeen==null){
  // Pre-2026-12-23 session: expires was login+4h and EMP-31 never expired.
  // One transition grace: a still-valid session (or Saad's) gets a fresh
  // 2h idle window from now instead of logging everyone out at deploy.
  if(expires<=now&&row.employee_id!=='EMP-31')return null;
  created=created??(expires-4*3600000);lastSeen=now;expires=now+IDLE_SESSION_MS;
  await db.prepare('UPDATE ops_sessions SET expires=?,created_at=?,last_seen_at=? WHERE digest=?')
   .bind(expires,created,lastSeen,digest).run();
 } else if(expires<=now||now-lastSeen>=IDLE_SESSION_MS){
  await db.prepare('DELETE FROM ops_sessions WHERE digest=?').bind(digest).run();
  return null;
 }
 // Real activity slides the idle deadline; background GET polling does not.
 const path=new URL(req.url).pathname;
 const active=req.headers.get('X-Ops-Activity')==='1'||path==='/api/session/activity'
   ||(req.method!=='GET'&&path!=='/api/logout');
 if(active&&now-lastSeen>=30000){
  lastSeen=now;expires=now+IDLE_SESSION_MS;
  await db.prepare('UPDATE ops_sessions SET expires=?,last_seen_at=? WHERE digest=? AND expires>?')
   .bind(expires,lastSeen,digest,now).run();
 }
 const {state,version}=await stateRow(db);
 const actor=employee(state,row.employee_id);
 if(!actor || actor.username?.toLowerCase()!==row.username.toLowerCase())return null;
 return {actor,digest,state,version,mustChange:row.must_change===1,
  sessionExpiresAt:expires,sessionCreatedAt:created,sessionLastSeenAt:lastSeen};
}
export async function getPlan(db,state) {
 const saved=await db.prepare('SELECT plan FROM ops_timetable WHERE term=?').bind(TERM).first();
 const p=saved?JSON.parse(saved.plan):state?.timetableDec2026??initialPlan();
 if(!valid(p)) throw new Error('Invalid timetable');
 return p;
}
export async function swap(db,ctx,body,reply){
 const {actor,state}=ctx;
 if(!canSwap(actor))return reply(blank(),403);
 const plan=await getPlan(db,state);
 if(plan.revision!==body.revision)return reply(blank(),409);
 const {a,b}=body;
 if(!employee(state,a)||!employee(state,b)||a===b)return reply(blank(),400);
 let next;
 try { next=exchange(plan,a,b,actor,state.employees); }catch{return reply(blank(),400);}
 const id='SWAP-'+crypto.randomUUID(),timestamp=new Date().toISOString();
 const log={id,timestamp,entityType:'timetable_swap',entityId:String(next.revision),actionType:'تبديل الجداول الدراسية',actorName:actor.name,actorUsername:actor.username,actorRole:actor.role,actorEmployeeId:actor.id,entityTitle:'برنامج التقوية',summary:'تبديل جدولي '+employee(state,a).name+' و'+employee(state,b).name+' للأسبوعين.',newValue:{a,b,revision:next.revision}};
 const [write,logged]=await db.batch([
   db.prepare(`INSERT INTO ops_timetable(term,revision,plan,last_id) VALUES(?,?,?,?)
    ON CONFLICT(term) DO UPDATE SET revision=excluded.revision,plan=excluded.plan,last_id=excluded.last_id
    WHERE ops_timetable.revision=?`).bind(TERM,next.revision,JSON.stringify(next),id,plan.revision),
   db.prepare('INSERT INTO audit_logs(id,timestamp,payload) SELECT ?,?,? WHERE EXISTS (SELECT 1 FROM ops_timetable WHERE term=? AND last_id=?)')
    .bind(id,timestamp,JSON.stringify(log),TERM,id)
 ]);
 if(write.meta.changes!==1||logged.meta.changes!==1)return reply(blank(),409);
 return reply({ok:true,plan:next});
}
export async function credentials(db,ctx,body,reply) {
 const {actor,state,digest,version}=ctx;
 const self=body.action==='self';
 if(!self && (body.action!=='manage'||!permitted(actor,'manage_permissions')))return reply(blank(),403);
 if(!await attempt(db,'change:'+actor.id,10))return reply(blank(),429);
 const target=self?actor:safeguard(body.employee||{});
 if(!target?.id||!/^EMP-[0-9]{2,12}$/.test(target.id))return reply(blank(),400);
 const old=state.employees.find(x=>x.id===target.id);
 if(!self && (target.id===actor.id || ((old?.role==='full_admin'||target.role==='full_admin'||target.permissions?.manage_permissions)&&actor.role!=='full_admin')))return reply(blank(),403);
 const account=await db.prepare('SELECT * FROM ops_auth WHERE employee_id=?').bind(target.id).first();
 if(self && (typeof body.currentPassword!=='string'||body.currentPassword.length>256||!await verify(body.currentPassword,account)))return reply(blank(),403);
 const username=String(self?(body.newUsername||actor.username):target.username||'').trim().toLowerCase();
 if(!username||username.length>100||/[\s<>\x00-\x1f]/.test(username)||state.employees.some(e=>e.id!==target.id&&e.username?.toLowerCase()===username))return reply(blank(),400);
 const pwd=body.newPassword||'';
 if((!account||pwd)&&(typeof pwd!=='string'||pwd.trim().length<8||pwd.length>128))return reply(blank(),400);
 if(self&&pwd&&pwd===body.currentPassword)return reply(blank(),400);
 const row=pwd?await verifier(pwd):account;
 const now=new Date().toISOString(),next={...old,...target,username,updatedAt:now};
 state.employees=old?state.employees.map(e=>e.id===target.id?next:e):[...state.employees,next];
 const revision=(account?.version||0)+1;
 const statements=[
  db.prepare('UPDATE ops_state SET payload=?,updated_by=?,updated_at=? WHERE doc_key=? AND updated_at=?').bind(JSON.stringify(state),actor.name,now,doc,version),
  db.prepare(`INSERT INTO ops_auth(employee_id,username,salt,verifier,version,must_change)
    SELECT ?,?,?,?,?,? WHERE changes()=1 ON CONFLICT(employee_id) DO UPDATE SET username=excluded.username,salt=excluded.salt,verifier=excluded.verifier,version=excluded.version,must_change=excluded.must_change`).bind(target.id,username,row.salt,row.verifier,revision,self&&pwd?0:(pwd?1:(account?.must_change??1))),
  db.prepare('DELETE FROM ops_sessions WHERE employee_id=? AND digest<>? AND version<? AND EXISTS(SELECT 1 FROM ops_auth WHERE employee_id=? AND version=?)').bind(target.id,digest,revision,target.id,revision)
 ];
 if(self) statements.push(db.prepare('UPDATE ops_sessions SET version=? WHERE digest=? AND EXISTS(SELECT 1 FROM ops_auth WHERE employee_id=? AND version=?)').bind(revision,digest,target.id,revision));
 const result=await db.batch(statements);
 if(!result[0].meta.changes||!result[1].meta.changes)return reply(blank(),409);
 return reply({ok:true,username});
}
// ---- Ops-plus: absence cover, admin overview, password reset, directory ----
const isAdmin=actor=>actor?.role==='full_admin'||actor?.systemRole==='full_admin';
const isOperator=actor=>OPERATORS.includes(actor?.id);
function validDate(value){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
 const d=new Date(value+'T00:00:00Z');
 return !Number.isNaN(d.getTime())&&d.toISOString().slice(0,10)===value;
}
const leadOf=c=>c?.leadEmployeeId||c?.employeeId||null;
function auditEntry(actor,entityType,actionType,entityId,entityTitle,summary,newValue){
 return {id:'AUD-'+crypto.randomUUID(),timestamp:new Date().toISOString(),entityType,entityId,actionType,
  actorName:actor.name,actorUsername:actor.username,actorRole:actor.role,actorEmployeeId:actor.id,
  entityTitle,summary,newValue};
}
export async function absenceCover(db,ctx,body,reply){
 const {actor,state,version}=ctx;
 if(!isOperator(actor)&&!permitted(actor,'approve_exception'))return reply(blank(),403);
 const date=body?.date,assignments=body?.assignments;
 if(!validDate(date)||!Array.isArray(assignments)||!assignments.length||assignments.length>200)return reply(blank(),400);
 const commitments=(Array.isArray(state.weeklyCommitments)?state.weeklyCommitments:[]).filter(c=>c?.exactDate===date);
 const byId=new Map();
 for(const c of commitments){if(byId.has(c.id))return reply(blank(),400);byId.set(c.id,c);}
 const overrides=(state.commitmentOverrides&&typeof state.commitmentOverrides==='object'&&!Array.isArray(state.commitmentOverrides))?state.commitmentOverrides:{};
 const overrideOf=c=>overrides[`${c.id}__${date}`]||null;
 const cancelled=ov=>!!(ov&&(ov.cancelledForDate||ov.suspendedForDate));
 // Effective busy periods from existing commitments and cover overrides.
 const busy=new Map(); // employeeId -> Map<periodId, Set<commitmentId>>
 const markBusy=(id,c)=>{if(!id||!c.periodId)return;
  if(!busy.has(id))busy.set(id,new Map());
  const periods=busy.get(id);
  if(!periods.has(c.periodId))periods.set(c.periodId,new Set());
  periods.get(c.periodId).add(c.id);};
 for(const c of commitments){
  const ov=overrideOf(c);
  if(cancelled(ov)||c.isReserve)continue;
  markBusy(ov?.newLeadEmployeeId||leadOf(c),c);
  for(const id of c.participatingEmployeeIds||[])markBusy(id,c);
 }
 const absentIds=new Set(assignments.map(a=>a?.absentId));
 const seenCommitments=new Set(),planned=[];
 for(const item of assignments){
  const {commitmentId,absentId,substituteId}=item||{};
  if(typeof commitmentId!=='string'||typeof absentId!=='string'||typeof substituteId!=='string')return reply(blank(),400);
  if(seenCommitments.has(commitmentId))return reply(blank(),400);
  seenCommitments.add(commitmentId);
  const commitment=byId.get(commitmentId);
  if(!commitment||commitment.isReserve||leadOf(commitment)!==absentId)return reply(blank(),400);
  if(!employee(state,absentId))return reply(blank(),400);
  const substitute=employee(state,substituteId);
  if(!substitute||substituteId===absentId||absentIds.has(substituteId))return reply(blank(),400);
  const existing=overrideOf(commitment);
  if(cancelled(existing)||existing?.newLeadEmployeeId)return reply(blank(),409);
  // Busy in the same period via any other lesson (own, participant, or an
  // existing cover) conflicts; being a participant in this very lesson does
  // not, since the substitute is already present there.
  const ownBusy=busy.get(substituteId)?.get(commitment.periodId);
  if(ownBusy&&[...ownBusy].some(id=>id!==commitmentId))return reply(blank(),409);
  if(planned.some(p=>p.substituteId===substituteId&&p.periodId===commitment.periodId))return reply(blank(),409);
  planned.push({commitment,commitmentId,absentId,substituteId,periodId:commitment.periodId,
   note:typeof item.note==='string'?item.note.trim().slice(0,500):''});
 }
 const now=new Date().toISOString();
 const nextOverrides={...overrides};
 for(const p of planned){
  nextOverrides[`${p.commitmentId}__${date}`]={
   action:'تغطية غياب اليوم',
   note:p.note||`بديل عن ${employee(state,p.absentId).name}`,
   newLeadEmployeeId:p.substituteId,
   updatedBy:actor.name,updatedAt:now,cancelledForDate:false,suspendedForDate:false};
 }
 state.commitmentOverrides=nextOverrides;
 state._cloudUpdatedAt=now;
 const clean=planned.map(({commitmentId,absentId,substituteId,periodId})=>({commitmentId,absentId,substituteId,periodId}));
 const log=auditEntry(actor,'absence_cover','تغطية غياب اليوم',date,'جدول بديل المعلمين',
  `تغطية ${clean.length} حصة بتاريخ ${date}: `+clean.map(p=>`${employee(state,p.absentId).name} ← ${employee(state,p.substituteId).name} (${p.periodId})`).join('، '),
  {date,assignments:clean});
 const [write,logged]=await db.batch([
  db.prepare('UPDATE ops_state SET payload=?,updated_by=?,updated_at=? WHERE doc_key=? AND updated_at=?')
   .bind(JSON.stringify(state),actor.name,now,doc,version),
  db.prepare('INSERT INTO audit_logs(id,timestamp,payload) SELECT ?,?,? WHERE changes()=1')
   .bind(log.id,log.timestamp,JSON.stringify(log))
 ]);
 if(write.meta.changes!==1||logged.meta.changes!==1)return reply(blank(),409);
 return reply({ok:true,assignments:clean});
}
export async function adminOverview(db,ctx,reply){
 const {actor,state}=ctx;
 if(!isOperator(actor)&&!permitted(actor,'manage_permissions'))return reply(blank(),403);
 const manage=permitted(actor,'manage_permissions');
 const [auth,directory,requests]=await Promise.all([
  db.prepare('SELECT employee_id,username,must_change,email,phone FROM ops_auth ORDER BY employee_id').all(),
  db.prepare('SELECT COUNT(*) AS n FROM ops_directory').first(),
  // Open forgot-password requests are manager-only; operators never see them.
  manage?(async()=>{try{return await db.prepare("SELECT employee_id,username,hits,requested_at FROM ops_reset_requests WHERE status='open' ORDER BY requested_at").all();}
   catch{return {results:[]};}})():{results:[]}
 ]);
 const rows=auth?.results||[];
 const nameOf=id=>state.employees.find(e=>e.id===id)?.name||null;
 const mustChange=rows.filter(r=>r.must_change===1)
  .map(r=>({employeeId:r.employee_id,username:r.username,name:nameOf(r.employee_id)}));
 const emails=manage?Object.fromEntries(rows.filter(r=>r.email).map(r=>[r.employee_id,r.email])):{};
 const phones=manage?Object.fromEntries(rows.filter(r=>r.phone).map(r=>[r.employee_id,r.phone])):{};
 const resetRequests=(requests?.results||[]).map(r=>({employeeId:r.employee_id,
  username:r.username,name:nameOf(r.employee_id),hits:r.hits,requestedAt:r.requested_at}));
 return reply({ok:true,mustChange,changedCount:rows.length-mustChange.length,
  totalAccounts:rows.length,directoryCount:directory?.n||0,resetRequests,emails,phones});
}
function temporaryPassword(){
 const sets=['ABCDEFGHJKLMNPQRSTUVWXYZ','abcdefghijkmnpqrstuvwxyz','23456789','!@#$%&*?'];
 const pick=set=>set[crypto.getRandomValues(new Uint8Array(1))[0]%set.length];
 const chars=sets.map(pick);
 const all=sets.join('');
 while(chars.length<16)chars.push(pick(all));
 for(let i=chars.length-1;i>0;i--){
  const j=crypto.getRandomValues(new Uint32Array(1))[0]%(i+1);
  [chars[i],chars[j]]=[chars[j],chars[i]];
 }
 return chars.join('');
}
export async function resetPassword(db,ctx,body,reply){
 const {actor,state,digest}=ctx;
 if(!permitted(actor,'manage_permissions'))return reply(blank(),403);
 const employeeId=body?.employeeId;
 if(typeof employeeId!=='string'||!/^EMP-[0-9]{2,12}$/.test(employeeId))return reply(blank(),400);
 const target=employee(state,employeeId);
 if(!target)return reply(blank(),400);
 // A non-admin permission manager may not reset an admin / fellow manager.
 if(!isAdmin(actor)&&employeeId!==actor.id&&(isAdmin(target)||target.permissions?.manage_permissions))return reply(blank(),403);
 if(!await attempt(db,'reset:'+actor.id,10))return reply(blank(),429);
 const account=await db.prepare('SELECT employee_id,username,version FROM ops_auth WHERE employee_id=?').bind(employeeId).first();
 if(!account)return reply(blank(),400);
 // The manager may set a specific temporary password instead of a
 // generated one; it is never echoed back or written to the audit log.
 const custom=body?.customPassword;
 if(custom!==undefined&&(typeof custom!=='string'||custom.trim().length<8||custom.length>128
   ||custom.toLowerCase()===account.username.toLowerCase()))
  return reply({ok:false,error:'الكلمة المؤقتة يجب أن تكون 8 إلى 128 حرفًا ومختلفة عن اسم المستخدم.'},400);
 const password=custom??temporaryPassword();
 const row=await verifier(password);
 const revision=account.version+1,self=employeeId===actor.id;
 const log=auditEntry(actor,'password_reset','إعادة تعيين كلمة المرور',employeeId,target.name,
  `إعادة تعيين كلمة مرور ${target.name} (${account.username}) بكلمة مؤقتة ${custom?'حددها المدير':'مولّدة'} وتغيير إجباري عند الدخول${self?' (إعادة تعيين ذاتية)':''}.`,
  {employeeId,username:account.username,mustChange:true,selfReset:self,customTemporary:!!custom});
 // Side effects are tied to this exact verifier so a lost version race
 // cannot delete sessions or write audit for a password that never landed.
 const guard='EXISTS(SELECT 1 FROM ops_auth WHERE employee_id=? AND version=? AND verifier=?)';
 const statements=[
  db.prepare('UPDATE ops_auth SET salt=?,verifier=?,version=?,must_change=1 WHERE employee_id=? AND version=?')
   .bind(row.salt,row.verifier,revision,employeeId,account.version),
  db.prepare(`DELETE FROM ops_sessions WHERE employee_id=? AND digest<>? AND ${guard}`)
   .bind(employeeId,digest,employeeId,revision,row.verifier)
 ];
 // Self-reset keeps the actor's current session (now must-change gated).
 if(self)statements.push(db.prepare(`UPDATE ops_sessions SET version=? WHERE digest=? AND ${guard}`)
  .bind(revision,digest,employeeId,revision,row.verifier));
 statements.push(db.prepare(`UPDATE ops_reset_requests SET status='closed',closed_at=?,closed_by=?
   WHERE employee_id=? AND status='open' AND ${guard}`)
  .bind(Date.now(),actor.id,employeeId,employeeId,revision,row.verifier));
 statements.push(db.prepare(`INSERT INTO audit_logs(id,timestamp,payload) SELECT ?,?,? WHERE ${guard}`)
  .bind(log.id,log.timestamp,JSON.stringify(log),employeeId,revision,row.verifier));
 const result=await db.batch(statements);
 if(result[0].meta.changes!==1||result.at(-1).meta.changes!==1)return reply(blank(),409);
 return reply({ok:true,employeeId,username:account.username,
  ...(custom?{customTemporary:true}:{temporaryPassword:password})});
}
export async function directoryImport(db,ctx,body,reply){
 const {actor}=ctx;
 if(!permitted(actor,'manage_permissions'))return reply(blank(),403);
 const rows=body?.rows;
 if(!Array.isArray(rows)||!rows.length||rows.length>2000)return reply(blank(),400);
 const clean=new Map();
 for(const row of rows){
  if(!row||typeof row!=='object'||Array.isArray(row))return reply(blank(),400);
  const id=String(row.id??'').trim(),name=String(row.name??'').replace(/\s+/g,' ').trim();
  if(!id||id.length>64||/[\x00-\x1f\x7f]/.test(id)||!name||name.length>200||/[\x00-\x1f\x7f]/.test(name))return reply(blank(),400);
  clean.set(id,name); // duplicate ids: last row wins
 }
 const entries=[...clean.entries()];
 for(let i=0;i<entries.length;i+=500){
  await db.batch(entries.slice(i,i+500).map(([id,name])=>
   db.prepare('INSERT OR REPLACE INTO ops_directory(id,name) VALUES(?,?)').bind(id,name)));
 }
 const total=(await db.prepare('SELECT COUNT(*) AS n FROM ops_directory').first())?.n||0;
 const log=auditEntry(actor,'directory_import','استيراد دليل الطلاب','ops_directory','دليل الطلاب',
  `استيراد ${entries.length} سجلًا إلى دليل الطلاب (الإجمالي ${total}).`,
  {imported:entries.length,total});
 await db.prepare('INSERT INTO audit_logs(id,timestamp,payload) VALUES(?,?,?)')
  .bind(log.id,log.timestamp,JSON.stringify(log)).run();
 return reply({ok:true,imported:entries.length,total});
}
const permissions={
 tasks:['create_task'],scheduledExecutions:['schedule_planned_program','edit_program','approve_program'],
 customPrograms:['create_program','edit_program'],customOccurrences:['create_program','edit_program'],
 fieldVisits:['conduct_field_visit'],fieldVisitClaims:['manage_field_visitors'],fieldVisitEvaluators:['manage_field_visitors'],
 exceptionRequests:['submit_exception','give_opinion','approve_exception'],students:['create_resource'],
 supervisionDuties:['edit_supervision'],supervisionInstructions:['edit_supervision'],supervisionCriteria:['edit_supervision'],
 supervisionByLeaderAndPeriod:['edit_supervision'],supervisionLeaders:['edit_supervision'],supervisionSportsByStage:['edit_supervision'],
 occurrenceUpdates:['edit_program','schedule_planned_program'],changedCatalogMap:['edit_program'],
 periods:['edit_timetable'],venues:['create_resource'],scopes:['create_resource'],programTypes:['edit_plan'],
 departments:['edit_org_structure'],administrations:['edit_org_structure'],teacherClassLinkOverrides:['manage_permissions'],
 conflictRules:['edit_plan'],approvedPlanVersion:['approve_plan_version'],importBatches:['edit_plan'],
 commitmentOverrides:['approve_exception'],deletedItems:['delete_operational_data','restore_deleted'],
 removedProgramIds:['delete_program'],removedOccurrenceIds:['delete_plan']
};
export function filteredState(actor,input,previous) {
 const out={};
 for(const [key,allowed] of Object.entries(permissions)) {
  if(!Object.hasOwn(input,key)||!allowed.some(p=>permitted(actor,p))) continue;
  const val=input[key];
  if(JSON.stringify(val)===JSON.stringify(previous[key]))continue;
  if(Array.isArray(previous[key])&&!Array.isArray(val))continue;
  if(key==='deletedItems'){
    if(!Array.isArray(val)||actor.role!=='full_admin')continue;
  }
  // Faisal 2026-12-24: a submitted supervision evaluation/field visit may
  // not be edited afterwards by its author; only managers/department
  // heads (CAMP_MANAGERS), full admins and permission managers may change
  // existing records. New own records still save; marking a postponed
  // visit as fulfilled stays allowed.
  if(key==='fieldVisits'&&Array.isArray(val)&&
     !(actor.role==='full_admin'||permitted(actor,'manage_permissions')||
       (typeof CAMP_MANAGERS!=='undefined'&&CAMP_MANAGERS.includes(actor.id)))){
    const prev=new Map((Array.isArray(previous[key])?previous[key]:[])
      .filter(v=>v&&v.id).map(v=>[v.id,v]));
    out[key]=val.filter(v=>v&&v.id&&
      (!v.evaluatorEmployeeId||v.evaluatorEmployeeId===actor.id||prev.has(v.id)))
      .map(v=>{
        const old=prev.get(v.id); if(!old)return v;
        const changed=Object.keys({...old,...v}).filter(k=>
          JSON.stringify(old[k])!==JSON.stringify(v[k]));
        return changed.every(k=>['status','fulfilledByVisitId','updatedAt']
          .includes(k))?v:old;
      });
    continue;
  }
  if(actor.accessScope!=='system'&&actor.accessScope!=='club'&&actor.role!=='full_admin'&&Array.isArray(val)){
    if(['tasks','customPrograms','customOccurrences','scheduledExecutions','exceptionRequests'].includes(key)){
      out[key]=val.filter(v=>v&&((actor.departmentId&&v.departmentId===actor.departmentId)||v.createdByEmployeeId===actor.id));
      continue;
    }
  }
  out[key]=val;
 }
 return safeguard(out);
}

// ---- Camp: department heads link students to winter-camp activities ----
// Full camp permission (general schedule + employee picker + student links):
// Abdulrazzaq (club manager), Faisal, admin, and the department heads
// Fahad Zamel, Saad Awad and Mashhour Muhammad (Faisal, 2026-12-23).
export const CAMP_MANAGERS=['EMP-37','EMP-38','EMP-00','EMP-30','EMP-31','EMP-17'];
const isCampManager=actor=>CAMP_MANAGERS.includes(actor?.id);
const cleanText=(v,max)=>typeof v==='string'?v.replace(/\s+/g,' ').trim().slice(0,max):'';
export async function campStudentLinks(db,ctx,reply){
 const rows=await db.prepare(`SELECT id,activity_key,activity_title,student_id,student_name,
  added_by,added_by_name,created_at,present FROM camp_student_links ORDER BY created_at`).all();
 return reply({ok:true,canManage:isCampManager(ctx.actor),
  links:(rows?.results||[]).map(r=>({id:r.id,activityKey:r.activity_key,
   activityTitle:r.activity_title,studentId:r.student_id,studentName:r.student_name,
   addedBy:r.added_by,addedByName:r.added_by_name,createdAt:r.created_at,present:!!r.present}))});
}
export async function campStudentSearch(db,ctx,query,reply){
 if(!isCampManager(ctx.actor))return reply(blank(),403);
 const q=cleanText(query,80);
 if(!q)return reply({ok:true,students:[]});
 const rows=await db.prepare('SELECT id,name FROM ops_directory WHERE name LIKE ? OR id LIKE ? ORDER BY name LIMIT 20')
  .bind('%'+q.replace(/[%_]/g,'')+'%','%'+q.replace(/[%_]/g,'')+'%').all();
 return reply({ok:true,students:rows?.results||[]});
}
export async function campStudentAdd(db,ctx,body,reply){
 const {actor}=ctx;
 if(!isCampManager(actor))return reply(blank(),403);
 const activityKey=cleanText(body?.activityKey,40);
 const activityTitle=cleanText(body?.activityTitle,300);
 const studentName=cleanText(body?.studentName,200);
 const studentId=cleanText(body?.studentId,64)||null;
 if(!/^\d{1,3}:\d{1,3}$/.test(activityKey)||!activityTitle||!studentName)
  return reply({ok:false,error:'اكتب اسم الطالب أولًا.'},400);
 if(!await attempt(db,'camp-link:'+actor.id,60))return reply(blank(),429);
 const dup=await db.prepare('SELECT id FROM camp_student_links WHERE activity_key=? AND student_name=?')
  .bind(activityKey,studentName).first();
 if(dup)return reply({ok:false,error:'هذا الطالب مرتبط بهذه الفعالية أصلًا.'},409);
 const id='CSL-'+crypto.randomUUID(),now=new Date().toISOString();
 const log=auditEntry(actor,'camp_student_link','ربط طالب بفعالية مخيم',id,activityTitle,
  `ربط الطالب ${studentName} بفعالية «${activityTitle}» في مخيم تراؤف الشتوي.`,
  {activityKey,activityTitle,studentId,studentName});
 const [write,logged]=await db.batch([
  db.prepare(`INSERT INTO camp_student_links(id,activity_key,activity_title,student_id,student_name,added_by,added_by_name,created_at)
   VALUES(?,?,?,?,?,?,?,?)`).bind(id,activityKey,activityTitle,studentId,studentName,actor.id,actor.name,now),
  db.prepare('INSERT INTO audit_logs(id,timestamp,payload) VALUES(?,?,?)')
   .bind(log.id,log.timestamp,JSON.stringify(log))]);
 if(write.meta.changes!==1||logged.meta.changes!==1)return reply(blank(),409);
 return reply({ok:true,link:{id,activityKey,activityTitle,studentId,studentName,
  addedBy:actor.id,addedByName:actor.name,createdAt:now,present:false}});
}
export async function campStudentDelete(db,ctx,body,reply){
 const {actor}=ctx;
 if(!isCampManager(actor))return reply(blank(),403);
 const id=cleanText(body?.id,80);
 const row=id&&await db.prepare('SELECT * FROM camp_student_links WHERE id=?').bind(id).first();
 if(!row)return reply(blank(),404);
 const log=auditEntry(actor,'camp_student_link','حذف ربط طالب بفعالية مخيم',id,row.activity_title,
  `حذف ربط الطالب ${row.student_name} من فعالية «${row.activity_title}» في مخيم تراؤف الشتوي.`,
  {activityKey:row.activity_key,studentName:row.student_name});
 const [write,logged]=await db.batch([
  db.prepare('DELETE FROM camp_student_links WHERE id=?').bind(id),
  db.prepare('INSERT INTO audit_logs(id,timestamp,payload) VALUES(?,?,?)')
   .bind(log.id,log.timestamp,JSON.stringify(log))]);
 if(write.meta.changes!==1||logged.meta.changes!==1)return reply(blank(),409);
 return reply({ok:true,id});
}

// ---- Camp improvements (Faisal 2026-12-23 «نفذ الجميع») ----
const campAudit=(db,actor,type,action,id,title,summary,value)=>{
 const log=auditEntry(actor,type,action,id,title,summary,value);
 return db.prepare('INSERT INTO audit_logs(id,timestamp,payload) VALUES(?,?,?)')
  .bind(log.id,log.timestamp,JSON.stringify(log));
};
export async function campView(db,ctx,reply){
 const now=new Date().toISOString();
 await db.prepare(`INSERT INTO camp_views(employee_id,employee_name,first_at,last_at,views)
  VALUES(?,?,?,?,1) ON CONFLICT(employee_id) DO UPDATE SET
  employee_name=excluded.employee_name,last_at=excluded.last_at,views=views+1`)
  .bind(ctx.actor.id,ctx.actor.name,now,now).run();
 return reply({ok:true});
}
export async function campBootstrap(db,ctx,reply){
 const manager=isCampManager(ctx.actor);
 await campChecklistSeed(db);
 const [links,ov,notes,covers,views,phones,checklist,survey,snapshots]=await Promise.all([
  db.prepare(`SELECT id,activity_key,activity_title,student_id,student_name,
   added_by,added_by_name,created_at,present FROM camp_student_links ORDER BY created_at`).all(),
  db.prepare('SELECT payload,updated_by_name,updated_at FROM camp_overrides WHERE id=1').first(),
  manager?db.prepare('SELECT * FROM camp_notes ORDER BY created_at DESC LIMIT 200').all():{results:[]},
  db.prepare('SELECT * FROM camp_covers ORDER BY created_at').all(),
  manager?db.prepare('SELECT * FROM camp_views ORDER BY last_at DESC').all():{results:[]},
  manager?db.prepare('SELECT employee_id,phone FROM ops_auth WHERE phone IS NOT NULL').all()
   :db.prepare(`SELECT employee_id,phone FROM ops_auth WHERE phone IS NOT NULL
     AND employee_id IN ('EMP-38','EMP-17','EMP-31','EMP-30','EMP-37')`).all(),
  manager?db.prepare('SELECT * FROM camp_checklist ORDER BY sort,updated_at').all():{results:[]},
  manager?db.prepare('SELECT * FROM camp_survey ORDER BY created_at DESC LIMIT 500').all():{results:[]},
  manager?db.prepare('SELECT id,kind,title,created_by_name,created_at FROM camp_snapshots ORDER BY created_at DESC LIMIT 100').all():{results:[]}]);
 let overrides={};
 try{overrides=ov?.payload?JSON.parse(ov.payload):{};}catch{overrides={};}
 return reply({ok:true,canManage:manager,
  links:(links?.results||[]).map(r=>({id:r.id,activityKey:r.activity_key,
   activityTitle:r.activity_title,studentId:r.student_id,studentName:r.student_name,
   addedBy:r.added_by,addedByName:r.added_by_name,createdAt:r.created_at,present:!!r.present})),
  overrides,overridesBy:ov?.updated_by_name||'',overridesAt:ov?.updated_at||'',
  notes:(notes?.results||[]).map(r=>({id:r.id,body:r.body,stage:r.stage,
   createdBy:r.created_by,createdByName:r.created_by_name,createdAt:r.created_at})),
  covers:(covers?.results||[]).map(r=>({id:r.id,absentId:r.absent_id,absentName:r.absent_name,
   period:r.period,coverId:r.cover_id,coverName:r.cover_name,
   createdByName:r.created_by_name,createdAt:r.created_at})),
  views:(views?.results||[]).map(r=>({employeeId:r.employee_id,employeeName:r.employee_name,
   firstAt:r.first_at,lastAt:r.last_at,views:r.views})),
  phones:Object.fromEntries((phones?.results||[]).map(r=>[r.employee_id,r.phone])),
  checklist:(checklist?.results||[]).map(r=>({id:r.id,label:r.label,done:!!r.done,
   doneByName:r.done_by_name})),
  survey:(survey?.results||[]).map(r=>({id:r.id,kind:r.kind,name:r.name,
   rating:r.rating,liked:r.liked,improve:r.improve,createdAt:r.created_at})),
  snapshots:(snapshots?.results||[]).map(r=>({id:r.id,kind:r.kind,title:r.title,
   createdByName:r.created_by_name,createdAt:r.created_at}))});
}
export async function campAttendance(db,ctx,body,reply){
 if(!isCampManager(ctx.actor))return reply(blank(),403);
 const id=cleanText(body?.id,80),present=body?.present?1:0;
 const row=id&&await db.prepare('SELECT * FROM camp_student_links WHERE id=?').bind(id).first();
 if(!row)return reply(blank(),404);
 const [write]=await db.batch([
  db.prepare('UPDATE camp_student_links SET present=? WHERE id=?').bind(present,id),
  campAudit(db,ctx.actor,'camp_attendance',present?'تحضير طالب بالمخيم':'إلغاء تحضير طالب بالمخيم',
   id,row.activity_title,`${present?'حضّر':'ألغى تحضير'} الطالب ${row.student_name} في «${row.activity_title}».`,
   {activityKey:row.activity_key,studentName:row.student_name,present:!!present})]);
 if(write.meta.changes!==1)return reply(blank(),409);
 return reply({ok:true,id,present:!!present});
}
export async function campNoteAdd(db,ctx,body,reply){
 if(!isCampManager(ctx.actor))return reply(blank(),403);
 const text=cleanText(body?.body,1000),stage=cleanText(body?.stage,40);
 if(!text)return reply({ok:false,error:'اكتب الملاحظة أولًا.'},400);
 if(!await attempt(db,'camp-note:'+ctx.actor.id,120))return reply(blank(),429);
 const id='CN-'+crypto.randomUUID(),now=new Date().toISOString();
 await db.batch([
  db.prepare('INSERT INTO camp_notes(id,body,stage,created_by,created_by_name,created_at) VALUES(?,?,?,?,?,?)')
   .bind(id,text,stage,ctx.actor.id,ctx.actor.name,now),
  campAudit(db,ctx.actor,'camp_note','ملاحظة مخيم',id,stage||'المخيم',text,{stage})]);
 return reply({ok:true,note:{id,body:text,stage,createdBy:ctx.actor.id,
  createdByName:ctx.actor.name,createdAt:now}});
}
export async function campNoteDelete(db,ctx,body,reply){
 if(!isCampManager(ctx.actor))return reply(blank(),403);
 const id=cleanText(body?.id,80);
 const row=id&&await db.prepare('SELECT * FROM camp_notes WHERE id=?').bind(id).first();
 if(!row)return reply(blank(),404);
 await db.batch([db.prepare('DELETE FROM camp_notes WHERE id=?').bind(id),
  campAudit(db,ctx.actor,'camp_note','حذف ملاحظة مخيم',id,row.stage||'المخيم',row.body,{})]);
 return reply({ok:true,id});
}
export async function campCoverAdd(db,ctx,body,reply){
 if(!isCampManager(ctx.actor))return reply(blank(),403);
 const absentId=cleanText(body?.absentId,20),coverId=cleanText(body?.coverId,20);
 const period=cleanText(body?.period,80);
 const absent=employee(ctx.state,absentId),cover=employee(ctx.state,coverId);
 if(!absent||!cover||absentId===coverId||!period)
  return reply({ok:false,error:'اختر الغائب والبديل والفترة.'},400);
 const id='CC-'+crypto.randomUUID(),now=new Date().toISOString();
 await db.batch([
  db.prepare(`INSERT INTO camp_covers(id,absent_id,absent_name,period,cover_id,cover_name,
   created_by,created_by_name,created_at) VALUES(?,?,?,?,?,?,?,?,?)`)
   .bind(id,absentId,absent.name,period,coverId,cover.name,ctx.actor.id,ctx.actor.name,now),
  campAudit(db,ctx.actor,'camp_cover','تغطية غياب بالمخيم',id,period,
   `تغطية ${absent.name} في ${period} بواسطة ${cover.name}.`,{absentId,coverId,period})]);
 return reply({ok:true,cover:{id,absentId,absentName:absent.name,period,coverId,
  coverName:cover.name,createdByName:ctx.actor.name,createdAt:now}});
}
export async function campCoverDelete(db,ctx,body,reply){
 if(!isCampManager(ctx.actor))return reply(blank(),403);
 const id=cleanText(body?.id,80);
 const row=id&&await db.prepare('SELECT * FROM camp_covers WHERE id=?').bind(id).first();
 if(!row)return reply(blank(),404);
 await db.batch([db.prepare('DELETE FROM camp_covers WHERE id=?').bind(id),
  campAudit(db,ctx.actor,'camp_cover','حذف تغطية غياب بالمخيم',id,row.period,
   `حذف تغطية ${row.absent_name} في ${row.period}.`,{})]);
 return reply({ok:true,id});
}
export async function campOverridesSave(db,ctx,body,reply){
 if(!isCampManager(ctx.actor))return reply(blank(),403);
 const src=body?.overrides;
 if(!src||typeof src!=='object'||Array.isArray(src))return reply(blank(),400);
 const clean={};
 for(const sheet of ['general','tasks']){
  const cells=src[sheet];
  if(cells===undefined)continue;
  if(!cells||typeof cells!=='object'||Array.isArray(cells))return reply(blank(),400);
  clean[sheet]={};
  for(const [key,value] of Object.entries(cells)){
   if(!/^\d{1,3}:\d{1,3}$/.test(key)||typeof value!=='string'||value.length>2000)
    return reply(blank(),400);
   clean[sheet][key]=value;
  }
  if(Object.keys(clean[sheet]).length>500)return reply(blank(),400);
 }
 const payload=JSON.stringify(clean);
 if(payload.length>200000)return reply(blank(),413);
 const now=new Date().toISOString();
 await db.batch([
  db.prepare(`INSERT INTO camp_overrides(id,payload,updated_by,updated_by_name,updated_at)
   VALUES(1,?,?,?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload,
   updated_by=excluded.updated_by,updated_by_name=excluded.updated_by_name,
   updated_at=excluded.updated_at`).bind(payload,ctx.actor.id,ctx.actor.name,now),
  campAudit(db,ctx.actor,'camp_override','تعديل بيانات المخيم','camp_overrides','مخيم تراؤف الشتوي',
   `عدّل بيانات المخيم (${Object.values(clean).reduce((a,c)=>a+Object.keys(c).length,0)} خلية).`,
   {cells:Object.fromEntries(Object.entries(clean).map(([k,c])=>[k,Object.keys(c)]))})]);
 return reply({ok:true,overrides:clean,overridesBy:ctx.actor.name,overridesAt:now});
}

// ---- Camp extra improvements (Faisal 2026-12-23 «نفّذ الجميع» round 2) ----
const CHECKLIST_SEED=['الحافلات جاهزة ومرقمة','أدوات الفعاليات والمسابقات',
 'الضيافة والوجبات','الإسعافات الأولية','مكبرات الصوت والمسرح',
 'بطاقات/أساور الطلاب','قوائم الحضور والمغادرة','شواحن وبطاريات احتياط'];
export async function campChecklistSeed(db){
 const row=await db.prepare('SELECT COUNT(*) AS n FROM camp_checklist').first();
 if(row?.n)return;
 const now=new Date().toISOString();
 await db.batch(CHECKLIST_SEED.map((label,i)=>db.prepare(
  'INSERT INTO camp_checklist(id,label,done,sort,updated_at) VALUES(?,?,0,?,?)')
  .bind('CK-'+(i+1),label,i,now)));
}
export async function campChecklistToggle(db,ctx,body,reply){
 if(!isCampManager(ctx.actor))return reply(blank(),403);
 const id=cleanText(body?.id,80),done=body?.done?1:0;
 const row=id&&await db.prepare('SELECT * FROM camp_checklist WHERE id=?').bind(id).first();
 if(!row)return reply(blank(),404);
 const now=new Date().toISOString();
 await db.batch([
  db.prepare('UPDATE camp_checklist SET done=?,done_by=?,done_by_name=?,updated_at=? WHERE id=?')
   .bind(done,done?ctx.actor.id:null,done?ctx.actor.name:null,now,id),
  campAudit(db,ctx.actor,'camp_checklist',done?'إنجاز بند انطلاق المخيم':'إلغاء بند انطلاق المخيم',
   id,row.label,`${done?'أنجز':'ألغى'} بند «${row.label}» في قائمة تحقق المخيم.`,{done:!!done})]);
 return reply({ok:true,id,done:!!done,doneByName:done?ctx.actor.name:null});
}
export async function campChecklistAdd(db,ctx,body,reply){
 if(!isCampManager(ctx.actor))return reply(blank(),403);
 const label=cleanText(body?.label,200);
 if(!label)return reply({ok:false,error:'اكتب البند أولًا.'},400);
 const id='CK-'+crypto.randomUUID(),now=new Date().toISOString();
 const row=await db.prepare('SELECT COALESCE(MAX(sort),0)+1 AS n FROM camp_checklist').first();
 await db.prepare('INSERT INTO camp_checklist(id,label,done,sort,updated_at) VALUES(?,?,0,?,?)')
  .bind(id,label,row?.n||99,now).run();
 return reply({ok:true,item:{id,label,done:false,doneByName:null}});
}
export async function campChecklistDelete(db,ctx,body,reply){
 if(!isCampManager(ctx.actor))return reply(blank(),403);
 const id=cleanText(body?.id,80);
 if(!id)return reply(blank(),404);
 await db.prepare('DELETE FROM camp_checklist WHERE id=?').bind(id).run();
 return reply({ok:true,id});
}
const surveyClean=body=>{
 const kind=body?.kind==='student'?'student':'staff';
 const rating=Math.round(Number(body?.rating)||0);
 if(rating<1||rating>5)return null;
 return {kind,name:cleanText(body?.name,120),rating,
  liked:cleanText(body?.liked,1000),improve:cleanText(body?.improve,1000)};
};
export async function campSurveyAdd(db,ctx,body,reply){
 const s=surveyClean(body);
 if(!s)return reply({ok:false,error:'اختر تقييمًا من 1 إلى 5.'},400);
 if(!await attempt(db,'camp-survey:'+ctx.actor.id,20))return reply(blank(),429);
 const id='CS-'+crypto.randomUUID(),now=new Date().toISOString();
 await db.prepare(`INSERT INTO camp_survey(id,kind,name,rating,liked,improve,created_by,created_at)
  VALUES(?,?,?,?,?,?,?,?)`).bind(id,s.kind,s.name||ctx.actor.name,s.rating,
  s.liked,s.improve,ctx.actor.id,now).run();
 return reply({ok:true,id});
}
export async function campSurveyPublic(db,request,body,reply){
 const s=surveyClean({...body,kind:'student'});
 if(!s)return reply({ok:false,error:'اختر تقييمًا من 1 إلى 5.'},400);
 const ip=request.headers.get('CF-Connecting-IP')||'unknown';
 if(!await attempt(db,'camp-survey-public:'+ip,30))return reply(blank(),429);
 const id='CS-'+crypto.randomUUID(),now=new Date().toISOString();
 await db.prepare(`INSERT INTO camp_survey(id,kind,name,rating,liked,improve,created_by,created_at)
  VALUES(?,?,?,?,?,?,?,?)`).bind(id,'student',s.name,s.rating,s.liked,s.improve,'public',now).run();
 return reply({ok:true,id});
}
export async function campSnapshotCreate(db,ctx,body,reply){
 if(!isCampManager(ctx.actor))return reply(blank(),403);
 const kind=body?.kind==='template'?'template':'archive';
 const title=cleanText(body?.title,200)||(kind==='template'?'قالب فعالية':'أرشيف مخيم');
 const payload=typeof body?.payload==='string'?body.payload:JSON.stringify(body?.payload||{});
 if(payload.length>600000)return reply(blank(),413);
 const id='CSN-'+crypto.randomUUID(),now=new Date().toISOString();
 await db.batch([
  db.prepare(`INSERT INTO camp_snapshots(id,kind,title,payload,created_by,created_by_name,created_at)
   VALUES(?,?,?,?,?,?,?)`).bind(id,kind,title,payload,ctx.actor.id,ctx.actor.name,now),
  campAudit(db,ctx.actor,'camp_snapshot',kind==='template'?'حفظ قالب فعالية':'أرشفة نسخة المخيم',
   id,title,`حفظ ${kind==='template'?'قالب':'أرشيف'} «${title}» لبيانات المخيم.`,{kind})]);
 return reply({ok:true,snapshot:{id,kind,title,createdByName:ctx.actor.name,createdAt:now}});
}
export async function campSnapshotGet(db,ctx,body,reply){
 if(!isCampManager(ctx.actor))return reply(blank(),403);
 const id=cleanText(body?.id,80);
 const row=id&&await db.prepare('SELECT * FROM camp_snapshots WHERE id=?').bind(id).first();
 if(!row)return reply(blank(),404);
 let payload={};try{payload=JSON.parse(row.payload);}catch{}
 return reply({ok:true,snapshot:{id:row.id,kind:row.kind,title:row.title,
  createdByName:row.created_by_name,createdAt:row.created_at,payload}});
}
export async function campSnapshotDelete(db,ctx,body,reply){
 if(!isCampManager(ctx.actor))return reply(blank(),403);
 const id=cleanText(body?.id,80);
 if(!id)return reply(blank(),404);
 await db.prepare('DELETE FROM camp_snapshots WHERE id=?').bind(id).run();
 return reply({ok:true,id});
}
export async function campExport(db,ctx,reply){
 if(!isCampManager(ctx.actor))return reply(blank(),403);
 const tables=['camp_student_links','camp_views','camp_notes','camp_covers',
  'camp_overrides','camp_checklist','camp_survey','camp_snapshots'];
 const out={exportedAt:new Date().toISOString(),exportedBy:ctx.actor.name,tables:{}};
 for(const t of tables)
  out.tables[t]=(await db.prepare(`SELECT * FROM ${t}`).all())?.results||[];
 return reply({ok:true,export:out});
}
// Sheet sync preview: fetch Faisal's Google Sheet xlsx server-side (browser
// CORS blocks it), parse general + staff-tasks cell values, return them so
// the client can preview a diff before applying anything as overrides.
export const CAMP_SHEET_ID='16wAx3DZqrok3QeB_2HnR036IcYfEvPR7Lna1vJZ2Dbc';
async function unzipText(buf){
 const view=new DataView(buf),files={};
 let eocd=-1;
 for(let i=buf.byteLength-22;i>=0;i--)
  if(view.getUint32(i,true)===0x06054b50){eocd=i;break;}
 if(eocd<0)throw new Error('bad zip');
 let off=view.getUint32(eocd+16,true);
 const count=view.getUint16(eocd+10,true);
 for(let n=0;n<count;n++){
  const method=view.getUint16(off+10,true);
  const size=view.getUint32(off+20,true);
  const nameLen=view.getUint16(off+28,true);
  const extraLen=view.getUint16(off+30,true);
  const commentLen=view.getUint16(off+32,true);
  const localOff=view.getUint32(off+42,true);
  const name=new TextDecoder().decode(new Uint8Array(buf,off+46,nameLen));
  const lNameLen=view.getUint16(localOff+26,true);
  const lExtraLen=view.getUint16(localOff+28,true);
  const start=localOff+30+lNameLen+lExtraLen;
  const raw=new Uint8Array(buf,start,size);
  if(method===0)files[name]=new TextDecoder().decode(raw);
  else if(method===8){
   const stream=new Blob([raw]).stream()
    .pipeThrough(new DecompressionStream('deflate-raw'));
   files[name]=await new Response(stream).text();
  }
  off+=46+nameLen+extraLen+commentLen;
 }
 return files;
}
const xmlText=s=>String(s||'').replace(/<[^>]+>/g,'')
 .replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"')
 .replace(/&#39;|&apos;/g,"'").replace(/&amp;/g,'&');
export function parseSheetValues(files,sheetNames){
 const shared=[...(files['xl/sharedStrings.xml']||'')
  .matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m=>xmlText(m[1]));
 const workbook=files['xl/workbook.xml']||'';
 const rels=files['xl/_rels/workbook.xml.rels']||'';
 const relMap={};
 for(const m of rels.matchAll(/Id="([^"]+)"[^>]*Target="([^"]+)"/g))
  relMap[m[1]]=m[2].replace(/^\//,'').replace(/^xl\//,'');
 const out={};
 for(const m of workbook.matchAll(/<sheet[^>]*name="([^"]+)"[^>]*r:id="([^"]+)"/g)){
  const [,name,rid]=m;
  if(!sheetNames.includes(name))continue;
  const target='xl/'+(relMap[rid]||'').replace(/^xl\//,'');
  const xml=files[target]||files[relMap[rid]]||'';
  const cells={};
  for(const c of xml.matchAll(/<c r="([A-Z]+)(\d+)"([^>]*)>([\s\S]*?)<\/c>/g)){
   const [,letters,rowNum,attrs,inner]=c;
   let col=0;for(const ch of letters)col=col*26+(ch.charCodeAt(0)-64);
   col-=1;
   let value='';
   const v=inner.match(/<v>([\s\S]*?)<\/v>/);
   const is=inner.match(/<is>([\s\S]*?)<\/is>/);
   if(/t="s"/.test(attrs)&&v)value=shared[Number(v[1])]??'';
   else if(is)value=xmlText(is[1]);
   else if(v)value=xmlText(v[1]);
   if(/^-?\d+\.0+$/.test(value))value=value.replace(/\.0+$/,'');
   if(value!=='')cells[(Number(rowNum)-1)+':'+col]=value;
  }
  out[name]=cells;
 }
 return out;
}
export async function campSheetPreview(db,ctx,reply){
 if(!isCampManager(ctx.actor))return reply(blank(),403);
 if(!await attempt(db,'camp-sheet:'+ctx.actor.id,20))return reply(blank(),429);
 const res=await fetch(`https://docs.google.com/spreadsheets/d/${CAMP_SHEET_ID}/export?format=xlsx`);
 if(!res.ok)return reply({ok:false,error:'تعذر جلب ملف الإكسل من قوقل.'},502);
 const files=await unzipText(await res.arrayBuffer());
 const sheets=parseSheetValues(files,['جدول الفعاليات','مهام الموظفين']);
 if(!sheets['جدول الفعاليات'])
  return reply({ok:false,error:'ما لقينا صفحة جدول الفعاليات بالملف.'},502);
 return reply({ok:true,fetchedAt:new Date().toISOString(),
  general:sheets['جدول الفعاليات']||{},tasks:sheets['مهام الموظفين']||{}});
}
