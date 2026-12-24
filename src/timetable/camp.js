import {CAMP} from './campData.js?v=2026.12.24-7';
import {pdfFromJpeg} from './scheduleExport.js?v=2026.12.24-7';
import {waMeLink} from './opsPlusLogic.js?v=2026.12.24-7';
import {CAMP_PARTICIPANTS, participantsGrids, participantsFor} from './campParticipants.js?v=2026.12.24-7';
import {shouldAutoOpenCamp} from './campAutoOpen.js?v=2026.12.24-7';

// «مخيم تراؤف الشتوي» — separate camp section, data/design from Faisal's
// sheet (جدول الفعاليات العام + مهام الموظفين، والخاص بنفس قالب صفحة مبارك).
// Opens on «جدولي الخاص» for the signed-in employee; «الجدول العام» optional.
// Print + PDF/share for both, same order/colors as the sheet.
export function campForEmployee(employeeId) {
  return CAMP.staff.find((s) => s.emp && s.emp === employeeId) || null;
}

// Faisal 2026-12-23: Abdulrazzaq (EMP-37, club manager) sees the full general
// schedule by default and may pick any employee to view his personal camp
// schedule; same for Faisal (EMP-38), admin (EMP-00) and the department
// heads Fahad Zamel (EMP-30), Saad Awad (EMP-31), Mashhour Muhammad
// (EMP-17). They also link students to activities (server-checked).
// Abdullah Habbas (EMP-26) is on leave.
export const CAMP_MANAGERS = ['EMP-37', 'EMP-38', 'EMP-00', 'EMP-30', 'EMP-31', 'EMP-17'];
export const CAMP_ON_LEAVE = ['EMP-26'];
export const isCampManager = (employeeId) => CAMP_MANAGERS.includes(employeeId);
export const isOnCampLeave = (employeeId, record) =>
  CAMP_ON_LEAVE.includes(employeeId) || record?.onLeave === true;

const NAVY = '#12343D', YELLOW = '#FDF384', CREAM = '#F7F5E9', SKY = '#CBE8F8',
  BLUE = '#59B6E7', SAND = '#EAE7D6', FONT = "'IBM Plex Sans Arabic','Tajawal',sans-serif";
