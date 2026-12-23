import {OPERATORS, active} from './roster.js?v=2026.12.23-14';
import {
  planCover, coverMessage, whatsappText, whatsappLink,
  weeklyReport, reportCsv, arabicDateLabel, periodNameOf,
  normalizePhone, waMeLink, parsePhoneRows, scheduleWhatsappText,
} from './opsPlusLogic.js?v=2026.12.23-14';

// Daily-operations dialog (absence cover, follow-up board, password reset,
// student directory import, weekly reports). Same factory pattern as
// SwapButton: the host injects its React instance, the ops context hook and
// the gateway api ({request, credentials}); request(path, opts) resolves to
// {ok, ...} and never throws for HTTP errors. The Worker re-checks every
// permission server-side; the gating here only mirrors it for display:
//   cover      -> operator | full_admin | approve_exception
//   overview   -> operator | full_admin | manage_permissions
//   passwords  -> full_admin | manage_permissions
//   directory  -> full_admin | manage_permissions
//   reports    -> anyone who can open the dialog (local state only)
export function opsPlusAccess(actor) {
  const id = actor?.employeeId || actor?.id;
  const admin = actor?.role === 'full_admin' || actor?.systemRole === 'full_admin' ||
    actor?.adminLevel === 'full_admin';
  const manage = admin || actor?.permissions?.manage_permissions === true;
  const approve = admin || actor?.permissions?.approve_exception === true;
  const operator = OPERATORS.includes(id);
  return {
    operator, admin, manage, approve,
    canOpen: operator || admin || manage || approve,
    tabs: {
      cover: operator || approve,
      overview: operator || manage,
      passwords: manage,
      directory: manage,
      whatsapp: manage,
      reports: operator || admin || manage || approve,
    },
  };
}

const TAB_LABELS = [
  ['cover', 'تغطية الغياب'],
  ['overview', 'لوحة المتابعة'],
  ['passwords', 'كلمات المرور'],
  ['directory', 'دليل الطلاب'],
  ['whatsapp', 'واتساب الجداول'],
  ['reports', 'تقارير أسبوعية'],
];

export function riyadhToday(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const get = (type) => parts.find((p) => p.type === type)?.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

function shiftDate(date, days) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Parse pasted/imported directory lines "المعرف,الاسم" (comma, tab or
 * semicolon separated; the name may itself contain commas). A header line
 * and blank lines are skipped, duplicate ids keep the last row (matching
 * the Worker). Returns {rows, invalid} where invalid counts skipped lines.
 */
export function parseDirectoryRows(text) {
  const byId = new Map();
  let invalid = 0;
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = /^([^,\t;]+)[,\t;](.+)$/.exec(line);
    if (!match) { invalid += 1; continue; }
    const id = match[1].trim().replace(/^"|"$/g, '');
    const name = match[2].trim().replace(/^"|"$/g, '').replace(/\s+/g, ' ');
    if (/^(id|المعرف|رقم الطالب|رقم)$/i.test(id) && /^(name|الاسم|اسم الطالب)$/i.test(name)) continue;
    if (!id || id.length > 64 || !name || name.length > 200) { invalid += 1; continue; }
    byId.set(id, name);
  }
  return {rows: [...byId.entries()].map(([id, name]) => ({id, name})), invalid};
}

async function copyText(text) {
  try {
    if (navigator?.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; }
  } catch { /* fall through to the textarea fallback */ }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const done = document.execCommand('copy');
    area.remove();
    return done;
  } catch { return false; }
}

