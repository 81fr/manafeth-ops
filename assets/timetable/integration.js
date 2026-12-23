// Temporary adapter for the published December UI, which is newer than the v4 source.
// Everything comes from the same version-pinned site. No roster, accounts, or credentials
// are included in the adapter. Only the exact known release is accepted.
export const release = 'index-CX6yVMLq.js';
export const digest = '8a870e2eac84b6f95036473c7711eb74f61ecc83c03117fad0f6592b12b15d87';
export async function integrate(original,root) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256',original));
  if (Array.from(hash,b=>b.toString(16).padStart(2,'0')).join('')!==digest)
    throw new Error('إصدار الموقع تغيّر. أعد تحميل الصفحة.');
  let code = new TextDecoder().decode(original);
  function replace(old,value) {
    const i=code.indexOf(old);
    if(i===-1 || code.indexOf(old,i+old.length)!==-1) throw new Error('تعارض في إصدار الواجهة');
    code=code.slice(0,i)+value+code.slice(i+old.length);
  }
  function section(start,stop,value='',after='') {
    const a=code.indexOf(start,after?code.indexOf(after):0), b=code.indexOf(stop,a+1);
    if (a<0||b<a) throw new Error('تعذّر تهيئة واجهة الجداول');
    code=code.slice(0,a)+value+code.slice(b);
  }
  // Secure sign-in only: the gateway fails closed unless the Worker reports
  // authVersion 2. opsPlusApi is declared with the imports below and filled
  // here, so OpsPlusButton can be created wherever the bundle defines it
  // without depending on declaration order inside the minified code.
  section('async function Yl(l,i=', 'function ii(l=', `
    const opsNetwork=createGateway(Hm);
    opsPlusApi.request=(...args)=>opsNetwork.request(...args);
    opsPlusApi.credentials=(...args)=>opsNetwork.credentials(...args);
    opsPlusApi.forgot=(...args)=>opsNetwork.forgotPassword(...args);
    opsPlusApi.resetToken=(...args)=>opsNetwork.resetWithToken(...args);
    const Yl=opsNetwork.request,t1=opsNetwork.bootstrap,di=opsNetwork.saveState;
  `);
  section('function Lb({children:l}){const[i,m]=','[u,T]=h.useState',
    'function Lb({children:l}){const[i,m]=h.useState(null),[d,c]=h.useState(null),');
  replace('return l?JSON.parse(l):null}catch{return null}}const Jm=', 'return l?opsClean(JSON.parse(l)):null}catch{return null}}const Jm=');
  replace('function mt(l,i){try{return localStorage.setItem(l,JSON.stringify(i))','function mt(l,i){try{return localStorage.setItem(l,JSON.stringify(l===Fr?opsClean(i):i))');
  replace('if(!qt&&!Po)return;let o=!0;', 'if(!i?.employeeId||opsNetwork.id!==i.employeeId||(!qt&&!Po))return;let o=!0;');
  replace('window.removeEventListener("online",U))}},[]);const we=', 'window.removeEventListener("online",U))}},[i?.employeeId]);const we=');
  replace('ke=Lm(Xe),mt(Fr,ke)','Xe.timetableDec2026=opsNetwork.plan,ke=Lm(Xe),mt(Fr,ke)');
  replace('Ie=Lm(xe),mt(Fr,Ie)','xe.timetableDec2026=opsNetwork.plan,Ie=Lm(xe),mt(Fr,Ie)');
  replace('weeklyCommitments:za,taqwiyahSchedule:Na.taqwiyahSchedule||null,','...opsProject(Na,za,opsNetwork.plan||u.timetableDec2026,u.teacherClassLinkOverrides),');
  replace('teacherClassLinkOverrides:u.teacherClassLinkOverrides||{},','');
  replace('...ae.teacherClassLinkOverrides||{},[o]:','...ae.teacherClassLinkOverrides||{},[opsSource(ce.timetablePlan,o)]:');
  replace('[f,ce.employees,we,se]),Y={state:ce,currentUser:f,',`[f,ce.employees,ce.timetablePlan,we,se]),Y={state:ce,currentUser:f,
    saveTimetableSwap:async(a,b,revision)=>{
      const result=await opsNetwork.swap(a,b,revision,f,ce.employees);
      if(result.ok) {
        T(before=>({...before,timetableDec2026:result.plan}));
        if(!opsNetwork.secure){
          const who=id=>ce.employees.find(x=>x.id===id)?.name||id;
          se({actorName:f.name,actorUsername:f.username,actorRole:f.roleLabel,actionType:"تبديل الجداول الدراسية",entityType:"timetable_swap",entityId:String(result.plan.revision),entityTitle:"برنامج التقوية",summary:"تبديل جدولي "+who(a)+" و"+who(b)+" للأسبوعين."});
        }
      }
      return result;
    },`);
  replace('if(!i)return null;const o=ce.employees.find(I=>I.id===i.employeeId||i.username&&(I.username||"").toLowerCase()===i.username.toLowerCase());','if(!i||!opsNetwork.id||i.employeeId!==opsNetwork.id)return null;const o=ce.employees.find(I=>I.id===i.employeeId);');
  section('h.useEffect(()=>{if(i&&!f){m(null);','const ga=h.useMemo(()=>Sb(f,ce)',`
    h.useEffect(()=>{
      const end=()=>{m(null);c(null);localStorage.removeItem(So);localStorage.removeItem(d1)};
      localStorage.removeItem(So);localStorage.removeItem(d1);
      window.addEventListener("ops-session-ended",end);
      // Restore the persisted session after a refresh; the gateway
      // revalidates it against the server and fails closed otherwise.
      let alive=true;
      opsNetwork.restore(Na.employees).then(response=>{
        if(!alive||!response?.ok)return;
        T(old=>({...old,employees:response.employees,timetableDec2026:opsNetwork.plan}));
        m({employeeId:response.employee.id});
      }).catch(()=>{});
      return ()=>{alive=false;window.removeEventListener("ops-session-ended",end)};
    },[]);
    h.useEffect(()=>{if(i&&!f)opsNetwork.logout()},[i,f]);`);
  section('const z=ce.employees.find(xe=>(xe.username||"").toLowerCase()===x),Q=z&&','const ye=Em(Ie,ce)',`
    const response=await opsNetwork.login(x,U,Na.employees);
    if(!response.ok)return response;
    const Ie=response.employee;
    T(old=>({...old,employees:response.employees,timetableDec2026:opsNetwork.plan}));
    `,'const ga=h.useMemo(()=>Sb(f,ce)');
  replace(',localStorage.setItem(So,JSON.stringify(ye))','');
  replace('),c(null),ie(null),m(null);try{localStorage.removeItem(So)', '),opsNetwork.logout(),c(null),ie(null),m(null);try{localStorage.removeItem(So)');
  replace('return d?JSON.stringify(m)!==d:!0})),delete i.taqwiyahSchedule,i}', 'return d?JSON.stringify(m)!==d:!0})),delete i.taqwiyahSchedule,delete i.timetableDec2026,i}');
  // Never display, export or update passwords via the old shared state.
  section('customPassword:o.newPassword?', 'sourceFiles:(ae==null?');
  replace('updatedAt:z};we(Xe=>{const aa=ae?', `updatedAt:z};
    const account=await opsNetwork.credentials({action:"manage",employee:ke,newPassword:o.newPassword||""});
    if(!account.ok)return account;
    we(Xe=>{const aa=ae?`);
  section('da=h.useCallback(async({employeeId:o,currentUsername:I,currentPassword:x,','wa=h.useCallback(o=>{const I=', `da=h.useCallback(async({employeeId:o,currentUsername:I,currentPassword:x,newUsername:U,newPassword:z})=>{
      if(!f||o&&o!==f.employeeId)return{ok:false,error:"سجّل الدخول بحسابك أولاً."};
      const result=await opsNetwork.credentials({action:"self",currentPassword:x,newUsername:U,newPassword:z});
      if(!result.ok)return result;
      const updated={...ce.employees.find(emp=>emp.id===f.employeeId),username:result.username};
      T(old=>({...old,employees:old.employees.map(e=>e.id===updated.id?updated:e)}));
      return {ok:true,employee:updated};
    },[f,ce]),ka=h.useCallback(async()=>({ok:false,error:"استخدم إدارة الحسابات الآمنة."}),[]),`);
  section(',Gt=Xe.customPassword||',';return{م:aa+1');
  replace(',"كلمة المرور (Password)":Gt','');
  replace('بيانات_دخول_موظفي_نادي_تراؤف.xlsx','قائمة_موظفي_نادي_تراؤف.xlsx');
  replace('بيانات_دخول_الموظفين','أسماء_المستخدمين');
  replace('تم تصدير ملف إكسل بيانات الدخول (اسم المستخدم وكلمة المرور لعدد','تم تصدير قائمة أسماء المستخدمين (عدد');
  replace('تنزيل ملف إكسل يحتوي على اسم المستخدم وكلمة المرور لكل موظف','تنزيل قائمة الموظفين وأسماء المستخدمين');
  replace('تصدير بيانات الدخول (Excel)','تصدير قائمة الموظفين');
  section(',e.jsxs("span",{style:{fontSize:"0.68rem",background:"rgba(15,23,42,0.06)"',']})]}),e.jsx("td",{children:b.departmentId?', '', 'children:["@",b.username||b.id.toLowerCase()]');
  const pos=code.indexOf('title:"رفع ملف إكسل لتحديث أسماء المستخدمين وكلمات المرور"');
  const start=code.lastIndexOf(',($||ie)&&e.jsxs("label"',pos);
  const end=code.indexOf(']})',pos)+3;
  if(start<0||end<start)throw new Error('تعارض في صفحة الموظفين');
  code=code.slice(0,start)+code.slice(end);
  section(',e.jsxs("button",{type:"button",className:"btn btn-secondary",onClick:()=>F(!0),style:{height:40',']}),e.jsx("div",{style:{marginTop:"1.3rem"', '', 'function Fb(');
  replace('يمكن لكل موظف تعديل اسم المستخدم وكلمة المرور الخاصة به مباشرة من الزر أعلاه أو من داخل حسابه بعد تسجيل الدخول.','تغيير بيانات الدخول متاح من داخل حسابك بعد تفعيل خدمة الحسابات الآمنة.');
  replace('children:[S&&e.jsx("button",{type:"button",className:"btn btn-sm btn-secondary",onClick:()=>{N(null),ne("all")}', 'children:[e.jsx(OpsSwapButton,{}),e.jsx(OpsPlusButton,{}),S&&e.jsx("button",{type:"button",className:"btn btn-sm btn-secondary",onClick:()=>{N(null),ne("all")}');
  replace('children:[T&&e.jsx(To,{fileType:"schedule",compact:!0})','children:[C==="taqwiyah"&&e.jsx("div",{children:[e.jsx(OpsSwapButton,{}),e.jsx(OpsPlusButton,{})]}),T&&e.jsx(To,{fileType:"schedule",compact:!0})');
  replace('let Z=k[D.key];','let Z=opsEscape(k[D.key]);');
  replace('function c1(l){if(!l)return;const i=','function c1(l){if(!l)return;l=opsEscapeFields(l);const i=');
  const date='const C=new Date().toLocaleDateString("ar-SA",{year:"numeric",month:"long",day:"numeric"}),A=d.length>0?';
  replace(date,'l=opsEscape(l);i=opsEscape(i);m=opsEscape(m);d=opsEscapeFields(d);c=opsEscapeFields(c);T=opsEscape(T);'+date);
  for(const [win,arg] of [['P','N'],['i','T']]){
    const old=win+'.document.write('+arg+'),'+win+'.document.close()';
    replace(old,win+'.opener=null,'+old+',opsPrint('+win+')');
  }
  // Password reset/change lives on the employees page itself: a button in
  // every row's actions (managers reset anyone, staff change their own).
  replace('children:[e.jsxs("button",{type:"button",className:"btn btn-sm btn-teal",onClick:()=>Ya(b,"schedule")',
    'children:[e.jsx(OpsEmployeePasswordButton,{employee:b}),e.jsxs("button",{type:"button",className:"btn btn-sm btn-teal",onClick:()=>Ya(b,"schedule")');
  // Pre-login «نسيت كلمة السر؟» under the sign-in form buttons: records a
  // manager reset request only (generic reply, rate-limited server-side).
  // (The legacy secondary button above the footer is removed earlier in
  // this adapter, so anchor on the submit button itself.)
  replace('children:A?"جاري التحقق وتسجيل الدخول...":"تسجيل الدخول"})]})]}),e.jsx("div",{style:{marginTop:"1.3rem"',
    'children:A?"جاري التحقق وتسجيل الدخول...":"تسجيل الدخول"})]}),e.jsx(OpsForgotPasswordButton,{})]}),e.jsx("div",{style:{marginTop:"1.3rem"');
  // Home page (dashboard welcome card): every signed-in employee gets a
  // clear «تغيير كلمة السر» button in the card's action row; managers also
  // get employee reset inside the same dialog. Wraps with the existing
  // flex actions on mobile.
  replace('children:[e.jsx("div",{style:{display:"flex",gap:4,background:"var(--card-bg)",padding:4,borderRadius:10',
    'children:[e.jsx(OpsHomePasswordButton,{}),e.jsx("div",{style:{display:"flex",gap:4,background:"var(--card-bg)",padding:4,borderRadius:10');
  // Camp is a real section inside the platform (no popup, Faisal
  // 2026-12-23): sidebar item after «جدولي الدراسي واليومي» navigates to
  // route "camp", rendered in the page container like every other section.
  replace('["dashboard","my-day","traof-ranks"','["dashboard","my-day","camp","traof-ranks"');
  replace('"my-day":"جدولي الدراسي واليومي الشخصي",',
    '"my-day":"جدولي الدراسي واليومي الشخصي",camp:"مخيم تراؤف الشتوي — جدول الخميس",');
  replace('children:"جدولي الدراسي واليومي"})]}),e.jsxs("button",{type:"button",className:`nav-item ${he==="traof-ranks"',
    'children:"جدولي الدراسي واليومي"})]}),e.jsx(OpsCampButton,{active:he==="camp",onNavigate:Ae}),e.jsxs("button",{type:"button",className:`nav-item ${he==="traof-ranks"');
  replace('he==="my-day"&&e.jsx(nx,{onOpenDetailModal:se}),',
    'he==="my-day"&&e.jsx(nx,{onOpenDetailModal:se}),he==="camp"&&e.jsx(OpsCampPage,{}),');
  replace('function lt({status:l,size:i="md"})','const OpsSwapButton=createSwapButton(h,Et);const OpsPlusButton=createOpsPlus(h,Et,opsPlusApi);const OpsEmployeePasswordButton=createEmployeePasswordButton(h,Et,opsPlusApi);const OpsHomePasswordButton=createHomePasswordButton(h,Et,opsPlusApi);const OpsForgotPasswordButton=createForgotPasswordButton(h,opsPlusApi);const OpsCamp=createCamp(h,Et,opsPlusApi),OpsCampButton=OpsCamp.Nav,OpsCampPage=OpsCamp.Page;function lt({status:l,size:i="md"})');
  // Traof ranks: a supervisor/teacher may evaluate up to 6 students per
  // period (was 3), so the daily total across the three periods is 18.
  // The published bundle is newer than this source tree, so the limit,
  // its slots and every label are patched here at load time; the bundle
  // itself stays byte-identical to the pinned digest above.
  replace('ms=20,As=60,At=3,jm=9', 'ms=20,As=60,At=6,jm=18');
  replace('children:[0,1,2].map(g=>{const G=f[g];', 'children:[0,1,2,3,4,5].map(g=>{const G=f[g];');
  replace('"3 طلاب لكل فترة', '"6 طلاب لكل فترة');
  replace('"3 طلاب في كل فترة (الأولى / الثانية / الثالثة) لكل معلم"', '"6 طلاب في كل فترة (الأولى / الثانية / الثالثة) لكل معلم"');
  replace('"🎯 الرصد السريع (3 طلاب/فترة)"', '"🎯 الرصد السريع (6 طلاب/فترة)"');
  replace('"اكتمل رصد 3 طلاب في "', '"اكتمل رصد 6 طلاب في "');
  replace('مراتب تراؤف — رصد نقاط تميز الطلاب (3 طلاب/يوم)"', 'مراتب تراؤف — رصد نقاط تميز الطلاب (6 طلاب/فترة)"');
  replace('(3/3)', '(6/6)');
  replace('(9/9)', '(18/18)');
  code = code.split('TEACHER_PERIOD_MAXED_3').join('TEACHER_PERIOD_MAXED_6');
  const imports=`import {project as opsProject,sourceTeacher as opsSource} from "./timetable/roster.js?v=2026.12.23-11";
    import {createSwapButton} from "./timetable/SwapButton.js?v=2026.12.23-11";
    import {createOpsPlus,createEmployeePasswordButton,createHomePasswordButton,createForgotPasswordButton} from "./timetable/OpsPlus.js?v=2026.12.23-11";
    import {createGateway,clean as opsClean} from "./timetable/gateway.js?v=2026.12.23-11";
    const opsPlusApi={request:null,credentials:null,forgot:null,resetToken:null};
    import {createCamp} from "./timetable/camp.js?v=2026.12.23-11";
    import {escapeText as opsEscape,escapeFields as opsEscapeFields,setupPrint as opsPrint} from "./timetable/reports.js?v=2026.12.23-11";`;
  return (imports+'\n'+code).replace(/from\s*"\.\/([a-zA-Z0-9_./-]+\.js(?:\?[^"]*)?)"/g,
    (_,path)=>'from '+JSON.stringify(new URL(path,root).href));
}
