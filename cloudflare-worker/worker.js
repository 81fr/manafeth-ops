// Manafeth Ops API (Cloudflare Worker + D1)
//
// SECURITY: every /api/* route except GET /api/health requires a valid
// server-issued session token (Authorization: Bearer <token>). The token is
// the Supabase session issued by manafeth_issue_session and is verified here
// server-side via the manafeth_eval_me RPC. Missing/invalid token, or missing
// SUPABASE_URL / SUPABASE_ANON_KEY secrets, fails closed (401/503).
// Required Worker secrets/vars:
//   SUPABASE_URL       e.g. https://<project>.supabase.co
//   SUPABASE_ANON_KEY  the project's anon (publishable) key
// Optional:
//   ALLOWED_ORIGINS    comma-separated extra CORS origins

const DEFAULT_ALLOWED_ORIGINS = [
  'https://81fr.github.io',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:4173',
  'http://127.0.0.1:4173',
];

const MAX_BODY_BYTES = {
  state: 12 * 1024 * 1024,
  evaluationsBatch: 4 * 1024 * 1024,
  small: 256 * 1024,
};

function allowedOrigins(env) {
  const extra = String(env?.ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  return new Set([...DEFAULT_ALLOWED_ORIGINS, ...extra]);
}

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin');
  if (!origin || !allowedOrigins(env).has(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function jsonResponse(request, env, data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...corsHeaders(request, env),
    },
  });
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function readJsonBody(request, maxBytes) {
  const declared = Number(request.headers.get('Content-Length') || 0);
  if (declared > maxBytes) throw new HttpError(413, 'Request body too large');
  const text = await request.text();
  if (new TextEncoder().encode(text).length > maxBytes) {
    throw new HttpError(413, 'Request body too large');
  }
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, 'Invalid JSON body');
  }
}

// Passwords must never be stored in, or served from, the operational state.
function stripSecrets(value) {
  if (Array.isArray(value)) {
    for (const item of value) stripSecrets(item);
  } else if (value && typeof value === 'object') {
    delete value.customPassword;
    for (const item of Object.values(value)) stripSecrets(item);
  }
  return value;
}