const esc = (t) => String(t ?? '').replace(/[&<>"']/g,
  (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));

// --- Name-linked activities from the general sheet -------------------------
// Faisal: whoever has nothing (or little) in «جدولي الخاص» should still see
// the activities tied to his name in the general schedule / staff tasks /
// فريق العمل. Match on the full name or a distinctive first+second pair,
// never on a shared family name alone.
const normName = (t) => String(t ?? '')
  .replace(/[ً-ٰٟ]/g, '')
  .replace(/[إأآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
  .replace(/عبد\s+(الله|الرزاق|العزيز)/g, 'عبد$1')
  .replace(/\s+/g, ' ').trim();
export function nameKeys(name) {
  const parts = normName(name).split(' ').filter(Boolean);
  if (parts.length < 2) return parts.length ? [parts[0]] : [];
  const keys = [parts.join(' '), parts.slice(0, 2).join(' ')];
  if (parts.length > 2) keys.push([parts[0], parts[1], parts.at(-1)].join(' '));
  return [...new Set(keys)];
}
const mentionsName = (text, keys) => {
  const hay = normName(text);
  return keys.some((k) => hay.includes(k));
};

// Expand the general grid's merges into placed cells {v, row, col}.
function placedCells(grid) {
  const placed = [], occupied = new Set();
  grid.rows.forEach((r, ri) => {
    let col = 0;
    for (const c of r.cells) {
      while (occupied.has(ri + ':' + col)) col++;
      const [rs, cs] = c.span || [1, 1];
      placed.push({v: String(c.v ?? ''), row: ri, col, rs, cs});
      for (let i = 0; i < rs; i++) for (let j = 0; j < cs; j++)
        occupied.add((ri + i) + ':' + (col + j));
      col += cs;
    }
  });
  return placed;
}
const splitTime = (t) => String(t || '').split('–').map((x) => x.trim());
const ALL_DAY = ['3:15 م', '8:30 م'];

// Rows [من, إلى, المهمة/الفعالية, المكان, المطلوب] tied to this name in the
// general sheet, skipping anything the person's own tasks already cover
// (same time slot, or same activity title). All-day rows (مسؤول صف/مرحلة،
// فريق العمل) only fill in for people with a sparse personal schedule.
export function linkedRows(name, baseRows = [], general = CAMP.general) {
  const keys = nameKeys(name);
  if (!keys.length) return [];
  const cells = placedCells(general);
  const at = (row, col) => cells.find((c) => c.row === row && c.col === col)?.v || '';
  const sparse = baseRows.length < 5;
  const covered = (from, to, title) => baseRows.some((r) =>
    (from && r[0] === from && r[1] === to) ||
    (title && normName(r.join(' ')).includes(normName(title).split('–')[0].trim())));
  const out = [], seen = new Set();
  const push = (row) => {
    const key = row.join('|');
    if (!seen.has(key) && !covered(row[0], row[1], row[2])) {
      seen.add(key); out.push(row);
    }
  };

  // مسؤول الفعالية (row 2) and مسؤول صف / مسؤول مرحلة (cols 2–3, rows 5–17).
  if (mentionsName(at(2, 0), keys))
    push([...ALL_DAY, 'مسؤول الفعالية', 'المخيم كامل', at(2, 0)]);
  if (sparse) {
    for (let ri = 5; ri <= 17; ri++) {
      const group = at(ri, 1);
      if (group && mentionsName(at(ri, 2), keys))
        push([...ALL_DAY, `مسؤول صف ${group}`, 'مع طلابه طوال الفعالية',
          `مسؤول صف ${group} في جدول الفعاليات العام`]);
      if (mentionsName(at(ri, 3), keys)) {
        const stage = cells.filter((c) => c.col === 0 && c.row <= ri && c.v)
          .at(-1)?.v || '';
        push([...ALL_DAY, `مسؤول مرحلة ${stage}`, 'مع مرحلته طوال الفعالية',
          `مسؤول المرحلة (${stage}) في جدول الفعاليات العام`]);
      }
    }
  }
  // Period activity cells (cols 4–12 = the 9 periods, rows 5–18).
  for (const c of cells) {
    if (c.row < 5 || c.row > 18 || c.col < 4 || !mentionsName(c.v, keys)) continue;
    const period = CAMP.periods[c.col - 4] || '';
    const [from = '', to = ''] = splitTime(CAMP.times[c.col - 4]);
    const title = c.v.split('\n')[0].trim();
    const place = (c.v.match(/\(([^)]+)\)/) || [])[1] || '';
    push([from, to, title, place,
      `${period}: ${c.v.replace(/\n+/g, ' — ')}`]);
  }
  // الفعالية / المسؤول / المكان table (rows 21–38).
  let activity = '';
  for (let ri = 21; ri <= 38; ri++) {
    const act = at(ri, 0), who = at(ri, 2), place = at(ri, 7);
    if (act) activity = act;
    if (!who || !mentionsName(who, keys)) continue;
    const title = activity.replace(/\n+/g, ' — ');
    let [from, to] = ALL_DAY;
    const periodHit = CAMP.periods.findIndex((p) =>
      who.includes(p) || activity.includes(p));
    if (periodHit >= 0) [from, to] = splitTime(CAMP.times[periodHit]);
    else if (/الاستقبال/.test(activity)) [from, to] = splitTime(CAMP.times[0]);
    else if (/المغادرة/.test(activity)) [from, to] = splitTime(CAMP.times[8]);
    else if (/وجبة|تكريم/.test(activity)) [from, to] = splitTime(CAMP.times[7]);
    push([from, to, title, place,
      `مرتبط باسمك في الجدول العام — المسؤول: ${who.replace(/\n+/g, ' — ')}`]);
  }
  // فريق العمل (rows 41–46): only to fill a sparse personal schedule.
  if (sparse && cells.some((c) => c.row >= 41 && c.row <= 46 &&
      mentionsName(c.v, keys)))
    push([...ALL_DAY, 'فريق العمل', 'المخيم', 'ضمن فريق عمل مخيم تراؤف الشتوي']);
  const order = (r) => CAMP.times.findIndex((t) => splitTime(t)[0] === r[0]);
  return out.sort((a, b) => order(a) - order(b));
}

// A stand-in person for an employee with no camp tasks whose name is tied to
// general-sheet activities, so «جدولي الخاص» shows those instead of a notice.
export function campPersonFor(employeeId, employeeName) {
  const person = campForEmployee(employeeId);
  if (person) return person;
  if (!employeeName || (!linkedRows(employeeName).length &&
      !helpersForPerson({emp: employeeId, name: employeeName}).length)) return null;
  return {emp: employeeId, name: employeeName, main: 'فعاليات مرتبطة باسمك',
    stage: 'من الجدول العام للمخيم', tasks: []};
}

// Student helpers (اللجنة الطلابية) from Faisal's PDF «الطلاب المساعدين (2)»
// 2026-12-23: right column = student, middle = task, left = supervisor(s).
// Each student is tied to his supervisor(s) and shows in that supervisor's
// «جدولي الخاص», in the general view, and in the «الطلاب المساعدون» tab.
export const CAMP_HELPERS = [
  {student: 'ساكت مبارك الشمري', task: 'رئيس اللجنة الطلابية',
    supervisors: [{name: 'عبدالرزاق محمد العنزي', emp: 'EMP-37'}]},
  {student: 'فراج سالم الشمري', task: 'مساعد مشرف الاستقبال وإتيكيت المجالس',
    supervisors: [{name: 'سلطان قيصوم الشمري', emp: 'EMP-19'},
      {name: 'حمدان مرزوق الشمري', emp: 'EMP-32'}]},
  {student: 'ماجد ناصر السهلي', task: 'مساعد المشرف الاجتماعي',
    supervisors: [{name: 'عمر محمد العنزي', emp: 'EMP-10'}]},
  {student: 'خالد لافي الشمري', task: 'مساعد مشرف النظام',
    supervisors: [{name: 'محمد عواد البذالي', emp: 'EMP-39'}]},
  {student: 'نواف عبدالعزيز الشمري', task: 'مساعد مشرف النظام',
    supervisors: [{name: 'نواف خلف العنزي', emp: 'EMP-34'}]},
  {student: 'يعقوب محمد الحربي', task: 'مساعد مشرف النظام',
    supervisors: [{name: 'فهد زامل العنزي', emp: 'EMP-30'}]},
  {student: 'علي لافي الحربي', task: 'مساعد مشرف النظام',
    supervisors: [{name: 'أحمد غانم العتيبي', emp: 'EMP-35'}]},
  {student: 'سند عبدالله الفضلي', task: 'مساعد مشرف النظام',
    supervisors: [{name: 'صالح غانم العتيبي', emp: 'EMP-15'}]},
  {student: 'زياد فهد الحربي', task: 'مساعد مشرف مسابقة أفضل طبق حلى',
    supervisors: [{name: 'رائد مسير الشمري', emp: 'EMP-28'},
      {name: 'قاسم سعود العنزي', emp: 'EMP-23'}]},
  {student: 'ثامر محمد العنزي', task: 'مساعد مشرف مسابقة أفضل طبق حلى',
    supervisors: [{name: 'رائد مسير الشمري', emp: 'EMP-28'},
      {name: 'يوسف عبيد العنزي', emp: 'EMP-22'}]},
  {student: 'أحمد محمد خلف الشمري', task: 'مساعد مشرف مسابقة إتيكيت المجالس',
    supervisors: [{name: 'أحمد مقبل الحربي', emp: 'EMP-20'}]},
  {student: 'راكان أحمد العنزي', task: 'مساعد مشرف الألعاب الشعبية',
    supervisors: [{name: 'محمد نومان الشمري', emp: 'EMP-06'}]},
  {student: 'عبدالله ضميد السمري', task: 'مساعد مشرف الألعاب الشعبية',
    supervisors: [{name: 'محمد نومان الشمري', emp: 'EMP-06'}]},
  {student: 'عبدالعزيز غربي العنزي', task: 'مساعد مشرف الألعاب الشعبية',
    supervisors: [{name: 'محمد نومان الشمري', emp: 'EMP-06'}]},
  {student: 'عبدالرحمن سعد الجميلي', task: 'مساعد مشرف الألعاب الشعبية',
    supervisors: [{name: 'محمد نومان الشمري', emp: 'EMP-06'}]},
  {student: 'محمد ناصر المريشد', task: 'مساعد المشرف الثقافي',
    supervisors: [{name: 'إسماعيل حسن العنزي', emp: 'EMP-24'}]},
  {student: 'عبدالله خالد كحيل', task: 'مساعد مشرف مسابقة أفضل طبق حلى',
    supervisors: [{name: 'رائد مسير الشمري', emp: 'EMP-28'},
      {name: 'يوسف عبيد العنزي', emp: 'EMP-22'}]},
  {student: 'سلطان محمد جدعي', task: 'مساعد مشرف الألعاب الشعبية',
    supervisors: [{name: 'محمد نومان الشمري', emp: 'EMP-06'}]},
  {student: 'راكان علي الطيار', task: 'مساعد المشرف الثقافي',
    supervisors: [{name: 'قاسم سعود العنزي', emp: 'EMP-23'}]},
];
export function helpersForPerson(person) {
  if (!person) return [];
  const keys = nameKeys(person.name);
  return CAMP_HELPERS.filter((x) => x.supervisors.some((sup) =>
    (sup.emp && person.emp && sup.emp === person.emp) ||
    mentionsName(sup.name, keys) || mentionsName(person.name, nameKeys(sup.name))));
}
// Full helpers table in the PDF's own shape/colors (مساعد | مهمة | مشرف).
export function helpersGrid(list = CAMP_HELPERS) {
  const head = [
    [{v: 'سجل متابعة اللجنة الطلابية — مساعدو الطلاب أثناء برنامج المخيم',
      bg: NAVY, fg: YELLOW, b: true, s: 20, span: [1, 3]}],
    [{v: `مخيم تراؤف الشتوي  |  إجمالي أعضاء اللجنة: ${list.length} طالبًا`,
      bg: YELLOW, fg: NAVY, b: true, s: 15, span: [1, 3]}],
    ['اسم المساعد', 'المهمة', 'اسم المشرف'].map((v) =>
      ({v, bg: NAVY, fg: '#FFFFFF', b: true, s: 15})),
  ];
  const body = list.map((x, i) => [
    {v: '🎓 ' + x.student, bg: i % 2 ? '#EAF4FA' : '#FFFFFF', fg: NAVY, b: true, s: 15},
    {v: x.task, bg: i % 2 ? '#EAF4FA' : '#FFFFFF', fg: NAVY, b: false, s: 14},
    {v: x.supervisors.map((sup) => sup.name).join(' و '),
      bg: i % 2 ? '#EAF4FA' : '#FFFFFF', fg: NAVY, b: true, s: 15},
  ]);
  const foot = [[{v: 'نادي تراؤف للبنين  |  قسم المساندة والتحفيز',
    bg: NAVY, fg: '#FFFFFF', b: true, s: 11, span: [1, 3]}]];
  return {widths: [62, 78, 80],
    rows: [...head, ...body, ...foot].map((cells) => ({cells}))};
}

// Faisal 2026-12-24 (camp day, 13:46): places/distributions layer on top of
// the sheet — never written into campData general/tasks, so the 30-minute
// Excel sync cannot revert it or see phantom diffs. Keyed by EMP id +
// period index (CAMP.periods order) for «جدولي الخاص», and grouped in
// CAMP_PLACES for the general/stage views.
export const CAMP_PLACE_NOTES = {
  // الفترة الأولى (عليا) — places inside بطولة شتاء تراؤف
  'EMP-35': {2: {place: 'الملعب', task: 'مشرف النظام',
    note: 'الفترة الأولى (عليا): مشرف النظام – الملعب', insert: true}},
  'EMP-15': {2: {place: 'واحة الألعاب (الطين والألعاب الصغيرة)',
    task: 'مشرف النظام',
    note: 'الفترة الأولى (عليا): مشرف النظام – واحة الألعاب ' +
      '(الطين والألعاب الصغيرة)، ومساعدك علي لافي', insert: true}},
  'EMP-04': {2: {place: 'الملعب',
    note: 'الفترة الأولى (عليا): الملعب مع وليد سعد'},
    4: {note: 'الفترة الثانية: مساعدك نواف عبدالعزيز – صف رابع'}},
  'EMP-07': {2: {place: 'الملعب',
    note: 'الفترة الأولى (عليا): الملعب مع عبدالله فلاح'},
    4: {note: 'الفترة الثانية: مساعدك علي لافي – صف سادس'}},
  'EMP-14': {2: {place: 'الطائرة',
    note: 'الفترة الأولى (عليا): الطائرة'}},
  'EMP-02': {2: {place: 'السكوترات',
    note: 'الفترة الأولى (عليا): السكوترات، ومساعدك سند عبدالله'},
    4: {note: 'الفترة الثانية: مساعدك سند عبدالله – صف ثالث متوسط'}},
  'EMP-12': {2: {place: 'النطيطات',
    note: 'الفترة الأولى (عليا): النطيطات، ومساعدك نواف عبدالعزيز'}},
  'EMP-10': {2: {place: 'بوابة التاجر الصغير',
    note: 'الفترة الأولى: بوابة التاجر الصغير، والطالب خالد لافي الشمري معك'}},
  // المتوسط – الفترة الأولى: فعاليات العريض
  'EMP-09': {2: {place: 'يمين المسرح',
    note: 'فعاليات العريض: أول متوسط يمين المسرح مع مشرفهم (أنت)'}},
  'EMP-18': {2: {place: 'يسار المسرح',
    note: 'فعاليات العريض: ثاني متوسط يسار المسرح مع مشرفهم (أنت)'}},
  'EMP-13': {2: {place: 'مقابل المسرح',
    note: 'فعاليات العريض: ثالث متوسط مقابل المسرح مع مشرفهم (أنت)'}},
  'EMP-24': {2: {place: 'المسرح',
    note: 'فعاليات العريض (المتوسط): مع العريض في المسرح'}},
  'EMP-17': {2: {note: 'توزيع المتوسط عند العريض: أول متوسط يمين المسرح، ' +
    'ثاني متوسط يسار المسرح، ثالث متوسط مقابل المسرح — كلٌّ مع مشرفه، ' +
    'وإسماعيل مع العريض في المسرح'}},
};
// التحضير بعد صلاة العصر by stage.
export const CAMP_PREP_PLACES = {
  'الأولية': 'الخيمة الكبيرة', 'العليا': 'الخيمة الكبيرة',
  'المتوسطة': 'المصلى', 'الثانوية': 'الساحة أمام خيمة الضيافة',
};
const CAMP_DISTRIBUTE_NOTE =
  'بعد التحضير والوجبة يتم توزيع الطلاب المشاركين في الفعاليات';
// Participants-activity supervisors also get the distribution note at Asr.
const CAMP_PARTICIPANT_SUPERVISORS =
  ['EMP-33', 'EMP-19', 'EMP-32', 'EMP-20', 'EMP-23', 'EMP-10', 'EMP-06'];
export const CAMP_PLACES = [
  {title: 'التحضير بعد صلاة العصر والوجبة — 3:35 – 4:15 م',
    stageIds: ['primary', 'middle', 'secondary'], rows: [
      {place: 'الخيمة الكبيرة', who: 'الابتدائي (الأولية والعليا)',
        note: CAMP_DISTRIBUTE_NOTE, stages: ['الأولية', 'العليا']},
      {place: 'المصلى', who: 'المتوسط', note: CAMP_DISTRIBUTE_NOTE,
        stages: ['المتوسطة']},
      {place: 'الساحة أمام خيمة الضيافة', who: 'الثانوي',
        note: CAMP_DISTRIBUTE_NOTE, stages: ['الثانوية']},
    ]},
  {title: 'الأماكن في المخيم – الفترة الأولى (عليا) — 4:15 – 5:00 م',
    stageIds: ['primary'], rows: [
      {place: 'الملعب', who: 'أحمد غانم — مشرف النظام', emp: 'EMP-35'},
      {place: 'واحة الألعاب (الطين والألعاب الصغيرة)',
        who: 'صالح غانم — مشرف النظام', emp: 'EMP-15',
        note: 'المساعد: علي لافي'},
      {place: 'الملعب', who: 'عبدالله فلاح ووليد سعد',
        emps: ['EMP-04', 'EMP-07']},
      {place: 'الطائرة', who: 'خالد جاسم', emp: 'EMP-14'},
      {place: 'السكوترات', who: 'عبدالعزيز مجرشي', emp: 'EMP-02',
        note: 'المساعد: سند عبدالله'},
      {place: 'النطيطات', who: 'ناصر حطاب', emp: 'EMP-12',
        note: 'المساعد: نواف عبدالعزيز'},
      {place: 'بوابة التاجر الصغير', who: 'عمر العنزي — المشرف',
        emp: 'EMP-10', note: 'الطالب: خالد لافي الشمري'},
    ]},
  {title: 'المتوسط – الفترة الأولى: فعاليات العريض — 4:15 – 5:00 م',
    stageIds: ['middle'], rows: [
      {place: 'يمين المسرح', who: 'أول متوسط مع مشرفهم راشد زعل',
        emp: 'EMP-09'},
      {place: 'يسار المسرح', who: 'ثاني متوسط مع مشرفهم راكان مسير',
        emp: 'EMP-18'},
      {place: 'مقابل المسرح', who: 'ثالث متوسط مع مشرفهم إبراهيم حمود',
        emp: 'EMP-13'},
      {place: 'المسرح', who: 'إسماعيل حسن — مع العريض في المسرح',
        emp: 'EMP-24'},
    ]},
  {title: 'الفترة الثانية – توزيع المساعدين — 5:30 – 6:05 م',
    stageIds: ['primary'], rows: [
      {place: 'مع عبدالعزيز مجرشي', who: 'سند عبدالله — مساعد',
        emp: 'EMP-02', note: 'صف ثالث متوسط'},
      {place: 'مع وليد سعد', who: 'علي لافي — مساعد', emp: 'EMP-07',
        note: 'صف سادس'},
      {place: 'مع عبدالله فلاح', who: 'نواف عبدالعزيز — مساعد',
        emp: 'EMP-04', note: 'صف رابع'},
    ]},
];
// Places rows relevant to a person (his own rows + his stage's prep place);
// null person = everything (manager «الكل»).
export function placesForPerson(person, general = CAMP.general) {
  if (!person) return CAMP_PLACES;
  const info = personStageInfo(person, general);
  const mine = CAMP_PLACES.map((section) => ({...section,
    rows: section.rows.filter((r) =>
      r.emp === person.emp || r.emps?.includes(person.emp) ||
      r.stages?.some((s) => info.ownStages.includes(s)))})).filter(
    (section) => section.rows.length);
  return mine.length ? mine : CAMP_PLACES;
}
export function placesGrid(person = null, stageId = null,
    general = CAMP.general) {
  const sections = placesForPerson(person, general)
    .filter((s) => !stageId || s.stageIds.includes(stageId));
  const head = [
    [{v: '📍 أماكن وتوزيعات المخيم', bg: NAVY, fg: YELLOW, b: true, s: 20,
      span: [1, 3]}],
    ['المكان', 'المسؤول / المجموعة', 'ملاحظة / المساعد'].map((v) =>
      ({v, bg: NAVY, fg: '#FFFFFF', b: true, s: 14})),
  ];
  const body = [];
  for (const section of sections) {
    body.push([{v: section.title, bg: YELLOW, fg: NAVY, b: true, s: 14,
      span: [1, 3]}]);
    section.rows.forEach((r, i) => body.push([
      {v: r.place, bg: i % 2 ? '#EAF4FA' : SKY, fg: NAVY, b: true, s: 14},
      {v: r.who, bg: i % 2 ? '#EAF4FA' : '#FFFFFF', fg: NAVY, b: true, s: 14},
      {v: r.note || '', bg: i % 2 ? '#EAF4FA' : '#FFFFFF', fg: NAVY,
        b: false, s: 13},
    ]));
  }
  return {widths: [52, 58, 58],
    rows: [...head, ...body].map((cells) => ({cells}))};
}

// Faisal 2026-12-24: the general sheet shows each teacher's stage in front
// of his name (المرحلة | المجموعة | مسؤول الصف | مسؤول المرحلة), but his
// personal schedule never said it — Ibrahim Hammoud could not tell who he
// prays with. Derive it from the general sheet itself, never a hand list:
// مسؤول صف / مسؤول مرحلة = his own stage/group; a period activity cell
// naming him = the stage he serves that period. Cells merged across stage
// boundaries (reception, prayers, تكريم, مغادرة) are camp-wide, not a stage.
const STAGE_ORDER = ['الأولية', 'العليا', 'المتوسطة', 'الثانوية'];
const stageWords = (text) => {
  const t = normName(text), out = [];
  if (t.includes('الاوليه')) out.push('الأولية');
  if (t.includes('العليا') || /(^|\s)سادس(\s|$)/.test(t)) out.push('العليا');
  if (t.includes('المتوسط')) out.push('المتوسطة');
  if (t.includes('الثانوي')) out.push('الثانوية');
  return out;
};
export function personStageInfo(person, general = CAMP.general) {
  const empty = {stages: [], groups: [], ownStages: [], ownGroups: [],
    byPeriod: {}, label: ''};
  if (!person?.name) return empty;
  const keys = nameKeys(person.name);
  const cells = placedCells(general);
  const at = (row, col) => cells.find((c) => c.row === row && c.col === col)?.v || '';
  const stageAt = (row) => cells.filter((c) => c.col === 0 && c.row <= row && c.v)
    .at(-1)?.v || '';
  const stages = new Set(), groups = new Set(),
    ownStages = new Set(), ownGroups = new Set(), byPeriod = {};
  const serve = (period, stage) => {
    if (!stage) return;
    stages.add(stage);
    (byPeriod[period] ??= new Set()).add(stage);
  };
  for (let ri = 5; ri <= 17; ri++) {
    const stage = stageAt(ri), group = at(ri, 1);
    if (group && mentionsName(at(ri, 2), keys)) {
      stages.add(stage); groups.add(group);
      ownStages.add(stage); ownGroups.add(group);
    }
    const mgr = cells.find((c) => c.col === 3 && c.row <= ri && ri < c.row + c.rs);
    if (mgr && mentionsName(mgr.v, keys)) {
      stages.add(stage); ownStages.add(stage);
    }
  }
  for (const c of cells) {
    if (c.row < 5 || c.row > 17 || c.col < 4 || !mentionsName(c.v, keys)) continue;
    if (stageAt(c.row) !== stageAt(Math.min(c.row + c.rs - 1, 17))) continue;
    serve(c.col - 4, stageAt(c.row));
  }
  // الفعالية / المسؤول table: stage words in the activity title or on the
  // person's own line (إيتكيت المجالس سادس والمتوسط والثانوي).
  let activity = '';
  for (let ri = 21; ri <= 38; ri++) {
    const act = at(ri, 0), who = at(ri, 2);
    if (act) activity = act;
    if (!who || !mentionsName(who, keys)) continue;
    const ownLine = who.split('\n').find((l) => mentionsName(l, keys)) || '';
    for (const stage of [...stageWords(activity), ...stageWords(ownLine)])
      stages.add(stage);
  }
  const sortStages = (set) => STAGE_ORDER.filter((s) => set.has(s));
  const stageList = sortStages(stages), groupList = [...groups];
  const label = stageList.length
    ? 'المرحلة: ' + stageList.join('، ') +
      (groupList.length ? '   |   المجموعة: ' + groupList.join('، ') : '')
    : '';
  return {stages: stageList, groups: groupList,
    ownStages: sortStages(ownStages), ownGroups: [...ownGroups],
    byPeriod: Object.fromEntries(Object.entries(byPeriod)
      .map(([k, v]) => [k, sortStages(v)])), label};
}

// Personal rows in مبارك-page shape: من | إلى | المهمة | المكان | المطلوب منك
export function personalRows(person, general = CAMP.general) {
  if (!person) return [];
  let base;
  if (person.emp === 'EMP-01') {
    base = CAMP.mubarak.rows.slice(5, 14).map((r) =>
      r.cells.map((c) => String(c.v ?? '')));
  } else {
    base = (person.tasks || []).filter((t) => t.text).map((t) => {
      const [from = '', to = ''] = splitTime(t.time);
      const text = String(t.text);
      const place = (text.match(/\(([^)]+)\)/) || [])[1] || '';
      const task = text.split('\n')[0].replace(/\s*\([^)]+\)\s*$/, '').trim();
      return [from, to, task || t.period, place, text.replace(/\n/g, ' — ')];
    });
  }
  const rows = [...base, ...linkedRows(person.name, base, general)];
  // Say who each period is with: his own group/stage at reception, prayers,
  // تكريم and مغادرة; the served stage at activity periods.
  const info = personStageInfo(person, general);
  const ownPhrase = info.ownGroups.length
    ? `طلاب ${info.ownGroups.join(' و')} (${info.ownStages.join('، ')})`
    : info.ownStages.length ? `طلاب ${info.ownStages.join(' و')}` : '';
  const clock = (t) => String(t).replace(/\s*م\s*$/, '').trim();
  const periodOf = (r) => CAMP.times.findIndex((t) => {
    const [from, to] = splitTime(t);
    return clock(from) === clock(r[0]) && clock(to) === clock(r[1]);
  });
  const annotated = !info.label ? rows : rows.map((r) => {
    const period = periodOf(r);
    if (period < 0 || /^(مسؤول صف|مسؤول مرحلة|مسؤول الفعالية|فريق العمل)/.test(r[2]))
      return r;
    const served = info.byPeriod[period];
    const phrase = [2, 4, 5].includes(period)
      ? (ownPhrase || (served?.length ? `طلاب ${served.join(' و')}` : ''))
      : ownPhrase;
    if (!phrase) return r;
    const said = [info.ownGroups, info.ownStages, served || []].flat()
      .some((s) => s && (r[2].includes(s) || r[4].includes(s) ||
        r[2].includes(s.replace(/ة$/, '')) || r[4].includes(s.replace(/ة$/, ''))));
    if (said) return r;
    const out = [...r];
    if (!out[3]) out[3] = 'مع ' + phrase;
    out[4] = out[4] === out[2]
      ? `${CAMP.periods[period]}: مع ${phrase}`
      : `${out[4]} — مع ${phrase}`;
    return out;
  });
  return applyCampPlaces(person, annotated, info, periodOf);
}