export function createOpsPlus(React, useOps, api) {
  const h = React.createElement;
  return function OpsPlusButton() {
    const {state, currentUser} = useOps();
    const dialog = React.useRef(null);
    const busyRef = React.useRef(false);
    const [open, setOpen] = React.useState(false);
    const [tab, setTab] = React.useState('cover');
    const [busy, setBusyState] = React.useState(false);
    const [notice, setNotice] = React.useState('');
    const [error, setError] = React.useState('');
    // Cover tab
    const [coverDate, setCoverDate] = React.useState(() => riyadhToday());
    const [absentIds, setAbsentIds] = React.useState([]);
    const [search, setSearch] = React.useState('');
    const [plan, setPlan] = React.useState(null);
    const [approved, setApproved] = React.useState(false);
    const [message, setMessage] = React.useState('');
    // Overview / directory tabs
    const [overview, setOverview] = React.useState(null);
    const [overviewBusy, setOverviewBusy] = React.useState(false);
    const [dirText, setDirText] = React.useState('');
    const [dirResult, setDirResult] = React.useState('');
    const [phoneText, setPhoneText] = React.useState('');
    const [phoneResult, setPhoneResult] = React.useState('');
    // Passwords tab
    const [resetId, setResetId] = React.useState('');
    const [confirmingReset, setConfirmingReset] = React.useState(false);
    const [temporary, setTemporary] = React.useState(null);
    // Reports tab
    const [from, setFrom] = React.useState(() => shiftDate(riyadhToday(), -6));
    const [to, setTo] = React.useState(() => riyadhToday());

    const employees = Array.isArray(state?.employees) ? state.employees : [];
    // Mirror the Worker's checks, which read the stored employee record —
    // currentUser.permissions is a merged preset and can overstate access.
    const actor = employees.find((e) => e.id === currentUser?.employeeId) || currentUser;
    const access = opsPlusAccess(actor);
    const visibleTabs = TAB_LABELS.filter(([key]) => access.tabs[key]);
    const activeEmployees = employees.filter(active)
      .sort((a, b) => String(a.name || a.id).localeCompare(String(b.name || b.id), 'ar'));
    const nameOf = (id) => employees.find((e) => e.id === id)?.name || id;

    function setBusy(value) { busyRef.current = value; setBusyState(value); }
    function flash(text) { setError(''); setNotice(text); }
    function fail(text) { setNotice(''); setError(text); }

    async function loadOverview() {
      if (!api?.request || overviewBusy) return;
      setOverviewBusy(true);
      try {
        const result = await api.request('/api/admin/overview');
        if (!result?.ok) throw new Error(result?.error || 'تعذّر جلب لوحة المتابعة.');
        setOverview(result);
      } catch (err) { fail(err.message || 'تعذّر جلب لوحة المتابعة.'); }
      finally { setOverviewBusy(false); }
    }

    React.useEffect(() => {
      if (open && (tab === 'overview' || tab === 'directory' || tab === 'whatsapp') && !overview && !overviewBusy &&
          (access.tabs.overview || access.tabs.directory || access.tabs.whatsapp)) void loadOverview();
      // loadOverview is stable enough for this dialog; overview guards re-entry.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open, tab]);

    if (!access.canOpen || !visibleTabs.length) return null;
    const currentTab = access.tabs[tab] ? tab : visibleTabs[0][0];

    function show() {
      setNotice(''); setError(''); setTemporary(null); setConfirmingReset(false);
      if (!access.tabs[tab]) setTab(visibleTabs[0][0]);
      setOpen(true);
      dialog.current?.showModal();
    }
    function close() {
      setOpen(false);
      setTemporary(null); // a temporary password is shown once, never kept
      setConfirmingReset(false);
      dialog.current?.close();
    }

    // ---- Cover tab -------------------------------------------------------
    function toggleAbsent(id, checked) {
      setAbsentIds((prev) => checked ? [...new Set([...prev, id])] : prev.filter((x) => x !== id));
      setPlan(null); setApproved(false); setMessage('');
    }
    function suggest() {
      if (!absentIds.length) { fail('اختر غائبًا واحدًا على الأقل أولًا.'); return; }
      setError(''); setNotice('');
      setPlan(planCover(state, coverDate, absentIds));
      setApproved(false); setMessage('');
    }
    // Available substitutes for one planned lesson: active, not absent, and
    // not already teaching/covering another lesson in the same period.
    function candidatesFor(assignment) {
      const busyIds = new Set();
      for (const c of state?.weeklyCommitments || []) {
        if (!c || c.exactDate !== coverDate || c.isReserve || c.periodId !== assignment.periodId) continue;
        const ov = state?.commitmentOverrides?.[`${c.id}__${coverDate}`];
        if (ov?.cancelledForDate || ov?.suspendedForDate) continue;
        const lead = ov?.newLeadEmployeeId || c.leadEmployeeId || c.employeeId;
        if (lead) busyIds.add(lead);
        for (const id of c.participatingEmployeeIds || []) busyIds.add(id);
      }
      for (const other of plan?.assignments || []) {
        if (other.commitmentId !== assignment.commitmentId && other.periodId === assignment.periodId) {
          busyIds.add(other.substituteId);
        }
      }
      return activeEmployees.filter((e) =>
        !absentIds.includes(e.id) &&
        (e.id === assignment.substituteId || !busyIds.has(e.id)));
    }
    function changeSubstitute(commitmentId, substituteId) {
      setPlan((prev) => prev && ({
        ...prev,
        assignments: prev.assignments.map((a) => a.commitmentId === commitmentId
          ? {...a, substituteId, substituteName: nameOf(substituteId)} : a),
      }));
    }
    async function approveCover() {
      if (!plan?.assignments.length || busy) return;
      if (!api?.request) { fail('خدمة الحسابات الآمنة غير متاحة حاليًا.'); return; }
      setBusy(true); setError(''); setNotice('');
      try {
        const result = await api.request('/api/absence/cover', {
          method: 'POST',
          body: JSON.stringify({
            date: coverDate,
            assignments: plan.assignments.map(({commitmentId, absentId, substituteId}) =>
              ({commitmentId, absentId, substituteId})),
          }),
        });
        if (!result?.ok) throw new Error(result?.error || 'تعذّر اعتماد التغطية.');
        setApproved(true);
        setMessage(coverMessage(coverDate, plan.assignments, plan.uncovered, employees));
        flash('تم اعتماد التغطية وحفظها. حدّث الصفحة لتراها في لوحة المتابعة والجداول.');
      } catch (err) { fail(err.message || 'تعذّر اعتماد التغطية.'); }
      finally { setBusy(false); }
    }
    async function copyNotice(assignment) {
      const done = await copyText(whatsappText(assignment, coverDate));
      if (done) flash(`نُسخ نص إشعار ${assignment.substituteName}. لا رقم جوال مسجلًا له في المنصة، فأرسله يدويًا.`);
      else fail('تعذّر النسخ التلقائي. انسخ النص من رسالة المجموعة.');
    }

    function coverTab() {
      const query = search.trim();
      const listed = query
        ? activeEmployees.filter((e) => String(e.name || '').includes(query))
        : activeEmployees;
      return h('div', {className: 'op-section'},
        h('div', {className: 'ts-grid'},
          h('label', {className: 'ts-label'}, 'تاريخ الغياب',
            h('input', {type: 'date', className: 'form-input', value: coverDate, disabled: busy,
              onChange: (e) => { setCoverDate(e.target.value); setPlan(null); setApproved(false); setMessage(''); }})),
          h('label', {className: 'ts-label'}, 'بحث عن موظف',
            h('input', {type: 'search', className: 'form-input', value: search, placeholder: 'اكتب جزءًا من الاسم',
              onChange: (e) => setSearch(e.target.value)}))),
        h('fieldset', {className: 'op-fieldset'},
          h('legend', null, `الغائبون (${absentIds.length} مختار)`),
          h('div', {className: 'op-checklist'},
            listed.length ? listed.map((e) => h('label', {key: e.id, className: 'op-check'},
              h('input', {type: 'checkbox', checked: absentIds.includes(e.id), disabled: busy,
                onChange: (ev) => toggleAbsent(e.id, ev.target.checked)}),
              h('span', null, e.name || e.id)))
              : h('p', null, 'لا موظفين مطابقين للبحث.'))),
        h('div', {className: 'ts-actions'},
          h('button', {type: 'button', className: 'btn btn-primary', disabled: busy || !absentIds.length,
            onClick: suggest}, 'اقتراح البدلاء')),
        plan && h('section', {className: 'ts-preview', 'aria-label': 'إسنادات التغطية المقترحة'},
          h('strong', null, `بدلاء ${arabicDateLabel(coverDate)}`),
          !plan.assignments.length && !plan.uncovered.length &&
            h('p', null, 'لا حصص للغائبين المختارين في هذا اليوم تحتاج إلى بديل (أو أنها مغطاة/ملغاة أصلًا).'),
          plan.assignments.map((a) => {
            const substitute = employees.find((e) => e.id === a.substituteId);
            const link = whatsappLink(substitute, whatsappText(a, coverDate));
            return h('div', {key: a.commitmentId, className: 'ts-result'},
              h('b', null, `${a.periodName} · ${a.title || 'حصة'}`),
              h('span', null, `الغائب: ${a.absentName}${a.scope ? ` · ${a.scope}` : ''}${a.venue ? ` · ${a.venue}` : ''}`),
              h('label', {className: 'ts-label'}, 'البديل',
                h('select', {className: 'form-input', value: a.substituteId, disabled: busy || approved,
                  onChange: (e) => changeSubstitute(a.commitmentId, e.target.value)},
                  candidatesFor(a).map((e) => h('option', {key: e.id, value: e.id}, e.name || e.id)))),
              link
                ? h('a', {className: 'btn btn-secondary op-wa', href: link, target: '_blank', rel: 'noreferrer'},
                    `واتساب ${a.substituteName}`)
                : h('span', {className: 'op-inline'},
                    h('button', {type: 'button', className: 'btn btn-secondary',
                      onClick: () => void copyNotice(a)}, 'نسخ نص الإشعار'),
                    h('small', null, 'لا رقم جوال مسجلًا للبديل في المنصة.')));
          }),
          plan.uncovered.map((a) => h('p', {key: a.commitmentId, className: 'ts-alert'},
            `دون بديل: ${a.periodName} · ${a.title || 'حصة'} (الغائب: ${a.absentName}) — ${a.reason}.`)),
          plan.assignments.length > 0 && h('div', {className: 'ts-actions'},
            h('button', {type: 'button', className: 'btn btn-primary', disabled: busy || approved,
              onClick: () => void approveCover()},
              busy ? 'جارٍ الاعتماد…' : approved ? 'تم الاعتماد' : 'اعتماد التغطية وحفظها')),
          !plan.assignments.length && plan.uncovered.length > 0 && !message &&
            h('div', {className: 'ts-actions'},
              h('button', {type: 'button', className: 'btn btn-secondary',
                onClick: () => setMessage(coverMessage(coverDate, [], plan.uncovered, employees))},
                'عرض رسالة المجموعة')),
          message && h('div', {className: 'op-section'},
            h('label', {className: 'ts-label'}, 'رسالة المجموعة (جاهزة للنسخ)',
              h('textarea', {className: 'form-input op-textarea', readOnly: true, rows: 10, value: message})),
            h('div', {className: 'ts-actions'},
              h('button', {type: 'button', className: 'btn btn-secondary',
                onClick: async () => (await copyText(message)) ? flash('نُسخت رسالة المجموعة.') : fail('تعذّر النسخ التلقائي. حدّد النص وانسخه يدويًا.')},
                'نسخ الرسالة')))));
    }

    // ---- Overview tab ----------------------------------------------------
    function todayCovers() {
      const today = riyadhToday();
      const commitments = Array.isArray(state?.weeklyCommitments) ? state.weeklyCommitments : [];
      const covers = [];
      for (const [key, ov] of Object.entries(state?.commitmentOverrides || {})) {
        if (!key.endsWith(`__${today}`) || !ov?.newLeadEmployeeId ||
            ov.cancelledForDate || ov.suspendedForDate) continue;
        const commitmentId = key.slice(0, key.length - today.length - 2);
        const c = commitments.find((x) => x?.id === commitmentId && x.exactDate === today) ||
          commitments.find((x) => x?.id === commitmentId);
        covers.push({
          key, commitment: c, substituteId: ov.newLeadEmployeeId,
          absentId: c?.leadEmployeeId || c?.employeeId || null,
        });
      }
      const usedSubstitutes = new Set(covers.map((c) => c.substituteId));
      const unusedReserve = commitments.filter((c) =>
        c?.exactDate === today && c.isReserve &&
        !usedSubstitutes.has(c.leadEmployeeId || c.employeeId));
      return {today, covers, unusedReserve};
    }
    function overviewTab() {
      const {today, covers, unusedReserve} = todayCovers();
      return h('div', {className: 'op-section'},
        h('div', {className: 'ts-actions'},
          h('button', {type: 'button', className: 'btn btn-secondary', disabled: overviewBusy,
            onClick: () => void loadOverview()},
            overviewBusy ? 'جارٍ التحديث…' : 'تحديث اللوحة')),
        overviewBusy && !overview && h('p', null, 'جارٍ جلب بيانات المتابعة…'),
        overview && h('section', {className: 'ts-preview'},
          h('strong', null, 'كلمات المرور الافتراضية'),
          h('p', null, `غيّر كلمته: ${overview.changedCount} من ${overview.totalAccounts} حسابًا. ` +
            `تبقّى: ${(overview.mustChange || []).length}.`),
          (overview.mustChange || []).length > 0
            ? h('ul', {className: 'op-list'}, overview.mustChange.map((row) =>
                h('li', {key: row.employeeId}, `${row.name || row.employeeId} (@${row.username})`)))
            : h('p', {className: 'ts-ok'}, 'الجميع غيّروا كلماتهم الافتراضية.'),
          h('p', null, `سجلات دليل الطلاب الحالية: ${overview.directoryCount}.`)),
        overview && access.tabs.passwords && h('section', {className: 'ts-preview'},
          h('strong', null, `طلبات إعادة تعيين كلمة السر (${(overview.resetRequests || []).length})`),
          (overview.resetRequests || []).length > 0
            ? h('ul', {className: 'op-list'}, overview.resetRequests.map((row) =>
                h('li', {key: row.employeeId},
                  `${row.name || row.employeeId} (@${row.username}) — طلبها ${row.hits} مرة، آخرها ` +
                  `${new Date(row.requestedAt).toLocaleString('ar-SA', {timeZone: 'Asia/Riyadh'})} `,
                  h('button', {type: 'button', className: 'btn btn-sm btn-primary',
                    onClick: () => { setResetId(row.employeeId); setConfirmingReset(false);
                      setTemporary(null); setTab('passwords');
                      flash(`اخترنا ${row.name || row.employeeId} في تبويب كلمات المرور: اضغط إعادة التعيين ثم التأكيد، ويُغلق طلبه تلقائيًا.`); }},
                    'إعادة تعيين كلمة السر'))))
            : h('p', {className: 'ts-ok'}, 'لا طلبات إعادة تعيين مفتوحة.')),
        h('section', {className: 'ts-preview'},
          h('strong', null, `تغطيات اليوم (${arabicDateLabel(today)}): ${covers.length}`),
          covers.length
            ? h('ul', {className: 'op-list'}, covers.map((cover) => h('li', {key: cover.key},
                `${cover.commitment ? periodNameOf(cover.commitment) : ''} · ` +
                `${cover.commitment?.title || 'حصة'} — الغائب: ${cover.absentId ? nameOf(cover.absentId) : 'غير معروف'}، ` +
                `البديل: ${nameOf(cover.substituteId)}`)))
            : h('p', null, 'لا تغطيات مسجلة اليوم حتى الآن.'),
          unusedReserve.length > 0 && h('p', {className: 'ts-alert'},
            `تنبيه: ${unusedReserve.length} حصة احتياط اليوم لم يُستخدم صاحبها بديلًا بعد: ` +
            unusedReserve.map((c) => `${periodNameOf(c)} (${nameOf(c.leadEmployeeId || c.employeeId)})`).join('، ') + '.'),
          h('p', null, 'ملاحظة: الغياب غير المسجل في المنصة لا يظهر هنا؛ فلا يمكن الجزم بوجود حصص غائبين دون بديل إلا بعد تسجيل الغياب وتغطيته من تبويب «تغطية الغياب».')));
    }

    // ---- Passwords tab ---------------------------------------------------
    async function resetPassword() {
      if (!resetId || busy) return;
      if (!confirmingReset) { setConfirmingReset(true); return; }
      if (!api?.request) { fail('خدمة الحسابات الآمنة غير متاحة حاليًا.'); return; }
      setBusy(true); setError(''); setNotice(''); setTemporary(null);
      try {
        const result = await api.request('/api/admin/reset-password', {
          method: 'POST', body: JSON.stringify({employeeId: resetId}),
        });
        if (!result?.ok || !result.temporaryPassword) {
          throw new Error(result?.error || 'تعذّرت إعادة تعيين كلمة المرور.');
        }
        setTemporary({employeeId: resetId, name: nameOf(resetId),
          username: result.username, password: result.temporaryPassword});
        setOverview(null); // must-change counts changed; refetch on demand
        flash('أُعيد تعيين كلمة المرور. انسخ الكلمة المؤقتة الآن وسلّمها لصاحبها.');
      } catch (err) { fail(err.message || 'تعذّرت إعادة تعيين كلمة المرور.'); }
      finally { setBusy(false); setConfirmingReset(false); }
    }
    function passwordsTab() {
      return h('div', {className: 'op-section'},
        h('p', null, 'إعادة التعيين تولّد كلمة مؤقتة وتُلغي جلسات الموظف الحالية، ويُجبر على تغييرها عند أول دخول.'),
        h('label', {className: 'ts-label'}, 'الموظف',
          h('select', {className: 'form-input', value: resetId, disabled: busy,
            onChange: (e) => { setResetId(e.target.value); setConfirmingReset(false); setTemporary(null); }},
            h('option', {value: ''}, 'اختر الموظف'),
            activeEmployees.map((e) => h('option', {key: e.id, value: e.id},
              `${e.name || e.id}${e.username ? ` (@${e.username})` : ''}`)))),
        resetId === currentUser?.employeeId && h('p', {className: 'ts-alert'},
          'تنبيه: هذا حسابك أنت؛ بعد إعادة التعيين ستُجبر على تغيير الكلمة عند الدخول التالي.'),
        confirmingReset && h('p', {className: 'ts-alert'},
          `هل تؤكد إعادة تعيين كلمة مرور ${nameOf(resetId)}؟ لن تعمل كلمته الحالية بعدها.`),
        h('div', {className: 'ts-actions'},
          h('button', {type: 'button', className: 'btn btn-primary', disabled: busy || !resetId,
            onClick: () => void resetPassword()},
            busy ? 'جارٍ إعادة التعيين…' : confirmingReset ? 'تأكيد إعادة التعيين' : 'إعادة تعيين كلمة المرور'),
          confirmingReset && h('button', {type: 'button', className: 'btn btn-secondary', disabled: busy,
            onClick: () => setConfirmingReset(false)}, 'تراجع')),
        temporary && h('section', {className: 'ts-preview'},
          h('strong', null, `الكلمة المؤقتة لـ${temporary.name} (@${temporary.username})`),
          h('code', {className: 'op-code', dir: 'ltr'}, temporary.password),
          h('p', {className: 'ts-alert'},
            'تُعرض هذه الكلمة مرة واحدة فقط ولن تظهر مجددًا بعد إغلاق النافذة. سيُجبر صاحبها على تغييرها عند أول دخول.'),
          h('div', {className: 'ts-actions'},
            h('button', {type: 'button', className: 'btn btn-secondary',
              onClick: async () => (await copyText(temporary.password)) ? flash('نُسخت الكلمة المؤقتة.') : fail('تعذّر النسخ التلقائي. انسخها يدويًا الآن.')},
              'نسخ الكلمة المؤقتة'))));
    }

    // ---- Directory tab ---------------------------------------------------
    const parsed = parseDirectoryRows(dirText);
    async function importDirectory() {
      if (!parsed.rows.length || busy) return;
      if (parsed.rows.length > 2000) { fail('الحد الأقصى 2000 سجل في الاستيراد الواحد. قسّم القائمة.'); return; }
      if (!api?.request) { fail('خدمة الحسابات الآمنة غير متاحة حاليًا.'); return; }
      setBusy(true); setError(''); setNotice(''); setDirResult('');
      try {
        const result = await api.request('/api/directory/import', {
          method: 'POST', body: JSON.stringify({rows: parsed.rows}),
        });
        if (!result?.ok) throw new Error(result?.error || 'تعذّر استيراد الدليل.');
        setDirResult(`تم استيراد ${result.imported} سجلًا. إجمالي الدليل الآن ${result.total} سجلًا.`);
        setOverview((prev) => prev && {...prev, directoryCount: result.total});
        flash('اكتمل استيراد دليل الطلاب.');
      } catch (err) { fail(err.message || 'تعذّر استيراد الدليل.'); }
      finally { setBusy(false); }
    }
    function directoryTab() {
      return h('div', {className: 'op-section'},
        h('p', null, overview
          ? `سجلات الدليل الحالية: ${overview.directoryCount}.`
          : overviewBusy ? 'جارٍ جلب عدد سجلات الدليل…' : 'عدد سجلات الدليل غير متاح حاليًا.'),
        h('p', null, 'المصدر الحالي في المنصة ناقص ولا يحتوي أسماء الطلاب الكاملة، فيلزم لصق القائمة من سجل الجمعية: سطر لكل طالب بصيغة «المعرف,الاسم». الاستيراد يضيف ويحدّث بالمعرف ولا يحذف ما ليس في القائمة.'),
        h('label', {className: 'ts-label'}, 'لصق أسطر الدليل (المعرف,الاسم)',
          h('textarea', {className: 'form-input op-textarea', rows: 8, value: dirText, disabled: busy,
            placeholder: 'مثال:\n1001,اسم الطالب الكامل\n1002,اسم طالب آخر',
            onChange: (e) => { setDirText(e.target.value); setDirResult(''); }})),
        h('label', {className: 'ts-label'}, 'أو اختيار ملف CSV/نصي',
          h('input', {type: 'file', accept: '.csv,.txt,text/csv,text/plain', disabled: busy,
            onChange: async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              try { setDirText(await file.text()); setDirResult(''); }
              catch { fail('تعذّرت قراءة الملف.'); }
            }})),
        dirText.trim() && h('p', null,
          `معاينة: ${parsed.rows.length} سجلًا صالحًا للاستيراد` +
          (parsed.invalid ? `، وتخطّي ${parsed.invalid} سطرًا غير صالح` : '') +
          (parsed.rows.length > 2000 ? ' — يتجاوز حد 2000 سجل للاستيراد الواحد.' : '.')),
        h('div', {className: 'ts-actions'},
          h('button', {type: 'button', className: 'btn btn-primary',
            disabled: busy || !parsed.rows.length || parsed.rows.length > 2000,
            onClick: () => void importDirectory()},
            busy ? 'جارٍ الاستيراد…' : 'استيراد الدليل')),
        dirResult && h('p', {className: 'ts-ok', role: 'status'}, dirResult));
    }


    // ---- WhatsApp schedules tab (free wa.me links, sent manually) -------
    const parsedPhones = parsePhoneRows(phoneText, activeEmployees);
    async function importPhones() {
      if (!parsedPhones.rows.length || busy) return;
      if (!api?.request) { fail('خدمة الحسابات الآمنة غير متاحة حاليًا.'); return; }
      setBusy(true); setError(''); setNotice(''); setPhoneResult('');
      try {
        const result = await api.request('/api/admin/import-phones', {
          method: 'POST',
          body: JSON.stringify({rows: parsedPhones.rows.map((r) =>
            ({key: r.employeeId, phone: r.phone}))}),
        });
        if (!result?.ok) throw new Error(result?.error || 'تعذّر استيراد الأرقام.');
        setOverview((prev) => prev && {...prev,
          phones: {...(prev.phones || {}), ...(result.phones || {})}});
        setPhoneResult(`تم حفظ أرقام ${result.imported} موظفًا.`);
        flash('اكتمل استيراد أرقام الجوال.');
      } catch (err) { fail(err.message || 'تعذّر استيراد الأرقام.'); }
      finally { setBusy(false); }
    }
    function whatsappTab() {
      const phones = overview?.phones || {};
      const withPhone = activeEmployees.filter((e) => normalizePhone(phones[e.id]));
      const withoutPhone = activeEmployees.filter((e) => !normalizePhone(phones[e.id]));
      return h('div', {className: 'op-section'},
        h('p', null, 'روابط واتساب مجانية: كل رابط يفتح محادثة الموظف ورسالة جدوله جاهزة، وتضغط إرسال بنفسك. لا إرسال تلقائي. الأرقام لا تظهر إلا للمدير/مدير الصلاحيات.'),
        h('label', {className: 'ts-label'},
          'استيراد أرقام جماعي — سطر لكل موظف: اسم المستخدم أو EMP، الرقم',
          h('textarea', {className: 'form-input op-textarea', rows: 6, value: phoneText, disabled: busy,
            dir: 'ltr', placeholder: 'emp03, 05xxxxxxxx\nfaisal, 05xxxxxxxx',
            onChange: (e) => { setPhoneText(e.target.value); setPhoneResult(''); }})),
        phoneText.trim() && h('p', null,
          `معاينة: ${parsedPhones.rows.length} رقمًا صالحًا` +
          (parsedPhones.invalid ? `، وتخطّي ${parsedPhones.invalid} سطرًا غير صالح/غير معروف` : '') + '.',
          parsedPhones.rows.length > 0 && h('span', null,
            ' ' + parsedPhones.rows.map((r) => r.name).join('، ') + '.')),
        h('div', {className: 'ts-actions'},
          h('button', {type: 'button', className: 'btn btn-primary',
            disabled: busy || !parsedPhones.rows.length,
            onClick: () => void importPhones()},
            busy ? 'جارٍ الحفظ…' : 'حفظ الأرقام'),
          h('button', {type: 'button', className: 'btn btn-secondary', disabled: overviewBusy,
            onClick: () => void loadOverview()}, 'تحديث القائمة')),
        phoneResult && h('p', {className: 'ts-ok', role: 'status'}, phoneResult),
        overviewBusy && !overview && h('p', null, 'جارٍ جلب الأرقام المسجلة…'),
        h('section', {className: 'ts-preview'},
          h('strong', null, `إرسال جداول الجميع (${withPhone.length} لهم أرقام)`),
          withPhone.length
            ? h('ul', {className: 'op-list'}, withPhone.map((e) =>
                h('li', {key: e.id}, `${e.name || e.id} `,
                  h('a', {className: 'btn btn-sm btn-secondary op-wa',
                    href: waMeLink(phones[e.id], scheduleWhatsappText(state, e)),
                    target: '_blank', rel: 'noreferrer'},
                    'إرسال الجدول واتساب'))))
            : h('p', null, 'لا أرقام مسجلة بعد. الصق الأرقام أعلاه أو أضف رقم كل موظف من صفحة الموظفين (زر «كلمة السر»).')),
        h('section', {className: 'ts-preview'},
          h('strong', null, `ينقصهم رقم (${withoutPhone.length})`),
          withoutPhone.length
            ? h('p', null, withoutPhone.map((e) =>
                `${e.name || e.id}${e.username ? ` (@${e.username})` : ''}`).join('، ') + '.')
            : h('p', {className: 'ts-ok'}, 'كل الموظفين لهم أرقام مسجلة.')));
    }

    // ---- Reports tab -----------------------------------------------------
    function reportRows() {
      try { return {rows: weeklyReport(state, {from, to})}; }
      catch (err) { return {rows: [], error: err.message}; }
    }
    function downloadCsv(rows) {
      const blob = new Blob([reportCsv(rows)], {type: 'text/csv;charset=utf-8'});
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `تقرير-أسبوعي-${from}-${to}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    function reportsTab() {
      const {rows, error: rangeError} = reportRows();
      const summary = [
        `*التقرير الأسبوعي* من ${arabicDateLabel(from)} إلى ${arabicDateLabel(to)}:`,
        ...rows.map((r) => `• ${r.departmentName}: ${r.lessons} حصة، ${r.reserveLessons} احتياط، ` +
          `${r.coveredAbsences} غياب مغطى، ${r.evaluations} تقييم` +
          (r.avgEvaluationPercent == null ? '' : `، متوسط التقييم ${r.avgEvaluationPercent.toFixed(1)}٪`)),
      ].join('\n');
      return h('div', {className: 'op-section'},
        h('div', {className: 'ts-grid'},
          h('label', {className: 'ts-label'}, 'من تاريخ',
            h('input', {type: 'date', className: 'form-input', value: from,
              onChange: (e) => setFrom(e.target.value)})),
          h('label', {className: 'ts-label'}, 'إلى تاريخ',
            h('input', {type: 'date', className: 'form-input', value: to,
              onChange: (e) => setTo(e.target.value)}))),
        rangeError
          ? h('p', {className: 'ts-alert'}, 'نطاق التقرير غير صالح: تأكد أن تاريخ البداية قبل النهاية.')
          : h('div', {className: 'op-tablewrap'},
              h('table', {className: 'op-table'},
                h('thead', null, h('tr', null,
                  ['القسم', 'الحصص', 'الاحتياط', 'غياب مغطى', 'التقييمات', 'متوسط التقييم %']
                    .map((label) => h('th', {key: label}, label)))),
                h('tbody', null, rows.map((r) => h('tr', {key: r.departmentId || r.departmentName},
                  h('td', null, r.departmentName),
                  h('td', null, r.lessons), h('td', null, r.reserveLessons),
                  h('td', null, r.coveredAbsences), h('td', null, r.evaluations),
                  h('td', null, r.avgEvaluationPercent == null ? '—' : r.avgEvaluationPercent.toFixed(1))))))),
        !rangeError && h('div', {className: 'ts-actions'},
          h('button', {type: 'button', className: 'btn btn-primary', onClick: () => downloadCsv(rows)},
            'تنزيل CSV'),
          h('button', {type: 'button', className: 'btn btn-secondary',
            onClick: async () => (await copyText(summary)) ? flash('نُسخ ملخص التقرير.') : fail('تعذّر النسخ التلقائي.')},
            'نسخ ملخص نصي')));
    }

    const tabContent = {
      cover: coverTab, overview: overviewTab, passwords: passwordsTab,
      directory: directoryTab, whatsapp: whatsappTab, reports: reportsTab,
    }[currentTab];

    return h(React.Fragment, null,
      h('button', {type: 'button', className: 'btn btn-teal ts-trigger', onClick: show},
        h('span', {'aria-hidden': true}, '☰'), 'التشغيل اليومي'),
      h('dialog', {ref: dialog, dir: 'rtl', className: 'ts-dialog op-dialog',
        'aria-label': 'التشغيل اليومي',
        onCancel: (event) => { if (busyRef.current) event.preventDefault(); else close(); }},
        h('div', {className: 'ts-inner'},
          h('h2', null, 'التشغيل اليومي'),
          h('div', {className: 'op-tabs', role: 'tablist', 'aria-label': 'أقسام التشغيل اليومي'},
            visibleTabs.map(([key, label]) => h('button', {
              key, type: 'button', role: 'tab', 'aria-selected': currentTab === key,
              className: 'op-tab' + (currentTab === key ? ' op-tab-active' : ''),
              disabled: busy,
              onClick: () => { setTab(key); setNotice(''); setError(''); if (key !== 'passwords') setTemporary(null); },
            }, label))),
          error && h('p', {role: 'alert', className: 'ts-alert'}, error),
          notice && h('p', {role: 'status', className: 'ts-ok'}, notice),
          tabContent(),
          h('div', {className: 'ts-actions'},
            h('button', {type: 'button', className: 'btn btn-secondary', disabled: busy, onClick: close},
              'إغلاق')))));
  };
}

let overviewPromise = null;
function overviewCache(api) {
  if (!overviewPromise) {
    overviewPromise = api.request('/api/admin/overview')
      .catch((err) => { overviewPromise = null; throw err; });
  }
  return overviewPromise;
}
function clearOverviewCache() { overviewPromise = null; }

// Per-employee password button for the employees page: managers
// (full_admin / manage_permissions, re-checked server-side) reset any
// employee to a generated or manager-set temporary password shown once;
// an employee sees the same button on their own row to change their own
// password with the current one.
export function createEmployeePasswordButton(React, useOps, api) {
  const h = React.createElement;
  return function EmployeePasswordButton({employee}) {
    const {state, currentUser} = useOps();
    const dialog = React.useRef(null);
    const [busy, setBusy] = React.useState(false);
    const [error, setError] = React.useState('');
    const [notice, setNotice] = React.useState('');
    const [mode, setMode] = React.useState('generate');
    const [custom, setCustom] = React.useState('');
    const [current, setCurrent] = React.useState('');
    const [next, setNext] = React.useState('');
    const [confirmNext, setConfirmNext] = React.useState('');
    const [temporary, setTemporary] = React.useState(null);
    const [email, setEmail] = React.useState('');
    const [emailLoaded, setEmailLoaded] = React.useState(false);
    const [phone, setPhone] = React.useState('');
    const [savedPhone, setSavedPhone] = React.useState('');
    const employees = Array.isArray(state?.employees) ? state.employees : [];
    const actor = employees.find((e) => e.id === currentUser?.employeeId) || currentUser;
    const manage = opsPlusAccess(actor).manage;
    const self = employee?.id && employee.id === currentUser?.employeeId;
    React.useEffect(() => {
      if (!manage || !employee?.id || !api?.request) return;
      let alive = true;
      overviewCache(api).then((result) => {
        if (alive && result?.ok) {
          setPhone(result.phones?.[employee.id] || '');
          setSavedPhone(result.phones?.[employee.id] || '');
          setEmail(result.emails?.[employee.id] || '');
          setEmailLoaded(true);
        }
      }).catch(() => {});
      return () => { alive = false; };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [employee?.id, manage]);
    if (!employee?.id || (!manage && !self)) return null;

    function open() {
      setError(''); setNotice(''); setTemporary(null);
      setCustom(''); setCurrent(''); setNext(''); setConfirmNext('');
      setMode(manage ? 'generate' : 'self');
      dialog.current?.showModal?.();
      if (manage && !emailLoaded && api?.request) {
        api.request('/api/admin/overview').then((result) => {
          if (result?.ok) { setEmail(result.emails?.[employee.id] || ''); setPhone(result.phones?.[employee.id] || ''); setSavedPhone(result.phones?.[employee.id] || ''); setEmailLoaded(true); }
        }).catch(() => {});
      }
    }
    async function saveEmail() {
      if (busy) return;
      setError(''); setNotice('');
      const value = email.trim().toLowerCase();
      if (value && !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]{2,}$/.test(value)) {
        setError('صيغة البريد الإلكتروني غير صحيحة.'); return;
      }
      setBusy(true);
      try {
        const result = await api.request('/api/admin/set-email', {
          method: 'POST', body: JSON.stringify({employeeId: employee.id, email: value}),
        });
        if (!result?.ok) throw new Error(result?.error || 'تعذّر حفظ البريد الإلكتروني.');
        setEmail(result.email || ''); setEmailLoaded(true);
        setNotice(result.email
          ? 'تم ربط البريد الإلكتروني بالحساب. سيصله رابط إعادة التعيين عند طلب «نسيت كلمة السر؟».'
          : 'تمت إزالة البريد الإلكتروني من الحساب.');
      } catch (err) { setError(err.message || 'تعذّر حفظ البريد الإلكتروني.'); }
      finally { setBusy(false); }
    }
    async function savePhone() {
      if (busy) return;
      setError(''); setNotice('');
      const value = phone.trim();
      if (value && !normalizePhone(value)) {
        setError('رقم الجوال غير صحيح: أدخل رقمًا سعوديًا بصيغة 05xxxxxxxx.'); return;
      }
      setBusy(true);
      try {
        const result = await api.request('/api/admin/set-phone', {
          method: 'POST', body: JSON.stringify({employeeId: employee.id, phone: value}),
        });
        if (!result?.ok) throw new Error(result?.error || 'تعذّر حفظ رقم الجوال.');
        setPhone(result.phone || ''); setSavedPhone(result.phone || '');
        clearOverviewCache();
        setNotice(result.phone
          ? 'تم حفظ رقم الجوال. صار زر «إرسال الجدول واتساب» ظاهرًا بجانب الموظف.'
          : 'تمت إزالة رقم الجوال.');
      } catch (err) { setError(err.message || 'تعذّر حفظ رقم الجوال.'); }
      finally { setBusy(false); }
    }
    function close() { if (!busy) { setTemporary(null); dialog.current?.close?.(); } }
    async function submit() {
      if (busy) return;
      setError(''); setNotice('');
      if (mode === 'custom' && (custom.trim().length < 8 || custom.length > 128)) {
        setError('الكلمة المؤقتة يجب أن تكون 8 إلى 128 حرفًا.'); return;
      }
      if (mode === 'self') {
        if (!current) { setError('أدخل كلمة المرور الحالية.'); return; }
        if (next.trim().length < 8 || next.length > 128) {
          setError('كلمة المرور الجديدة يجب أن تكون 8 إلى 128 حرفًا.'); return;
        }
        if (next === current) { setError('الجديدة مطابقة للحالية: اختر كلمة مختلفة.'); return; }
        if (next !== confirmNext) { setError('تأكيد كلمة المرور غير مطابق.'); return; }
      }
      setBusy(true);
      try {
        if (mode === 'self') {
          const result = await api.credentials(
            {action: 'self', currentPassword: current, newPassword: next});
          if (!result?.ok) throw new Error(result?.error || 'تعذّر تغيير كلمة المرور.');
          setCurrent(''); setNext(''); setConfirmNext('');
          setNotice('تم تغيير كلمة المرور بنجاح.');
        } else {
          const result = await api.request('/api/admin/reset-password', {
            method: 'POST',
            body: JSON.stringify({employeeId: employee.id,
              ...(mode === 'custom' ? {customPassword: custom} : {})}),
          });
          if (!result?.ok) throw new Error(result?.error || 'تعذّرت إعادة تعيين كلمة المرور.');
          setCustom('');
          if (result.temporaryPassword) {
            setTemporary({username: result.username, password: result.temporaryPassword});
            setNotice('أُعيد تعيين كلمة المرور. انسخ الكلمة المؤقتة الآن وسلّمها لصاحبها.');
          } else {
            setNotice(`تم ضبط الكلمة المؤقتة التي حددتها لـ${employee.name || employee.id} (@${result.username})، وسيغيّرها إجباريًا عند أول دخول.`);
          }
        }
      } catch (err) { setError(err.message || 'تعذر تنفيذ الطلب.'); }
      finally { setBusy(false); }
    }

    return h(React.Fragment, null,
      manage && normalizePhone(savedPhone) && h('a', {
        className: 'btn btn-sm btn-secondary op-wa',
        href: waMeLink(savedPhone, scheduleWhatsappText(state, employee)),
        target: '_blank', rel: 'noreferrer',
        title: 'يفتح واتساب الموظف ورسالة جدوله جاهزة'},
        'إرسال الجدول واتساب'),
      h('button', {type: 'button', className: 'btn btn-sm btn-secondary', onClick: open,
        title: manage ? 'إعادة تعيين كلمة سر الموظف' : 'تغيير كلمة السر'},
        h('span', null, manage ? 'كلمة السر' : 'تغيير كلمة السر')),
      h('dialog', {ref: dialog, dir: 'rtl', className: 'ts-dialog op-dialog',
        'aria-label': `كلمة سر ${employee.name || employee.id}`,
        onCancel: (event) => { if (busy) event.preventDefault(); else setTemporary(null); }},
        h('div', {className: 'ts-inner'},
          h('h2', null, manage
            ? `إعادة تعيين كلمة سر ${employee.name || employee.id}`
            : 'تغيير كلمة السر'),
          error && h('p', {role: 'alert', className: 'ts-alert'}, error),
          notice && h('p', {role: 'status', className: 'ts-ok'}, notice),
          manage && h('div', {className: 'op-section'},
            h('p', null, 'إعادة التعيين تُلغي جلسات الموظف الحالية، ويُجبر على تغيير الكلمة المؤقتة عند أول دخول.'),
            h('label', {className: 'ts-label'},
              h('input', {type: 'radio', name: `pw-mode-${employee.id}`, checked: mode === 'generate',
                onChange: () => setMode('generate')}), ' توليد كلمة مؤقتة تلقائيًا'),
            h('label', {className: 'ts-label'},
              h('input', {type: 'radio', name: `pw-mode-${employee.id}`, checked: mode === 'custom',
                onChange: () => setMode('custom')}), ' أضبط كلمة مؤقتة بنفسي'),
            mode === 'custom' && h('label', {className: 'ts-label'}, 'الكلمة المؤقتة (8 أحرف على الأقل)',
              h('input', {type: 'text', className: 'form-input', dir: 'ltr', value: custom,
                autoComplete: 'off', onChange: (e) => setCustom(e.target.value)})),
            self && h('label', {className: 'ts-label'},
              h('input', {type: 'radio', name: `pw-mode-${employee.id}`, checked: mode === 'self',
                onChange: () => setMode('self')}), ' تغيير كلمتي الحالية بنفسي'),
            h('label', {className: 'ts-label'}, 'البريد الإلكتروني (لإعادة التعيين بالإيميل)',
              h('input', {type: 'email', className: 'form-input', dir: 'ltr', value: email,
                autoComplete: 'off', placeholder: 'name@example.com',
                onChange: (e) => setEmail(e.target.value)})),
            h('div', {className: 'ts-actions'},
              h('button', {type: 'button', className: 'btn btn-secondary', disabled: busy,
                onClick: () => void saveEmail()}, 'حفظ البريد الإلكتروني')),
            h('label', {className: 'ts-label'}, 'رقم الجوال (لإرسال الجدول واتساب)',
              h('input', {type: 'tel', className: 'form-input', dir: 'ltr', value: phone,
                autoComplete: 'off', placeholder: '05xxxxxxxx',
                onChange: (e) => setPhone(e.target.value)})),
            h('div', {className: 'ts-actions'},
              h('button', {type: 'button', className: 'btn btn-secondary', disabled: busy,
                onClick: () => void savePhone()}, 'حفظ رقم الجوال'),
              normalizePhone(savedPhone) && h('a', {
                className: 'btn btn-secondary op-wa',
                href: waMeLink(savedPhone, scheduleWhatsappText(state, employee)),
                target: '_blank', rel: 'noreferrer'}, 'إرسال الجدول واتساب'))),
          mode === 'self' && h('div', {className: 'op-section'},
            h('label', {className: 'ts-label'}, 'كلمة المرور الحالية',
              h('input', {type: 'password', className: 'form-input', value: current,
                autoComplete: 'current-password', onChange: (e) => setCurrent(e.target.value)})),
            h('label', {className: 'ts-label'}, 'كلمة المرور الجديدة (8 أحرف على الأقل)',
              h('input', {type: 'password', className: 'form-input', value: next,
                autoComplete: 'new-password', onChange: (e) => setNext(e.target.value)})),
            h('label', {className: 'ts-label'}, 'تأكيد كلمة المرور الجديدة',
              h('input', {type: 'password', className: 'form-input', value: confirmNext,
                autoComplete: 'new-password', onChange: (e) => setConfirmNext(e.target.value)}))),
          temporary && h('section', {className: 'ts-preview'},
            h('strong', null, `الكلمة المؤقتة لـ${employee.name || employee.id} (@${temporary.username})`),
            h('code', {className: 'op-code', dir: 'ltr'}, temporary.password),
            h('p', {className: 'ts-alert'},
              'تُعرض هذه الكلمة مرة واحدة فقط ولن تظهر مجددًا بعد إغلاق النافذة. سيُجبر صاحبها على تغييرها عند أول دخول.'),
            h('div', {className: 'ts-actions'},
              h('button', {type: 'button', className: 'btn btn-secondary',
                onClick: async () => (await copyText(temporary.password))
                  ? setNotice('نُسخت الكلمة المؤقتة.')
                  : setError('تعذّر النسخ التلقائي. انسخها يدويًا الآن.')},
                'نسخ الكلمة المؤقتة'))),
          h('div', {className: 'ts-actions'},
            h('button', {type: 'button', className: 'btn btn-primary', disabled: busy,
              onClick: () => void submit()},
              busy ? 'جارٍ التنفيذ…' : mode === 'self' ? 'تغيير كلمة المرور' : 'إعادة تعيين كلمة المرور'),
            h('button', {type: 'button', className: 'btn btn-secondary', disabled: busy,
              onClick: close}, 'إغلاق')))));
  };
}

// Home-page (dashboard welcome card) password entry for every signed-in
// employee: change their own password with the current one, conditions
// shown up front. Managers additionally get an employee picker to reset
// anyone (generated or manager-set temporary, shown once, forced change,
// sessions revoked — all re-checked server-side). A regular employee can
// never reset someone else: no picker is rendered for them and the Worker
// rejects the reset endpoint without manage permission.
export function createHomePasswordButton(React, useOps, api) {
  const h = React.createElement;
  return function HomePasswordButton() {
    const {state, currentUser} = useOps();
    const dialog = React.useRef(null);
    const [busy, setBusy] = React.useState(false);
    const [error, setError] = React.useState('');
    const [notice, setNotice] = React.useState('');
    const [mode, setMode] = React.useState('self'); // self | reset
    const [resetId, setResetId] = React.useState('');
    const [resetMode, setResetMode] = React.useState('generate'); // generate | custom
    const [custom, setCustom] = React.useState('');
    const [current, setCurrent] = React.useState('');
    const [next, setNext] = React.useState('');
    const [confirmNext, setConfirmNext] = React.useState('');
    const [temporary, setTemporary] = React.useState(null);
    const employees = Array.isArray(state?.employees) ? state.employees : [];
    const actor = employees.find((e) => e.id === currentUser?.employeeId) || currentUser;
    const manage = opsPlusAccess(actor).manage;
    const activeEmployees = employees.filter(active)
      .sort((a, b) => String(a.name || a.id).localeCompare(String(b.name || b.id), 'ar'));
    const nameOf = (id) => employees.find((e) => e.id === id)?.name || id;
    if (!currentUser?.employeeId) return null;

    function open() {
      setError(''); setNotice(''); setTemporary(null);
      setCustom(''); setCurrent(''); setNext(''); setConfirmNext('');
      setMode('self'); setResetMode('generate'); setResetId('');
      dialog.current?.showModal?.();
    }
    function close() { if (!busy) { setTemporary(null); dialog.current?.close?.(); } }
    async function submit() {
      if (busy) return;
      setError(''); setNotice(''); setTemporary(null);
      if (mode === 'self') {
        if (!current) { setError('أدخل كلمة المرور الحالية.'); return; }
        if (next.trim().length < 8) { setError('كلمة المرور قصيرة: يلزم 8 أحرف على الأقل.'); return; }
        if (next.length > 128) { setError('كلمة المرور طويلة: الحد الأقصى 128 حرفًا.'); return; }
        if (next === current) { setError('كلمة المرور الجديدة مطابقة للحالية: اختر كلمة مختلفة عنها.'); return; }
        if (!confirmNext) { setError('أدخل تأكيد كلمة المرور الجديدة.'); return; }
        if (next !== confirmNext) { setError('تأكيد كلمة المرور غير مطابق لكلمة المرور الجديدة.'); return; }
      } else {
        if (!manage) { setError('إعادة تعيين كلمة سر موظف آخر للمدير فقط.'); return; }
        if (!resetId) { setError('اختر الموظف أولًا.'); return; }
        if (resetMode === 'custom' && (custom.trim().length < 8 || custom.length > 128)) {
          setError('الكلمة المؤقتة يجب أن تكون 8 إلى 128 حرفًا.'); return;
        }
      }
      setBusy(true);
      try {
        if (mode === 'self') {
          const result = await api.credentials(
            {action: 'self', currentPassword: current, newPassword: next});
          if (!result?.ok) throw new Error(result?.error || 'تعذّر تغيير كلمة المرور.');
          setCurrent(''); setNext(''); setConfirmNext('');
          setNotice('تم تغيير كلمة المرور بنجاح.');
        } else {
          const result = await api.request('/api/admin/reset-password', {
            method: 'POST',
            body: JSON.stringify({employeeId: resetId,
              ...(resetMode === 'custom' ? {customPassword: custom} : {})}),
          });
          if (!result?.ok) throw new Error(result?.error || 'تعذّرت إعادة تعيين كلمة المرور.');
          setCustom('');
          if (result.temporaryPassword) {
            setTemporary({name: nameOf(resetId), username: result.username,
              password: result.temporaryPassword});
            setNotice('أُعيد تعيين كلمة المرور. انسخ الكلمة المؤقتة الآن وسلّمها لصاحبها.');
          } else {
            setNotice(`تم ضبط الكلمة المؤقتة التي حددتها لـ${nameOf(resetId)} (@${result.username})، وسيغيّرها إجباريًا عند أول دخول.`);
          }
        }
      } catch (err) { setError(err.message || 'تعذر تنفيذ الطلب.'); }
      finally { setBusy(false); }
    }

    return h(React.Fragment, null,
      h('button', {type: 'button', className: 'btn btn-sm btn-secondary', onClick: open,
        title: 'تغيير كلمة السر'},
        h('span', null, '🔑 تغيير كلمة السر')),
      h('dialog', {ref: dialog, dir: 'rtl', className: 'ts-dialog op-dialog',
        'aria-label': 'تغيير كلمة السر',
        onCancel: (event) => { if (busy) event.preventDefault(); else setTemporary(null); }},
        h('div', {className: 'ts-inner'},
          h('h2', null, mode === 'reset' ? 'إعادة تعيين كلمة سر موظف' : 'تغيير كلمة السر'),
          error && h('p', {role: 'alert', className: 'ts-alert'}, error),
          notice && h('p', {role: 'status', className: 'ts-ok'}, notice),
          manage && h('div', {className: 'op-section'},
            h('label', {className: 'ts-label'},
              h('input', {type: 'radio', name: 'home-pw-mode', checked: mode === 'self',
                onChange: () => { setMode('self'); setTemporary(null); }}),
              ' تغيير كلمة سري أنا'),
            h('label', {className: 'ts-label'},
              h('input', {type: 'radio', name: 'home-pw-mode', checked: mode === 'reset',
                onChange: () => { setMode('reset'); setTemporary(null); }}),
              ' إعادة تعيين كلمة سر موظف')),
          mode === 'self' && h('div', {className: 'op-section'},
            h('section', {className: 'ts-preview'},
              h('strong', null, 'شروط كلمة المرور الجديدة'),
              h('ul', {className: 'op-list'},
                h('li', null, '8 أحرف على الأقل، ولا تزيد عن 128 حرفًا.'),
                h('li', null, 'مختلفة عن كلمة المرور الحالية.'),
                h('li', null, 'تأكيدها مطابق لها تمامًا.')),
              h('p', null, 'لا يُشترط وجود حروف كبيرة أو رموز.')),
            h('label', {className: 'ts-label'}, 'كلمة المرور الحالية',
              h('input', {type: 'password', className: 'form-input', value: current,
                autoComplete: 'current-password', onChange: (e) => setCurrent(e.target.value)})),
            h('label', {className: 'ts-label'}, 'كلمة المرور الجديدة (8 أحرف على الأقل)',
              h('input', {type: 'password', className: 'form-input', value: next,
                autoComplete: 'new-password', onChange: (e) => setNext(e.target.value)})),
            h('label', {className: 'ts-label'}, 'تأكيد كلمة المرور الجديدة',
              h('input', {type: 'password', className: 'form-input', value: confirmNext,
                autoComplete: 'new-password', onChange: (e) => setConfirmNext(e.target.value)}))),
          mode === 'reset' && manage && h('div', {className: 'op-section'},
            h('p', null, 'إعادة التعيين تُلغي جلسات الموظف الحالية، ويُجبر على تغيير الكلمة المؤقتة عند أول دخول.'),
            h('label', {className: 'ts-label'}, 'الموظف',
              h('select', {className: 'form-input', value: resetId, disabled: busy,
                onChange: (e) => { setResetId(e.target.value); setTemporary(null); }},
                h('option', {value: ''}, 'اختر الموظف'),
                activeEmployees.map((e) => h('option', {key: e.id, value: e.id},
                  `${e.name || e.id}${e.username ? ` (@${e.username})` : ''}`)))),
            resetId === currentUser?.employeeId && h('p', {className: 'ts-alert'},
              'تنبيه: هذا حسابك أنت؛ بعد إعادة التعيين ستُجبر على تغيير الكلمة عند الدخول التالي.'),
            h('label', {className: 'ts-label'},
              h('input', {type: 'radio', name: 'home-pw-reset-mode', checked: resetMode === 'generate',
                onChange: () => setResetMode('generate')}), ' توليد كلمة مؤقتة تلقائيًا'),
            h('label', {className: 'ts-label'},
              h('input', {type: 'radio', name: 'home-pw-reset-mode', checked: resetMode === 'custom',
                onChange: () => setResetMode('custom')}), ' أضبط كلمة مؤقتة بنفسي'),
            resetMode === 'custom' && h('label', {className: 'ts-label'},
              'الكلمة المؤقتة (8 أحرف على الأقل)',
              h('input', {type: 'text', className: 'form-input', dir: 'ltr', value: custom,
                autoComplete: 'off', onChange: (e) => setCustom(e.target.value)}))),
          temporary && h('section', {className: 'ts-preview'},
            h('strong', null, `الكلمة المؤقتة لـ${temporary.name} (@${temporary.username})`),
            h('code', {className: 'op-code', dir: 'ltr'}, temporary.password),
            h('p', {className: 'ts-alert'},
              'تُعرض هذه الكلمة مرة واحدة فقط ولن تظهر مجددًا بعد إغلاق النافذة. سيُجبر صاحبها على تغييرها عند أول دخول.'),
            h('div', {className: 'ts-actions'},
              h('button', {type: 'button', className: 'btn btn-secondary',
                onClick: async () => (await copyText(temporary.password))
                  ? setNotice('نُسخت الكلمة المؤقتة.')
                  : setError('تعذّر النسخ التلقائي. انسخها يدويًا الآن.')},
                'نسخ الكلمة المؤقتة'))),
          h('div', {className: 'ts-actions'},
            h('button', {type: 'button', className: 'btn btn-primary', disabled: busy,
              onClick: () => void submit()},
              busy ? 'جارٍ التنفيذ…' : mode === 'reset' ? 'إعادة تعيين كلمة المرور' : 'تغيير كلمة المرور'),
            h('button', {type: 'button', className: 'btn btn-secondary', disabled: busy,
              onClick: close}, 'إغلاق')))));
  };
}

// Pre-login «نسيت كلمة السر؟» on the sign-in screen. There is no email or
// phone on file, so submitting only records a reset request for the
// manager (rate-limited server-side); the reply shown is the server's
// generic message, identical whether or not the account exists. No
// password is changed here and no identity is verified by this form.
export function createForgotPasswordButton(React, api) {
  const h = React.createElement;
  return function ForgotPasswordButton() {
    const dialog = React.useRef(null);
    const [busy, setBusy] = React.useState(false);
    const [username, setUsername] = React.useState('');
    const [error, setError] = React.useState('');
    const [notice, setNotice] = React.useState('');
    const [token] = React.useState(() => {
      try {
        const match = /#reset=([A-Za-z0-9_-]{43})/.exec(window.location.hash || '');
        return match ? match[1] : '';
      } catch { return ''; }
    });
    const [next, setNext] = React.useState('');
    const [confirmNext, setConfirmNext] = React.useState('');
    React.useEffect(() => { if (token) dialog.current?.showModal?.(); }, [token]);
    function open() {
      setError(''); setNotice('');
      dialog.current?.showModal?.();
    }
    function close() { if (!busy) dialog.current?.close?.(); }
    async function submitToken() {
      if (busy) return;
      setError(''); setNotice('');
      if (next.trim().length < 8) { setError('كلمة المرور قصيرة: يلزم 8 أحرف على الأقل.'); return; }
      if (next.length > 128) { setError('كلمة المرور طويلة: الحد الأقصى 128 حرفًا.'); return; }
      if (!confirmNext) { setError('أدخل تأكيد كلمة المرور الجديدة.'); return; }
      if (next !== confirmNext) { setError('تأكيد كلمة المرور غير مطابق لكلمة المرور الجديدة.'); return; }
      if (!api?.resetToken) { setError('خدمة الحسابات الآمنة غير متاحة حاليًا.'); return; }
      setBusy(true);
      try {
        const result = await api.resetToken(token, next);
        if (!result?.ok) throw new Error(result?.error || 'تعذّر تعيين كلمة المرور.');
        setNext(''); setConfirmNext('');
        try { window.history.replaceState(null, '', window.location.pathname + window.location.search); } catch { /* ignore */ }
        setNotice('تم تعيين كلمة المرور الجديدة بنجاح. أغلق هذه النافذة وسجّل الدخول بها.');
      } catch (err) { setError(err.message || 'تعذّر تعيين كلمة المرور.'); }
      finally { setBusy(false); }
    }
    async function submit() {
      if (busy) return;
      setError(''); setNotice('');
      if (!username.trim()) { setError('أدخل اسم المستخدم أولًا.'); return; }
      if (!api?.forgot) { setError('خدمة الحسابات الآمنة غير متاحة حاليًا.'); return; }
      setBusy(true);
      try {
        const result = await api.forgot(username);
        if (!result?.ok) throw new Error(result?.error || 'تعذر إرسال الطلب. أعد المحاولة.');
        setNotice(result.message ||
          'إذا كان اسم المستخدم مسجلًا لدينا، فقد وصل طلب إعادة تعيين كلمة السر إلى المدير، وسيتواصل معك بكلمة مؤقتة جديدة.');
        setUsername('');
      } catch (err) { setError(err.message || 'تعذر إرسال الطلب. أعد المحاولة.'); }
      finally { setBusy(false); }
    }
    return h(React.Fragment, null,
      h('button', {type: 'button', onClick: open,
        style: {background: 'none', border: 'none', cursor: 'pointer', padding: '4px 2px',
          color: 'var(--brand-teal)', fontWeight: 800, fontSize: '0.86rem',
          textDecoration: 'underline', alignSelf: 'flex-start'}},
        'نسيت كلمة السر؟'),
      h('dialog', {ref: dialog, dir: 'rtl', className: 'ts-dialog op-dialog',
        'aria-label': 'نسيت كلمة السر',
        onCancel: (event) => { if (busy) event.preventDefault(); }},
        h('div', {className: 'ts-inner'},
          h('h2', null, token ? 'تعيين كلمة مرور جديدة' : 'نسيت كلمة السر؟'),
          h('p', null, token
            ? 'وصلت عبر رابط إعادة التعيين من بريدك. عيّن كلمة مرور جديدة (8 أحرف على الأقل، ' +
              'ولا تزيد عن 128، وتأكيدها مطابق لها) ثم سجّل الدخول بها.'
            : 'أدخل اسم المستخدم: إن كان لحسابك بريد مسجل سيصلك رابط إعادة تعيين، ' +
              'وإلا سيصل طلبك إلى المدير ليتواصل معك بكلمة مؤقتة جديدة.'),
          error && h('p', {role: 'alert', className: 'ts-alert'}, error),
          notice && h('p', {role: 'status', className: 'ts-ok'}, notice),
          token && h('div', {className: 'op-section'},
            h('label', {className: 'ts-label'}, 'كلمة المرور الجديدة (8 أحرف على الأقل)',
              h('input', {type: 'password', className: 'form-input', value: next,
                autoComplete: 'new-password', disabled: busy,
                onChange: (e) => setNext(e.target.value)})),
            h('label', {className: 'ts-label'}, 'تأكيد كلمة المرور الجديدة',
              h('input', {type: 'password', className: 'form-input', value: confirmNext,
                autoComplete: 'new-password', disabled: busy,
                onChange: (e) => setConfirmNext(e.target.value)}))),
          !token && h('label', {className: 'ts-label'}, 'اسم المستخدم',
            h('input', {type: 'text', className: 'form-input', dir: 'ltr', value: username,
              autoComplete: 'username', disabled: busy,
              placeholder: 'أدخل اسم المستخدم الخاص بك',
              onChange: (e) => setUsername(e.target.value),
              onKeyDown: (e) => { if (e.key === 'Enter') { e.preventDefault(); void submit(); } }})),
          h('div', {className: 'ts-actions'},
            h('button', {type: 'button', className: 'btn btn-primary', disabled: busy,
              onClick: () => void (token ? submitToken() : submit())},
              busy ? 'جارٍ التنفيذ…' : token ? 'تعيين كلمة المرور' : 'إرسال طلب إعادة التعيين'),
            h('button', {type: 'button', className: 'btn btn-secondary', disabled: busy,
              onClick: close}, 'إغلاق')))));
  };
}
