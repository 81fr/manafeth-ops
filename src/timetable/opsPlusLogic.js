// Pure, testable logic for the ops-plus features: absence cover planning,
// WhatsApp-ready messages, and the weekly department report.
// No I/O here; the Worker re-validates every cover assignment server-side.

export const PERIOD_NAMES = Object.freeze({
  P1: 'الفترة الأولى',
  P2: 'الفترة الثانية',
  P3: 'الفترة الثالثة',
});

const WEEKDAYS_AR = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const MONTHS_AR = [
  'يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو',
  'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر',
];

export function isValidDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

export function arabicDayName(date) {
  if (!isValidDate(date)) return '';
  return WEEKDAYS_AR[new Date(`${date}T00:00:00Z`).getUTCDay()];
}

export function arabicDateLabel(date) {
  if (!isValidDate(date)) return String(date || '');
  const [y, m, d] = date.split('-').map(Number);
  return `${arabicDayName(date)} ${d} ${MONTHS_AR[m - 1]} ${y}م`;
}

function isActiveEmployee(person) {
  return !!person && !person.isExcluded && person.isActive !== false &&
    (!person.accountStatus || person.accountStatus === 'نشط');
}

const leadOf = (c) => c?.leadEmployeeId || c?.employeeId || null;
const periodOf = (c) => c?.periodId || '';
export const periodNameOf = (c) =>
  c?.periodName || PERIOD_NAMES[periodOf(c)] || periodOf(c) || '';

function periodRank(periodId) {
  const match = /^P(\d+)$/.exec(periodId || '');
  return match ? Number(match[1]) : 99;
}

function scopeOf(c) {
  if (Array.isArray(c?.scopeNames) && c.scopeNames.length) return c.scopeNames.join('، ');
  return c?.scopeName || c?.rawClassText || '';
}

function venueOf(c) {
  return c?.venueName || c?.venueNote || c?.rawVenueText || '';
}

function overrideFor(state, commitment, date) {
  return state?.commitmentOverrides?.[`${commitment.id}__${date}`] || null;
}

const isCancelled = (ov) => !!(ov && (ov.cancelledForDate || ov.suspendedForDate));

/**
 * Plan substitute cover for absent teachers on one date.
 *
 * Candidates are active employees who are not absent and have no
 * non-reserve commitment (as lead, participant, or existing cover) in the
 * same period — i.e. reserve/waiting staff and free staff. Distribution is
 * fair: fewest cover assignments today first (existing covers count), then
 * fewest lessons today, then reserve holders, then name for determinism.
 * Lessons already covered, cancelled, or suspended for the date are skipped.
 */