// Faisal's places layer (2026-12-24) on personal rows: exact place +
// assistant per period, prep place after Asr by his own stage, and the
// participants-distribution note for those it concerns. Inserts a period
// row for نظام staff whose sheet tasks only cover reception.
function applyCampPlaces(person, rows, info, periodOf) {
  const notes = CAMP_PLACE_NOTES[person.emp] || {};
  const prepPlaces = [...new Set(info.ownStages
    .map((s) => CAMP_PREP_PLACES[s]).filter(Boolean))];
  const out = rows.map((r) => {
    const period = periodOf(r);
    if (period < 0) return r;
    let next = r;
    const note = notes[period];
    if (note) {
      next = [...next];
      if (note.place) next[3] = note.place;
      if (note.note && !next[4].includes(note.note))
        next[4] = next[4] === next[2] ? note.note
          : `${next[4]} — ${note.note}`;
    }
    if (period === 1 && prepPlaces.length) {
      next = [...next];
      next[3] = prepPlaces.join(' / ');
      const prepNote = `التحضير بعد صلاة العصر: ${prepPlaces.join(' / ')}` +
        ` — ${CAMP_DISTRIBUTE_NOTE}`;
      if (!next[4].includes('التحضير بعد صلاة العصر'))
        next[4] = `${next[4]} — ${prepNote}`;
    } else if (period === 1 &&
        CAMP_PARTICIPANT_SUPERVISORS.includes(person.emp) &&
        !next[4].includes(CAMP_DISTRIBUTE_NOTE)) {
      next = [...next];
      next[4] = `${next[4]} — ${CAMP_DISTRIBUTE_NOTE}`;
    }
    return next;
  });
  for (const [period, note] of Object.entries(notes)) {
    if (!note.insert || out.some((r) => periodOf(r) === Number(period)))
      continue;
    const [from = '', to = ''] = splitTime(CAMP.times[period]);
    out.push([from, to, note.task || CAMP.periods[period],
      note.place || '', note.note || '']);
  }
  return out
    .map((r, i) => [r, i])
    .sort((a, b) => {
      const pa = periodOf(a[0]), pb = periodOf(b[0]);
      return (pa < 0 ? 99 : pa) - (pb < 0 ? 99 : pb) || a[1] - b[1];
    })
    .map(([r]) => r);
}

// Faisal 2026-12-23: a supervisor's reference is his stage manager
// (مسؤول المرحلة), not the event manager. Stage managers are read from
// the general sheet itself (col 3): elementary rows 5-10, middle 11-13,
// secondary 14-17. Unknown stage keeps مسؤول الفعالية.
export function stageManagers(general = CAMP.general) {
  const cells = placedCells(general);
  const at = (row, col) => cells.find((c) => c.row === row && c.col === col)?.v || '';
  return [
    {label: 'الابتدائي', rows: [5, 10], name: at(5, 3)},
    {label: 'المتوسط', rows: [11, 13], name: at(11, 3)},
    {label: 'الثانوي', rows: [14, 17], name: at(14, 3)},
  ].filter((x) => x.name);
}
export function referenceLine(person, general = CAMP.general) {
  if (!person) return '';
  if (/^مسؤول المرحلة:/.test(person.stage || ''))
    return 'مرجعيتك: ' + person.stage;
  const stages = stageManagers(general);
  const keys = nameKeys(person.name);
  const own = stages.find((x) => mentionsName(x.name, keys));
  if (own) return `أنت مسؤول المرحلة (${own.label}) — مرجعية مشرفي ${own.label}`;
  const cells = placedCells(general);
  const mine = stages.filter((stage) =>
    cells.some((c) => c.row >= stage.rows[0] && c.row <= stage.rows[1] &&
      c.col >= 2 && mentionsName(c.v, keys)) ||
    normName(person.main).includes(normName(stage.label)));
  if (mine.length === 1)
    return `مرجعيتك: مسؤول المرحلة (${mine[0].label}): ${mine[0].name}`;
  if (mine.length > 1)
    return 'مرجعيتك: مسؤولو المراحل (' +
      mine.map((x) => x.label).join('، ') + '): ' +
      mine.map((x) => x.name).join('، ');
  return person.stage || '';
}

export function personalGrid(person, general = CAMP.general) {
  const bus = (person?.tasks?.at(-1)?.text || '').match(/رقم\s*\d+/)?.[0];
  const head = [
    [{v: 'مهامي في المخيم', bg: NAVY, fg: YELLOW, b: true, s: 32, span: [1, 5]}],
    [{v: person?.name || '', bg: YELLOW, fg: NAVY, b: true, s: 22, span: [1, 5]}],
    [{v: `${person?.main || ''}${bus ? '   |   مسؤول الحافلة ' + bus : ''}   |   ${CAMP.date}`,
      bg: CREAM, fg: NAVY, b: true, s: 14, span: [1, 5]}],
    ...(personStageInfo(person, general).label
      ? [[{v: personStageInfo(person, general).label,
          bg: YELLOW, fg: NAVY, b: true, s: 14, span: [1, 5]}]] : []),
    [{v: referenceLine(person, general), bg: SKY, fg: NAVY, b: true, s: 13, span: [1, 5]}],
    ['من', 'إلى', 'المهمة', 'المكان', 'المطلوب منك'].map((v) =>
      ({v, bg: NAVY, fg: '#FFFFFF', b: true, s: 14})),
  ];
  const body = personalRows(person, general).map((r) => r.map((v, i) => ({
    v, bg: i < 2 ? SAND : (i === 4 ? '#FFFFFF' : SKY), fg: NAVY,
    b: i < 4, s: i === 4 ? 12 : 14,
  })));
  const helpers = helpersForPerson(person);
  const helperRows = helpers.length ? [
    [{v: `🧑‍🎓 الطلاب المساعدون معك (${helpers.length})`, bg: NAVY, fg: YELLOW,
      b: true, s: 16, span: [1, 5]}],
    ...helpers.map((x) => [
      {v: '🎓', bg: SAND, fg: NAVY, b: true, s: 14},
      {v: 'مساعدك', bg: SAND, fg: NAVY, b: true, s: 13},
      {v: x.student, bg: YELLOW, fg: NAVY, b: true, s: 15},
      {v: x.task, bg: SKY, fg: NAVY, b: true, s: 13},
      {v: 'مشرفك عليه: ' + x.supervisors.map((sup) => sup.name).join(' و '),
        bg: '#FFFFFF', fg: NAVY, b: false, s: 12},
    ]),
  ] : [];
  const foot = [
    [{v: 'نادي تراؤف للبنين', bg: NAVY, fg: '#FFFFFF', b: true, s: 11, span: [1, 5]}],
  ];
  return {widths: [13, 13, 31, 25, 58],
    rows: [...head, ...body, ...helperRows, ...foot].map((cells) => ({cells}))};
}

// Every sheet of Faisal's workbook is in the platform (2026-12-23): picking
// a stage shows its stage table(s) + its تفصيل sheet, exactly as in Excel.
// His Word draft (مسودة المرحلة المتوسطة) is formatting only — the
// «شتاء تراؤف | الدليل التنفيذي» banner + title + meta line — never data;
// all content below comes from the Excel sheets.
export const CAMP_STAGES = [
  {id: 'primary', label: 'الابتدائي', icon: '🌱',
    sheets: ['جدول الأولية', 'جدول العليا', 'تفصيل الابتدائي']},
  {id: 'middle', label: 'المتوسط', icon: '🚀',
    sheets: ['جدول المتوسط', 'تفصيل المتوسط']},
  {id: 'secondary', label: 'الثانوي', icon: '🏆',
    sheets: ['جدول الثانوي', 'تفصيل الثانوي']},
];
export function stageHeaderGrid(stage) {
  const detail = CAMP.sheets[stage.sheets.at(-1)];
  const subtitle = detail?.rows?.[1]?.cells?.[0]?.v || CAMP.date;
  const rows = [
    [{v: 'شتاء تراؤف  |  الدليل التنفيذي', bg: NAVY, fg: YELLOW, b: true, s: 18}],
    [{v: `جدول فعاليات المرحلة ${stage.label === 'الابتدائي' ? 'الابتدائية' :
        stage.label === 'المتوسط' ? 'المتوسطة' : 'الثانوية'}`,
      bg: YELLOW, fg: NAVY, b: true, s: 30}],
    [{v: subtitle, bg: CREAM, fg: NAVY, b: true, s: 14}],
  ].map((cells) => ({cells}));
  return {widths: [171], rows};
}
export function stageGrids(stageId) {
  const stage = CAMP_STAGES.find((s) => s.id === stageId);
  if (!stage) return [];
  return [stageHeaderGrid(stage),
    ...stage.sheets.map((name) => CAMP.sheets[name]).filter(Boolean)];
}

// Faisal 2026-12-23: the time/period header row stays fixed at the top
// while scrolling any camp table (personal, general, stages, tasks), so
// nobody scrolls back up to see the time. Returns the header row indexes:
// personal من/إلى, stage/detail الوقت row, or period names + times rows.
export function campHeaderRows(grid) {
  const vals = (r) => r.cells.map((c) => String(c.v ?? '').trim());
  for (let i = 0; i < grid.rows.length; i++) {
    const v = vals(grid.rows[i]);
    if (v.includes('من') && v.includes('إلى')) return [i];
    if (v.includes('الوقت') && (v.includes('الفترة') || v.includes('الفعالية')))
      return [i];
    if (CAMP.periods.filter((p) => v.includes(p)).length >= 3) {
      const next = grid.rows[i + 1] ? vals(grid.rows[i + 1]).join(' ') : '';
      return /\d:\d\d/.test(next) ? [i, i + 1] : [i];
    }
  }
  return [];
}

const printCell = (c) => {
  const span = c.span ? ` rowspan="${c.span[0]}" colspan="${c.span[1]}"` : '';
  const style = `background:${c.bg || '#fff'};color:${c.fg || NAVY};` +
    `font-weight:${c.b ? 800 : 400};font-size:${Math.max(11, (c.s || 12))}px;` +
    'border:1px solid #b9c6cb;padding:6px;text-align:center;vertical-align:middle;white-space:pre-line';
  return `<td${span} style="${style}">${esc(c.v ?? '')}</td>`;
};
const printRow = (r) => '<tr>' + r.cells.map(printCell).join('') + '</tr>';

// Print HTML for one grid: title rows in their own table, then the body
// table with the time/period header in <thead> so the browser repeats it
// at the top of every printed page.
export function gridPrintHtml(grid) {
  const cols = grid.widths.map((w) => `<col style="width:${w * 7}px">`).join('');
  const head = campHeaderRows(grid);
  if (!head.length)
    return `<table style="margin-bottom:18px"><colgroup>${cols}</colgroup>` +
      `<tbody>${grid.rows.map(printRow).join('')}</tbody></table>`;
  const title = grid.rows.slice(0, head[0]);
  const body = grid.rows.slice(head.at(-1) + 1);
  return (title.length
    ? `<table><colgroup>${cols}</colgroup><tbody>` +
      `${title.map(printRow).join('')}</tbody></table>` : '') +
    `<table style="margin-bottom:18px"><colgroup>${cols}</colgroup>` +
    `<thead>${head.map((i) => printRow(grid.rows[i])).join('')}</thead>` +
    `<tbody>${body.map(printRow).join('')}</tbody></table>`;
}
const PRINT_CSS = `@page{size:A3 landscape;margin:8mm}` +
  `body{font-family:${FONT};margin:0}table{border-collapse:collapse;width:100%}` +
  `thead{display:table-header-group}tr{break-inside:avoid}`;

function gridHtml(grid, title) {
  return `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8">` +
    `<title>${esc(title)}</title><style>${PRINT_CSS}` +
    `</style></head><body>${gridPrintHtml(grid)}</body></html>`;
}

function printGrid(grid, title) { printGrids([grid], title); }
function printGrids(grids, title) {
  const win = window.open('', '_blank');
  if (!win) { alert('اسمح بالنوافذ المنبثقة للطباعة.'); return; }
  win.opener = null;
  win.document.write(`<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8">` +
    `<title>${esc(title)}</title><style>${PRINT_CSS}` +
    `</style></head><body>${grids.map((g) =>
      `<div style="break-after:page">${gridPrintHtml(g)}</div>`).join('')}</body></html>`);
  win.document.close();
  setTimeout(() => { win.focus(); win.print(); }, 350);
}

