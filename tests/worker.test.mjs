import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import {verifier} from '../cloudflare-worker/access.js';
import worker from '../cloudflare-worker/worker.js';
import {STAFF,OPERATORS} from '../src/timetable/roster.js';
function fixture(){
 const db=new DatabaseSync(':memory:');
 db.exec(`CREATE TABLE ops_state(doc_key TEXT PRIMARY KEY,payload TEXT,updated_by TEXT,updated_at TEXT);
 CREATE TABLE audit_logs(id TEXT PRIMARY KEY,timestamp TEXT,payload TEXT);
 CREATE TABLE evaluations(id TEXT PRIMARY KEY,dedup_key TEXT UNIQUE,target_kind TEXT,eval_date TEXT,period_key TEXT,evaluator_name TEXT,evaluated_name TEXT,is_deleted INTEGER,payload TEXT,created_at TEXT,updated_at TEXT);
 CREATE TABLE notifications(id TEXT PRIMARY KEY,created_at TEXT,payload TEXT);`);
 db.exec(fs.readFileSync(new URL('../cloudflare-worker/security.sql',import.meta.url),'utf8'));
 const employees=[...STAFF,...OPERATORS].map(id=>({id,name:id,username:'test-'+id.toLowerCase(),role:'employee',accountStatus:'نشط',permissions:{},customPassword:'sensitive-fixture'}));
 const lesson=(id,periodId,leadEmployeeId,extra={})=>({id,exactDate:'2026-12-21',periodId,
  periodName:{P1:'الفترة الأولى',P2:'الفترة الثانية'}[periodId],title:'حصة '+id,departmentId:'dept_elmi',
  leadEmployeeId,employeeId:leadEmployeeId,scopeNames:['سادس أ'],venueName:'قاعة 1',isReserve:false,...extra});
 const weeklyCommitments=[
  lesson('C1','P1','EMP-20'),lesson('C2','P1','EMP-18'),
  lesson('C3','P1','EMP-11',{isReserve:true,title:'احتياط'}),
  lesson('C4','P2','EMP-20'),lesson('C5','P1','EMP-13'),
 ];
 db.prepare("INSERT INTO ops_state VALUES('ops_overlay_v1',?,'test','v1')").run(JSON.stringify({employees,weeklyCommitments,commitmentOverrides:{},supervisionDuties:[{id:'duty'}]}));
 const DB={prepare(sql){
   const q=db.prepare(sql);let values=[];
   return {bind(...args){values=args;return this;},first(){return q.get(...values)},all(){return {results:q.all(...values)}},run(){return {meta:q.run(...values)}}};
 },batch(arr){db.exec('begin');try{const rows=arr.map(x=>x.run());db.exec('commit');return rows;}catch(e){db.exec('rollback');throw e;}}};
 const request=async (path,body,token,origin='https://81fr.github.io')=>{
  const headers={Origin:origin,'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})};
  const req=new Request('https://test.invalid/api/'+path,{method:body?'POST':'GET',headers,body:body&&JSON.stringify(body)});
  const response=await worker.fetch(req,{DB});
  return {status:response.status,body:await response.json()};
 };
 async function enroll(id,mustChange=0) {
  const password=crypto.randomUUID(), {salt,verifier:v}=await verifier(password);
  const username='test-'+id.toLowerCase();
  db.prepare('INSERT INTO ops_auth(employee_id,username,salt,verifier,must_change) VALUES(?,?,?,?,?)').run(id,username,salt,v,mustChange);
  const x=await request('login',{username,password});
  assert.equal(x.status,200);return {token:x.body.token,username,password,mustChange:x.body.mustChange};
 }
 return {db,DB,request,enroll};
}
function mutateEmployee(db,id,patch){
 const row=db.prepare('SELECT payload FROM ops_state').get();
 const state=JSON.parse(row.payload);
 state.employees=state.employees.map(e=>e.id===id?{...e,...patch}:e);
 db.prepare('UPDATE ops_state SET payload=?').run(JSON.stringify(state));
}
test('signed-out requests and untrusted origins are denied',async()=>{
 const {request}=fixture();
 assert.equal((await request('health')).body.authVersion,2);
 for(const p of ['state','evaluations/delete','evaluations/restore','evaluations/batch','evaluations/purge-test','audit','notifications','timetable/swap','credentials','absence/cover','admin/reset-password','directory/import'])assert.equal((await request(p,{})).status,401);
 assert.equal((await request('bootstrap')).status,401);
 assert.equal((await request('admin/overview')).status,401);
 assert.equal((await request('bootstrap',null,null,'https://other.invalid')).status,403);
});
test('authenticated employee cannot claim a different role, read passwords, or modify a plan via state',async()=>{
 const {request,enroll}=fixture();const {token}=await enroll('EMP-20');
 const boot=await request('bootstrap',null,token);
 assert.equal(boot.status,200); assert.ok(!JSON.stringify(boot.body).includes('sensitive-fixture'));
 assert.equal((await request('timetable/swap',{a:'EMP-20',b:'EMP-18',revision:0,employeeId:'EMP-31'},token)).status,403);
 for(const key of ['employees','weeklyCommitments','timetableDec2026','taqwiyahSchedule'])assert.equal((await request('state',{payload:{[key]:[]}},token)).status,403);
 assert.equal((await request('credentials',{action:'manage',employee:{id:'EMP-31'}},token)).status,403);
 assert.equal((await request('evaluations/delete',{ids:['entry']},token)).status,403);
 assert.equal((await request('evaluations/purge-test',{},token)).status,404);
 assert.equal((await request('logout',{},token)).status,200);
 assert.equal((await request('bootstrap',null,token)).status,401);
});
test('all four designated operators can swap, stale saves are refused and each success is audited once',async()=>{
 const {request,enroll,db}=fixture();
 const previous=db.prepare('SELECT payload FROM ops_state').get().payload;
 for(const [revision,id] of OPERATORS.entries()){
  const {token}=await enroll(id);
  const body={a:'EMP-18',b:'EMP-20',revision};
  const results=await Promise.all([request('timetable/swap',body,token),request('timetable/swap',body,token)]);
  assert.deepEqual(results.map(x=>x.status).sort(),[200,409]);
  const latest=await request('bootstrap',null,token);
  assert.equal(latest.body.plan.revision,revision+1);
  assert.equal(latest.body.plan.order[STAFF.indexOf('EMP-20')],revision%2===0?'EMP-20':'EMP-18');
 }
 assert.equal(db.prepare('select count(*) n from audit_logs').get().n,4);
 assert.equal(db.prepare('SELECT payload FROM ops_state').get().payload,previous);
});
test('password is hashed, logout and expiration are enforced, reauthentication is required for changes',async()=>{
 const {request,enroll,db}=fixture();const {token,username,password}=await enroll('EMP-30');
 const other=(await request('login',{username,password})).body.token;
 const newPassword=crypto.randomUUID();
 assert.equal((await request('credentials',{action:'self',currentPassword:'wrong',newPassword},token)).status,403);
 assert.equal((await request('credentials',{action:'self',currentPassword:password,newPassword},token)).status,200);
 assert.equal((await request('bootstrap',null,other)).status,401);
 assert.equal((await request('bootstrap',null,token)).status,200);
 assert.equal((await request('login',{username,password})).status,401);
 assert.equal((await request('login',{username,password:newPassword})).status,200);
 assert.ok(!db.prepare('select payload from ops_state').get().payload.includes(newPassword));
 db.exec('UPDATE ops_sessions SET expires=0');
 assert.equal((await request('bootstrap',null,token)).status,401);
});
test('gateway signs in online, persists a swap via the authenticated route and drops revoked sessions',async()=>{
 const {request,enroll,DB}=fixture();
 const {username,password}=await enroll('EMP-31');
 const url='https://test.invalid';
 const {createGateway}=await import('../src/timetable/gateway.js');
 const old=globalThis.fetch;
 const requests=[];
 try {
   globalThis.fetch=(endpoint,init={})=>{
     requests.push([endpoint,init.body]);
     return worker.fetch(new Request(endpoint,init),{DB});
   };
   const service=createGateway(url);
   const signed=await service.login(username,password,[]);
   assert.ok(signed.ok,signed.error);assert.equal(signed.employee.id,'EMP-31');
   const session={employeeId:signed.employee.id};
   assert.equal((await service.swap('EMP-18','EMP-20',0,session,signed.employees)).ok,true);
   assert.equal((await service.bootstrap()).plan.revision,1);
   assert.ok((await service.saveState({employees:signed.employees,weeklyCommitments:[],timetableDec2026:service.plan},'test')).ok);
   assert.ok(!requests.filter(([name])=>name.endsWith('/state')).some(([,body])=>body.includes('weeklyCommitments')||body.includes(password)));
   service.logout();
   assert.equal((await service.bootstrap()).ok,false);
 }finally{globalThis.fetch=old;}
});
test('account lockout applies to repeated unsuccessful sign-in attempts',async()=>{
 const {DB}=fixture();
 const {attempt}=await import('../cloudflare-worker/access.js');
 for(let i=0;i<3;i++)assert.equal(await attempt(DB,'fixture',3),true);
 assert.equal(await attempt(DB,'fixture',3),false);
});

test('PBKDF2 stays within the Cloudflare free-plan limit',async()=>{
 const {PBKDF2_ITERATIONS,derive}=await import('../cloudflare-worker/access.js');
 assert.equal(PBKDF2_ITERATIONS,100000);
 assert.equal((await derive('fixture-password','fixture-salt')).length,32);
});
test('must-change blocks bootstrap until the password is changed',async()=>{
 const {request,enroll,db}=fixture();
 const {token,username,password,mustChange}=await enroll('EMP-20',1);
 assert.equal(mustChange,true);
 const blocked=await request('bootstrap',null,token);
 assert.equal(blocked.status,403);assert.equal(blocked.body.mustChange,true);
 assert.equal((await request('state',{payload:{}},token)).status,403);
 assert.equal((await request('timetable/swap',{a:'EMP-18',b:'EMP-20',revision:0},token)).status,403);
 const next='Abcd1234'; // exactly 8 characters: the minimum
 assert.equal((await request('credentials',{action:'self',currentPassword:'wrong',newPassword:next},token)).status,403);
 assert.equal((await request('credentials',{action:'self',currentPassword:password,newPassword:password},token)).status,400);
 assert.equal((await request('credentials',{action:'self',currentPassword:password,newPassword:'Abcd123'},token)).status,400);
 assert.equal((await request('credentials',{action:'self',currentPassword:password,newPassword:next},token)).status,200);
 assert.equal(db.prepare('SELECT must_change FROM ops_auth WHERE employee_id=?').get('EMP-20').must_change,0);
 assert.equal((await request('bootstrap',null,token)).status,200);
 const relogin=await request('login',{username,password:next});
 assert.equal(relogin.status,200);assert.equal(relogin.body.mustChange,false);
 assert.equal((await request('login',{username,password})).status,401);
});

test('ops-plus routes are denied for an ordinary employee',async()=>{
 const {request,enroll}=fixture();
 const {token}=await enroll('EMP-20');
 assert.equal((await request('absence/cover',{date:'2026-12-21',assignments:[{commitmentId:'C1',absentId:'EMP-20',substituteId:'EMP-11'}]},token)).status,403);
 assert.equal((await request('admin/overview',null,token)).status,403);
 assert.equal((await request('admin/reset-password',{employeeId:'EMP-18'},token)).status,403);
 assert.equal((await request('directory/import',{rows:[{id:'S1',name:'طالب'}]},token)).status,403);
});
test('absence cover validates server-side, writes overrides once and audits',async()=>{
 const {request,enroll,db}=fixture();
 const {token}=await enroll('EMP-31'); // designated operator
 const cover=assignments=>request('absence/cover',{date:'2026-12-21',assignments},token);
 // Invalid: reserve lesson, wrong absent lead, substitute is the absentee, bad date.
 assert.equal((await cover([{commitmentId:'C3',absentId:'EMP-11',substituteId:'EMP-13'}])).status,400);
 assert.equal((await cover([{commitmentId:'C1',absentId:'EMP-18',substituteId:'EMP-11'}])).status,400);
 assert.equal((await cover([{commitmentId:'C1',absentId:'EMP-20',substituteId:'EMP-20'}])).status,400);
 assert.equal((await request('absence/cover',{date:'2026-02-30',assignments:[{commitmentId:'C1',absentId:'EMP-20',substituteId:'EMP-11'}]},token)).status,400);
 // Conflict: EMP-18 already teaches in P1.
 assert.equal((await cover([{commitmentId:'C1',absentId:'EMP-20',substituteId:'EMP-18'}])).status,409);
 // Conflict inside one request: same substitute twice in P1.
 assert.equal((await cover([
  {commitmentId:'C1',absentId:'EMP-20',substituteId:'EMP-11'},
  {commitmentId:'C5',absentId:'EMP-13',substituteId:'EMP-11'},
 ])).status,409);
 const ok=await cover([
  {commitmentId:'C1',absentId:'EMP-20',substituteId:'EMP-11'},
  {commitmentId:'C4',absentId:'EMP-20',substituteId:'EMP-18'},
 ]);
 assert.equal(ok.status,200);assert.equal(ok.body.assignments.length,2);
 const state=JSON.parse(db.prepare('SELECT payload FROM ops_state').get().payload);
 const ov=state.commitmentOverrides['C1__2026-12-21'];
 assert.equal(ov.action,'تغطية غياب اليوم');
 assert.equal(ov.newLeadEmployeeId,'EMP-11');
 assert.equal(ov.cancelledForDate,false);assert.equal(ov.suspendedForDate,false);
 assert.ok(ov.updatedBy&&ov.updatedAt);
 assert.equal(db.prepare("SELECT count(*) n FROM audit_logs WHERE json_extract(payload,'$.entityType')='absence_cover'").get().n,1);
 // Already covered, and a substitute busy via an existing cover, are refused.
 assert.equal((await cover([{commitmentId:'C1',absentId:'EMP-20',substituteId:'EMP-13'}])).status,409);
 assert.equal((await cover([{commitmentId:'C5',absentId:'EMP-13',substituteId:'EMP-11'}])).status,409);
});
test('admin overview lists must-change accounts and directory import dedupes',async()=>{
 const {request,enroll,db}=fixture();
 await enroll('EMP-20',1);
 await enroll('EMP-18',0);
 const operator=await enroll('EMP-30');
 const overview=await request('admin/overview',null,operator.token);
 assert.equal(overview.status,200);
 assert.deepEqual(overview.body.mustChange,[{employeeId:'EMP-20',username:'test-emp-20',name:'EMP-20'}]);
 assert.equal(overview.body.changedCount,2);
 assert.equal(overview.body.directoryCount,0);
 assert.ok(!/salt|verifier/.test(JSON.stringify(overview.body)));
 // Operators alone may not import the directory.
 assert.equal((await request('directory/import',{rows:[{id:'S1',name:'طالب'}]},operator.token)).status,403);
 mutateEmployee(db,'EMP-31',{permissions:{manage_permissions:true}});
 const admin=await enroll('EMP-31');
 assert.equal((await request('directory/import',{rows:[{id:'',name:'طالب'}]},admin.token)).status,400);
 assert.equal((await request('directory/import',{rows:Array.from({length:2001},(_,i)=>({id:'S'+i,name:'طالب'}))},admin.token)).status,400);
 const imported=await request('directory/import',{rows:[
  {id:' S1 ',name:'  طالب   أول '},{id:'S2',name:'طالب ثانٍ'},{id:'S1',name:'طالب أول محدث'},
 ]},admin.token);
 assert.equal(imported.status,200);
 assert.deepEqual([imported.body.imported,imported.body.total],[2,2]);
 assert.equal(db.prepare('SELECT name FROM ops_directory WHERE id=?').get('S1').name,'طالب أول محدث');
 assert.equal((await request('admin/overview',null,admin.token)).body.directoryCount,2);
 assert.equal((await request('bootstrap',null,admin.token)).body.directory.length,2);
});
test('password reset forces change, revokes sessions and keeps a self-reset session gated',async()=>{
 const {request,enroll,db}=fixture();
 mutateEmployee(db,'EMP-31',{permissions:{manage_permissions:true}});
 const target=await enroll('EMP-20');
 const admin=await enroll('EMP-31');
 const reset=await request('admin/reset-password',{employeeId:'EMP-20'},admin.token);
 assert.equal(reset.status,200);
 const temporary=reset.body.temporaryPassword;
 assert.ok(temporary.length>=12);
 assert.equal(db.prepare('SELECT must_change FROM ops_auth WHERE employee_id=?').get('EMP-20').must_change,1);
 assert.equal((await request('bootstrap',null,target.token)).status,401); // old session revoked
 assert.equal((await request('login',{username:target.username,password:target.password})).status,401);
 const relogin=await request('login',{username:target.username,password:temporary});
 assert.equal(relogin.status,200);assert.equal(relogin.body.mustChange,true);
 assert.equal((await request('admin/overview',null,relogin.body.token)).status,403); // must-change gate
 const audits=db.prepare('SELECT payload FROM audit_logs').all().map(r=>r.payload).join('\n');
 assert.ok(!audits.includes(temporary));
 assert.ok(audits.includes('password_reset'));
 // Self-reset: current session survives but is must-change gated until changed.
 const selfReset=await request('admin/reset-password',{employeeId:'EMP-31'},admin.token);
 assert.equal(selfReset.status,200);
 const gated=await request('bootstrap',null,admin.token);
 assert.equal(gated.status,403);assert.equal(gated.body.mustChange,true);
 assert.equal((await request('credentials',{action:'self',currentPassword:selfReset.body.temporaryPassword,newPassword:'NewPass123'},admin.token)).status,200);
 assert.equal((await request('bootstrap',null,admin.token)).status,200);
});
test('manager-set temporary password is accepted, never echoed or audited',async()=>{
 const {request,enroll,db}=fixture();
 mutateEmployee(db,'EMP-31',{permissions:{manage_permissions:true}});
 const target=await enroll('EMP-20');
 const admin=await enroll('EMP-31');
 assert.equal((await request('admin/reset-password',{employeeId:'EMP-20',customPassword:'short'},admin.token)).status,400);
 assert.equal((await request('admin/reset-password',{employeeId:'EMP-20',customPassword:target.username},admin.token)).status,400);
 const reset=await request('admin/reset-password',{employeeId:'EMP-20',customPassword:'TempPass99'},admin.token);
 assert.equal(reset.status,200);
 assert.equal(reset.body.customTemporary,true);
 assert.equal(reset.body.temporaryPassword,undefined);
 assert.equal(db.prepare('SELECT must_change FROM ops_auth WHERE employee_id=?').get('EMP-20').must_change,1);
 assert.equal((await request('bootstrap',null,target.token)).status,401);
 const relogin=await request('login',{username:target.username,password:'TempPass99'});
 assert.equal(relogin.status,200);assert.equal(relogin.body.mustChange,true);
 const audits=db.prepare('SELECT payload FROM audit_logs').all().map(r=>r.payload).join('\n');
 assert.ok(!audits.includes('TempPass99'));
});
test('forgot password: generic reply, manager-only visibility, rate limit, closes on reset',async()=>{
 const {request,enroll,db}=fixture();
 mutateEmployee(db,'EMP-31',{permissions:{manage_permissions:true}});
 const target=await enroll('EMP-20');
 const operator=await enroll('EMP-30');
 const admin=await enroll('EMP-31');
 // Existing and non-existing usernames get the identical generic reply.
 const known=await request('forgot-password',{username:target.username});
 const unknown=await request('forgot-password',{username:'no-such-user-xyz'});
 assert.equal(known.status,200);assert.equal(unknown.status,200);
 assert.deepEqual(known.body,unknown.body);
 assert.equal(known.body.ok,true);
 assert.ok(known.body.message.includes('المدير'));
 // Only the real account recorded a request, once, refreshed on repeat.
 await request('forgot-password',{username:target.username});
 const open=db.prepare("SELECT * FROM ops_reset_requests WHERE status='open'").all();
 assert.equal(open.length,1);
 assert.equal(open[0].employee_id,'EMP-20');assert.equal(open[0].hits,2);
 // Manager sees it in the overview; an operator does not.
 const adminView=await request('admin/overview',null,admin.token);
 assert.equal(adminView.body.resetRequests.length,1);
 assert.equal(adminView.body.resetRequests[0].employeeId,'EMP-20');
 const operatorView=await request('admin/overview',null,operator.token);
 assert.deepEqual(operatorView.body.resetRequests,[]);
 // No password changed by asking.
 assert.equal((await request('login',{username:target.username,password:target.password})).status,200);
 // Rate limit per username: 3 per window, then 429 with the generic text.
 assert.equal((await request('forgot-password',{username:target.username})).status,200);
 const limited=await request('forgot-password',{username:target.username});
 assert.equal(limited.status,429);
 assert.ok(limited.body.message.includes('المدير'));
 // Manager reset closes the request.
 const reset=await request('admin/reset-password',{employeeId:'EMP-20'},admin.token);
 assert.equal(reset.status,200);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM ops_reset_requests WHERE status='open'").get().n,0);
 const closed=db.prepare("SELECT * FROM ops_reset_requests WHERE status='closed'").get();
 assert.equal(closed.closed_by,'EMP-31');assert.ok(closed.closed_at>0);
 assert.deepEqual((await request('admin/overview',null,admin.token)).body.resetRequests,[]);
});
test('email reset: manager links email, token mail via fake provider, single use',async()=>{
 const {request,enroll,db,DB}=fixture();
 const {forgotPassword,resetWithToken,setEmployeeEmail}=await import('../cloudflare-worker/access.js');
 mutateEmployee(db,'EMP-31',{permissions:{manage_permissions:true}});
 const target=await enroll('EMP-20');
 const staff=await enroll('EMP-18');
 const admin=await enroll('EMP-31');
 // Only managers may set an email; invalid formats are refused.
 assert.equal((await request('admin/set-email',{employeeId:'EMP-20',email:'a@b.co'},staff.token)).status,403);
 assert.equal((await request('admin/set-email',{employeeId:'EMP-20',email:'not-an-email'},admin.token)).status,400);
 const linked=await request('admin/set-email',{employeeId:'EMP-20',email:'Staff@Example.com'},admin.token);
 assert.equal(linked.status,200);assert.equal(linked.body.email,'staff@example.com');
 // Emails are visible to managers in the overview, never to operators.
 assert.equal((await request('admin/overview',null,admin.token)).body.emails['EMP-20'],'staff@example.com');
 const operator=await enroll('EMP-30');
 assert.deepEqual((await request('admin/overview',null,operator.token)).body.emails,{});
 // Audit keeps only the masked address.
 const audits=db.prepare('SELECT payload FROM audit_logs').all().map(r=>r.payload).join('\n');
 assert.ok(!audits.includes('staff@example.com'));assert.ok(audits.includes('s***@example.com'));
 // Forgot with a fake Resend: mail sent, no manager request recorded.
 const sent=[];
 const env={RESEND_API_KEY:'test-key',RESET_FROM_EMAIL:'Manafeth <reset@example.com>',
  fetchFn:async(url,opts)=>{sent.push({url,opts});return {ok:true,status:200};}};
 const reply=(body,status=200)=>({status,body});
 const req=new Request('https://test.invalid/api/forgot-password',{method:'POST',
  headers:{'CF-Connecting-IP':'203.0.113.9'}});
 const forgot=await forgotPassword(DB,req,{username:target.username},reply,env);
 assert.equal(forgot.status,200);
 assert.equal(sent.length,1);
 assert.equal(sent[0].url,'https://api.resend.com/emails');
 const mail=JSON.parse(sent[0].opts.body);
 assert.deepEqual(mail.to,['staff@example.com']);
 const token=/#reset=([A-Za-z0-9_-]{43})/.exec(mail.text)[1];
 assert.equal(db.prepare("SELECT COUNT(*) n FROM ops_reset_requests WHERE status='open'").get().n,0);
 // Token works once; password changes, sessions revoked, reuse refused.
 const reset=await request('reset-password-token',{token,newPassword:'EmailedPass99'});
 assert.equal(reset.status,200);
 assert.equal((await request('bootstrap',null,target.token)).status,401);
 assert.equal((await request('login',{username:target.username,password:'EmailedPass99'})).status,200);
 assert.equal((await request('reset-password-token',{token,newPassword:'AnotherPass99'})).status,400);
 assert.equal((await request('reset-password-token',{token:'A'.repeat(43),newPassword:'AnotherPass99'})).status,400);
});

test('phones: manager-only set/import, overview visibility, masked audit',async()=>{
 const {request,enroll,db}=fixture();
 mutateEmployee(db,'EMP-31',{permissions:{manage_permissions:true}});
 const admin=await enroll('EMP-31');
 const staff=await enroll('EMP-18');
 await enroll('EMP-20');
 assert.equal((await request('admin/set-phone',{employeeId:'EMP-20',phone:'0512345678'},staff.token)).status,403);
 assert.equal((await request('admin/set-phone',{employeeId:'EMP-20',phone:'123'},admin.token)).status,400);
 const set=await request('admin/set-phone',{employeeId:'EMP-20',phone:'0512345678'},admin.token);
 assert.equal(set.status,200);assert.equal(set.body.phone,'966512345678');
 const imported=await request('admin/import-phones',
   {rows:[{key:'test-emp-18',phone:'0598765432'},{key:'EMP-20',phone:'+966551234567'}]},admin.token);
 assert.equal(imported.status,200);assert.equal(imported.body.imported,2);
 assert.equal((await request('admin/import-phones',
   {rows:[{key:'nope',phone:'0512345678'}]},admin.token)).status,400);
 const adminView=await request('admin/overview',null,admin.token);
 assert.equal(adminView.body.phones['EMP-20'],'966551234567');
 assert.equal(adminView.body.phones['EMP-18'],'966598765432');
 const operator=await enroll('EMP-30');
 assert.deepEqual((await request('admin/overview',null,operator.token)).body.phones,{});
 const audits=db.prepare('SELECT payload FROM audit_logs').all().map(r=>r.payload).join('\n');
 assert.ok(!audits.includes('966512345678')&&!audits.includes('966551234567'));
 assert.ok(audits.includes('****4567'));
 // Clearing works and passwords are untouched.
 assert.equal((await request('admin/set-phone',{employeeId:'EMP-20',phone:''},admin.token)).body.phone,null);
});

test('idle sessions: everyone slides with activity and expires after 2h idle',async()=>{
 const {request,enroll,db}=fixture();
 const saad=await enroll('EMP-31');
 const other=await enroll('EMP-20');
 // Login expiry is now+2h for everyone, created_at is the login time
 // (login alerts watch it; activity must not move it).
 for(const id of ['EMP-31','EMP-20']){
  const row=db.prepare('SELECT expires,created_at,last_seen_at FROM ops_sessions WHERE employee_id=?').get(id);
  assert.ok(Math.abs(row.expires-row.created_at-2*3600000)<5000,id);
  assert.equal(row.last_seen_at,row.created_at);
 }
 // Background GET polling does not slide the deadline.
 const before=db.prepare("SELECT expires,last_seen_at FROM ops_sessions WHERE employee_id='EMP-20'").get();
 db.prepare("UPDATE ops_sessions SET last_seen_at=?,expires=? WHERE employee_id='EMP-20'")
  .run(Date.now()-3600000,Date.now()+3600000);
 assert.equal((await request('bootstrap',null,other.token)).status,200);
 let row=db.prepare("SELECT expires,last_seen_at FROM ops_sessions WHERE employee_id='EMP-20'").get();
 assert.ok(row.expires<Date.now()+3600000+5000);
 // Explicit activity ping slides it to now+2h, created_at unchanged.
 const ping=await request('session/activity',{},other.token);
 assert.equal(ping.status,200);
 assert.ok(Math.abs(ping.body.sessionExpiresAt-(Date.now()+2*3600000))<5000);
 row=db.prepare("SELECT expires,created_at,last_seen_at FROM ops_sessions WHERE employee_id='EMP-20'").get();
 assert.ok(Math.abs(row.expires-(Date.now()+2*3600000))<5000);
 assert.ok(row.created_at<before.last_seen_at+5000);
 // 2h idle expires everyone, including EMP-31 (no more exception).
 for(const [id,token] of [['EMP-20',other.token],['EMP-31',saad.token]]){
  db.prepare('UPDATE ops_sessions SET last_seen_at=?,expires=? WHERE employee_id=?')
   .run(Date.now()-2*3600000-1000,Date.now()-1000,id);
  assert.equal((await request('bootstrap',null,token)).status,401,id);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM ops_sessions WHERE employee_id=?').get(id).n,0);
 }
 // Manual logout revokes immediately.
 const again=await request('login',{username:other.username,password:other.password});
 assert.equal(again.status,200);
 assert.equal((await request('logout',{},again.body.token)).status,200);
 assert.equal((await request('bootstrap',null,again.body.token)).status,401);
 // Legacy pre-update session (no timestamps) gets one grace window.
 const legacy=await enroll('EMP-18');
 db.prepare("UPDATE ops_sessions SET created_at=NULL,last_seen_at=NULL,expires=? WHERE employee_id='EMP-18'")
  .run(Date.now()+3600000);
 assert.equal((await request('bootstrap',null,legacy.token)).status,200);
 row=db.prepare("SELECT expires,created_at,last_seen_at FROM ops_sessions WHERE employee_id='EMP-18'").get();
 assert.ok(row.created_at&&row.last_seen_at);
 assert.ok(Math.abs(row.expires-(Date.now()+2*3600000))<5000);
});

test('camp student links: department heads write, staff read, others denied',async()=>{
 const {request,enroll,db}=fixture();
 db.prepare("INSERT INTO ops_directory(id,name) VALUES('ST-1','طالب تجريبي')").run();
 const head=await enroll('EMP-30'); // Fahad Zamel, department head
 const staff=await enroll('EMP-20');
 assert.equal((await request('camp/student-links')).status,401);
 assert.equal((await request('camp/student-links',{activityKey:'28:0',activityTitle:'إيتكيت المجالس',studentName:'طالب تجريبي'},staff.token)).status,403);
 const added=await request('camp/student-links',{activityKey:'28:0',activityTitle:'إيتكيت المجالس',studentName:'طالب تجريبي',studentId:'ST-1'},head.token);
 assert.equal(added.status,200); assert.equal(added.body.link.addedBy,'EMP-30');
 assert.equal((await request('camp/student-links',{activityKey:'28:0',activityTitle:'إيتكيت المجالس',studentName:'طالب تجريبي'},head.token)).status,409);
 const read=await request('camp/student-links',null,staff.token);
 assert.equal(read.status,200); assert.equal(read.body.links.length,1);
 assert.equal(read.body.canManage,false);
 const search=await request('camp/students?q='+encodeURIComponent('طالب'),null,head.token);
 assert.equal(search.body.students[0].id,'ST-1');
 assert.equal((await request('camp/students?q=x',null,staff.token)).status,403);
 assert.equal((await request('camp/student-links/delete',{id:added.body.link.id},staff.token)).status,403);
 assert.equal((await request('camp/student-links/delete',{id:added.body.link.id},head.token)).status,200);
 assert.equal((await request('camp/student-links',null,head.token)).body.links.length,0);
 const audits=db.prepare("SELECT payload FROM audit_logs WHERE payload LIKE '%camp_student_link%'").all();
 assert.equal(audits.length,2);
});

test('camp improvements: views, attendance, notes, covers, overrides scoped',async()=>{
 const {request,enroll}=fixture();
 const head=await enroll('EMP-31'); // Saad, department head
 const staff=await enroll('EMP-20');
 assert.equal((await request('camp/view',{},staff.token)).status,200);
 assert.equal((await request('camp/bootstrap',null,staff.token)).body.views.length,0);
 const boot=await request('camp/bootstrap',null,head.token);
 assert.equal(boot.status,200); assert.equal(boot.body.views.length,1);
 assert.equal(boot.body.views[0].employeeId,'EMP-20');
 const added=await request('camp/student-links',
  {activityKey:'5:4',activityTitle:'استقبال',studentName:'طالب حاضر'},head.token);
 assert.equal((await request('camp/attendance',{id:added.body.link.id,present:true},staff.token)).status,403);
 const att=await request('camp/attendance',{id:added.body.link.id,present:true},head.token);
 assert.equal(att.body.present,true);
 assert.equal((await request('camp/notes',{body:'ملاحظة'},staff.token)).status,403);
 const note=await request('camp/notes',{body:'ازدحام عند البوابة',stage:'الابتدائي'},head.token);
 assert.equal(note.status,200);
 const cover=await request('camp/covers',
  {absentId:'EMP-20',coverId:'EMP-18',period:'الاستقبال'},head.token);
 assert.equal(cover.status,200);
 assert.equal((await request('camp/overrides',{overrides:{general:{'2:0':'x'}}},staff.token)).status,403);
 const ov=await request('camp/overrides',{overrides:{general:{'2:0':'مسؤول الفعالية: معدّل'}}},head.token);
 assert.equal(ov.status,200);
 const boot2=await request('camp/bootstrap',null,staff.token);
 assert.equal(boot2.body.overrides.general['2:0'],'مسؤول الفعالية: معدّل');
 assert.equal(boot2.body.links[0].present,true);
 assert.equal(boot2.body.notes.length,0); // notes are managers-only
 assert.equal(boot2.body.covers.length,1);
});

test('camp round 2: checklist, survey, snapshots, export scoped',async()=>{
 const {request,enroll}=fixture();
 const head=await enroll('EMP-30'); // Fahad, department head
 const staff=await enroll('EMP-20');
 const boot=await request('camp/bootstrap',null,head.token);
 assert.equal(boot.status,200);
 assert.ok(boot.body.checklist.length>=8); // seeded
 const item=boot.body.checklist[0];
 assert.equal((await request('camp/checklist/toggle',{id:item.id,done:true},staff.token)).status,403);
 const tog=await request('camp/checklist/toggle',{id:item.id,done:true},head.token);
 assert.equal(tog.body.done,true);
 assert.equal((await request('camp/survey',{kind:'staff',rating:9},staff.token)).status,400);
 assert.equal((await request('camp/survey',{kind:'staff',rating:5,liked:'التنظيم'},staff.token)).status,200);
 const pub=await request('camp/survey-public',{name:'طالب',rating:4});
 assert.equal(pub.status,200);
 const boot2=await request('camp/bootstrap',null,head.token);
 assert.equal(boot2.body.survey.length,2);
 assert.equal((await request('camp/bootstrap',null,staff.token)).body.survey.length,0);
 assert.equal((await request('camp/snapshots',{kind:'archive',title:'أرشيف',payload:{a:1}},staff.token)).status,403);
 const snap=await request('camp/snapshots',{kind:'template',title:'قالب',payload:{overrides:{}}},head.token);
 assert.equal(snap.status,200);
 const got=await request('camp/snapshots/get',{id:snap.body.snapshot.id},head.token);
 assert.equal(got.body.snapshot.title,'قالب');
 assert.equal((await request('camp/export',null,staff.token)).status,403);
 const exp=await request('camp/export',null,head.token);
 assert.equal(exp.status,200);
 assert.ok(exp.body.export.tables.camp_survey.length>=2);
 assert.equal((await request('camp/sheet-preview',{},staff.token)).status,403);
});

test('submitted evaluation cannot be changed by its author; identical resync ok, head may correct own',async()=>{
 const {request,enroll}=fixture();
 const emp=await enroll('EMP-20');
 const item={id:'EV-T1',dedupKey:'EV-T1',targetKind:'supervision',
  evaluationDate:'2026-12-24',evaluatorEmployeeId:'EMP-20',score:3};
 assert.equal((await request('evaluations/batch',{items:[item]},emp.token)).status,200);
 assert.equal((await request('evaluations/batch',{items:[item]},emp.token)).status,200);
 const changed=await request('evaluations/batch',
  {items:[{...item,score:5}]},emp.token);
 assert.equal(changed.status,409);
 assert.match(changed.body.error,/لا يمكن تعديله/);
 const head=await enroll('EMP-30');
 const own={...item,id:'EV-T2',dedupKey:'EV-T2',evaluatorEmployeeId:'EMP-30'};
 assert.equal((await request('evaluations/batch',{items:[own]},head.token)).status,200);
 assert.equal((await request('evaluations/batch',
  {items:[{...own,score:4}]},head.token)).status,200);
});