export function planCover(state, date, absentIds) {
  const employees = Array.isArray(state?.employees) ? state.employees : [];
  const byId = new Map(employees.map((e) => [e.id, e]));
  const absent = new Set((Array.isArray(absentIds) ? absentIds : []).filter(Boolean));
  const commitments = (Array.isArray(state?.weeklyCommitments) ? state.weeklyCommitments : [])
    .filter((c) => c && c.exactDate === date);

  const busyByPeriod = new Map(); // periodId -> Set<employeeId>
  const reserveByPeriod = new Map(); // periodId -> Set<employeeId>
  const lessonCount = new Map(); // employeeId -> non-reserve lessons today
  const assignedCount = new Map(); // employeeId -> cover assignments today
  const mark = (map, periodId, id) => {
    if (!id) return;
    if (!map.has(periodId)) map.set(periodId, new Set());
    map.get(periodId).add(id);
  };

  for (const c of commitments) {
    const ov = overrideFor(state, c, date);
    if (isCancelled(ov)) continue;
    const periodId = periodOf(c);
    if (c.isReserve) {
      mark(reserveByPeriod, periodId, leadOf(c));
      continue;
    }
    const effectiveLead = ov?.newLeadEmployeeId || leadOf(c);
    mark(busyByPeriod, periodId, effectiveLead);
    for (const id of c.participatingEmployeeIds || []) mark(busyByPeriod, periodId, id);
    if (effectiveLead) lessonCount.set(effectiveLead, (lessonCount.get(effectiveLead) || 0) + 1);
    if (ov?.newLeadEmployeeId) {
      assignedCount.set(ov.newLeadEmployeeId, (assignedCount.get(ov.newLeadEmployeeId) || 0) + 1);
    }
  }

  const lessons = commitments
    .filter((c) => {
      if (c.isReserve || !absent.has(leadOf(c))) return false;
      const ov = overrideFor(state, c, date);
      return !isCancelled(ov) && !ov?.newLeadEmployeeId;
    })
    .sort((a, b) =>
      periodRank(periodOf(a)) - periodRank(periodOf(b)) ||
      String(byId.get(leadOf(a))?.name || leadOf(a)).localeCompare(String(byId.get(leadOf(b))?.name || leadOf(b)), 'ar') ||
      String(a.title || '').localeCompare(String(b.title || ''), 'ar'));

  const assignments = [];
  const uncovered = [];
  for (const c of lessons) {
    const periodId = periodOf(c);
    const busy = busyByPeriod.get(periodId) || new Set();
    const reserve = reserveByPeriod.get(periodId) || new Set();
    const candidates = employees
      .filter((e) => isActiveEmployee(e) && !absent.has(e.id) && !busy.has(e.id))
      .sort((a, b) =>
        (assignedCount.get(a.id) || 0) - (assignedCount.get(b.id) || 0) ||
        (lessonCount.get(a.id) || 0) - (lessonCount.get(b.id) || 0) ||
        Number(reserve.has(b.id)) - Number(reserve.has(a.id)) ||
        String(a.name || a.id).localeCompare(String(b.name || b.id), 'ar'));
    const base = {
      commitmentId: c.id,
      absentId: leadOf(c),
      absentName: byId.get(leadOf(c))?.name || c.employeeName || c.leadEmployeeName || leadOf(c),
      periodId,
      periodName: periodNameOf(c),
      title: c.title || c.activityTitle || '',
      scope: scopeOf(c),
      venue: venueOf(c),
    };
    const substitute = candidates[0];
    if (!substitute) {
      uncovered.push({ ...base, substituteId: null, substituteName: null, reason: 'لا يوجد بديل متاح في هذه الفترة' });
      continue;
    }
    assignments.push({ ...base, substituteId: substitute.id, substituteName: substitute.name || substitute.id });
    mark(busyByPeriod, periodId, substitute.id);
    assignedCount.set(substitute.id, (assignedCount.get(substitute.id) || 0) + 1);
    lessonCount.set(substitute.id, (lessonCount.get(substitute.id) || 0) + 1);
  }
  return { assignments, uncovered };
}

function placeLabel(item) {
  return [item.scope, item.venue].filter(Boolean).join(' / ');
}

function coverLine(item) {
  const place = placeLabel(item);
  const substitute = item.substituteName
    ? `الأستاذ البديل: ${item.substituteName}`
    : 'الأستاذ البديل: لم يُحدد بعد ⚠️';
  return `• ${item.periodName || PERIOD_NAMES[item.periodId] || item.periodId}: ${item.title}${place ? ` – ${place}` : ''} – ${substitute}`;
}

/** Group cover message for the club team, in Faisal's template. */
export function coverMessage(date, assignments = [], uncovered = [], employees = []) {
  const nameOf = (item) =>
    item.absentName || employees.find((e) => e.id === item.absentId)?.name || item.absentId;
  const groups = new Map();
  for (const item of [...assignments, ...uncovered]) {
    if (!groups.has(item.absentId)) groups.set(item.absentId, []);
    groups.get(item.absentId).push(item);
  }
  const lines = [
    '*فريق النادي الكرام* 🌹',
    '',
    `ودونكم جدول بديل المعلمين ليوم ${arabicDateLabel(date)}:`,
    '',
  ];
  if (!groups.size) {
    lines.push('لا توجد حصص تحتاج إلى بديل في هذا اليوم.');
  } else {
    let n = 0;
    for (const items of groups.values()) {
      n += 1;
      lines.push(`${n}- الأستاذ الغائب: ${nameOf(items[0])}`);
      for (const item of [...items].sort((a, b) => periodRank(a.periodId) - periodRank(b.periodId))) {
        lines.push(coverLine(item));
      }
      lines.push('');
    }
    if (lines.at(-1) === '') lines.pop();
  }
  lines.push('', 'شاكرين لكم حسن تعاونكم 🌹');
  return lines.join('\n');
}