// Canvas render of the same grid (colors/order) for PDF + share.
function gridCanvas(grid) {
  const scale = 7, W = Math.round(grid.widths.reduce((a, b) => a + b, 0) * scale);
  const measure = document.createElement('canvas').getContext('2d');
  const wrap = (text, maxW, font) => {
    measure.font = font;
    const lines = [];
    for (const part of String(text ?? '').split('\n')) {
      let line = '';
      for (const word of part.split(/\s+/).filter(Boolean)) {
        if (measure.measureText(line + ' ' + word).width <= maxW || !line)
          line = line ? line + ' ' + word : word;
        else { lines.push(line); line = word; }
      }
      lines.push(line);
    }
    return lines;
  };
  // Expand merges into a placement map (RTL: col 0 rightmost).
  const placed = [];
  const occupied = new Set();
  grid.rows.forEach((r, ri) => {
    let col = 0;
    for (const c of r.cells) {
      while (occupied.has(ri + ':' + col)) col++;
      const [rs, cs] = c.span || [1, 1];
      placed.push({c, ri, col, rs, cs});
      for (let i = 0; i < rs; i++) for (let j = 0; j < cs; j++)
        occupied.add((ri + i) + ':' + (col + j));
      col += cs;
    }
  });
  const colX = []; let acc = 0;
  for (const w of grid.widths) { colX.push(acc); acc += w * scale; }
  const rowH = grid.rows.map((r) => Math.max(30, (r.h || 30) * 1.35));
  for (const p of placed) {
    const w = grid.widths.slice(p.col, p.col + p.cs).reduce((a, b) => a + b, 0) * scale;
    const font = `${p.c.b ? 800 : 400} ${(p.c.s || 12) * 1.35}px ${FONT}`;
    p.lines = wrap(p.c.v, w - 14, font); p.font = font;
    const need = p.lines.length * (p.c.s || 12) * 1.7 + 14;
    if (p.rs === 1) rowH[p.ri] = Math.max(rowH[p.ri], need);
    p.need = need;
  }
  // Merged cells: grow the spanned rows so long text never overlaps
  // neighbouring cells in the PDF (two general-grid cells overflowed).
  for (const p of placed) {
    if (p.rs <= 1) continue;
    const have = rowH.slice(p.ri, p.ri + p.rs).reduce((a, b) => a + b, 0);
    if (p.need > have) {
      const extra = (p.need - have) / p.rs;
      for (let i = 0; i < p.rs; i++) rowH[p.ri + i] += extra;
    }
  }
  const H = Math.ceil(rowH.reduce((a, b) => a + b, 0));
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center'; ctx.direction = 'rtl';
  const rowY = []; acc = 0;
  for (const h of rowH) { rowY.push(acc); acc += h; }
  for (const p of placed) {
    const w = grid.widths.slice(p.col, p.col + p.cs).reduce((a, b) => a + b, 0) * scale;
    const x = W - colX[p.col] - w, y = rowY[p.ri];
    const h = rowH.slice(p.ri, p.ri + p.rs).reduce((a, b) => a + b, 0);
    ctx.fillStyle = p.c.bg || '#ffffff'; ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = '#b9c6cb'; ctx.lineWidth = 1; ctx.strokeRect(x, y, w, h);
    ctx.fillStyle = p.c.fg || NAVY; ctx.font = p.font;
    const lh = (p.c.s || 12) * 1.7;
    const startY = y + h / 2 - (p.lines.length - 1) * lh / 2 + (p.c.s || 12) * 0.45;
    p.lines.forEach((line, i) => ctx.fillText(line, x + w / 2, startY + i * lh, w - 10));
  }
  return canvas;
}

async function pdfBlob(grids) {
  const list = Array.isArray(grids) ? grids : [grids];
  const parts = list.map(gridCanvas);
  const gap = 28;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(...parts.map((c) => c.width));
  canvas.height = parts.reduce((a, c) => a + c.height, 0) + gap * (parts.length - 1);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  let y = 0;
  for (const part of parts) {
    ctx.drawImage(part, canvas.width - part.width, y);
    y += part.height + gap;
  }
  const jpeg = new Uint8Array(await (await new Promise((res) =>
    canvas.toBlob(res, 'image/jpeg', 0.92))).arrayBuffer());
  return new Blob([pdfFromJpeg(jpeg, canvas.width, canvas.height)],
    {type: 'application/pdf'});
}

