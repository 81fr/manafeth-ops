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
 db.prepare("INSERT INTO ops_state VALUES('ops_overlay_v1',?,'test','v1')").run(JSON.stringify({employees,weeklyCommitments:[{id:'unchanged'}],supervisionDuties:[{id:'duty'}]}));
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
test('signed-out requests and untrusted origins are denied',async()=>{
 const {request}=fixture();
 assert.equal((await request('health')).body.authVersion,2);
 for(const p of ['state','evaluations/delete','evaluations/restore','evaluations/batch','evaluations/purge-test','audit','notifications','timetable/swap','credentials'])assert.equal((await request(p,{})).status,401);
 assert.equal((await request('bootstrap')).status,401);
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
 const {request,enroll,db}=fixture();const {token,username,password}=await enroll('EMP-31');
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