/** Individual message ready to send to one substitute teacher. */
export function whatsappText(assignment, date) {
  const place = placeLabel(assignment);
  const lines = [
    `السلام عليكم أستاذ ${assignment.substituteName || ''} 🌹`.trim(),
    `نرجو منك تغطية حصة الأستاذ ${assignment.absentName || assignment.absentId} ليوم ${arabicDateLabel(date)}:`,
    `• الفترة: ${assignment.periodName || PERIOD_NAMES[assignment.periodId] || assignment.periodId}`,
    `• الحصة: ${assignment.title}`,
  ];
  if (place) lines.push(`• الفصل/القاعة: ${place}`);
  lines.push('', 'شاكرين لك تعاونك 🌹');
  return lines.join('\n');
}

/**
 * wa.me link for an employee, or null when no valid phone/mobile is stored.
 * Saudi local numbers (05xxxxxxxx / 5xxxxxxxx) are normalized to 9665xxxxxxxx.
 */
export function whatsappLink(employee, text) {
  const raw = employee?.phone || employee?.mobile || employee?.phoneNumber || employee?.whatsapp || '';
  let digits = String(raw).replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (/^05\d{8}$/.test(digits)) digits = `966${digits.slice(1)}`;
  else if (/^5\d{8}$/.test(digits)) digits = `966${digits}`;
  const valid = digits.startsWith('966') ? /^9665\d{8}$/.test(digits) : /^[1-9]\d{9,14}$/.test(digits);
  if (!valid) return null;
  return `https://wa.me/${digits}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
}

function evalDateOf(item) {
  const raw = item?.evaluationDate || item?.execDate || item?.date || item?.createdAt || '';
  return String(raw).slice(0, 10);
}

function evalPercentOf(item) {
  if (Number.isFinite(Number(item?.percent)) && item?.percent != null) return Number(item.percent);
  if (Number(item?.maxScore) > 0 && item?.totalScore != null) {
    return (Number(item.totalScore) / Number(item.maxScore)) * 100;
  }
  if (item?.average != null && Number.isFinite(Number(item.average))) return (Number(item.average) / 5) * 100;
  return null;
}

/**
 * Weekly rows per department for [from, to] (inclusive, YYYY-MM-DD):
 * lessons taught, reserve slots, covered absences (from commitmentOverrides;
 * historically uncovered absences cannot be derived, so only covers count),
 * and evaluations from fieldVisits/localEvaluations (deduplicated by id,
 * since localEvaluations may mirror field visits).
 */
export function weeklyReport(state, { from, to } = {}) {
  if (!isValidDate(from) || !isValidDate(to) || from > to) {
    throw new Error('نطاق التقرير غير صالح.');
  }
  const departments = Array.isArray(state?.departments) ? state.departments : [];
  const rows = new Map();
  const rowFor = (departmentId, departmentName) => {
    const key = departmentId || '__none__';
    if (!rows.has(key)) {
      rows.set(key, {
        departmentId: departmentId || null,
        departmentName: departmentName || departments.find((d) => d.id === departmentId)?.name || 'غير محدد',
        lessons: 0,
        reserveLessons: 0,
        coveredAbsences: 0,
        evaluations: 0,
        avgEvaluationPercent: null,
        _scoreSum: 0,
        _scoreCount: 0,
      });
    }
    return rows.get(key);
  };
  for (const d of departments) rowFor(d.id, d.name);

  const commitments = Array.isArray(state?.weeklyCommitments) ? state.weeklyCommitments : [];
  const byIdAndDate = new Map(commitments.map((c) => [`${c.id}__${c.exactDate}`, c]));
  const byId = new Map(commitments.map((c) => [c.id, c]));

  for (const c of commitments) {
    if (!c || c.exactDate < from || c.exactDate > to) continue;
    if (isCancelled(overrideFor(state, c, c.exactDate))) continue;
    const row = rowFor(c.departmentId, c.departmentName);
    if (c.isReserve) row.reserveLessons += 1;
    else row.lessons += 1;
  }

  for (const [key, ov] of Object.entries(state?.commitmentOverrides || {})) {
    if (!ov?.newLeadEmployeeId || isCancelled(ov)) continue;
    const sep = key.lastIndexOf('__');
    if (sep < 0) continue;
    const commitmentId = key.slice(0, sep);
    const date = key.slice(sep + 2);
    if (!isValidDate(date) || date < from || date > to) continue;
    const c = byIdAndDate.get(key) || byId.get(commitmentId);
    rowFor(c?.departmentId, c?.departmentName).coveredAbsences += 1;
  }

  const seenEvalIds = new Set();
  const evaluations = [
    ...(Array.isArray(state?.fieldVisits) ? state.fieldVisits : []),
    ...(Array.isArray(state?.localEvaluations) ? state.localEvaluations : []),
  ];
  for (const item of evaluations) {
    if (!item || item.isDeleted || item.status === 'مؤجلة') continue;
    const date = evalDateOf(item);
    if (!isValidDate(date) || date < from || date > to) continue;
    if (item.id) {
      if (seenEvalIds.has(item.id)) continue;
      seenEvalIds.add(item.id);
    }
    const deptByName = !item.departmentId && (item.departmentName || item.dept)
      ? departments.find((d) => d.name === (item.departmentName || item.dept))
      : null;
    const row = rowFor(item.departmentId || deptByName?.id, item.departmentName || item.dept);
    row.evaluations += 1;
    const percent = evalPercentOf(item);
    if (percent != null && Number.isFinite(percent)) {
      row._scoreSum += percent;
      row._scoreCount += 1;
    }
  }

  return [...rows.values()].map(({ _scoreSum, _scoreCount, ...row }) => ({
    ...row,
    avgEvaluationPercent: _scoreCount ? Math.round((_scoreSum / _scoreCount) * 10) / 10 : null,
  }));
}

/** CSV (with BOM for Excel/Arabic) for rows returned by weeklyReport. */
export function reportCsv(rows = []) {
  const cell = (value) => {
    const text = value == null ? '' : String(value);
    return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  const header = ['القسم', 'الحصص', 'حصص الاحتياط', 'غياب مغطى', 'التقييمات', 'متوسط التقييم %'];
  const lines = [header.map(cell).join(',')];
  for (const row of rows) {
    lines.push([
      row.departmentName,
      row.lessons,
      row.reserveLessons,
      row.coveredAbsences,
      row.evaluations,
      row.avgEvaluationPercent == null ? '' : row.avgEvaluationPercent.toFixed(1),
    ].map(cell).join(','));
  }
  return `\uFEFF${lines.join('\n')}\n`;
}

// ---- WhatsApp schedule links (free wa.me, manager sends manually) ----
export const PLATFORM_URL = 'https://81fr.github.io/manafeth-ops/';

/** Normalize a Saudi mobile to 9665xxxxxxxx, or null when invalid. */
export function normalizePhone(raw) {
  let digits = String(raw || '').replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (/^05\d{8}$/.test(digits)) digits = `966${digits.slice(1)}`;
  else if (/^5\d{8}$/.test(digits)) digits = `966${digits}`;
  return /^9665\d{8}$/.test(digits) ? digits : null;
}

export function waMeLink(phone, text) {
  const digits = normalizePhone(phone);
  if (!digits) return null;
  return `https://wa.me/${digits}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
}

