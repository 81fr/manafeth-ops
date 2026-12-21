// The plan is a permutation of the 27 original timetables, indexed by recipient.
// Always apply it to the immutable source schedule, never to a previous projection.
export const TERM = 'v8_taqwiyah_2026_12_20';
export const STAFF = Object.freeze(['EMP-11','EMP-13','EMP-18','EMP-10','EMP-08','EMP-27','EMP-12','EMP-09','EMP-28','EMP-19','EMP-04','EMP-07','EMP-21','EMP-15','EMP-14','EMP-23','EMP-06','EMP-22','EMP-25','EMP-03','EMP-05','EMP-20','EMP-02','EMP-01','EMP-24','EMP-32','EMP-34']);
export const OPERATORS = Object.freeze(['EMP-31','EMP-30','EMP-38','EMP-37']);
export function active(person) {
  return !!person && !person.isExcluded && person.isActive !== false &&
    (!person.accountStatus || person.accountStatus === 'نشط');
}
export function canSwap(person) {
  return active(person) && OPERATORS.includes(person.employeeId || person.id);
}
export function initialPlan() {
  const order = [...STAFF];
  const a = STAFF.indexOf('EMP-18'), b = STAFF.indexOf('EMP-20');
  [order[a],order[b]] = [order[b],order[a]];
  return {term:TERM,revision:0,order};
}
export function valid(plan) {
  return plan?.term === TERM && Number.isSafeInteger(plan.revision) && plan.revision >= 0 &&
    Array.isArray(plan.order) && plan.order.length === STAFF.length &&
    new Set(plan.order).size === STAFF.length && STAFF.every(id => plan.order.includes(id));
}
export function exchange(plan, a, b, actor, employees) {
  if (!canSwap(actor)) throw new Error('لا تملك صلاحية تبديل الجداول الدراسية.');
  if (!valid(plan)) throw new Error('تغيّر الجدول. حدّث الصفحة ثم أعد المحاولة.');
  if (a === b || ![a,b].every(id => STAFF.includes(id) && active(employees.find(p => p.id === id))))
    throw new Error('اختر معلّمين مختلفين من المعلّمين النشطين.');
  const order = [...plan.order], x = STAFF.indexOf(a), y = STAFF.indexOf(b);
  [order[x],order[y]] = [order[y],order[x]];
  return {term:TERM,revision:plan.revision+1,order};
}
const normalize = s => String(s||'').replace(/[أإآ]/g,'ا').replace(/[\u064b-\u065f\u0640]/g,'').replace(/\s+/g,' ').trim();
function shortName(name) {
  const parts = name.trim().split(/\s+/);
  return parts.length > 3 ? [parts[0],parts[1],parts.at(-1)].join(' ') : name;
}
function mapWeeks(weeks, fn) {
  return Object.fromEntries(Object.entries(weeks).map(([w, rows])=>[w,rows.map((v,i)=>fn(v,i,rows))]));
}
export function project(seed, original, input, overrides={}) {
  const plan = valid(input) ? input : initialPlan();
  const table = seed?.taqwiyahSchedule;
  const untouched={weeklyCommitments:original,taqwiyahSchedule:table,teacherClassLinkOverrides:overrides,timetablePlan:null};
  if (table?.version!==TERM || !Array.isArray(original)) return untouched;
  const base = new Map(seed.weeklyCommitments.map(row=>[row.id,row]));
  const profiles = new Map(table.teacherSummaries.map(t=>[t.employeeId,t]));
  if (!STAFF.every(id=>profiles.has(id))) return untouched;
  const to = new Map(plan.order.map((owner,i)=>[owner, STAFF[i]]));
  const from = new Map(STAFF.map((owner,i)=>[owner,plan.order[i]]));
  const aliases = new Map(), conflict = new Set();
  for(const [id,t] of profiles) {
    const dest=profiles.get(to.get(id));
    for(const [label,replacement] of [[t.name,dest.name],[t.canonicalName,dest.canonicalName],[shortName(t.name),shortName(dest.name)]]) {
      const key=normalize(label);
      if(!key) continue;
      if(aliases.has(key) && aliases.get(key).id!==id) conflict.add(key);
      else if(!aliases.has(key)) aliases.set(key,{id,replacement});
    }
  }
  function replaceName(label) {
    const key=normalize(label), entry=aliases.get(key);
    if (!entry || conflict.has(key) || to.get(entry.id)===entry.id) return label;
    return entry.replacement;
  }
  // Exact cell lines only. Never rewrite partial names, lesson names or notes.
  function replaceRow(row) {
    return {...row,slots: row.slots.map(v=>typeof v==='string'?v.split('\n').map(replaceName).join('\n'):v)};
  }
  const weeklyCommitments=original.map(row=>{
    const src=base.get(row?.id);
    if(!src || src.exactDate!==row.exactDate || src.scheduleWeek!==row.scheduleWeek) return row;
    const id=to.get(src.employeeId);
    if (!id || id===src.employeeId) return row;
    const out={...row};
    for (const key of ['employeeId','leadEmployeeId']) if (row[key]===src.employeeId) out[key]=id;
    if(row.employeeName) out.employeeName=replaceName(row.employeeName);
    if(row.leadEmployeeName) out.leadEmployeeName=replaceName(row.leadEmployeeName);
    if(Array.isArray(row.participatingEmployeeIds)) out.participatingEmployeeIds=row.participatingEmployeeIds.map(x=>to.get(x)||x);
    return out;
  });
  const taqwiyahSchedule={...table,
    teacherSummaries:table.teacherSummaries.map(t=>{
      const src=profiles.get(from.get(t.employeeId));
      return {...src,employeeId:t.employeeId,seq:t.seq,name:t.name,canonicalName:t.canonicalName};
    }),
    teacherMatrices:mapWeeks(table.teacherMatrices,(row,i,rows)=>{
      const id=profilesByName(row.key);
      const src=profiles.get(from.get(id));
      const donor=rows.find(v=>v.key===src?.name);
      return donor ? {...donor,key:row.key} : row;
    }),
    scopeMatrices:mapWeeks(table.scopeMatrices,replaceRow),
    venueMatrices:mapWeeks(table.venueMatrices,replaceRow),
    scopeAssignments:table.scopeAssignments.map(a=>({...a,
      ownerName:replaceName(a.ownerName),ownerEmployeeId:to.get(a.ownerEmployeeId)||a.ownerEmployeeId,
      subjects:Object.fromEntries(Object.entries(a.subjects).map(([k,v])=>{
        const item={...v};
        for(const p of ['teacher','supervisor']) if(v[p]) item[p]=replaceName(v[p]);
        return [k,item];
      }))
    })),
    hafezAgreement:{...table.hafezAgreement,teacher:replaceName(table.hafezAgreement.teacher),
      employeeId:to.get(table.hafezAgreement.employeeId)||table.hafezAgreement.employeeId}
  };
  function profilesByName(name) { return table.teacherSummaries.find(x=>x.name===name)?.employeeId; }
  // The original override keys stay attached to the source assignment for future edits.
  const links=Object.fromEntries(Object.entries(overrides||{}).map(([id,v])=>[to.get(id)||id,v]));
  return {weeklyCommitments,taqwiyahSchedule,teacherClassLinkOverrides:links,timetablePlan:plan};
}
export function sourceTeacher(plan,id) {
  return valid(plan) && STAFF.includes(id) ? plan.order[STAFF.indexOf(id)] : id;
}
