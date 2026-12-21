import {createGateway} from './timetable/gateway.js';
export const CLOUD_API_URL = (
  import.meta.env.VITE_CLOUDFLARE_API_URL || 'https://manafeth-ops-api.fislll70.workers.dev'
).replace(/\/+$/, '');

export const isCloudApiEnabled = Boolean(CLOUD_API_URL);

export const cloud = createGateway(CLOUD_API_URL);
export const fetchCloudBootstrap = cloud.bootstrap;
export const saveCloudState = cloud.saveState;
const requestJson = cloud.request;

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