async function deliverPdf(grid, filename, share) {
  const blob = await pdfBlob(grid);
  const file = new File([blob], filename, {type: 'application/pdf'});
  if (share && navigator.canShare?.({files: [file]})) {
    try { await navigator.share({files: [file], title: filename}); return; }
    catch (err) { if (err?.name === 'AbortError') return; }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}


// Activity cells that can carry linked students: period activities
// (rows 5–18, cols 4–12) and the الفعالية table (rows 21–38, col 0).
// Key is the placed cell's row:col, stable for this sheet.
export function activityKey(row, col, value) {
  const v = String(value ?? '').trim();
  if (!v || v === '—' || v === 'null') return null;
  if (row >= 5 && row <= 18 && col >= 4) return row + ':' + col;
  if (row >= 21 && row <= 38 && col === 0) return row + ':' + col;
  return null;
}
export const activityTitle = (value) =>
  String(value ?? '').replace(/\n+/g, ' — ').trim().slice(0, 300);

// General grid with linked student names appended inside their activity
// cells, so print/PDF/share carry them too.
export function gridWithStudents(grid, links = []) {
  if (!links.length) return grid;
  const byKey = new Map();
  for (const l of links) {
    if (!byKey.has(l.activityKey)) byKey.set(l.activityKey, []);
    byKey.get(l.activityKey).push(l.studentName);
  }
  let ri = -1;
  return {...grid, rows: grid.rows.map((r) => {
    ri = r._ri ?? ri + 1;
    let col = 0;
    return {...r, cells: r.cells.map((c, i) => {
      const at = r._flat ? i : col;
      col += c.span?.[1] || 1;
      const names = byKey.get(ri + ':' + at);
      return names?.length
        ? {...c, v: String(c.v ?? '') + '\n🎓 ' + names.join('، ')} : c;
    })};
  })};
}

// ---- Camp improvements (Faisal 2026-12-23 «نفذ الجميع») -------------------
// Manager edits stored server-side override bundled sheet cells (general /
// مهام الموظفين), keyed by placed row:col.
export function applyOverrides(grid, cells = {}) {
  if (!cells || !Object.keys(cells).length) return grid;
  const placed = placedCells(grid);
  const colsByRow = new Map();
  for (const c of placed) {
    if (!colsByRow.has(c.row)) colsByRow.set(c.row, []);
    colsByRow.get(c.row).push(c.col);
  }
  return {...grid, rows: grid.rows.map((r, ri) => ({...r,
    cells: r.cells.map((c, i) => {
      const key = ri + ':' + (colsByRow.get(ri)?.[i] ?? i);
      return key in cells ? {...c, v: cells[key]} : c;
    })}))};
}
// «الآن / التالي»: current + next row of a personal schedule by clock.
export function parseClock(t) {
  const m = String(t || '').match(/(\d{1,2}):(\d{2})\s*(ص|م)?/);
  if (!m) return null;
  let h = Number(m[1]);
  if (m[3] === 'م' && h < 12) h += 12;
  if (m[3] === 'ص' && h === 12) h = 0;
  if (!m[3] && h <= 8) h += 12; // camp runs 3:15م–8:30م, bare hours are PM
  return h * 60 + Number(m[2]);
}
export function nowNext(rows, nowMinutes) {
  const timed = rows.map((r) => ({row: r, from: parseClock(r[0]),
    to: parseClock(r[1])})).filter((x) => x.from !== null && x.to !== null)
    .sort((a, b) => a.from - b.from);
  const current = timed.find((x) => nowMinutes >= x.from && nowMinutes < x.to) || null;
  const next = timed.find((x) => x.from > nowMinutes) || null;
  return {current: current?.row || null, next: next?.row || null};
}

// Faisal 2026-12-24: the whole camp section is personal by default
// («الخاص بي») for everyone, department heads and managers included;
// «الكل» is a manager/head option on top. Whoever has nothing personal
// in a tab sees the whole table there instead.
function materializeRow(grid, ri) {
  const cells = placedCells(grid);
  const covering = cells.filter((c) => ri >= c.row && ri < c.row + c.rs);
  if (covering.every((c) => c.row === ri))
    return {...grid.rows[ri], _ri: ri};
  const out = [];
  for (let col = 0; col < grid.widths.length; col++) {
    const c = covering.find((x) => col >= x.col && col < x.col + x.cs);
    const orig = c ? grid.rows[c.row].cells[
      cells.filter((x) => x.row === c.row).indexOf(c)] : null;
    out.push(orig ? {...orig, span: undefined} : {v: ''});
  }
  return {cells: out, _ri: ri, _flat: true, h: grid.rows[ri].h};
}
export function filteredGeneralGrid(person, grid = CAMP.general) {
  if (!person?.name) return {grid, fallback: true, rows: null};
  const keys = nameKeys(person.name);
  const info = personStageInfo(person, grid);
  const cells = placedCells(grid);
  const at = (row, col) => cells.find((c) => c.row === row && c.col === col)?.v || '';
  const stageAt = (row) => cells.filter((c) => c.col === 0 && c.row <= row && c.v)
    .at(-1)?.v || '';
  const rowMentions = (ri) => cells.some((c) => c.row === ri &&
    mentionsName(c.v, keys));
  const keep = new Set([0, 1, 2, 3, 4]);
  for (let ri = 5; ri <= 17; ri++)
    if (info.stages.includes(stageAt(ri)) || rowMentions(ri)) keep.add(ri);
  if (!participantsFor(person.emp).fallback) keep.add(18);
  const activityRows = [];
  for (let ri = 21; ri <= 38; ri++)
    if (mentionsName(at(ri, 2), keys) || mentionsName(at(ri, 0), keys))
      activityRows.push(ri);
  if (activityRows.length) { keep.add(20); activityRows.forEach((ri) => keep.add(ri)); }
  const teamRows = [];
  for (let ri = 41; ri <= 46; ri++) if (rowMentions(ri)) teamRows.push(ri);
  if (teamRows.length) { keep.add(40); teamRows.forEach((ri) => keep.add(ri)); }
  const body = [...keep].filter((ri) => ri >= 5);
  if (!body.length) return {grid, fallback: true, rows: null};
  keep.add(47);
  const rows = [...keep].sort((a, b) => a - b)
    .map((ri) => materializeRow(grid, ri));
  return {grid: {...grid, rows}, fallback: false, rows: keep};
}
export function filteredTasksGrid(person, grid = CAMP.sheets['مهام الموظفين']) {
  if (!person?.name) return {grid, fallback: true};
  const keys = nameKeys(person.name);
  const cells = placedCells(grid);
  const mine = cells.filter((c) => c.col === 1 && c.row >= 4 &&
    mentionsName(c.v, keys)).map((c) => c.row);
  if (!mine.length) return {grid, fallback: true};
  const keep = new Set([0, 1, 2, 3]);
  for (const ri of mine) {
    keep.add(ri);
    for (let up = ri - 1; up >= 4; up--) {
      const r = grid.rows[up];
      if (r.cells.length === 1 && r.cells[0].span?.[1] >= grid.widths.length) {
        keep.add(up); break;
      }
    }
  }
  const rows = [...keep].sort((a, b) => a - b)
    .map((ri) => materializeRow(grid, ri));
  return {grid: {...grid, rows}, fallback: false};
}
export function visibleStages(person, grid = CAMP.general) {
  const stages = personStageInfo(person, grid).stages;
  if (!stages.length) return CAMP_STAGES;
  return CAMP_STAGES.filter((x) =>
    x.id === 'primary' ? stages.some((s) => s === 'الأولية' || s === 'العليا')
    : x.id === 'middle' ? stages.includes('المتوسطة')
    : stages.includes('الثانوية'));
}

// Search students / activities / places across the camp sheets + links.
export function searchCamp(query, links = [], general = CAMP.general, opts = {}) {
  const q = normName(query);
  if (q.length < 2) return [];
  const out = [];
  for (const l of links)
    if ((!opts.generalRows ||
        opts.generalRows.has(Number(String(l.activityKey).split(':')[0]))) &&
        normName(l.studentName).includes(q))
      out.push({kind: 'طالب', label: '🎓 ' + l.studentName,
        detail: l.activityTitle, key: l.activityKey});
  for (const c of placedCells(general)) {
    const v = String(c.v || '').trim();
    if (v && (!opts.generalRows || opts.generalRows.has(c.row)) &&
        normName(v).includes(q))
      out.push({kind: 'الجدول العام', label: v.split('\n')[0].slice(0, 90),
        detail: v.replace(/\n+/g, ' — ').slice(0, 160),
        key: c.row + ':' + c.col});
  }
  for (const x of (opts.helpers || CAMP_HELPERS))
    if (normName(x.student).includes(q) || normName(x.task).includes(q) ||
        x.supervisors.some((sup) => normName(sup.name).includes(q)))
      out.push({kind: 'طالب مساعد', label: '🎓 ' + x.student,
        detail: x.task + ' — مشرفه: ' +
          x.supervisors.map((sup) => sup.name).join(' و '),
        emp: x.supervisors.find((sup) => sup.emp)?.emp || null, helpers: true});
  for (const a of (opts.participants || CAMP_PARTICIPANTS)) {
    const names = a.groups.flatMap((g) => g.teams
      ? g.teams.flatMap((t) => t.slice(1)) : g.students);
    for (const name of names)
      if (normName(name).includes(q))
        out.push({kind: 'مشارك', label: '🎓 ' + name,
          detail: a.title + ' — ' + a.period + ' ' + a.time,
          participants: true});
    if (normName(a.title).includes(q) ||
        a.supervisors.some((x) => normName(x).includes(q)))
      out.push({kind: 'فعالية', label: a.title,
        detail: a.period + ' ' + a.time + ' — المشرف: ' +
          a.supervisors.join(' و '), participants: true});
  }
  for (const section of (opts.places || CAMP_PLACES))
    for (const r of section.rows)
      if (normName(r.place).includes(q) || normName(r.who).includes(q) ||
          normName(r.note).includes(q))
        out.push({kind: 'مكان', label: '📍 ' + r.place,
          detail: section.title + ' — ' + r.who +
            (r.note ? ' — ' + r.note : ''), places: true});
  for (const s of CAMP.staff)
    if ((!opts.staffEmp || s.emp === opts.staffEmp) &&
        (normName(s.name).includes(q) || normName(s.main).includes(q)))
      out.push({kind: 'موظف', label: s.name, detail: s.main, emp: s.emp});
  return out.slice(0, 30);
}
// Absence cover: staff with no personal task overlapping the period.
export function coverSuggestions(absentId, periodIndex, general = CAMP.general) {
  const [from, to] = splitTime(CAMP.times[periodIndex] || '');
  const f = parseClock(from), t = parseClock(to);
  if (f === null || t === null) return [];
  return CAMP.staff.filter((s) => s.emp && s.emp !== absentId &&
    !CAMP_ON_LEAVE.includes(s.emp)).filter((s) =>
    !personalRows(s, general).some((r) => {
      const rf = parseClock(r[0]), rt = parseClock(r[1]);
      return rf !== null && rt !== null && rf < t && f < rt &&
        !(rf <= parseClock(ALL_DAY[0]) && rt >= parseClock(ALL_DAY[1]));
    })).map((s) => ({emp: s.emp, name: s.name, main: s.main}));
}
export function attendanceCounts(links = []) {
  const counts = {};
  for (const l of links) {
    counts[l.activityKey] ||= {registered: 0, present: 0};
    counts[l.activityKey].registered++;
    if (l.present) counts[l.activityKey].present++;
  }
  return counts;
}
export function campWhatsappText(person, general = CAMP.general) {
  const rows = personalRows(person, general);
  return [`*مخيم تراؤف الشتوي — ${CAMP.date}*`,
    `جدولك يا ${person.name} (${person.main}):`,
    ...rows.map((r) => `• ${r[0]}–${r[1]}: ${r[2]}${r[3] ? ' — ' + r[3] : ''}`),
    ...helpersForPerson(person).map((x) =>
      `🎓 طالبك المساعد: ${x.student} (${x.task})`),
    'المنصة: https://81fr.github.io/manafeth-ops/'].join('\n');
}

// ---- Camp extra improvements (Faisal 2026-12-23 round 2) -----------------
export const CAMP_GATHER_AT = '2026-12-24T20:00:00+03:00';
export const CAMP_DEPART_AT = '2026-12-24T20:30:00+03:00';
export function countdownParts(targetIso, nowMs) {
  const diff = new Date(targetIso).getTime() - nowMs;
  if (diff <= 0) return {done: true, text: 'حان الوقت'};
  const mins = Math.floor(diff / 60000);
  const d = Math.floor(mins / 1440), hh = Math.floor(mins % 1440 / 60),
    mm = mins % 60;
  return {done: false, minutes: mins,
    text: (d ? d + ' يوم و' : '') + hh + ' ساعة و' + mm + ' دقيقة'};
}
export function checklistProgress(items = []) {
  const done = items.filter((x) => x.done).length;
  return {done, total: items.length,
    percent: items.length ? Math.round(done / items.length * 100) : 0};
}
export function surveySummary(rows = []) {
  const by = (kind) => {
    const list = rows.filter((r) => r.kind === kind);
    return {count: list.length,
      average: list.length
        ? Math.round(list.reduce((a, r) => a + r.rating, 0) / list.length * 10) / 10
        : 0};
  };
  return {staff: by('staff'), student: by('student'), total: rows.length};
}
// Stage manager (reference) for a person, with employee id for contact.
export function stageManagerFor(person, general = CAMP.general) {
  if (!person) return null;
  const stages = stageManagers(general);
  const keys = nameKeys(person.name);
  const own = stages.find((x) => mentionsName(x.name, keys));
  const cells = placedCells(general);
  const mine = own || stages.find((stage) =>
    cells.some((c) => c.row >= stage.rows[0] && c.row <= stage.rows[1] &&
      c.col >= 2 && mentionsName(c.v, keys)) ||
    normName(person.main).includes(normName(stage.label)));
  if (!mine) return null;
  const staff = CAMP.staff.find((x) => mentionsName(mine.name, nameKeys(x.name)));
  return {label: mine.label, name: mine.name, emp: staff?.emp || null,
    isSelf: !!own};
}
// Diff fetched sheet values vs currently displayed cells (placed row:col).
// Faisal retimed the camp in-platform 2026-12-23 (3:15–8:30) while the
// Excel file still holds the old times, so sync must never revert time
// cells, period labels, or the timed subtitle.
const isTimeCell = (v) => /^\d{1,2}:\d{2}\s*–\s*\d{1,2}:\d{2}\s*م?$/.test(String(v ?? '').trim()) ||
  CAMP.periods.includes(String(v ?? '').trim()) ||
  /\d{1,2}:\d{2}.*إلى.*\d{1,2}:\d{2}/.test(String(v ?? ''));
export function sheetDiff(currentGrid, fetched = {}) {
  const out = [];
  for (const c of placedCells(currentGrid)) {
    const key = c.row + ':' + c.col;
    const next = fetched[key];
    if (next === undefined) continue;
    if (isTimeCell(c.v) || isTimeCell(next)) continue;
    if (String(next).trim() !== String(c.v ?? '').trim())
      out.push({key, from: String(c.v ?? ''), to: String(next)});
  }
  return out;
}
export function alertDue(rows, nowMinutes) {
  const nn = nowNext(rows, nowMinutes);
  if (!nn.next) return null;
  const start = parseClock(nn.next[0]);
  const inMin = start === null ? null : start - nowMinutes;
  return inMin !== null && inMin > 0 && inMin <= 5
    ? {row: nn.next, inMinutes: inMin} : null;
}

export {waMeLink};

// Camp is a real section inside the platform (Faisal 2026-12-23: no popup):
// the sidebar item navigates to it like every other section, and the table
// is scaled down to fit the screen width whole — like zooming the page out —
// with +/− buttons and pinch to zoom in smoothly. No horizontal scrolling.
export function createCamp(React, useOps, api) {
  const h = React.createElement;
  function CampNavButton({active, onNavigate}) {
    return h('button', {
      type: 'button', 'data-camp-nav': '1',
      className: 'nav-item' + (active ? ' active' : ''),
      style: {border: `1.5px solid ${BLUE}`,
        background: active ? undefined : 'rgba(89,182,231,0.14)', fontWeight: 800},
      onClick: () => onNavigate?.('camp'),
    },
      h('span', {className: 'nav-icon-box'}, '🏕️'),
      h('span', null, 'مخيم تراؤف الشتوي'),
      h('span', {className: 'nav-badge',
        style: {background: NAVY, color: YELLOW, fontSize: '0.62rem'}}, 'الخميس'));
  }

  function CampPage() {
    const {state, currentUser} = useOps();
    const manager = isCampManager(currentUser?.employeeId);
    // Camp day (2026-12-24): everyone lands on «جدولي الخاص» («الخاص بي»
    // scope below); other days keep the previous default.
    const [tab, setTab] = React.useState(
      shouldAutoOpenCamp() || campPersonFor(currentUser?.employeeId, currentUser?.name)
        ? 'mine' : 'general');
    const [scope, setScope] = React.useState('mine'); // الخاص بي | الكل (للمديرين)
    const [pickedId, setPickedId] = React.useState('');
    const [busy, setBusy] = React.useState(false);
    const [links, setLinks] = React.useState([]);
    const [adding, setAdding] = React.useState(null); // {key,title}
    const [studentName, setStudentName] = React.useState('');
    const [suggestions, setSuggestions] = React.useState([]);
    const [linkError, setLinkError] = React.useState('');
    const [zoom, setZoom] = React.useState(null); // null = fit whole table
    const [boxW, setBoxW] = React.useState(0);
    const [tableH, setTableH] = React.useState(0);
    const [headH, setHeadH] = React.useState({}); // first header row height per grid
    const [overrides, setOverrides] = React.useState({});
    const [notes, setNotes] = React.useState([]);
    const [covers, setCovers] = React.useState([]);
    const [views, setViews] = React.useState([]);
    const [phones, setPhones] = React.useState({});
    const [offline, setOffline] = React.useState(false);
    const [editMode, setEditMode] = React.useState(false);
    const [query, setQuery] = React.useState('');
    const [highlight, setHighlight] = React.useState('');
    const [noteText, setNoteText] = React.useState('');
    const [noteStage, setNoteStage] = React.useState('');
    const [checklist, setChecklist] = React.useState([]);
    const [checkLabel, setCheckLabel] = React.useState('');
    const [survey, setSurvey] = React.useState([]);
    const [surveyForm, setSurveyForm] = React.useState(
      {kind: 'staff', name: '', rating: 5, liked: '', improve: ''});
    const [surveyDone, setSurveyDone] = React.useState('');
    const [snapshots, setSnapshots] = React.useState([]);
    const [syncDiff, setSyncDiff] = React.useState(null);
    const [bigText, setBigText] = React.useState(() => {
      try { return localStorage.getItem('camp-big-text') === '1'; } catch { return false; }});
    const [alertOn, setAlertOn] = React.useState(() => {
      try { return localStorage.getItem('camp-alert') === '1'; } catch { return false; }});
    const [alertMsg, setAlertMsg] = React.useState('');
    const alerted = React.useRef('');
    const [absentId, setAbsentId] = React.useState('');
    const [coverPeriod, setCoverPeriod] = React.useState(0);
    const [nowMin, setNowMin] = React.useState(() => {
      const d = new Date(); return d.getHours() * 60 + d.getMinutes(); });
    const boxRef = React.useRef(null);
    const tableRef = React.useRef(null);
    const pinch = React.useRef(null);

    React.useEffect(() => {
      const t = setInterval(() => {
        const d = new Date(); setNowMin(d.getHours() * 60 + d.getMinutes());
      }, 60000);
      // Offline: network-first service worker caches the platform shell +
      // camp modules; camp data snapshot below covers links/notes/covers.
      try { navigator.serviceWorker?.register('./sw.js').catch(() => {}); }
      catch {}
      if (!api?.request) return () => clearInterval(t);
      let live = true;
      api.request('/api/camp/view', {}).catch(() => {});
      api.request('/api/camp/bootstrap').then((r) => {
        if (!live || !r?.ok) return;
        setLinks(r.links || []); setOverrides(r.overrides || {});
        setNotes(r.notes || []); setCovers(r.covers || []);
        setViews(r.views || []); setPhones(r.phones || {});
        setChecklist(r.checklist || []); setSurvey(r.survey || []);
        setSnapshots(r.snapshots || []);
        try { localStorage.setItem('camp-offline-v1', JSON.stringify(
          {links: r.links, overrides: r.overrides, notes: r.notes,
           covers: r.covers, at: Date.now()})); } catch {}
      }).catch(() => {
        try {
          const snap = JSON.parse(localStorage.getItem('camp-offline-v1') || 'null');
          if (live && snap) {
            setLinks(snap.links || []); setOverrides(snap.overrides || {});
            setNotes(snap.notes || []); setCovers(snap.covers || []);
            setOffline(true);
          }
        } catch {}
      });
      return () => { live = false; clearInterval(t); };
    }, []);
    React.useEffect(() => { setZoom(null); }, [tab, pickedId, scope]);
    // تنبيه قبل الفترة بـ5 دقائق (داخل المنصة + إشعار متصفح إن سُمح).
    React.useEffect(() => {
      if (!alertOn) return;
      const mine = campPersonFor(currentUser?.employeeId, currentUser?.name);
      if (!mine) return;
      const due = alertDue(personalRows(mine,
        applyOverrides(CAMP.general, overrides.general)), nowMin);
      if (!due) return;
      const key = due.row[0] + '|' + due.row[2];
      if (alerted.current === key) return;
      alerted.current = key;
      const msg = `⏰ بعد ${due.inMinutes} دقائق: ${due.row[2]}` +
        (due.row[3] ? ' — 📍 ' + due.row[3] : '');
      setAlertMsg(msg);
      try {
        if (typeof Notification !== 'undefined' &&
            Notification.permission === 'granted')
          new Notification('مخيم تراؤف الشتوي', {body: msg});
      } catch {}
    }, [alertOn, nowMin, overrides]);
    React.useEffect(() => {
      const el = boxRef.current;
      if (!el) return;
      const measure = () => {
        setBoxW(el.clientWidth);
        if (tableRef.current) setTableH(tableRef.current.offsetHeight);
      };
      measure();
      const ro = typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(measure) : null;
      ro?.observe(el);
      if (tableRef.current) ro?.observe(tableRef.current);
      window.addEventListener('resize', measure);
      return () => { ro?.disconnect(); window.removeEventListener('resize', measure); };
    });

    const linksByKey = new Map();
    for (const l of links) {
      if (!linksByKey.has(l.activityKey)) linksByKey.set(l.activityKey, []);
      linksByKey.get(l.activityKey).push(l);
    }
    const searchStudents = async (q) => {
      setStudentName(q);
      if (!manager || q.trim().length < 2 || !api?.request) {
        setSuggestions([]); return;
      }
      try {
        const r = await api.request('/api/camp/students?q=' + encodeURIComponent(q.trim()));
        if (r?.ok) setSuggestions(r.students || []);
      } catch { setSuggestions([]); }
    };
    const addStudent = async () => {
      if (!adding || !studentName.trim()) return;
      setBusy(true); setLinkError('');
      try {
        const match = suggestions.find((x) => x.name === studentName.trim());
        const r = await api.request('/api/camp/student-links', {
          activityKey: adding.key, activityTitle: adding.title,
          studentName: studentName.trim(), studentId: match?.id || ''});
        if (r?.ok) {
          setLinks((prev) => [...prev, r.link]);
          setStudentName(''); setSuggestions([]);
        } else setLinkError(r?.error || 'تعذر إضافة الطالب.');
      } catch { setLinkError('تعذر إضافة الطالب، حاول مرة ثانية.'); }
      finally { setBusy(false); }
    };
    const removeStudent = async (link) => {
      setBusy(true); setLinkError('');
      try {
        const r = await api.request('/api/camp/student-links/delete', {id: link.id});
        if (r?.ok) setLinks((prev) => prev.filter((x) => x.id !== link.id));
        else setLinkError(r?.error || 'تعذر حذف الربط.');
      } catch { setLinkError('تعذر حذف الربط.'); }
      finally { setBusy(false); }
    };
    const togglePresent = async (link) => {
      setBusy(true); setLinkError('');
      try {
        const r = await api.request('/api/camp/attendance',
          {id: link.id, present: !link.present});
        if (r?.ok) setLinks((prev) => prev.map((x) =>
          x.id === link.id ? {...x, present: r.present} : x));
        else setLinkError(r?.error || 'تعذر التحضير.');
      } catch { setLinkError('تعذر التحضير.'); }
      finally { setBusy(false); }
    };
    const editCell = async (sheet, key, current) => {
      const value = window.prompt('عدّل نص الخلية (يُحفظ بالمنصة ويطغى على الملف):',
        String(current ?? ''));
      if (value === null || value === String(current ?? '')) return;
      const next = {...overrides,
        [sheet]: {...(overrides[sheet] || {}), [key]: value}};
      setBusy(true); setLinkError('');
      try {
        const r = await api.request('/api/camp/overrides', {overrides: next});
        if (r?.ok) setOverrides(r.overrides || next);
        else setLinkError(r?.error || 'تعذر حفظ التعديل.');
      } catch { setLinkError('تعذر حفظ التعديل.'); }
      finally { setBusy(false); }
    };
    const employees = (state?.employees || [])
      .filter((e) => e?.id && !e.isExcluded && e.isActive !== false)
      .slice().sort((a, b) => String(a.name).localeCompare(String(b.name), 'ar'));
    const me = employees.find((e) => e.id === currentUser?.employeeId);
    const picked = manager && pickedId
      ? employees.find((e) => e.id === pickedId) : null;
    const viewed = tab === 'person' && picked ? picked : me;
    const viewedId = tab === 'person' && picked ? picked.id
      : currentUser?.employeeId;
    const onLeave = isOnCampLeave(viewedId, viewed);
    const person = campPersonFor(viewedId, viewed?.name || currentUser?.name);
    const generalGrid = applyOverrides(CAMP.general, overrides.general);
    const tasksGrid = applyOverrides(CAMP.sheets['مهام الموظفين'], overrides.tasks);
    // «الخاص بي» is the default for everyone; «الكل» only for managers/
    // department heads. A manager who picked an employee filters by him.
    const scopeAll = manager && scope === 'all';
    const scopeEmpId = picked ? picked.id : currentUser?.employeeId;
    const scopeName = picked?.name || me?.name || currentUser?.name || '';
    const scopePerson = campPersonFor(scopeEmpId, scopeName) ||
      {emp: scopeEmpId, name: scopeName};
    const partScope = participantsFor(scopeEmpId);
    const partList = scopeAll ? CAMP_PARTICIPANTS : partScope.list;
    const genScope = scopeAll ? {grid: generalGrid, fallback: false, rows: null}
      : filteredGeneralGrid(scopePerson, generalGrid);
    const taskScope = scopeAll ? {grid: tasksGrid, fallback: false}
      : filteredTasksGrid(scopePerson, tasksGrid);
    const myHelpers = helpersForPerson(scopePerson);
    const helperList = scopeAll || !myHelpers.length ? CAMP_HELPERS : myHelpers;
    const stageTabs = scopeAll ? CAMP_STAGES
      : visibleStages(scopePerson, generalGrid);
    const scopeNote = scopeAll ? ''
      : tab === 'participants' && partScope.fallback
        ? 'لا فعالية مشاركين مرتبطة بك، يعرض الكل'
      : tab === 'general' && genScope.fallback
        ? 'لا شيء خاص بك بالجدول العام، يعرض الكل'
      : tab === 'tasks' && taskScope.fallback
        ? 'لا سطر لك بمهام الموظفين، يعرض الكل'
      : tab === 'helpers' && !myHelpers.length
        ? 'لا طلاب مساعدون مرتبطون بك، يعرض الكل'
      : ['general', 'tasks', 'helpers', 'participants'].includes(tab)
        ? 'يعرض الخاص بـ' + scopeName + ' فقط' : '';
    const personal = tab === 'mine' || tab === 'person';
    const stage = CAMP_STAGES.find((x) => tab === 'stage:' + x.id);
    const grids = personal
      ? (person ? [personalGrid(person, generalGrid)] : [])
      : tab === 'general' ? [gridWithStudents(genScope.grid, links),
          placesGrid(scopeAll ? null : scopePerson, null, generalGrid),
          helpersGrid(helperList)]
      : tab === 'helpers' ? [helpersGrid(helperList)]
      : tab === 'participants' ? participantsGrids(
          query.trim().length >= 2
            ? partList.filter((a) =>
                normName(JSON.stringify(a)).includes(normName(query.trim())))
            : partList)
      : tab === 'tasks' ? [taskScope.grid]
      : stage ? [...stageGrids(stage.id),
          placesGrid(scopeAll ? null : scopePerson, stage.id, generalGrid)]
      : [];
    const grid = grids[0] || CAMP.general;
    const title = personal
      ? `مهام المخيم — ${person?.name || viewed?.name || ''}`
      : tab === 'helpers' ? 'الطلاب المساعدون — مخيم تراؤف الشتوي'
      : tab === 'participants' ? 'المشاركون بالفعاليات — مخيم تراؤف الشتوي'
      : tab === 'tasks' ? 'مهام موظفي مخيم تراؤف الشتوي'
      : stage ? `جدول فعاليات المرحلة ${stage.label} — مخيم تراؤف الشتوي`
      : 'جدول فعاليات مخيم تراؤف الشتوي';
    const file = (personal ? 'مهام-المخيم'
      : tab === 'helpers' ? 'الطلاب-المساعدون-المخيم'
      : tab === 'participants' ? 'المشاركون-بالفعاليات-المخيم'
      : tab === 'tasks' ? 'مهام-موظفي-المخيم'
      : stage ? 'مخيم-تراؤف-' + stage.label
      : 'جدول-مخيم-تراؤف-الشتوي') + '.pdf';
    React.useEffect(() => {
      if (stage && !stageTabs.some((x) => x.id === stage.id)) setTab('mine');
    }, [tab, scope, pickedId]);
    const naturalW = Math.max(...grids.map((g) =>
      g.widths.reduce((a, b) => a + b, 0) * 7), 1);
    const fit = boxW ? Math.min(1, boxW / naturalW) : 1;
    const scale = (zoom ?? fit) * (bigText ? 1.3 : 1);
    const setScale = (v) => setZoom(Math.min(2, Math.max(fit, v)));

    const placed = tab === 'general' ? placedCells(generalGrid)
      : tab === 'tasks' ? placedCells(tasksGrid) : [];
    const cell = (c, i, ri, col, stickyTop, flat) => {
      const key = tab === 'general' ? activityKey(ri, col, c.v) : null;
      const linked = key ? (linksByKey.get(key) || []) : [];
      const cellKey = ri + ':' + col;
      const counts = key ? attendanceCounts(links)[key] : null;
      return h(stickyTop === undefined ? 'td' : 'th', {
        key: i, rowSpan: c.span?.[0], colSpan: c.span?.[1],
        id: 'camp-cell-' + cellKey,
        onClick: editMode && manager && !flat && (tab === 'general' || tab === 'tasks')
          ? () => editCell(tab === 'general' ? 'general' : 'tasks', cellKey, c.v)
          : undefined,
        title: editMode && manager ? 'اضغط للتعديل' : undefined,
        className: stickyTop === undefined ? undefined : 'camp-sticky-head',
        scope: stickyTop === undefined ? undefined : 'col',
        style: {background: c.bg || '#fff', color: c.fg || NAVY,
          fontWeight: c.b ? 800 : 400, fontSize: Math.max(11, c.s || 12),
          border: '1px solid #b9c6cb', padding: 6, textAlign: 'center',
          verticalAlign: 'middle', whiteSpace: 'pre-line', fontFamily: FONT,
          ...(stickyTop === undefined ? {}
            : {position: 'sticky', top: stickyTop, zIndex: 4,
               boxShadow: '0 2px 0 #b9c6cb'}),
          ...(highlight === cellKey && tab === 'general'
            ? {outline: '4px solid #e8590c', outlineOffset: -4} : {}),
          ...(editMode && manager && !flat && (tab === 'general' || tab === 'tasks')
            ? {cursor: 'pointer', outline: '1.5px dashed #e8590c', outlineOffset: -2} : {})},
      }, String(c.v ?? ''),
        linked.length > 0 && h('div', {style: {marginTop: 6, display: 'flex',
          flexWrap: 'wrap', gap: 4, justifyContent: 'center'}},
          linked.map((l) => h('span', {key: l.id, title: 'أضافه ' + l.addedByName,
            style: {background: NAVY, color: '#fff', borderRadius: 999,
              padding: '2px 9px', fontSize: 12, fontWeight: 700}},
            manager && h('button', {type: 'button', disabled: busy,
              'aria-label': (l.present ? 'إلغاء تحضير ' : 'تحضير ') + l.studentName,
              title: l.present ? 'حاضر — اضغط للإلغاء' : 'اضغط للتحضير',
              onClick: () => togglePresent(l),
              style: {background: l.present ? '#2f9e44' : 'rgba(255,255,255,0.25)',
                border: 'none', color: '#fff', borderRadius: 999, cursor: 'pointer',
                fontWeight: 900, padding: '0 6px', marginInlineEnd: 4}},
              l.present ? '✓' : '○'),
            '🎓 ' + l.studentName,
            manager && h('button', {type: 'button', disabled: busy,
              'aria-label': 'حذف ربط ' + l.studentName,
              onClick: () => removeStudent(l),
              style: {background: 'none', border: 'none', color: YELLOW,
                cursor: 'pointer', fontWeight: 900, padding: '0 2px'}}, '×')))),
        counts && h('div', {style: {marginTop: 4, fontSize: 12, fontWeight: 800,
          color: NAVY}}, `👥 حاضر ${counts.present} / مسجل ${counts.registered}`),
        key && manager && h('div', {style: {marginTop: 6}},
          h('button', {type: 'button', disabled: busy,
            onClick: () => { setAdding({key, title: activityTitle(c.v)});
              setStudentName(''); setSuggestions([]); setLinkError(''); },
            style: {border: `1.5px dashed ${NAVY}`, background: 'rgba(255,255,255,0.75)',
              color: NAVY, borderRadius: 999, padding: '3px 12px', cursor: 'pointer',
              fontWeight: 800, fontFamily: FONT, fontSize: 12}},
            '＋ إضافة طالب')));
    };
    const renderGrid = (g, gi) => {
      const w = g.widths.reduce((a, b) => a + b, 0) * 7;
      const src = g;
      const head = campHeaderRows(src);
      return h('table', {
        key: gi, className: 'camp-table',
        style: {borderCollapse: 'collapse', width: w, minWidth: w,
          marginBottom: 22, boxShadow: '0 6px 24px rgba(18,52,61,0.18)'}},
        h('colgroup', null, g.widths.map((cw, i) =>
          h('col', {key: i, style: {width: cw * 7}}))),
        h('tbody', null, src.rows.map((r, ri0) => {
          const ri = r._ri ?? ri0;
          const cols = placed.filter((c) => c.row === ri).map((c) => c.col);
          const hi = head.indexOf(ri);
          const stickyTop = hi < 0 ? undefined
            : hi === 0 ? 0 : (headH[gi] || 0);
          return h('tr', {key: ri,
            ref: hi === 0 ? (el) => {
              if (el && headH[gi] !== el.offsetHeight)
                setHeadH((prev) => ({...prev, [gi]: el.offsetHeight}));
            } : undefined},
            r.cells.map((c, i) => cell(c, i, ri,
              r._flat ? i
                : tab === 'general' || tab === 'tasks' ? cols[i] : i, stickyTop,
              r._flat)));
        })));
    };
    // zoom (not transform: scale) so the sticky time/period header
    // actually sticks while scrolling — a transformed ancestor breaks
    // position:sticky in Chrome (verified 2026-12-23, header scrolled away).
    const table = h('div', {
      ref: tableRef, className: 'camp-tables',
      style: {width: naturalW, minWidth: naturalW, zoom: scale}},
      grids.map(renderGrid));
    const btn = (label, onClick, primary, label2) => h('button', {
      type: 'button', disabled: busy, onClick, 'aria-label': label2 || undefined,
      className: 'camp-btn',
      style: {minHeight: 44, padding: '8px 16px', borderRadius: 10, cursor: 'pointer',
        border: `1.5px solid ${NAVY}`, fontWeight: 800, fontFamily: FONT,
        background: primary ? NAVY : '#fff', color: primary ? YELLOW : NAVY},
    }, label);
    const act = (fn) => async () => {
      setBusy(true);
      try { await fn(); } finally { setBusy(false); }
    };
    const touchDist = (t) => Math.hypot(
      t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);

    return h('section', {className: 'camp-page', dir: 'rtl',
      'aria-label': 'مخيم تراؤف الشتوي',
      style: {background: '#fff', borderRadius: 16, padding: 14,
        boxSizing: 'border-box', fontFamily: FONT, maxWidth: '100%',
        ...(bigText ? {color: '#000', fontSize: 19, fontWeight: 700,
          filter: 'contrast(1.25)'} : {})}},
      h('div', {className: 'camp-head', style: {display: 'flex', flexWrap: 'wrap',
        gap: 8, alignItems: 'center', marginBottom: 12}},
        h('strong', {className: 'camp-title',
          style: {fontSize: '1.15rem', color: NAVY, marginInlineEnd: 'auto'}},
          '🏕️ مخيم تراؤف الشتوي — ', CAMP.date),
        btn('👤 الخاص بي', () => setScope('mine'), !scopeAll),
        manager && btn('🌐 الكل', () => setScope('all'), scopeAll),
        btn('جدولي الخاص', () => setTab('mine'), tab === 'mine'),
        btn('الجدول العام', () => setTab('general'), tab === 'general'),
        btn('مهام الموظفين', () => setTab('tasks'), tab === 'tasks'),
        btn('🧑‍🎓 الطلاب المساعدون', () => setTab('helpers'), tab === 'helpers'),
        btn('🎯 المشاركون بالفعاليات', () => setTab('participants'),
          tab === 'participants'),
        stageTabs.map((x) => btn(x.icon + ' ' + x.label,
          () => setTab('stage:' + x.id), tab === 'stage:' + x.id)),
        manager && h('select', {
          className: 'camp-picker',
          'aria-label': 'اختر موظفًا لعرض جدوله في المخيم',
          value: tab === 'person' ? pickedId : '',
          onChange: (e) => { setPickedId(e.target.value);
            setTab(e.target.value ? 'person' : 'general'); },
          style: {minHeight: 44, padding: '8px 12px', borderRadius: 10, fontSize: 16,
            border: `1.5px solid ${NAVY}`, fontWeight: 800, fontFamily: FONT,
            background: tab === 'person' ? NAVY : '#fff',
            color: tab === 'person' ? YELLOW : NAVY, maxWidth: 260},
        },
          h('option', {value: ''}, '👤 جدول موظف…'),
          employees.map((e) => h('option', {key: e.id, value: e.id},
            e.name + (isOnCampLeave(e.id, e) ? ' (إجازة)' : '')))),
        btn('−', () => setScale(scale / 1.25), false, 'تصغير الجدول'),
        btn('ملء الشاشة', () => setZoom(null), zoom === null),
        btn('＋', () => setScale(scale * 1.25), false, 'تكبير الجدول'),
        btn('🖨️ طباعة', () => printGrids(grids, title)),
        btn('📄 PDF', act(() => deliverPdf(grids, file, false))),
        btn('📤 مشاركة PDF', act(() => deliverPdf(grids, file, true))),
        manager && btn('👀 من شيّك؟', () => setTab('views'), tab === 'views'),
        manager && btn('🩹 تغطية غياب', () => setTab('cover'), tab === 'cover'),
        manager && btn('📝 ملاحظات', () => setTab('notes'), tab === 'notes'),
        manager && btn('✅ قائمة التحقق', () => setTab('checklist'), tab === 'checklist'),
        btn('⭐ استبيان التقييم', () => setTab('survey'), tab === 'survey'),
        manager && btn('🗄️ أرشيف وقوالب', () => setTab('archive'), tab === 'archive'),
        manager && btn('🔄 مزامنة الإكسل', () => setTab('sync'), tab === 'sync'),
        btn(bigText ? '🔎 خط عادي' : '🔎 خط كبير وتباين عالٍ', () => {
          const next = !bigText; setBigText(next);
          try { localStorage.setItem('camp-big-text', next ? '1' : '0'); } catch {}
        }, bigText),
        btn(alertOn ? '🔔 التنبيه مفعّل' : '🔔 تنبيه قبل الفترة', async () => {
          const next = !alertOn; setAlertOn(next);
          try { localStorage.setItem('camp-alert', next ? '1' : '0'); } catch {}
          if (next) {
            try { await Notification?.requestPermission?.(); } catch {}
            setAlertMsg('🔔 بننبهك قبل فترتك الجاية بـ5 دقائق.');
          } else setAlertMsg('');
        }, alertOn),
        manager && btn('⬇️ تصدير كامل', act(async () => {
          const r = await api.request('/api/camp/export');
          if (!r?.ok) { setLinkError(r?.error || 'تعذر التصدير.'); return; }
          const blob = new Blob([JSON.stringify(
            {...r.export, camp: {title: CAMP.title, date: CAMP.date,
              periods: CAMP.periods, times: CAMP.times, staff: CAMP.staff,
              helpers: CAMP_HELPERS}},
            null, 2)], {type: 'application/json'});
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url; a.download = 'نسخة-مخيم-تراؤف-الكاملة.json';
          document.body.appendChild(a); a.click(); a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 4000);
        })),
        manager && btn(editMode ? '✏️ إيقاف التعديل' : '✏️ تعديل البيانات',
          () => setEditMode(!editMode), editMode),
        manager && btn('🖨️ طباعة جداول الكل', () => printGrids(
          employees.map((e) => campPersonFor(e.id, e.name)).filter(Boolean)
            .map((pp) => personalGrid(pp, generalGrid)),
          'جداول موظفي مخيم تراؤف الشتوي')),
        manager && btn('📄 PDF جداول الكل', act(() => deliverPdf(
          employees.map((e) => campPersonFor(e.id, e.name)).filter(Boolean)
            .map((pp) => personalGrid(pp, generalGrid)),
          'جداول-موظفي-المخيم.pdf', false))),
        manager && personal && person && phones[viewedId] &&
          h('a', {href: waMeLink(phones[viewedId],
              campWhatsappText(person, generalGrid)),
            target: '_blank', rel: 'noreferrer', className: 'camp-btn',
            style: {minHeight: 44, padding: '8px 16px', borderRadius: 10,
              border: '1.5px solid #128C4B', fontWeight: 800, fontFamily: FONT,
              background: '#25D366', color: '#07351b', textDecoration: 'none',
              display: 'inline-flex', alignItems: 'center'}},
            '💬 إرسال جدوله واتساب')),
      offline && h('p', {style: {background: '#fff3bf', borderRadius: 10,
        padding: '8px 12px', color: NAVY, fontWeight: 700}},
        '📴 أنت دون اتصال — يعرض آخر نسخة محفوظة من جداول المخيم على جهازك.'),
      scopeNote && h('p', {style: {background: SKY, borderRadius: 10,
        padding: '8px 12px', color: NAVY, fontWeight: 800}}, '👤 ' + scopeNote),
      alertMsg && h('div', {role: 'alert', style: {background: YELLOW,
        color: NAVY, borderRadius: 12, padding: '10px 14px', marginBottom: 12,
        fontWeight: 900}}, alertMsg,
        h('button', {type: 'button', onClick: () => setAlertMsg(''),
          style: {marginInlineStart: 10, border: 'none', background: 'none',
            cursor: 'pointer', fontWeight: 900, color: NAVY}}, '×')),
      h('div', {style: {display: 'flex', flexWrap: 'wrap', gap: 16,
        background: SKY, color: NAVY, borderRadius: 12, padding: '10px 14px',
        marginBottom: 12, fontWeight: 900}},
        h('span', null, '🚌 التجمع للحافلات (8:00 م): ',
          countdownParts(CAMP_GATHER_AT, Date.now()).text),
        h('span', null, '🏁 المغادرة (8:30 م): ',
          countdownParts(CAMP_DEPART_AT, Date.now()).text)),
      h('div', {style: {display: 'flex', flexWrap: 'wrap', gap: 8,
        alignItems: 'center', marginBottom: 12}},
        h('input', {value: query, placeholder: '🔎 ابحث عن طالب أو فعالية أو مكان…',
          'aria-label': 'بحث داخل المخيم',
          onChange: (e) => setQuery(e.target.value),
          style: {minHeight: 44, padding: '8px 12px', borderRadius: 10, fontSize: 16,
            border: `1.5px solid ${NAVY}`, fontFamily: FONT, flex: '1 1 260px',
            minWidth: 0}}),
        query.trim().length >= 2 && searchCamp(query, links, generalGrid,
          scopeAll ? {} : {participants: partList, helpers: helperList,
            generalRows: genScope.rows, staffEmp: scopeEmpId,
            places: placesForPerson(scopePerson, generalGrid)})
          .map((r, i) => h('button', {key: i, type: 'button',
            onClick: () => {
              if (r.places) setTab('general');
              else if (r.participants) setTab('participants');
              else if (r.helpers && !manager) setTab('helpers');
              else if (r.emp) { setPickedId(r.emp); setTab(manager ? 'person' : 'mine'); }
              else {
                setTab('general'); setHighlight(r.key || '');
                setTimeout(() => document.getElementById('camp-cell-' + r.key)
                  ?.scrollIntoView({block: 'center', inline: 'center'}), 80);
              }
            },
            style: {border: `1.5px solid ${BLUE}`, background: SKY, color: NAVY,
              borderRadius: 999, padding: '6px 12px', cursor: 'pointer',
              fontWeight: 700, fontFamily: FONT}},
            r.kind + ': ' + r.label)),
        query.trim().length >= 2 &&
          !searchCamp(query, links, generalGrid,
            scopeAll ? {} : {participants: partList, helpers: helperList,
              generalRows: genScope.rows, staffEmp: scopeEmpId,
              places: placesForPerson(scopePerson, generalGrid)}).length &&
          h('span', {style: {color: NAVY, fontWeight: 700}}, 'ما لقينا نتيجة.')),
      adding && manager && h('div', {style: {display: 'flex', flexWrap: 'wrap',
        gap: 8, alignItems: 'center', background: SKY, borderRadius: 12,
        padding: 10, marginBottom: 12}},
        h('strong', {style: {color: NAVY}},
          'ربط طالب بفعالية: ', adding.title),
        h('input', {value: studentName, list: 'camp-students',
          placeholder: 'اسم الطالب…', 'aria-label': 'اسم الطالب',
          onChange: (e) => searchStudents(e.target.value),
          onKeyDown: (e) => { if (e.key === 'Enter') addStudent(); },
          style: {minHeight: 42, padding: '8px 12px', borderRadius: 10,
            border: `1.5px solid ${NAVY}`, fontFamily: FONT, fontSize: 16,
            flex: '1 1 220px', minWidth: 0}}),
        h('datalist', {id: 'camp-students'},
          suggestions.map((x) => h('option', {key: x.id, value: x.name}))),
        btn('إضافة', addStudent, true),
        btn('إلغاء', () => setAdding(null)),
        linkError && h('span', {style: {color: '#b00020', fontWeight: 700}}, linkError)),
      !adding && linkError && h('p', {style: {color: '#b00020', fontWeight: 700}}, linkError),
      personal && person && (() => {
        const nn = nowNext(personalRows(person, generalGrid), nowMin);
        const fmt = (r, label) => r
          ? `${label}: ${r[0]}–${r[1]} ${r[2]}${r[3] ? ' — 📍 ' + r[3] : ''}` : null;
        const lines = [fmt(nn.current, '⏰ الآن'), fmt(nn.next, '⏭️ التالي')]
          .filter(Boolean);
        return lines.length ? h('div', {style: {background: NAVY, color: '#fff',
          borderRadius: 12, padding: '10px 14px', marginBottom: 12,
          fontWeight: 800, display: 'flex', flexWrap: 'wrap', gap: 16}},
          lines.map((l, i) => h('span', {key: i,
            style: i === 0 && nn.current ? {color: YELLOW} : {}}, l))) : null;
      })(),
      personal && person && (() => {
        const ref = stageManagerFor(person, generalGrid);
        if (!ref || ref.isSelf) return null;
        const phone = ref.emp ? phones[ref.emp] : null;
        const linkStyle = {minHeight: 44, padding: '8px 16px', borderRadius: 10,
          fontWeight: 900, fontFamily: FONT, textDecoration: 'none',
          display: 'inline-flex', alignItems: 'center'};
        return h('div', {style: {display: 'flex', flexWrap: 'wrap', gap: 8,
          alignItems: 'center', marginBottom: 12}},
          h('strong', {style: {color: NAVY}},
            '📞 مسؤول مرحلتك (' + ref.label + '): ' + ref.name),
          phone
            ? [h('a', {key: 'tel', href: 'tel:+' +
                  String(phone).replace(/\D/g, '').replace(/^0/, '966'),
                style: {...linkStyle, background: NAVY, color: YELLOW}},
                '📞 اتصال'),
               h('a', {key: 'wa', href: waMeLink(phone,
                  'السلام عليكم، أنا ' + person.name + ' من مخيم تراؤف الشتوي.'),
                target: '_blank', rel: 'noreferrer',
                style: {...linkStyle, background: '#25D366', color: '#07351b'}},
                '💬 واتساب')]
            : h('span', {style: {color: NAVY, fontWeight: 700}},
                '(لا رقم مسجل له بالمنصة بعد)'));
      })(),
      tab === 'checklist' && manager ? (() => {
        const prog = checklistProgress(checklist);
        return h('div', null,
          h('h3', {style: {color: NAVY}}, '✅ قائمة تحقق قبل الانطلاق — ',
            prog.done + '/' + prog.total + ' (' + prog.percent + '٪)'),
          h('div', {style: {background: SAND, borderRadius: 999, height: 18,
            overflow: 'hidden', marginBottom: 12}},
            h('div', {style: {background: '#2f9e44', height: '100%',
              width: prog.percent + '%'}})),
          checklist.map((item) => h('div', {key: item.id,
            style: {display: 'flex', flexWrap: 'wrap', gap: 8,
              alignItems: 'center', background: item.done ? '#e6f4ea' : CREAM,
              borderRadius: 10, padding: '8px 12px', marginBottom: 8}},
            h('button', {type: 'button', disabled: busy,
              'aria-label': (item.done ? 'إلغاء إنجاز ' : 'إنجاز ') + item.label,
              onClick: act(async () => {
                const r = await api.request('/api/camp/checklist/toggle',
                  {id: item.id, done: !item.done});
                if (r?.ok) setChecklist((prev) => prev.map((x) =>
                  x.id === item.id ? {...x, done: r.done, doneByName: r.doneByName} : x));
                else setLinkError(r?.error || 'تعذر الحفظ.');
              }),
              style: {minHeight: 44, minWidth: 44, borderRadius: 10,
                border: `1.5px solid ${NAVY}`, cursor: 'pointer',
                background: item.done ? '#2f9e44' : '#fff',
                color: item.done ? '#fff' : NAVY, fontWeight: 900, fontSize: 18}},
              item.done ? '✓' : '○'),
            h('strong', {style: {color: NAVY,
              textDecoration: item.done ? 'line-through' : 'none'}}, item.label),
            item.doneByName && h('small', null, 'أنجزه ' + item.doneByName),
            btn('حذف', act(async () => {
              const r = await api.request('/api/camp/checklist/delete', {id: item.id});
              if (r?.ok) setChecklist((prev) => prev.filter((x) => x.id !== item.id));
            })))),
          h('div', {style: {display: 'flex', flexWrap: 'wrap', gap: 8}},
            h('input', {value: checkLabel, placeholder: 'بند جديد…',
              'aria-label': 'بند تحقق جديد',
              onChange: (e) => setCheckLabel(e.target.value),
              style: {minHeight: 44, padding: '8px 12px', borderRadius: 10,
                fontSize: 16, border: `1.5px solid ${NAVY}`, fontFamily: FONT,
                flex: '1 1 220px', minWidth: 0}}),
            btn('إضافة بند', act(async () => {
              const r = await api.request('/api/camp/checklist', {label: checkLabel});
              if (r?.ok) { setChecklist((prev) => [...prev, r.item]); setCheckLabel(''); }
              else setLinkError(r?.error || 'تعذرت الإضافة.');
            }), true)));
      })()
      : tab === 'survey' ? (() => {
        const sum = surveySummary(survey);
        const field = (label, key, ph) => h('label',
          {style: {display: 'block', marginBottom: 10, color: NAVY, fontWeight: 800}},
          label,
          h('input', {value: surveyForm[key], placeholder: ph,
            onChange: (e) => setSurveyForm({...surveyForm, [key]: e.target.value}),
            style: {display: 'block', width: '100%', boxSizing: 'border-box',
              minHeight: 44, padding: '8px 12px', borderRadius: 10, fontSize: 16,
              border: `1.5px solid ${NAVY}`, fontFamily: FONT, marginTop: 4}}));
        return h('div', null,
          h('h3', {style: {color: NAVY}}, '⭐ استبيان تقييم مخيم تراؤف الشتوي'),
          h('div', {style: {display: 'flex', flexWrap: 'wrap', gap: 8,
            marginBottom: 12}},
            btn('أنا موظف', () => setSurveyForm({...surveyForm, kind: 'staff'}),
              surveyForm.kind === 'staff'),
            btn('أنا طالب', () => setSurveyForm({...surveyForm, kind: 'student'}),
              surveyForm.kind === 'student')),
          field('اسمك (اختياري)', 'name', 'الاسم…'),
          h('div', {style: {marginBottom: 12}},
            h('strong', {style: {color: NAVY}}, 'تقييمك للمخيم: '),
            [1, 2, 3, 4, 5].map((n) => h('button', {key: n, type: 'button',
              'aria-label': 'تقييم ' + n + ' من 5',
              onClick: () => setSurveyForm({...surveyForm, rating: n}),
              style: {border: 'none', background: 'none', cursor: 'pointer',
                fontSize: 34, padding: 2,
                filter: n <= surveyForm.rating ? 'none' : 'grayscale(1) opacity(.35)'}},
              '⭐'))),
          field('أجمل شيء بالمخيم؟', 'liked', 'اكتب هنا…'),
          field('وش نطوّر المرة الجاية؟', 'improve', 'اكتب هنا…'),
          btn('إرسال التقييم', act(async () => {
            const r = await api.request('/api/camp/survey', surveyForm);
            if (r?.ok) {
              setSurveyDone('🎉 وصل تقييمك، شاكرين لك!');
              setSurveyForm({kind: surveyForm.kind, name: '', rating: 5,
                liked: '', improve: ''});
              if (manager) setSurvey((prev) => [{id: r.id, ...surveyForm,
                createdAt: new Date().toISOString()}, ...prev]);
            } else setLinkError(r?.error || 'تعذر الإرسال.');
          }), true),
          surveyDone && h('p', {style: {color: '#2f9e44', fontWeight: 900}}, surveyDone),
          h('p', {style: {color: NAVY, fontWeight: 700}},
            'رابط تقييم الطلاب دون تسجيل دخول: ',
            h('a', {href: 'https://81fr.github.io/manafeth-ops/camp-survey.html',
              target: '_blank', rel: 'noreferrer'},
              '81fr.github.io/manafeth-ops/camp-survey.html')),
          manager && h('div', null,
            h('h4', {style: {color: NAVY}}, 'نتائج التقييم (للمديرين)'),
            h('p', {style: {fontWeight: 800, color: NAVY}},
              `الموظفون: ${sum.staff.count} رد، متوسط ${sum.staff.average}⭐ — ` +
              `الطلاب: ${sum.student.count} رد، متوسط ${sum.student.average}⭐`),
            survey.map((r) => h('p', {key: r.id,
              style: {background: CREAM, borderRadius: 10, padding: '8px 12px',
                color: NAVY}},
              (r.kind === 'student' ? '🎓 طالب' : '👤 موظف') + ' ' +
              (r.name || '') + ' — ' + r.rating + '⭐',
              r.liked && h('small', {style: {display: 'block'}}, 'أعجبه: ' + r.liked),
              r.improve && h('small', {style: {display: 'block'}},
                'يطوّر: ' + r.improve)))));
      })()
      : tab === 'archive' && manager ? h('div', null,
        h('h3', {style: {color: NAVY}}, '🗄️ أرشيف نسخة المخيم وقوالب الفعاليات'),
        h('div', {style: {display: 'flex', flexWrap: 'wrap', gap: 8,
          marginBottom: 12}},
          btn('📸 أرشفة النسخة الحالية', act(async () => {
            const r = await api.request('/api/camp/snapshots', {kind: 'archive',
              title: 'أرشيف ' + CAMP.title + ' — ' + CAMP.date,
              payload: {campDate: CAMP.date, overrides, links, notes, covers,
                checklist, views, archivedAt: new Date().toISOString()}});
            if (r?.ok) setSnapshots((prev) => [r.snapshot, ...prev]);
            else setLinkError(r?.error || 'تعذرت الأرشفة.');
          }), true),
          btn('🧩 حفظ كقالب فعالية', act(async () => {
            const title = window.prompt('اسم القالب:', 'قالب مخيم تراؤف');
            if (!title) return;
            const r = await api.request('/api/camp/snapshots', {kind: 'template',
              title, payload: {campDate: CAMP.date, overrides,
                checklist: checklist.map((x) => x.label),
                savedAt: new Date().toISOString()}});
            if (r?.ok) setSnapshots((prev) => [r.snapshot, ...prev]);
            else setLinkError(r?.error || 'تعذر حفظ القالب.');
          }))),
        snapshots.length ? snapshots.map((sn) => h('p', {key: sn.id,
          style: {background: CREAM, borderRadius: 10, padding: '8px 12px',
            color: NAVY, fontWeight: 700}},
          (sn.kind === 'template' ? '🧩 قالب: ' : '📸 أرشيف: ') + sn.title,
          h('small', {style: {display: 'block', fontWeight: 400}},
            sn.createdByName + ' — ' +
            new Date(sn.createdAt).toLocaleString('ar-SA')),
          btn(sn.kind === 'template' ? 'تطبيق القالب' : 'تنزيل الأرشيف',
            act(async () => {
              const r = await api.request('/api/camp/snapshots/get', {id: sn.id});
              if (!r?.ok) { setLinkError(r?.error || 'تعذر الجلب.'); return; }
              if (sn.kind === 'template') {
                if (!window.confirm('تطبيق القالب يبدّل تعديلات بيانات المخيم الحالية بتعديلات القالب. متأكد؟')) return;
                const applied = await api.request('/api/camp/overrides',
                  {overrides: r.snapshot.payload?.overrides || {}});
                if (applied?.ok) {
                  setOverrides(applied.overrides || {});
                  setAlertMsg('🧩 طُبّق القالب: ' + sn.title +
                    ' — عدّل التاريخ والمهام من «تعديل البيانات».');
                } else setLinkError(applied?.error || 'تعذر تطبيق القالب.');
              } else {
                const blob = new Blob([JSON.stringify(r.snapshot, null, 2)],
                  {type: 'application/json'});
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url; a.download = sn.title + '.json';
                document.body.appendChild(a); a.click(); a.remove();
                setTimeout(() => URL.revokeObjectURL(url), 4000);
              }
            })),
          ' ',
          btn('حذف', act(async () => {
            const r = await api.request('/api/camp/snapshots/delete', {id: sn.id});
            if (r?.ok) setSnapshots((prev) => prev.filter((x) => x.id !== sn.id));
          }))))
          : h('p', {style: {color: NAVY, fontWeight: 700}}, 'لا أرشيف ولا قوالب بعد.'))
      : tab === 'sync' && manager ? h('div', null,
        h('h3', {style: {color: NAVY}}, '🔄 مزامنة ملف الإكسل'),
        h('p', {style: {color: NAVY, fontWeight: 700}},
          'يجلب أحدث نسخة من ملف جدول المخيم بقوقل ويعرض الفروقات عن المعروض حاليًا، وما ينطبق شيء إلا بعد تأكيدك — حتى لا تنمسح تعديلات المنصة دون قصد.'),
        btn('جلب أحدث نسخة ومعاينة الفروقات', act(async () => {
          const r = await api.request('/api/camp/sheet-preview', {});
          if (!r?.ok) { setLinkError(r?.error || 'تعذرت المزامنة.'); return; }
          setSyncDiff({fetchedAt: r.fetchedAt,
            general: sheetDiff(generalGrid, r.general),
            tasks: sheetDiff(tasksGrid, r.tasks),
            raw: {general: r.general, tasks: r.tasks}});
        }), true),
        syncDiff && h('div', null,
          h('p', {style: {fontWeight: 900, color: NAVY}},
            'فروقات الجدول العام: ' + syncDiff.general.length +
            ' — مهام الموظفين: ' + syncDiff.tasks.length),
          [...syncDiff.general.map((d) => ({...d, sheet: 'العام'})),
           ...syncDiff.tasks.map((d) => ({...d, sheet: 'المهام'}))]
            .slice(0, 60).map((d, i) => h('p', {key: i,
              style: {background: '#fff3bf', borderRadius: 10,
                padding: '8px 12px', color: NAVY}},
              d.sheet + ' ' + d.key + ': «' + (d.from || 'فارغ') +
              '» ← «' + d.to + '»')),
          (syncDiff.general.length + syncDiff.tasks.length) > 0 &&
            btn('تطبيق الفروقات على المنصة', act(async () => {
              const next = {general: {...(overrides.general || {})},
                tasks: {...(overrides.tasks || {})}};
              for (const d of syncDiff.general) next.general[d.key] = d.to;
              for (const d of syncDiff.tasks) next.tasks[d.key] = d.to;
              const r = await api.request('/api/camp/overrides', {overrides: next});
              if (r?.ok) {
                setOverrides(r.overrides || next); setSyncDiff(null);
                setAlertMsg('🔄 طُبّقت فروقات ملف الإكسل على المنصة.');
              } else setLinkError(r?.error || 'تعذر التطبيق.');
            }), true),
          (syncDiff.general.length + syncDiff.tasks.length) === 0 &&
            h('p', {style: {color: '#2f9e44', fontWeight: 900}},
              '✅ المنصة مطابقة لملف الإكسل، لا فروقات.')))
      : tab === 'views' && manager ? h('div', null,
        h('h3', {style: {color: NAVY}}, '👀 من فتح قسم المخيم وشيّك جدوله؟'),
        h('p', {style: {fontWeight: 800, color: '#2f9e44'}},
          'شيّكوا (', views.length, '): ',
          views.map((v) => v.employeeName).join('، ') || 'لا أحد بعد'),
        h('p', {style: {fontWeight: 800, color: '#b00020'}},
          'ما فتحوا بعد (',
          employees.filter((e) => !views.some((v) => v.employeeId === e.id)).length,
          '): ',
          employees.filter((e) => !views.some((v) => v.employeeId === e.id))
            .map((e) => e.name).join('، ') || 'الكل شيّك 🎉'))
      : tab === 'cover' && manager ? h('div', null,
        h('h3', {style: {color: NAVY}}, '🩹 تغطية غياب بالمخيم'),
        h('div', {style: {display: 'flex', flexWrap: 'wrap', gap: 8,
          alignItems: 'center', marginBottom: 10}},
          h('select', {'aria-label': 'الغائب', value: absentId,
            onChange: (e) => setAbsentId(e.target.value),
            style: {minHeight: 44, borderRadius: 10, fontSize: 16, fontFamily: FONT,
              border: `1.5px solid ${NAVY}`, fontWeight: 800}},
            h('option', {value: ''}, 'اختر الغائب…'),
            employees.map((e) => h('option', {key: e.id, value: e.id}, e.name))),
          h('select', {'aria-label': 'الفترة', value: coverPeriod,
            onChange: (e) => setCoverPeriod(Number(e.target.value)),
            style: {minHeight: 44, borderRadius: 10, fontSize: 16, fontFamily: FONT,
              border: `1.5px solid ${NAVY}`, fontWeight: 800}},
            CAMP.periods.map((pp, i) => h('option', {key: i, value: i},
              pp + ' (' + CAMP.times[i] + ')')))),
        absentId && h('div', {style: {display: 'flex', flexWrap: 'wrap', gap: 8}},
          coverSuggestions(absentId, coverPeriod, generalGrid).length
            ? coverSuggestions(absentId, coverPeriod, generalGrid).map((c) =>
                btn('بديل: ' + c.name, act(async () => {
                  const r = await api.request('/api/camp/covers', {
                    absentId, coverId: c.emp,
                    period: CAMP.periods[coverPeriod] + ' (' + CAMP.times[coverPeriod] + ')'});
                  if (r?.ok) setCovers((prev) => [...prev, r.cover]);
                  else setLinkError(r?.error || 'تعذرت التغطية.');
                })))
            : h('span', {style: {fontWeight: 700, color: NAVY}},
                'ما فيه فاضٍ بهذه الفترة — الكل مشغول.')),
        covers.map((c) => h('p', {key: c.id, style: {fontWeight: 700, color: NAVY}},
          `🩹 ${c.absentName} ← بديله ${c.coverName} — ${c.period} `,
          btn('حذف', act(async () => {
            const r = await api.request('/api/camp/covers/delete', {id: c.id});
            if (r?.ok) setCovers((prev) => prev.filter((x) => x.id !== c.id));
          })))))
      : tab === 'notes' && manager ? h('div', null,
        h('h3', {style: {color: NAVY}}, '📝 ملاحظات وحوادث المخيم'),
        h('div', {style: {display: 'flex', flexWrap: 'wrap', gap: 8,
          alignItems: 'center', marginBottom: 10}},
          h('input', {value: noteText, placeholder: 'اكتب ملاحظة أو حادثة…',
            'aria-label': 'نص الملاحظة',
            onChange: (e) => setNoteText(e.target.value),
            style: {minHeight: 44, padding: '8px 12px', borderRadius: 10,
              fontSize: 16, border: `1.5px solid ${NAVY}`, fontFamily: FONT,
              flex: '1 1 260px', minWidth: 0}}),
          h('select', {'aria-label': 'المرحلة', value: noteStage,
            onChange: (e) => setNoteStage(e.target.value),
            style: {minHeight: 44, borderRadius: 10, fontSize: 16, fontFamily: FONT,
              border: `1.5px solid ${NAVY}`, fontWeight: 800}},
            h('option', {value: ''}, 'كل المخيم'),
            CAMP_STAGES.map((x) => h('option', {key: x.id, value: x.label}, x.label))),
          btn('إضافة ملاحظة', act(async () => {
            const r = await api.request('/api/camp/notes',
              {body: noteText, stage: noteStage});
            if (r?.ok) { setNotes((prev) => [r.note, ...prev]); setNoteText(''); }
            else setLinkError(r?.error || 'تعذرت الإضافة.');
          }), true)),
        notes.length ? notes.map((n) => h('p', {key: n.id,
          style: {background: CREAM, borderRadius: 10, padding: '8px 12px',
            color: NAVY, fontWeight: 700}},
          '📝 ', n.body,
          h('small', {style: {display: 'block', fontWeight: 400}},
            (n.stage ? n.stage + ' — ' : '') + n.createdByName + ' — ' +
            new Date(n.createdAt).toLocaleString('ar-SA')),
          btn('حذف', act(async () => {
            const r = await api.request('/api/camp/notes/delete', {id: n.id});
            if (r?.ok) setNotes((prev) => prev.filter((x) => x.id !== n.id));
          }))))
          : h('p', {style: {color: NAVY, fontWeight: 700}}, 'لا ملاحظات بعد.'))
      : personal && onLeave
        ? h('p', {style: {textAlign: 'center', padding: 28, color: NAVY, fontWeight: 700}},
            `🌴 ${viewed?.name || ''} في إجازة، فما عنده مهام في مخيم تراؤف الشتوي.`)
        : personal && !person
          ? h('p', {style: {textAlign: 'center', padding: 28, color: NAVY, fontWeight: 700}},
              'بحثنا بالاسم في جدول المخيم العام وفريق العمل وما لقينا فعالية مرتبطة، شوف «الجدول العام» لكل الفعاليات.')
          : h('div', {
              className: 'camp-viewport', ref: boxRef,
              style: {overflow: 'auto', maxWidth: '100%',
                height: tableH ? Math.ceil(tableH * scale) + 4 : undefined,
                maxHeight: 'calc(100dvh - 210px)', minHeight: 280,
                WebkitOverflowScrolling: 'touch', touchAction: 'pan-x pan-y'},
              onTouchStart: (e) => {
                if (e.touches.length === 2)
                  pinch.current = {d: touchDist(e.touches), scale};
              },
              onTouchMove: (e) => {
                if (e.touches.length === 2 && pinch.current)
                  setScale(pinch.current.scale * touchDist(e.touches) / pinch.current.d);
              },
              onTouchEnd: () => { pinch.current = null; },
            }, table));
  }
  return {Nav: CampNavButton, Page: CampPage};
}
