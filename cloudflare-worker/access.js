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
 const now=Date.now(),token=randomToken(32),expiresAt=now+4*3600000;
 await db.batch([
  db.prepare('DELETE FROM ops_sessions WHERE expires<=?').bind(now),
  db.prepare('DELETE FROM ops_attempts WHERE expires<=? OR bucket=?').bind(now,await sha('account:'+user+'-'+Math.floor(now/600000))),
  db.prepare('INSERT INTO ops_sessions(digest,employee_id,version,expires) VALUES(?,?,?,?)').bind(await sha(token),actor.id,row.version,expiresAt)
 ]);
 return reply({ok:true,token,employeeId:actor.id,expiresAt,mustChange:row.must_change===1});
}
export async function authenticate(req,db) {
 const header=/^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.get('Authorization')||'');
 if(!header)return null;
 const digest=await sha(header[1]);
 const row=await db.prepare('SELECT a.employee_id, a.username, a.version, a.must_change FROM ops_sessions s JOIN ops_auth a ON a.employee_id=s.employee_id AND s.version=a.version WHERE s.digest=? AND s.expires>?')
   .bind(digest,Date.now()).first();
 if(!row)return null;
 const {state,version}=await stateRow(db);
 const actor=employee(state,row.employee_id);
 if(!actor || actor.username?.toLowerCase()!==row.username.toLowerCase())return null;
 return {actor,digest,state,version,mustChange:row.must_change===1};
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
 const [auth,directory]=await Promise.all([
  db.prepare('SELECT employee_id,username,must_change FROM ops_auth ORDER BY employee_id').all(),
  db.prepare('SELECT COUNT(*) AS n FROM ops_directory').first()
 ]);
 const rows=auth?.results||[];
 const nameOf=id=>state.employees.find(e=>e.id===id)?.name||null;
 const mustChange=rows.filter(r=>r.must_change===1)
  .map(r=>({employeeId:r.employee_id,username:r.username,name:nameOf(r.employee_id)}));
 return reply({ok:true,mustChange,changedCount:rows.length-mustChange.length,
  totalAccounts:rows.length,directoryCount:directory?.n||0});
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
