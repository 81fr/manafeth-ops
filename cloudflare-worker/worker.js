const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '86400',
};

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...CORS_HEADERS,
    },
  });
}

function mergeArrayById(existingArr = [], incomingArr = []) {
  const map = new Map();
  for (const item of Array.isArray(existingArr) ? existingArr : []) {
    if (item && item.id) map.set(item.id, item);
  }
  for (const item of Array.isArray(incomingArr) ? incomingArr : []) {
    if (!item || !item.id) continue;
    const prev = map.get(item.id);
    if (!prev) {
      map.set(item.id, item);
    } else {
      const incT = new Date(item.updatedAt || item.lastModifiedAt || item.createdAt || 0).getTime();
      const prevT = new Date(prev.updatedAt || prev.lastModifiedAt || prev.createdAt || 0).getTime();
      map.set(item.id, incT >= prevT ? item : prev);
    }
  }
  return Array.from(map.values());
}

function mergeStatePayload(existingPayload, incomingPayload) {
  if (!existingPayload || typeof existingPayload !== 'object') return incomingPayload;
  if (!incomingPayload || typeof incomingPayload !== 'object') return existingPayload;

  const mergedDeleted = mergeArrayById(existingPayload.deletedItems, incomingPayload.deletedItems);
  const deletedSet = new Set(
    mergedDeleted.filter((d) => d && !d.isRestored && d.entityId).map((d) => `${d.entityType}:${d.entityId}`)
  );

  const filterDeleted = (arr, entityType) =>
    (Array.isArray(arr) ? arr : []).filter((item) => item && !deletedSet.has(`${entityType}:${item.id}`));

  const merged = {
    ...existingPayload,
    ...incomingPayload,
    deletedItems: mergedDeleted,
    fieldVisits: filterDeleted(mergeArrayById(existingPayload.fieldVisits, incomingPayload.fieldVisits), 'field_visit'),
    scheduledExecutions: filterDeleted(
      mergeArrayById(existingPayload.scheduledExecutions, incomingPayload.scheduledExecutions),
      'program_execution'
    ),
    customPrograms: filterDeleted(
      mergeArrayById(existingPayload.customPrograms, incomingPayload.customPrograms),
      'program_catalog'
    ),
    customOccurrences: filterDeleted(
      mergeArrayById(existingPayload.customOccurrences, incomingPayload.customOccurrences),
      'planned_occurrence'
    ),
    exceptionRequests: filterDeleted(
      mergeArrayById(existingPayload.exceptionRequests, incomingPayload.exceptionRequests),
      'exception'
    ),
    tasks: filterDeleted(mergeArrayById(existingPayload.tasks, incomingPayload.tasks), 'task'),
    students: filterDeleted(mergeArrayById(existingPayload.students, incomingPayload.students), 'student'),
    employees: filterDeleted(mergeArrayById(existingPayload.employees, incomingPayload.employees), 'employee'),
    fieldVisitEvaluators: mergeArrayById(
      existingPayload.fieldVisitEvaluators,
      incomingPayload.fieldVisitEvaluators
    ),
    fieldVisitClaims: {
      ...(existingPayload.fieldVisitClaims || {}),
      ...(incomingPayload.fieldVisitClaims || {}),
    },
    occurrenceUpdates: {
      ...(existingPayload.occurrenceUpdates || {}),
      ...(incomingPayload.occurrenceUpdates || {}),
    },
    changedCatalogMap: {
      ...(existingPayload.changedCatalogMap || {}),
      ...(incomingPayload.changedCatalogMap || {}),
    },
    removedProgramIds: Array.from(
      new Set([...(existingPayload.removedProgramIds || []), ...(incomingPayload.removedProgramIds || [])])
    ),
    removedOccurrenceIds: Array.from(
      new Set([...(existingPayload.removedOccurrenceIds || []), ...(incomingPayload.removedOccurrenceIds || [])])
    ),
  };

  return merged;
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const path = url.pathname;

    try {
      if (request.method === 'GET' && path === '/api/health') {
        const [stCount, evCount, audCount, ntfCount] = await Promise.all([
          env.DB.prepare('SELECT COUNT(*) AS c FROM ops_state').first(),
          env.DB.prepare('SELECT COUNT(*) AS c FROM evaluations WHERE is_deleted = 0').first(),
          env.DB.prepare('SELECT COUNT(*) AS c FROM audit_logs').first(),
          env.DB.prepare('SELECT COUNT(*) AS c FROM notifications').first(),
        ]);
        return jsonResponse({
          ok: true,
          backend: 'cloudflare-d1',
          now: new Date().toISOString(),
          counts: {
            states: stCount?.c || 0,
            evaluations: evCount?.c || 0,
            auditLogs: audCount?.c || 0,
            notifications: ntfCount?.c || 0,
          },
        });
      }

      if (request.method === 'GET' && path === '/api/bootstrap') {
        const [stRow, evRows, audRows, ntfRows] = await Promise.all([
          env.DB.prepare('SELECT payload, updated_by, updated_at FROM ops_state WHERE doc_key = ?')
            .bind('ops_overlay_v1')
            .first(),
          env.DB.prepare('SELECT payload FROM evaluations ORDER BY updated_at DESC LIMIT 3000').all(),
          env.DB.prepare('SELECT payload FROM audit_logs ORDER BY timestamp DESC LIMIT 350').all(),
          env.DB.prepare('SELECT payload FROM notifications ORDER BY created_at DESC LIMIT 150').all(),
        ]);

        let statePayload = null;
        if (stRow?.payload) {
          try {
            statePayload = JSON.parse(stRow.payload);
          } catch {}
        }

        const evaluations = (evRows?.results || [])
          .map((r) => {
            try {
              return { ...JSON.parse(r.payload), syncStatus: 'synced' };
            } catch {
              return null;
            }
          })
          .filter(Boolean);

        const auditLogs = (audRows?.results || [])
          .map((r) => {
            try {
              return JSON.parse(r.payload);
            } catch {
              return null;
            }
          })
          .filter(Boolean);

        const notifications = (ntfRows?.results || [])
          .map((r) => {
            try {
              return JSON.parse(r.payload);
            } catch {
              return null;
            }
          })
          .filter(Boolean);

        return jsonResponse({
          ok: true,
          backend: 'cloudflare-d1',
          state: statePayload,
          stateUpdatedAt: stRow?.updated_at || null,
          evaluations,
          auditLogs,
          notifications,
          serverTime: new Date().toISOString(),
        });
      }

      if (request.method === 'POST' && path === '/api/state') {
        const body = await request.json();
        const incoming = body?.payload;
        if (!incoming || typeof incoming !== 'object') {
          return jsonResponse({ ok: false, error: 'Missing state payload' }, 400);
        }
        const nowIso = new Date().toISOString();
        const existingRow = await env.DB.prepare('SELECT payload FROM ops_state WHERE doc_key = ?')
          .bind('ops_overlay_v1')
          .first();

        let existingPayload = null;
        if (existingRow?.payload) {
          try {
            existingPayload = JSON.parse(existingRow.payload);
          } catch {}
        }

        // Prevent gigantic redundant localEvaluations duplication inside ops_state
        const cleanIncoming = { ...incoming };
        if (Array.isArray(cleanIncoming.localEvaluations) && cleanIncoming.localEvaluations.length > 500) {
          cleanIncoming.localEvaluations = cleanIncoming.localEvaluations.slice(0, 500);
        }

        const mergedPayload = body?.replaceExact
          ? cleanIncoming
          : mergeStatePayload(existingPayload, cleanIncoming);
        mergedPayload._cloudUpdatedAt = nowIso;

        await env.DB.prepare(
          `INSERT INTO ops_state (doc_key, payload, updated_by, updated_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(doc_key) DO UPDATE SET
             payload = excluded.payload,
             updated_by = excluded.updated_by,
             updated_at = excluded.updated_at`
        )
          .bind('ops_overlay_v1', JSON.stringify(mergedPayload), String(body?.updatedBy || 'user'), nowIso)
          .run();

        return jsonResponse({ ok: true, updatedAt: nowIso });
      }

      if (request.method === 'POST' && path === '/api/evaluations/batch') {
        const body = await request.json();
        const items = Array.isArray(body?.items) ? body.items : [];
        if (items.length === 0 || items.length > 200) {
          return jsonResponse({ ok: false, error: 'items must be an array of 1..200 evaluations' }, 400);
        }

        const nowIso = new Date().toISOString();
        const stmt = env.DB.prepare(
          `INSERT INTO evaluations (
             id, dedup_key, target_kind, eval_date, period_key,
             evaluator_name, evaluated_name, is_deleted, payload, created_at, updated_at
           )
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(dedup_key) DO UPDATE SET
             target_kind = excluded.target_kind,
             eval_date = excluded.eval_date,
             period_key = excluded.period_key,
             evaluator_name = excluded.evaluator_name,
             evaluated_name = excluded.evaluated_name,
             is_deleted = excluded.is_deleted,
             payload = excluded.payload,
             updated_at = excluded.updated_at`
        );

        const stmts = [];
        const savedIds = [];

        for (const raw of items) {
          if (!raw || typeof raw !== 'object') continue;
          const id = String(raw.id || `EVL-${crypto.randomUUID()}`);
          const dedupKey = String(raw.dedupKey || id);
          const cleanPayload = { ...raw, id, syncStatus: 'synced', updatedAt: raw.updatedAt || nowIso };
          delete cleanPayload._cloudInput;
          savedIds.push(id);
          stmts.push(
            stmt.bind(
              id,
              dedupKey,
              String(raw.targetKind || 'supervision'),
              String(raw.evaluationDate || raw.execDate || nowIso.slice(0, 10)),
              String(raw.periodKey || raw.periodName || ''),
              String(raw.evaluatorName || ''),
              String(raw.evaluatedEmployeeName || raw.targetTitle || ''),
              raw.isDeleted ? 1 : 0,
              JSON.stringify(cleanPayload),
              String(raw.createdAt || nowIso),
              String(raw.updatedAt || nowIso)
            )
          );
        }

        if (stmts.length > 0) {
          await env.DB.batch(stmts);
        }

        return jsonResponse({
          ok: true,
          savedCount: stmts.length,
          ids: savedIds,
          updatedAt: nowIso,
        });
      }

      if (request.method === 'POST' && (path === '/api/evaluations/delete' || path === '/api/evaluations/restore')) {
        const body = await request.json();
        const ids = Array.isArray(body?.ids) ? body.ids.map(String) : [];
        if (ids.length === 0) return jsonResponse({ ok: true, updatedCount: 0 });
        const isDelete = path.endsWith('/delete');
        const reason = body?.reason ? String(body.reason) : null;
        const nowIso = new Date().toISOString();

        const selectStmt = env.DB.prepare('SELECT id, payload FROM evaluations WHERE id = ?');
        const updateStmt = env.DB.prepare(
          'UPDATE evaluations SET is_deleted = ?, payload = ?, updated_at = ? WHERE id = ?'
        );

        const batchUpdates = [];
        for (const id of ids) {
          const row = await selectStmt.bind(id).first();
          if (!row?.payload) continue;
          try {
            const p = JSON.parse(row.payload);
            p.isDeleted = isDelete;
            p.deleteReason = isDelete ? reason || 'حذف التقييم' : null;
            p.updatedAt = nowIso;
            batchUpdates.push(updateStmt.bind(isDelete ? 1 : 0, JSON.stringify(p), nowIso, id));
          } catch {}
        }

        if (batchUpdates.length > 0) {
          await env.DB.batch(batchUpdates);
        }
        return jsonResponse({ ok: true, updatedCount: batchUpdates.length });
      }

      if (request.method === 'POST' && path === '/api/evaluations/purge-test') {
        const body = await request.json().catch(() => ({}));
        const marker = String(body?.marker || '');
        if (!marker.startsWith('E2E_TEST_')) {
          return jsonResponse({ ok: false, error: 'Marker must start with E2E_TEST_' }, 400);
        }
        const res = await env.DB.prepare('DELETE FROM evaluations WHERE payload LIKE ?')
          .bind(`%${marker}%`)
          .run();
        const audRes = await env.DB.prepare('DELETE FROM audit_logs WHERE payload LIKE ?')
          .bind(`%${marker}%`)
          .run();
        return jsonResponse({
          ok: true,
          deletedEvaluations: res?.meta?.changes || 0,
          deletedAudits: audRes?.meta?.changes || 0,
        });
      }

      if (request.method === 'POST' && path === '/api/audit') {
        const body = await request.json();
        const entry = body?.entry;
        if (!entry || !entry.id) {
          return jsonResponse({ ok: false, error: 'Missing audit entry' }, 400);
        }
        await env.DB.prepare('INSERT OR IGNORE INTO audit_logs (id, timestamp, payload) VALUES (?, ?, ?)')
          .bind(String(entry.id), String(entry.timestamp || new Date().toISOString()), JSON.stringify(entry))
          .run();
        return jsonResponse({ ok: true });
      }

      if (request.method === 'POST' && path === '/api/notifications') {
        const body = await request.json();
        const item = body?.notification;
        if (!item || !item.id) {
          return jsonResponse({ ok: false, error: 'Missing notification item' }, 400);
        }
        await env.DB.prepare(
          `INSERT INTO notifications (id, created_at, payload)
           VALUES (?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET payload = excluded.payload`
        )
          .bind(String(item.id), String(item.createdAt || new Date().toISOString()), JSON.stringify(item))
          .run();
        return jsonResponse({ ok: true });
      }

      return jsonResponse({ ok: false, error: 'Not found' }, 404);
    } catch (err) {
      return jsonResponse({ ok: false, error: err?.message || 'Internal error' }, 500);
    }
  },
};
