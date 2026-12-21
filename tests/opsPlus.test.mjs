import {test} from 'node:test';
import assert from 'node:assert/strict';
import {planCover,coverMessage,whatsappText,whatsappLink,weeklyReport,reportCsv} from '../src/timetable/opsPlusLogic.js';

const DATE='2026-12-21'; // Monday
const emp=(id,name,extra={})=>({id,name,accountStatus:'نشط',...extra});
const lesson=(id,periodId,leadEmployeeId,extra={})=>({
 id,exactDate:DATE,periodId,periodName:{P1:'الفترة الأولى',P2:'الفترة الثانية',P3:'الفترة الثالثة'}[periodId],
 title:'حصة '+id,departmentId:'dept_elmi',leadEmployeeId,employeeId:leadEmployeeId,
 scopeNames:['سادس أ'],venueName:'قاعة 1',isReserve:false,...extra});

function fixture(){
 return {
  employees:[
   emp('EMP-01','أحمد الغائب'),emp('EMP-02','بدر البديل'),emp('EMP-03','خالد الحر'),
   emp('EMP-04','سالم المشغول'),emp('EMP-05','ناصر الاحتياط'),emp('EMP-06','فهد الغائب الثاني'),
  ],
  departments:[{id:'dept_elmi',name:'قسم الدعم العلمي'},{id:'dept_tarbawi',name:'قسم البناء التربوي'}],
  weeklyCommitments:[
   lesson('C1','P1','EMP-01',{title:'رياضيات'}),
   lesson('C2','P2','EMP-01',{title:'علوم'}),
   lesson('C3','P3','EMP-01',{title:'لغة عربية'}),
   lesson('C4','P1','EMP-04'),                 // busy in P1
   lesson('C5','P1','EMP-05',{isReserve:true,title:'احتياط'}),
   lesson('C6','P2','EMP-06',{title:'اجتماعيات',departmentId:'dept_tarbawi'}),
  ],
  commitmentOverrides:{},
 };
}

test('planCover covers absent lessons without period conflicts and distributes fairly',()=>{
 const state=fixture();
 const {assignments,uncovered}=planCover(state,DATE,['EMP-01']);
 assert.equal(uncovered.length,0);
 assert.equal(assignments.length,3);
 // Busy teacher never substitutes in P1; absent never substitutes.
 assert.ok(assignments.every(a=>a.substituteId!=='EMP-01'));
 assert.notEqual(assignments.find(a=>a.periodId==='P1').substituteId,'EMP-04');
 // Fairness: three lessons spread over at least two substitutes, none takes all.
 const counts={};
 for(const a of assignments)counts[a.substituteId]=(counts[a.substituteId]||0)+1;
 assert.ok(Object.keys(counts).length>=2);
 assert.ok(Math.max(...Object.values(counts))<=2);
 // Same substitute never twice in one period.
 const seen=new Set(assignments.map(a=>a.substituteId+'/'+a.periodId));
 assert.equal(seen.size,assignments.length);
 assert.equal(assignments[0].absentName,'أحمد الغائب');
 assert.equal(assignments[0].scope,'سادس أ');
 assert.equal(assignments[0].venue,'قاعة 1');
});

test('planCover respects existing covers and excludes absentees and busy covers',()=>{
 const state=fixture();
 state.commitmentOverrides={
  [`C1__${DATE}`]:{action:'تغطية غياب اليوم',newLeadEmployeeId:'EMP-02',cancelledForDate:false,suspendedForDate:false},
 };
 const {assignments}=planCover(state,DATE,['EMP-01','EMP-06']);
 // C1 already covered: not reassigned.
 assert.ok(!assignments.some(a=>a.commitmentId==='C1'));
 // EMP-02 is busy covering in P1 and both absentees are excluded everywhere.
 assert.ok(assignments.every(a=>!['EMP-01','EMP-06'].includes(a.substituteId)));
 // C6 (P2, second absentee) still gets a substitute who is free in P2.
 const c6=assignments.find(a=>a.commitmentId==='C6');
 assert.ok(c6?.substituteId);
});

test('planCover reports uncovered lessons when nobody is free',()=>{
 const state=fixture();
 state.employees=state.employees.filter(e=>['EMP-01','EMP-04'].includes(e.id));
 const {assignments,uncovered}=planCover(state,DATE,['EMP-01']);
 // EMP-04 is busy in P1 but free in P2/P3.
 assert.deepEqual(uncovered.map(u=>u.commitmentId),['C1']);
 assert.equal(uncovered[0].substituteId,null);
 assert.equal(assignments.length,2);
});