async function authenticate(request, env) {
  const header = request.headers.get('Authorization') || '';
  const match = header.match(/^Bearer\s+(\S+)$/i);
  const token = match ? match[1] : '';
  if (!token || token.length < 32 || token.length > 256) {
    throw new HttpError(401, 'يلزم تسجيل الدخول.');
  }
  const supabaseUrl = String(env?.SUPABASE_URL || '').replace(/\/+$/, '');
  const anonKey = String(env?.SUPABASE_ANON_KEY || '');
  if (!supabaseUrl || !anonKey) {
    // Fail closed: without verification config we serve nothing.
    throw new HttpError(503, 'خدمة التحقق من الجلسة غير مهيأة.');
  }
  let res;
  try {
    res = await fetch(`${supabaseUrl}/rest/v1/rpc/manafeth_eval_me`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: anonKey,
        Authorization: `Bearer ${anonKey}`,
      },
      body: JSON.stringify({ p_token: token }),
    });
  } catch {
    throw new HttpError(503, 'تعذر التحقق من الجلسة.');
  }
  if (!res.ok) throw new HttpError(401, 'انتهت الجلسة أو غير صالحة. يرجى تسجيل الدخول من جديد.');
  const me = await res.json().catch(() => null);
  if (!me || !me.employeeId) throw new HttpError(401, 'انتهت الجلسة أو غير صالحة. يرجى تسجيل الدخول من جديد.');
  return me;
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
      const origin = request.headers.get('Origin');
      if (origin && !allowedOrigins(env).has(origin)) {
        return jsonResponse(request, env, { ok: false, error: 'Origin not allowed' }, 403);
      }
      return new Response(null, { status: 204, headers: corsHeaders(request, env) });
    }

    const url = new URL(request.url);
    const path = url.pathname;

    try {
      if (request.method === 'GET' && path === '/api/health') {
        return jsonResponse(request, env, { ok: true, backend: 'cloudflare-d1' });
      }

      // Everything below requires a verified server session.
      const me = await authenticate(request, env);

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

        return jsonResponse(request, env, {
          ok: true,
          backend: 'cloudflare-d1',
          state: statePayload ? stripSecrets(statePayload) : null,
          stateUpdatedAt: stRow?.updated_at || null,
          evaluations,
          auditLogs,
          notifications,
          serverTime: new Date().toISOString(),
        });
      }

      if (request.method === 'POST' && path === '/api/state') {
        const body = await readJsonBody(request, MAX_BODY_BYTES.state);
        const incoming = body?.payload;
        if (!incoming || typeof incoming !== 'object') {
          return jsonResponse(request, env, { ok: false, error: 'Missing state payload' }, 400);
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

        if (body?.replaceExact && !me.canManage) {
          return jsonResponse(request, env, { ok: false, error: 'استبدال الحالة كاملة متاح لمدير النظام فقط.' }, 403);
        }
        const mergedPayload = body?.replaceExact
          ? cleanIncoming
          : mergeStatePayload(existingPayload, cleanIncoming);
        stripSecrets(mergedPayload);
        mergedPayload._cloudUpdatedAt = nowIso;

        await env.DB.prepare(
          `INSERT INTO ops_state (doc_key, payload, updated_by, updated_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(doc_key) DO UPDATE SET
             payload = excluded.payload,
             updated_by = excluded.updated_by,
             updated_at = excluded.updated_at`
        )
          .bind('ops_overlay_v1', JSON.stringify(mergedPayload), String(me.fullName || me.employeeId), nowIso)
          .run();

        return jsonResponse(request, env, { ok: true, updatedAt: nowIso });
      }

      if (request.method === 'POST' && path === '/api/evaluations/batch') {
        const body = await readJsonBody(request, MAX_BODY_BYTES.evaluationsBatch);
        const items = Array.isArray(body?.items) ? body.items : [];
        if (items.length === 0 || items.length > 200) {
          return jsonResponse(request, env, { ok: false, error: 'items must be an array of 1..200 evaluations' }, 400);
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
          const cleanPayload = stripSecrets({ ...raw, id, syncStatus: 'synced', updatedAt: raw.updatedAt || nowIso });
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

        return jsonResponse(request, env, {
          ok: true,
          savedCount: stmts.length,
          ids: savedIds,
          updatedAt: nowIso,
        });
      }

      if (request.method === 'POST' && (path === '/api/evaluations/delete' || path === '/api/evaluations/restore')) {
        const body = await readJsonBody(request, MAX_BODY_BYTES.small);
        const ids = Array.isArray(body?.ids) ? body.ids.slice(0, 500).map(String) : [];
        if (ids.length === 0) return jsonResponse(request, env, { ok: true, updatedCount: 0 });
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
        return jsonResponse(request, env, { ok: true, updatedCount: batchUpdates.length });
      }


      if (request.method === 'POST' && path === '/api/audit') {
        const body = await readJsonBody(request, MAX_BODY_BYTES.small);
        const entry = body?.entry;
        if (!entry || !entry.id) {
          return jsonResponse(request, env, { ok: false, error: 'Missing audit entry' }, 400);
        }
        // Stamp the verified identity; client-supplied actor fields are not trusted.
        entry.actorEmployeeId = me.employeeId;
        stripSecrets(entry);
        await env.DB.prepare('INSERT OR IGNORE INTO audit_logs (id, timestamp, payload) VALUES (?, ?, ?)')
          .bind(String(entry.id), String(entry.timestamp || new Date().toISOString()), JSON.stringify(entry))
          .run();
        return jsonResponse(request, env, { ok: true });
      }

      if (request.method === 'POST' && path === '/api/notifications') {
        const body = await readJsonBody(request, MAX_BODY_BYTES.small);
        const item = body?.notification;
        if (!item || !item.id) {
          return jsonResponse(request, env, { ok: false, error: 'Missing notification item' }, 400);
        }
        stripSecrets(item);
        await env.DB.prepare(
          `INSERT INTO notifications (id, created_at, payload)
           VALUES (?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET payload = excluded.payload`
        )
          .bind(String(item.id), String(item.createdAt || new Date().toISOString()), JSON.stringify(item))
          .run();
        return jsonResponse(request, env, { ok: true });
      }

      return jsonResponse(request, env, { ok: false, error: 'Not found' }, 404);
    } catch (err) {
      if (err instanceof HttpError) {
        return jsonResponse(request, env, { ok: false, error: err.message }, err.status);
      }
      return jsonResponse(request, env, { ok: false, error: 'Internal error' }, 500);
    }
  },
};
