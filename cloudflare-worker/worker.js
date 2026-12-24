import {authenticate,login,getPlan,swap,credentials,safeguard,permitted,filteredState,absenceCover,adminOverview,resetPassword,directoryImport,forgotPassword,resetWithToken,setEmployeeEmail,setEmployeePhone,importPhones,campStudentLinks,campStudentSearch,campStudentAdd,campStudentDelete,campView,campBootstrap,campAttendance,campNoteAdd,campNoteDelete,campCoverAdd,campCoverDelete,campOverridesSave,campChecklistToggle,campChecklistAdd,campChecklistDelete,campSurveyAdd,campSurveyPublic,campSnapshotCreate,campSnapshotGet,campSnapshotDelete,campExport,campSheetPreview,CAMP_MANAGERS} from './access.js';

const ORIGIN='https://81fr.github.io';
const CORS_HEADERS = {
  'Access-Control-Allow-Origin': ORIGIN,
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Ops-Activity',
  'X-Content-Type-Options':'nosniff',
  'Vary':'Origin',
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
    const origin = request.headers.get('Origin');
    const denied = status => jsonResponse({ok:false,error:'تعذر تنفيذ الطلب.'},status);
    if (origin && origin!==ORIGIN) return denied(403);
    if (request.method==='OPTIONS')return new Response(null,{status:204,headers:CORS_HEADERS});
    const path=new URL(request.url).pathname;
    const post=request.method==='POST';
    if(!post && request.method!=='GET')return denied(405);
    try {
      if (!post && path==='/api/health')return jsonResponse({ok:true,backend:'cloudflare-d1',authVersion:2});
      let body={};
      if(post){
        if(!/^application\/json(?:;|$)/i.test(request.headers.get('content-type')||''))return denied(415);
        const limit=(path==='/api/login'||path==='/api/forgot-password'||path==='/api/reset-password-token')?2048:(path==='/api/state'||path==='/api/directory/import')?1900000:700000;
        if(Number(request.headers.get('Content-Length')||0)>limit)return denied(413);
        const bytes=await request.arrayBuffer();
        if(bytes.byteLength>limit)return denied(413);
        try {body=JSON.parse(new TextDecoder().decode(bytes));} catch{return denied(400);}
        if(!body||Array.isArray(body)||typeof body!=='object')return denied(400);
      }
      if(post&&path==='/api/login')return await login(env.DB,request,body,jsonResponse);
      if(post&&path==='/api/forgot-password')return await forgotPassword(env.DB,request,body,jsonResponse,env);
      if(post&&path==='/api/reset-password-token')return await resetWithToken(env.DB,request,body,jsonResponse);
      if(post&&path==='/api/camp/survey-public')return await campSurveyPublic(env.DB,request,body,jsonResponse);
      const ctx=await authenticate(request,env.DB);
      if(!ctx)return denied(401);
      const {actor,state}=ctx;
      if(post && path==='/api/session/activity')
        return jsonResponse({ok:true,sessionExpiresAt:ctx.sessionExpiresAt});
      if(ctx.mustChange && !(post && (path==='/api/credentials'||path==='/api/logout')))
        return jsonResponse({ok:false,mustChange:true,error:'يجب تغيير كلمة المرور قبل استخدام المنصة.'},403);
      if(post && path==='/api/logout'){
        await env.DB.prepare('DELETE FROM ops_sessions WHERE digest=?').bind(ctx.digest).run();
        return jsonResponse({ok:true});
      }
      if(post && path==='/api/timetable/swap')return await swap(env.DB,ctx,body,jsonResponse);
      if(post && path==='/api/credentials')return await credentials(env.DB,ctx,body,jsonResponse);
      if(post && path==='/api/absence/cover')return await absenceCover(env.DB,ctx,body,jsonResponse);
      if(!post && path==='/api/admin/overview')return await adminOverview(env.DB,ctx,jsonResponse);
      if(post && path==='/api/admin/reset-password')return await resetPassword(env.DB,ctx,body,jsonResponse);
      if(post && path==='/api/admin/set-email')return await setEmployeeEmail(env.DB,ctx,body,jsonResponse);
      if(post && path==='/api/admin/set-phone')return await setEmployeePhone(env.DB,ctx,body,jsonResponse);
      if(post && path==='/api/admin/import-phones')return await importPhones(env.DB,ctx,body,jsonResponse);
      if(post && path==='/api/directory/import')return await directoryImport(env.DB,ctx,body,jsonResponse);
      if(!post && path==='/api/camp/student-links')return await campStudentLinks(env.DB,ctx,jsonResponse);
      if(!post && path==='/api/camp/students')return await campStudentSearch(env.DB,ctx,new URL(request.url).searchParams.get('q')||'',jsonResponse);
      if(post && path==='/api/camp/student-links')return await campStudentAdd(env.DB,ctx,body,jsonResponse);
      if(post && path==='/api/camp/student-links/delete')return await campStudentDelete(env.DB,ctx,body,jsonResponse);
      if(!post && path==='/api/camp/bootstrap')return await campBootstrap(env.DB,ctx,jsonResponse);
      if(post && path==='/api/camp/view')return await campView(env.DB,ctx,jsonResponse);
      if(post && path==='/api/camp/attendance')return await campAttendance(env.DB,ctx,body,jsonResponse);
      if(post && path==='/api/camp/notes')return await campNoteAdd(env.DB,ctx,body,jsonResponse);
      if(post && path==='/api/camp/notes/delete')return await campNoteDelete(env.DB,ctx,body,jsonResponse);
      if(post && path==='/api/camp/covers')return await campCoverAdd(env.DB,ctx,body,jsonResponse);
      if(post && path==='/api/camp/covers/delete')return await campCoverDelete(env.DB,ctx,body,jsonResponse);
      if(post && path==='/api/camp/overrides')return await campOverridesSave(env.DB,ctx,body,jsonResponse);
      if(post && path==='/api/camp/checklist/toggle')return await campChecklistToggle(env.DB,ctx,body,jsonResponse);
      if(post && path==='/api/camp/checklist')return await campChecklistAdd(env.DB,ctx,body,jsonResponse);
      if(post && path==='/api/camp/checklist/delete')return await campChecklistDelete(env.DB,ctx,body,jsonResponse);
      if(post && path==='/api/camp/survey')return await campSurveyAdd(env.DB,ctx,body,jsonResponse);
      if(post && path==='/api/camp/snapshots')return await campSnapshotCreate(env.DB,ctx,body,jsonResponse);
      if(post && path==='/api/camp/snapshots/get')return await campSnapshotGet(env.DB,ctx,body,jsonResponse);
      if(post && path==='/api/camp/snapshots/delete')return await campSnapshotDelete(env.DB,ctx,body,jsonResponse);
      if(!post && path==='/api/camp/export')return await campExport(env.DB,ctx,jsonResponse);
      if(post && path==='/api/camp/sheet-preview')return await campSheetPreview(env.DB,ctx,jsonResponse);
      body=safeguard(body);
      if (request.method === 'GET' && path === '/api/bootstrap') {
        const [evRows,audRows,ntfRows,plan,roster]=await Promise.all([
          env.DB.prepare('SELECT payload FROM evaluations ORDER BY updated_at DESC LIMIT 3000').all(),
          permitted(actor,'view_audit_logs')?env.DB.prepare('SELECT payload FROM audit_logs ORDER BY timestamp DESC LIMIT 350').all():{results:[]},
          env.DB.prepare('SELECT payload FROM notifications ORDER BY created_at DESC LIMIT 150').all(),
          getPlan(env.DB,state),
          env.DB.prepare('SELECT id,name FROM ops_directory').all()
        ]);
        const wide=actor.role==='full_admin'||actor.accessScope==='club'||actor.accessScope==='system';
        const mine=item=>item.evaluatorEmployeeId===actor.id||item.evaluatedEmployeeId===actor.id;
        const relevant=item=>wide||mine(item)||(actor.accessScope==='department'&&actor.departmentId&&item.departmentId===actor.departmentId);
        const statePayload={...state,timetableDec2026:plan};
        if(!wide){
          statePayload.fieldVisits=(statePayload.fieldVisits||[]).filter(relevant);
          statePayload.tasks=(statePayload.tasks||[]).filter(t=>relevant(t)||t.assignedToEmployeeId===actor.id||t.createdByEmployeeId===actor.id);
          statePayload.deletedItems=(statePayload.deletedItems||[]).map(({id,entityId,entityType,isRestored})=>({id,entityId,entityType,isRestored}));
          delete statePayload.versionSnapshots;delete statePayload.localEvaluations;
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

        return jsonResponse(safeguard({
          ok:true,backend:'cloudflare-d1',authVersion:2,plan,sessionExpiresAt:ctx.sessionExpiresAt,
          directory:roster.results||[],state:statePayload,stateUpdatedAt:ctx.version,
          evaluations:evaluations.filter(relevant),auditLogs,
          notifications:notifications.filter(n=>
            (!n.targetEmployeeId||n.targetEmployeeId===actor.id)&&
            (!n.targetDeptId||n.targetDeptId===actor.departmentId)&&
            (!n.targetRole||n.targetRole==='all'||n.targetRole===actor.role||(n.targetRole==='admin'&&actor.isAdmin))),
          serverTime:new Date().toISOString()
        }));
      }

      if (request.method === 'POST' && path === '/api/state') {
        if(body.replaceExact||!body.payload||typeof body.payload!=='object'||Array.isArray(body.payload))return denied(400);
        if(['employees','timetableDec2026','timetablePlan','taqwiyahSchedule','weeklyCommitments'].some(k=>Object.hasOwn(body.payload,k)))return denied(403);
        const changes=filteredState(actor,body.payload,state);
        if(!Object.keys(changes).length)return jsonResponse({ok:true,unchanged:true,updatedAt:ctx.version});
        const merged=mergeStatePayload(state,changes);
        merged.employees=state.employees;
        const nowIso=new Date().toISOString();
        merged._cloudUpdatedAt=nowIso;
        const write=await env.DB.prepare('UPDATE ops_state SET payload=?,updated_by=?,updated_at=? WHERE doc_key=? AND updated_at=?')
          .bind(JSON.stringify(merged),actor.name,nowIso,'ops_overlay_v1',ctx.version).run();
        return write.meta.changes?jsonResponse({ok:true,updatedAt:nowIso}):denied(409);
      }

      if (request.method === 'POST' && path === '/api/evaluations/batch') {
        const items = Array.isArray(body?.items) ? body.items : [];
        if (items.length === 0 || items.length > 200) {
          return jsonResponse({ ok: false, error: 'items must be an array of 1..200 evaluations' }, 400);
        }

        if (items.some(item=>!item||typeof item!=='object'||item.isDeleted||
            (item.evaluatorEmployeeId&&item.evaluatorEmployeeId!==actor.id)))return denied(403);
        // Faisal 2026-12-24: once submitted, an evaluation cannot be
        // changed by its author (even after a department head evaluates);
        // heads/managers evaluate separately or may correct. Re-syncing
        // identical content stays allowed.
        const canCorrect=actor.role==='full_admin'||
          CAMP_MANAGERS.includes(actor.id)||permitted(actor,'manage_permissions');
        if(!canCorrect){
          const canon=o=>JSON.stringify(Object.fromEntries(Object.entries(o||{})
            .filter(([k])=>!['updatedAt','syncStatus','evaluatorName',
              'evaluatorUsername','_cloudInput'].includes(k))
            .sort(([a],[b])=>a<b?-1:1)));
          for(const raw of items){
            const dedupKey=String(raw.dedupKey||raw.id||'');
            if(!dedupKey)continue;
            const existing=await env.DB.prepare(
              'SELECT payload,is_deleted FROM evaluations WHERE dedup_key=?')
              .bind(dedupKey).first();
            if(existing&&!existing.is_deleted){
              let prev={}; try{prev=JSON.parse(existing.payload);}catch{}
              const incoming={...raw,id:prev.id||raw.id,
                evaluatorEmployeeId:actor.id};
              if(canon(prev)!==canon(incoming))
                return jsonResponse({ok:false,error:'هذا التقييم مرسل ولا يمكن تعديله بعد الإرسال. للتعديل راجع رئيس القسم أو الإدارة.'},409);
            }
          }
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
             updated_at = excluded.updated_at
             WHERE evaluations.is_deleted=0 AND json_extract(evaluations.payload,'$.evaluatorEmployeeId')=json_extract(excluded.payload,'$.evaluatorEmployeeId')`
        );

        const stmts = [];
        const savedIds = [];

        for (const raw of items) {
          if (!raw || typeof raw !== 'object') continue;
          const id = String(raw.id || `EVL-${crypto.randomUUID()}`);
          const dedupKey = String(raw.dedupKey || id);
          const cleanPayload = { ...raw, id, evaluatorEmployeeId:actor.id,evaluatorName:actor.name, evaluatorUsername:actor.username, syncStatus:'synced',updatedAt:nowIso };
          delete cleanPayload._cloudInput;
          savedIds.push(id);
          stmts.push(
            stmt.bind(
              id,
              dedupKey,
              String(raw.targetKind || 'supervision'),
              String(raw.evaluationDate || raw.execDate || nowIso.slice(0, 10)),
              String(raw.periodKey || raw.periodName || ''),
              actor.name,
              String(raw.evaluatedEmployeeName || raw.targetTitle || ''),
              raw.isDeleted ? 1 : 0,
              JSON.stringify(cleanPayload),
              String(raw.createdAt || nowIso),
              String(raw.updatedAt || nowIso)
            )
          );
        }

        if (stmts.length > 0) {
          const written=await env.DB.batch(stmts);
          if(written.some(x=>!x.meta.changes))return denied(409);
        }

        return jsonResponse({
          ok: true,
          savedCount: stmts.length,
          ids: savedIds,
          updatedAt: nowIso,
        });
      }

      if (request.method === 'POST' && (path === '/api/evaluations/delete' || path === '/api/evaluations/restore')) {
        if(!permitted(actor,path.endsWith('/delete')?'delete_evaluation':'restore_deleted'))return denied(403);
        if(!Array.isArray(body.ids)||body.ids.length>100)return denied(400);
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

      if (request.method === 'POST' && path === '/api/audit') {
        if(!body.entry || body.entry.entityType==='timetable_swap')return denied(400);
        const entry = {...body.entry,id:'AUD-'+crypto.randomUUID(),timestamp:new Date().toISOString(),
          actorEmployeeId:actor.id,actorName:actor.name,actorUsername:actor.username,actorRole:actor.role};
        if (!entry || !entry.id) {
          return jsonResponse({ ok: false, error: 'Missing audit entry' }, 400);
        }
        await env.DB.prepare('INSERT OR IGNORE INTO audit_logs (id, timestamp, payload) VALUES (?, ?, ?)')
          .bind(String(entry.id), String(entry.timestamp || new Date().toISOString()), JSON.stringify(entry))
          .run();
        return jsonResponse({ ok: true });
      }

      if (request.method === 'POST' && path === '/api/notifications') {
        const item = body.notification && {...body.notification,createdByEmployeeId:actor.id};
        if (!item || !item.id) {
          return jsonResponse({ ok: false, error: 'Missing notification item' }, 400);
        }
        await env.DB.prepare(
          `INSERT INTO notifications (id, created_at, payload)
           VALUES (?, ?, ?)
           ON CONFLICT(id) DO NOTHING`
        )
          .bind(String(item.id), String(item.createdAt || new Date().toISOString()), JSON.stringify(item))
          .run();
        return jsonResponse({ ok: true });
      }

      return jsonResponse({ ok: false, error: 'Not found' }, 404);
    } catch (err) {
      return denied(500);
    }
  },
};