test('coverMessage follows the team template with Arabic weekday',()=>{
 const state=fixture();
 const {assignments,uncovered}=planCover(state,DATE,['EMP-01']);
 const message=coverMessage(DATE,assignments,uncovered,state.employees);
 assert.ok(message.startsWith('*فريق النادي الكرام* 🌹\n\nودونكم جدول بديل المعلمين ليوم الاثنين 21 ديسمبر 2026م:'));
 assert.ok(message.includes('1- الأستاذ الغائب: أحمد الغائب'));
 assert.ok(message.includes('• الفترة الأولى: رياضيات – سادس أ / قاعة 1 – الأستاذ البديل:'));
 assert.ok(message.trimEnd().endsWith('شاكرين لكم حسن تعاونكم 🌹'));
});

test('whatsapp helpers: text is ready and link needs a valid number',()=>{
 const assignment={absentId:'EMP-01',absentName:'أحمد الغائب',substituteId:'EMP-02',substituteName:'بدر البديل',
  periodId:'P1',periodName:'الفترة الأولى',title:'رياضيات',scope:'سادس أ',venue:'قاعة 1'};
 const text=whatsappText(assignment,DATE);
 assert.ok(text.includes('بدر البديل')&&text.includes('رياضيات')&&text.includes('الاثنين'));
 assert.equal(whatsappLink({id:'EMP-02',name:'بدر'},text),null);
 assert.equal(whatsappLink({phone:'123'},text),null);
 assert.equal(whatsappLink(null,text),null);
 const link=whatsappLink({mobile:'0551234567'},text);
 assert.ok(link.startsWith('https://wa.me/966551234567?text='));
 assert.equal(decodeURIComponent(link.split('?text=')[1]),text);
 assert.ok(whatsappLink({phone:'+966 55 123 4567'}).startsWith('https://wa.me/966551234567'));
});

test('weeklyReport counts lessons, covers and evaluations per department, with CSV',()=>{
 const state=fixture();
 state.weeklyCommitments.push(lesson('C7','P1','EMP-02',{exactDate:'2026-12-28'})); // outside range
 state.commitmentOverrides={
  [`C1__${DATE}`]:{action:'تغطية غياب اليوم',newLeadEmployeeId:'EMP-02',cancelledForDate:false,suspendedForDate:false},
  [`C6__${DATE}`]:{action:'تغطية غياب اليوم',newLeadEmployeeId:'EMP-03',cancelledForDate:false,suspendedForDate:false},
  [`C2__2026-12-28`]:{action:'تغطية غياب اليوم',newLeadEmployeeId:'EMP-03',cancelledForDate:false,suspendedForDate:false},
 };
 state.fieldVisits=[{id:'FV1',date:DATE,departmentId:'dept_elmi',average:4}];
 state.localEvaluations=[
  {id:'FV1',evaluationDate:DATE,departmentId:'dept_elmi',percent:80}, // mirror of FV1: counted once
  {id:'EV2',evaluationDate:'2026-12-22',departmentId:'dept_tarbawi',totalScore:9,maxScore:10},
  {id:'EV3',evaluationDate:'2026-12-29',departmentId:'dept_elmi',percent:50}, // outside range
 ];
 const rows=weeklyReport(state,{from:'2026-12-21',to:'2026-12-25'});
 const elmi=rows.find(r=>r.departmentId==='dept_elmi');
 const tarbawi=rows.find(r=>r.departmentId==='dept_tarbawi');
 assert.equal(elmi.lessons,4); // C1,C2,C3,C4 (C5 reserve, C7 out of range)
 assert.equal(elmi.reserveLessons,1);
 assert.equal(elmi.coveredAbsences,1);
 assert.equal(elmi.evaluations,1);
 assert.equal(elmi.avgEvaluationPercent,80);
 assert.equal(tarbawi.lessons,1);
 assert.equal(tarbawi.coveredAbsences,1);
 assert.equal(tarbawi.evaluations,1);
 assert.equal(tarbawi.avgEvaluationPercent,90);
 const csv=reportCsv(rows);
 assert.ok(csv.startsWith('\uFEFFالقسم,الحصص,حصص الاحتياط,غياب مغطى,التقييمات,متوسط التقييم %'));
 assert.ok(csv.includes('قسم الدعم العلمي,4,1,1,1,80.0'));
 assert.throws(()=>weeklyReport(state,{from:'2026-12-25',to:'2026-12-21'}));
});
