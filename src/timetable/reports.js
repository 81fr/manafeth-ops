export function escapeText(s) {
  if (typeof s!=='string')return s;
  return s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
export function escapeFields(v) {
  if (Array.isArray(v))return v.map(escapeFields);
  if(v && typeof v==='object') return Object.fromEntries(Object.entries(v).map(([k,x])=>[k,escapeFields(x)]));
  return escapeText(v);
}
export function setupPrint(win) {
  const buttons=win.document.querySelectorAll('[onclick]');
  for(const button of buttons) {
    const close=button.getAttribute('onclick')?.includes('close');
    button.removeAttribute('onclick');
    button.addEventListener('click',()=>close?win.close():win.print());
  }
  setTimeout(()=>{if(!win.closed)win.print();},650);
}