/**
 * Parse pasted phone lines "اسم المستخدم أو EMP-xx, الرقم" (comma, tab,
 * semicolon or whitespace separated). Returns {rows, invalid} where rows
 * are matched to employees; unmatched/invalid lines count as invalid.
 */
export function parsePhoneRows(text, employees = []) {
  const byKey = new Map();
  for (const e of employees) {
    if (e?.id) byKey.set(String(e.id).toLowerCase(), e);
    if (e?.username) byKey.set(String(e.username).toLowerCase(), e);
  }
  const byId = new Map();
  let invalid = 0;
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = /^([^\s,;\t]+)[\s,;\t]+(.+)$/.exec(line);
    if (!match) { invalid += 1; continue; }
    const key = match[1].trim().replace(/^"|"$/g, '').toLowerCase();
    const phoneRaw = match[2].trim().replace(/^"|"$/g, '');
    if (/^(username|employee|الموظف|اسم المستخدم|المعرف)$/i.test(key)) continue;
    const employee = byKey.get(key);
    const phone = normalizePhone(phoneRaw);
    if (!employee || !phone) { invalid += 1; continue; }
    byId.set(employee.id, {employeeId: employee.id, username: employee.username || key,
      name: employee.name || employee.id, phone});
  }
  return {rows: [...byId.values()], invalid};
}

