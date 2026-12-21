import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {STAFF,OPERATORS,canSwap,valid,exchange,project,initialPlan,sourceTeacher} from '../src/timetable/roster.js';
const employees=STAFF.map(id=>({id,accountStatus:'نشط'}));
const actor={employeeId:'EMP-31',accountStatus:'نشط'};
test('independent of admin, employee and supervision permissions',()=>{
  const all=Array.from({length:41},(_,i)=>'EMP-'+String(i).padStart(2,'0'));
  assert.deepEqual(all.filter(id=>canSwap({id,isAdmin:true,permissions:{edit_supervision:true}})),['EMP-30','EMP-31','EMP-37','EMP-38']);
  for(const employeeId of OPERATORS) {
    assert.ok(canSwap({employeeId})); assert.ok(!canSwap({employeeId,isExcluded:true}));
    assert.ok(!canSwap({employeeId,accountStatus:'غير نشط'}));
  }
  assert.ok(!canSwap(null));
});
test('invalid, stale or ambiguous assignments fail validation',()=>{
  const plan=initialPlan();assert.ok(valid(plan));
  for (const broken of [null,{}, {...plan,revision:-1},{...plan,order:[]},{...plan,order:STAFF.map(()=>'EMP-01')}]) assert.ok(!valid(broken));
  for(const args of [['EMP-01','EMP-01',actor],['EMP-44','EMP-01',actor],['EMP-13','EMP-18',{employeeId:'EMP-20'}]])
    assert.throws(()=>exchange(plan,...args,employees));
  assert.throws(()=>exchange(plan,'EMP-01','EMP-02',actor,employees.filter(t=>t.id!=='EMP-01')));
});
test('every pair is reversible and preserves the 27 timetables',()=>{
  const start=initialPlan();
  assert.equal(sourceTeacher(start,'EMP-20'),'EMP-18');
  assert.equal(sourceTeacher(start,'EMP-18'),'EMP-20');
  for(const a of STAFF) for(const b of STAFF) if(a!==b){
    const changed=exchange(start,a,b,actor,employees);
    assert.equal(sourceTeacher(changed,a),sourceTeacher(start,b)); assert.equal(changed.revision,1);
    assert.deepEqual(exchange(changed,a,b,actor,employees).order,start.order);
  }
});
test('real release projection and reload', {skip:!process.env.SCHEDULE_FIXTURE}, ()=>{
 const seed=JSON.parse(fs.readFileSync(process.env.SCHEDULE_FIXTURE));
 const raw=seed.weeklyCommitments, plan=initialPlan(), base=seed.taqwiyahSchedule;
 const out=project(seed,raw,plan), table=out.taqwiyahSchedule;
 assert.equal(raw.length,810);assert.equal(out.weeklyCommitments.filter((r,i)=>r!==raw[i]).length,60);
 assert.equal(new Set(out.weeklyCommitments.map(r=>[r.employeeId,r.exactDate,r.periodId].join('/'))).size,810);
 for(const id of STAFF) {
   const src=sourceTeacher(plan,id), name=k=>base.teacherSummaries.find(t=>t.employeeId===k).name;
   for(const week of ['week1','week2']) {
     const read=(tt,e)=>tt.teacherMatrices[week].find(t=>t.key===name(e)).slots;
     assert.deepEqual(read(table,id),read(base,src));
   }
   assert.deepEqual(out.weeklyCommitments.filter(t=>t.employeeId===id),raw.filter(t=>t.employeeId===src).map(t=>({...t,employeeId:id,leadEmployeeId:id})));
 }
 assert.equal(table.teacherSummaries.find(t=>t.employeeId==='EMP-20').totalLoad,15);
 assert.equal(table.teacherSummaries.find(t=>t.employeeId==='EMP-18').totalLoad,13);
 for(const matrix of ['scopeMatrices','venueMatrices']) {
   for(const week of ['week1','week2']) {
     const all=table[matrix][week].flatMap(r=>r.slots);
     assert.equal(all.filter(s=>s.includes('مقبل')).length,9);
     assert.equal(all.filter(s=>s.includes('راكان مسير')).length,8);
   }
 }
 assert.deepEqual(project(seed,raw,plan),out);
 const reversed=exchange(plan,'EMP-18','EMP-20',actor,employees);
 assert.deepEqual(project(seed,raw,reversed).taqwiyahSchedule,base);
 assert.deepEqual(project(seed,raw,reversed).weeklyCommitments,raw);
});
