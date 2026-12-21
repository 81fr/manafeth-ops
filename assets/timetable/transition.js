// Migration only. Keep the previous login check until the authenticated Worker replaces it.
import {clean} from './gateway.js';
import {active} from './roster.js';
export function migrationAdapter(compare) {
  return async (base,account,password,defaults)=>{
    const ctl=new AbortController(),timer=setTimeout(()=>ctl.abort(),12000);
    try {
      const res=await fetch(base+'/api/bootstrap?t='+Date.now(),{cache:'no-store',credentials:'omit',redirect:'error',signal:ctl.signal,referrerPolicy:'no-referrer'});
      if(!res.ok) return null;
      const data=await res.json();
      if(!data.ok || data.authVersion || data.backend!=='cloudflare-d1')return null;
      const rows=data.state?.employees?.length?data.state.employees:defaults;
      const matches=rows.filter(e=>String(e.username||'').trim().toLowerCase()===account);
      if(matches.length!==1||!active(matches[0]))return null;
      const matched=compare({employees:rows,allEmployees:rows},account,password);
      if(!matched?.ok || matched.id!==matches[0].id) return null;
      return {ok:true,id:matched.id,boot:clean(data)};
    } catch {return {ok:false,error:'تعذّر التحقق من الحساب. تأكد من الاتصال وحاول مجددًا.'};}
    finally {clearTimeout(timer);}
  };
}
