import {test} from 'node:test';
import assert from 'node:assert/strict';
import {normalizePhone,waMeLink,parsePhoneRows,scheduleWhatsappText,PLATFORM_URL}
  from '../src/timetable/opsPlusLogic.js';

const employees=[
 {id:'EMP-03',name:'راكان محيا',username:'emp03',accountStatus:'نشط'},
 {id:'EMP-38',name:'فيصل كساب',username:'faisal',accountStatus:'نشط'},
];

test('normalizePhone accepts Saudi forms and rejects others',()=>{
 assert.equal(normalizePhone('0512345678'),'966512345678');
 assert.equal(normalizePhone('+966 51 234 5678'),'966512345678');
 assert.equal(normalizePhone('512345678'),'966512345678');
 assert.equal(normalizePhone('00966512345678'),'966512345678');
 assert.equal(normalizePhone('0112345678'),null);
 assert.equal(normalizePhone('05123'),null);
 assert.equal(waMeLink('0512345678','أهلا'),
   'https://wa.me/966512345678?text='+encodeURIComponent('أهلا'));
 assert.equal(waMeLink('123','x'),null);
});

test('parsePhoneRows matches username or EMP id with preview counts',()=>{
 const {rows,invalid}=parsePhoneRows(
  'username,phone\nemp03, 0512345678\nEMP-38\t0598765432\nunknown,0511111111\nemp03, bad',
  employees);
 assert.equal(rows.length,2);
 assert.equal(rows[0].phone,'966512345678');
 assert.equal(rows[1].employeeId,'EMP-38');
 assert.equal(invalid,2);
});

test('schedule text lists teaching days/periods deduped with platform link',()=>{
 const state={weeklyCommitments:[
  {id:'a',exactDate:'2026-12-20',day:'الأحد',periodId:'P1',periodName:'الفترة الأولى',
   title:'رياضيات',leadEmployeeId:'EMP-03',scopeNames:['سادس أ'],venueName:'قاعة 1'},
  {id:'b',exactDate:'2026-12-27',day:'الأحد',periodId:'P1',periodName:'الفترة الأولى',
   title:'رياضيات',leadEmployeeId:'EMP-03',scopeNames:['سادس أ'],venueName:'قاعة 1'},
  {id:'c',exactDate:'2026-12-21',day:'الاثنين',periodId:'P2',periodName:'الفترة الثانية',
   title:'احتياط',isReserve:true,leadEmployeeId:'EMP-03'},
 ],supervisionDuties:[]};
 const text=scheduleWhatsappText(state,employees[0]);
 assert.ok(text.includes('*الأحد*'));
 assert.equal(text.split('رياضيات').length-1,1);
 assert.ok(text.includes('الفترة الثانية: احتياط'));
 assert.ok(text.includes(PLATFORM_URL));
});

test('schedule text falls back to supervision duties for non-teachers',()=>{
 const state={weeklyCommitments:[],supervisionDuties:[
  {employeeId:'EMP-03',className:'9',floor:'الدور الأرضي',reception:'الصالة',
   maghrib:'المصلى',isha:'المصلى',dismissal:'حافلة 5',
   receptionLeader:'فيصل كساب',duringPeriodsLeader:'فيصل كساب'},
  {employeeId:'EMP-99',className:'10',receptionLeader:'فيصل كساب'},
 ]};
 const teacher=scheduleWhatsappText(state,employees[0]);
 assert.ok(teacher.includes('إشراف صف 9'));
 const leader=scheduleWhatsappText(state,employees[1]);
 assert.ok(leader.includes('قائد استقبال/حضور الحافلات'));
 assert.ok(leader.includes('لـ2 صفًا'));
});
