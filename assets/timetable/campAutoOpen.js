// Faisal, 2026-12-24: on camp day itself, signing in (or first opening
// the platform with a saved session) lands the employee straight in the
// «🏕️ مخيم تراؤف الشتوي» section. One shot per sign-in: navigating away
// afterwards never pulls them back, and from 2026-12-25 (Asia/Riyadh)
// the platform opens as usual again with no intervention.
export const CAMP_AUTO_OPEN_DATE = '2026-12-24';

export function riyadhDateKey(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now);
}

export function shouldAutoOpenCamp(now = new Date()) {
  return riyadhDateKey(now) === CAMP_AUTO_OPEN_DATE;
}

// Watches for the camp sidebar button, which only exists once the
// employee is signed in and the platform shell has loaded — so a fresh
// login and a restored saved session both trigger it, while the
// forced-password-change dialog (shown before login completes) delays
// it until the change is done. Re-arms only when the session ends
// (manual/idle logout), so a later sign-in the same day opens camp
// again, but ordinary navigation and background refreshes never do.
export function installCampAutoOpen({
  doc = typeof document !== 'undefined' ? document : null,
  win = typeof window !== 'undefined' ? window : null,
  now = () => new Date(),
} = {}) {
  if (!doc || !win) return () => {};
  let done = false;
  const check = () => {
    if (done || !shouldAutoOpenCamp(now())) return;
    if (doc.querySelector('[role="dialog"][aria-label="تغيير كلمة المرور"]')) return;
    const button = doc.querySelector('[data-camp-nav="1"]');
    if (!button) return;
    done = true;
    button.click();
  };
  const observer = new win.MutationObserver(check);
  observer.observe(doc.documentElement, {childList: true, subtree: true});
  const rearm = () => { done = false; };
  win.addEventListener('ops-session-ended', rearm);
  check();
  return () => {
    observer.disconnect();
    win.removeEventListener('ops-session-ended', rearm);
  };
}
