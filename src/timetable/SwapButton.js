import {canSwap, valid, active} from './roster.js?v=2026.12.23-14';

// Factory keeps the same React instance as the host (including the current Pages release).
export function createSwapButton(React, useOps, commit) {
  const h = React.createElement;
  return function SwapButton() {
    const {currentUser, state, saveTimetableSwap} = useOps();
    const [pair, setPair]=React.useState(['','']);
    const [confirming, confirm]=React.useState(false);
    const [working,busy]=React.useState(false);
    const [message,notify]=React.useState('');
    const dialog=React.useRef(null), saved=React.useRef(null), pending=React.useRef(false);
    const plan=state.timetablePlan;
    if (!canSwap(currentUser) || !valid(plan) || !state.taqwiyahSchedule) return null;
    const teachers=state.taqwiyahSchedule.teacherSummaries.filter(t=>
      active(state.employees.find(person=>person.id===t.employeeId))
    ).sort((a,b)=>a.name.localeCompare(b.name,'ar'));
    const people=pair.map(id=>teachers.find(t=>t.employeeId===id));
    const eligible=people.every(Boolean) && pair[0]!==pair[1];
    function show() {
      setPair(['','']); confirm(false); notify(''); saved.current=plan.revision;
      dialog.current.showModal();
    }
    function select(i) {
      return h('label',{className:'ts-label'},i?'المعلّم الثاني':'المعلّم الأول',
        h('select',{className:'form-input',value:pair[i],required:true,disabled:working,
          onChange:event=>{const ids=[...pair];ids[i]=event.target.value;setPair(ids);confirm(false);notify('');}},
          h('option',{value:''},'اختر المعلّم'),
          teachers.map(t=>h('option',{key:t.employeeId,value:t.employeeId,disabled:t.employeeId===pair[1-i]},t.name))));
    }
    async function save() {
      if(!eligible || working || pending.current) return;
      if(saved.current!==plan.revision) {notify('تغيّر الجدول أثناء المعاينة. أغلق النافذة وافتحها مرة ثانية.');return;}
      if(!confirming) {confirm(true);return;}
      pending.current=true;busy(true);notify('');
      try {
        const fn=saveTimetableSwap||commit;
        const result=await fn(pair[0],pair[1],saved.current);
        if(!result?.ok) throw new Error(result?.error||'تعذّر اعتماد التبديل. لم يتم تأكيد الحفظ.');
        notify('تم حفظ تبديل جدولي '+people[0].name+' و'+people[1].name+' للأسبوعين.');
        setPair(['','']);saved.current=result.plan.revision;
      } catch(err) {notify(err.message||'تعذّر الاتصال. حدّث الصفحة للتحقق من آخر جدول.');}
      finally {pending.current=false;busy(false);confirm(false);}
    }
    return h(React.Fragment,null,
      h('button',{type:'button',className:'btn btn-teal ts-trigger',onClick:show},
        h('span',{'aria-hidden':true},'⇄'),'تبديل الجداول الدراسية'),
      h('dialog',{ref:dialog,dir:'rtl',className:'ts-dialog','aria-label':'تبديل الجداول الدراسية',
        onCancel:event=>{if(pending.current) event.preventDefault();}},
        h('div',{className:'ts-inner'},
          h('h2',null,'تبديل الجداول الدراسية'),
          h('p',null,'يشمل التبديل جميع فترات التقوية من 20 إلى 31 ديسمبر 2026 بما فيها الاحتياط والرياضي. يبقى جدول الإشراف اليومي مستقلًا.'),
          h('div',{className:'ts-grid'},select(0),select(1)),
          eligible&&h('section',{className:'ts-preview'},
            h('strong',null,'الجدول بعد التبديل'),
            people.map((p,i)=>h('div',{className:'ts-result',key:p.employeeId},h('b',null,p.name),
              h('span',null,people[1-i].subjects+' · '+people[1-i].totalLoad+' فترة أسبوعيًا'),
              h('small',null,people[1-i].assignedScopes)))),
          confirming&&h('p',{className:'ts-alert'},'هل تعتمد التبديل للأسبوعين؟ سيظهر التغيير للجميع بعد الحفظ.'),
          message&&h('p',{role:'status',className:message.startsWith('تم حفظ')?'ts-ok':'ts-alert'},message),
          h('div',{className:'ts-actions'},
            h('button',{type:'button',className:'btn btn-primary',disabled:working||!eligible,onClick:save},
              working?'جارٍ الحفظ…':confirming?'تأكيد التبديل':'مراجعة التبديل'),
            h('button',{type:'button',className:'btn btn-secondary',disabled:working,onClick:()=>dialog.current.close()},'إغلاق')))));
  };
}
