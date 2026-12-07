export const CLOUD_API_URL = (
  import.meta.env.VITE_CLOUDFLARE_API_URL || 'https://manafeth-ops-api.fislll70.workers.dev'
).replace(/\/+$/, '');

export const isCloudApiEnabled = Boolean(CLOUD_API_URL);

async function requestJson(path, options = {}, timeoutMs = 8000) {
  if (!CLOUD_API_URL) {
    return { ok: false, error: 'Cloud API URL not configured' };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${CLOUD_API_URL}${path}`, {
      ...options,
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      return { ok: false, error: data?.error || `HTTP ${res.status}`, status: res.status };
    }
    return data || { ok: true };
  } catch (err) {
    return { ok: false, error: err?.name === 'AbortError' ? 'انتهت مهلة الاتصال بالسحابة' : err?.message || 'تعذر الاتصال بالسحابة' };
  } finally {
    clearTimeout(timer);
  }
}

export function fetchCloudBootstrap() {
  return requestJson(`/api/bootstrap?t=${Date.now()}`, { method: 'GET', cache: 'no-store' }, 9000);
}

export function saveCloudState(payload, updatedBy = 'مستخدم النظام', replaceExact = false) {
  return requestJson('/api/state', {
    method: 'POST',
    body: JSON.stringify({ payload, updatedBy, replaceExact }),
  });
}

export function saveCloudEvaluationsBatch(items = [], updatedBy = 'مستخدم النظام') {
  return requestJson('/api/evaluations/batch', {
    method: 'POST',
    body: JSON.stringify({ items, updatedBy }),
  });
}

export function deleteCloudEvaluations(ids = [], reason = '') {
  return requestJson('/api/evaluations/delete', {
    method: 'POST',
    body: JSON.stringify({ ids, reason }),
  });
}

export function restoreCloudEvaluations(ids = []) {
  return requestJson('/api/evaluations/restore', {
    method: 'POST',
    body: JSON.stringify({ ids }),
  });
}

export function appendCloudAudit(entry) {
  return requestJson('/api/audit', {
    method: 'POST',
    body: JSON.stringify({ entry }),
  });
}

export function upsertCloudNotification(notification) {
  return requestJson('/api/notifications', {
    method: 'POST',
    body: JSON.stringify({ notification }),
  });
}