const DAY_ORDER = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس'];

/** Weekly schedule text for one employee: teaching periods, or supervision. */
export function scheduleWhatsappText(state, employee) {
  const name = employee?.name || employee?.id || '';
  const lines = [`السلام عليكم أستاذ ${name} 🌹`, 'جدولك الأسبوعي في منصة منافذ (الأحد–الخميس):', ''];
  const commitments = (Array.isArray(state?.weeklyCommitments) ? state.weeklyCommitments : [])
    .filter((c) => c && leadOf(c) === employee?.id);
  if (commitments.length) {
    const seen = new Set();
    const byDay = new Map(DAY_ORDER.map((d) => [d, []]));
    for (const c of commitments) {
      const day = c.day || arabicDayName(c.exactDate);
      if (!byDay.has(day)) continue;
      const label = `${periodNameOf(c)}: ${c.isReserve ? 'احتياط' : (c.title || c.activityTitle || 'حصة')}` +
        `${scopeOf(c) ? ` – ${scopeOf(c)}` : ''}${venueOf(c) ? ` – ${venueOf(c)}` : ''}`;
      const key = `${day}|${label}`;
      if (seen.has(key)) continue;
      seen.add(key);
      byDay.get(day).push({rank: periodRank(periodOf(c)), label});
    }
    for (const day of DAY_ORDER) {
      const items = byDay.get(day).sort((a, b) => a.rank - b.rank);
      lines.push(`*${day}*`);
      if (!items.length) lines.push('• لا حصص');
      for (const item of items) lines.push(`• ${item.label}`);
    }
  } else {
    const duties = Array.isArray(state?.supervisionDuties) ? state.supervisionDuties : [];
    const mine = duties.filter((d) => d?.employeeId === employee?.id);
    const leaderRoles = [
      ['generalSupervisorId', null, 'المشرف العام'],
    ];
    const nameRoles = [
      ['receptionLeader', 'قائد استقبال/حضور الحافلات (15:15–15:30)'],
      ['duringPeriodsLeader', 'قائد الإشراف أثناء الفترات'],
      ['maghribLeader', 'قائد إشراف صلاة المغرب (17:10–17:20)'],
      ['ishaLeader', 'قائد إشراف صلاة العشاء (19:15–19:25)'],
      ['dismissalLeader', 'قائد صرف الطلاب (19:30–19:45)'],
    ];
    let any = false;
    for (const [field, , label] of leaderRoles) {
      const rows = duties.filter((d) => d?.[field] === employee?.id);
      if (rows.length) { lines.push(`• ${label} على ${rows.length} صفًا/نقطة إشراف`); any = true; }
    }
    for (const [field, label] of nameRoles) {
      const rows = duties.filter((d) => d?.[field] && d[field] === name);
      if (rows.length) { lines.push(`• ${label} لـ${rows.length} صفًا/نقطة`); any = true; }
    }
    for (const d of mine) {
      any = true;
      lines.push(`• إشراف صف ${d.className || ''}${d.floor ? ` (${d.floor})` : ''}` +
        `${d.reception ? ` – الاستقبال: ${d.reception}` : ''}` +
        `${d.maghrib ? ` – المغرب: ${d.maghrib}` : ''}` +
        `${d.isha ? ` – العشاء: ${d.isha}` : ''}` +
        `${d.dismissal ? ` – الصرف: ${d.dismissal}` : ''}`);
    }
    if (!any) lines.push('• لا حصص أو تكليفات إشراف مسجلة باسمك في المنصة حاليًا.');
  }
  lines.push('', `رابط المنصة: ${PLATFORM_URL}`, 'شاكرين لك تعاونك 🌹');
  return lines.join('\n');
}
