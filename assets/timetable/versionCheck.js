// Force-refresh guard: GitHub Pages serves index.html with a 10-minute
// cache and the timetable modules are not content-hashed, so a browser can
// keep running an old UI (e.g. without the forced password-change screen).
// This checker fetches version.json bypassing the cache; when the published
// UI version differs from the one this browser last saw, it reloads once
// with a cache-busting parameter. A per-session guard prevents reload
// loops, and a first visit only records the version (the versioned asset
// URLs in index.html already guarantee fresh files then).
export const UI_VERSION = '2026.12.23-11';
const SEEN_KEY = 'manafeth_ui_version';
const RELOADED_KEY = 'manafeth_ui_reloaded_for';
async function checkVersion() {
  try {
    const url = new URL('../../version.json', import.meta.url);
    const response = await fetch(url, {cache: 'no-store', credentials: 'omit'});
    if (!response.ok) return;
    const {version} = await response.json();
    if (!version || typeof version !== 'string') return;
    const seen = localStorage.getItem(SEEN_KEY);
    if (seen === version) return;
    localStorage.setItem(SEEN_KEY, version);
    if (!seen) return; // first visit: versioned asset URLs are already fresh
    if (sessionStorage.getItem(RELOADED_KEY) === version) return;
    sessionStorage.setItem(RELOADED_KEY, version);
    try {
      if (window.caches) {
        const keys = await caches.keys();
        await Promise.all(keys.map(key => caches.delete(key)));
      }
    } catch {}
    const target = new URL(location.href);
    target.searchParams.set('v', version);
    location.replace(target.href);
  } catch { /* offline or blocked: keep the current UI */ }
}
checkVersion();
