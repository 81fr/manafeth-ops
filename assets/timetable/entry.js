import {integrate,release} from './integration.js?v=2026.12.24-7';
import {installScheduleExport} from './scheduleExport.js?v=2026.12.24-7';
import {installCampAutoOpen} from './campAutoOpen.js?v=2026.12.24-7';
const root = new URL('../',import.meta.url);
try {
  const response=await fetch(new URL(release+'?v=2026.12.24-7',root),{mode:'same-origin',redirect:'error',credentials:'omit'});
  if(!response.ok) throw new Error('release');
  const source=await integrate(await response.arrayBuffer(),root);
  const moduleURL=URL.createObjectURL(new Blob([source],{type:'text/javascript'}));
  try { await import(moduleURL); installScheduleExport(); installCampAutoOpen(); } finally { URL.revokeObjectURL(moduleURL); }
} catch {
  document.getElementById('root').textContent='تعذّر تحميل النسخة المعتمدة من المنصة. حدّث الصفحة أو تواصل مع مسؤول النظام.';
}
