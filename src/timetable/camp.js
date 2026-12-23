import {CAMP} from './campData.js?v=2026.12.23-12';
import {pdfFromJpeg} from './scheduleExport.js?v=2026.12.23-12';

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
const ALL_DAY = ['2:00 م', '7:30 م'];

// Rows [من, إلى, المهمة/الفعالية, المكان, المطلوب] tied to this name in the
// general sheet, skipping anything the person's own tasks already cover
// (same time slot, or same activity title). All-day rows (مسؤول صف/مرحلة،
// فريق العمل) only fill in for people with a sparse personal schedule.
export function linkedRows(name, baseRows = []) {
  const keys = nameKeys(name);
  if (!keys.length) return [];
  const cells = placedCells(CAMP.general);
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
    else if (/وجبة/.test(activity)) [from, to] = splitTime(CAMP.times[6]);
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
  if (!employeeName || !linkedRows(employeeName).length) return null;
  return {emp: employeeId, name: employeeName, main: 'فعاليات مرتبطة باسمك',
    stage: 'من الجدول العام للمخيم', tasks: []};
}

// Personal rows in مبارك-page shape: من | إلى | المهمة | المكان | المطلوب منك
export function personalRows(person) {
  if (!person) return [];
  let base;
  if (person.emp === 'EMP-01') {
    base = CAMP.mubarak.rows.slice(5, 15).map((r) =>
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
  return [...base, ...linkedRows(person.name, base)];
}

// Faisal 2026-12-23: a supervisor's reference is his stage manager
// (مسؤول المرحلة), not the event manager. Stage managers are read from
// the general sheet itself (col 3): elementary rows 5-10, middle 11-13,
// secondary 14-17. Unknown stage keeps مسؤول الفعالية.
export function stageManagers() {
  const cells = placedCells(CAMP.general);
  const at = (row, col) => cells.find((c) => c.row === row && c.col === col)?.v || '';
  return [
    {label: 'الابتدائي', rows: [5, 10], name: at(5, 3)},
    {label: 'المتوسط', rows: [11, 13], name: at(11, 3)},
    {label: 'الثانوي', rows: [14, 17], name: at(14, 3)},
  ].filter((x) => x.name);
}
export function referenceLine(person) {
  if (!person) return '';
  if (/^مسؤول المرحلة:/.test(person.stage || ''))
    return 'مرجعيتك: ' + person.stage;
  const stages = stageManagers();
  const keys = nameKeys(person.name);
  const own = stages.find((x) => mentionsName(x.name, keys));
  if (own) return `أنت مسؤول المرحلة (${own.label}) — مرجعية مشرفي ${own.label}`;
  const cells = placedCells(CAMP.general);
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

export function personalGrid(person) {
  const bus = (person?.tasks?.at(-1)?.text || '').match(/رقم\s*\d+/)?.[0];
  const head = [
    [{v: 'مهامي في المخيم', bg: NAVY, fg: YELLOW, b: true, s: 32, span: [1, 5]}],
    [{v: person?.name || '', bg: YELLOW, fg: NAVY, b: true, s: 22, span: [1, 5]}],
    [{v: `${person?.main || ''}${bus ? '   |   مسؤول الحافلة ' + bus : ''}   |   ${CAMP.date}`,
      bg: CREAM, fg: NAVY, b: true, s: 14, span: [1, 5]}],
    [{v: referenceLine(person), bg: SKY, fg: NAVY, b: true, s: 13, span: [1, 5]}],
    ['من', 'إلى', 'المهمة', 'المكان', 'المطلوب منك'].map((v) =>
      ({v, bg: NAVY, fg: '#FFFFFF', b: true, s: 14})),
  ];
  const body = personalRows(person).map((r) => r.map((v, i) => ({
    v, bg: i < 2 ? SAND : (i === 4 ? '#FFFFFF' : SKY), fg: NAVY,
    b: i < 4, s: i === 4 ? 12 : 14,
  })));
  const foot = [
    [{v: 'نادي تراؤف للبنين', bg: NAVY, fg: '#FFFFFF', b: true, s: 11, span: [1, 5]}],
  ];
  return {widths: [13, 13, 31, 25, 58],
    rows: [...head, ...body, ...foot].map((cells) => ({cells}))};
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
    `</style></head><body>${grids.map(gridPrintHtml).join('')}</body></html>`);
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
  const placed = placedCells(grid);
  const keyAt = new Map(placed.map((c) => [c.row + ':' + c.col, c]));
  let ri = -1;
  return {...grid, rows: grid.rows.map((r) => {
    ri++;
    const occupied = new Set(placed.filter((c) => c.row === ri).map((c) => c.col));
    let col = -1;
    return {...r, cells: r.cells.map((c) => {
      do { col++; } while (!occupied.has(col));
      const names = byKey.get(ri + ':' + col);
      return names?.length
        ? {...c, v: String(c.v ?? '') + '\n🎓 ' + names.join('، ')} : c;
    })};
  })};
}

// Camp is a real section inside the platform (Faisal 2026-12-23: no popup):
// the sidebar item navigates to it like every other section, and the table
// is scaled down to fit the screen width whole — like zooming the page out —
// with +/− buttons and pinch to zoom in smoothly. No horizontal scrolling.
export function createCamp(React, useOps, api) {
  const h = React.createElement;
  function CampNavButton({active, onNavigate}) {
    return h('button', {
      type: 'button', className: 'nav-item' + (active ? ' active' : ''),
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
    const [tab, setTab] = React.useState(manager ? 'general' : 'mine');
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
    const boxRef = React.useRef(null);
    const tableRef = React.useRef(null);
    const pinch = React.useRef(null);

    React.useEffect(() => {
      if (!api?.request) return;
      let live = true;
      api.request('/api/camp/student-links')
        .then((r) => { if (live && r?.ok) setLinks(r.links || []); })
        .catch(() => {});
      return () => { live = false; };
    }, []);
    React.useEffect(() => { setZoom(null); }, [tab, pickedId]);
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
    const employees = (state?.employees || [])
      .filter((e) => e?.id && !e.isExcluded && e.isActive !== false)
      .slice().sort((a, b) => String(a.name).localeCompare(String(b.name), 'ar'));
    const me = employees.find((e) => e.id === currentUser?.employeeId);
    const picked = manager && tab === 'person'
      ? employees.find((e) => e.id === pickedId) : null;
    const viewed = picked || me;
    const viewedId = picked ? picked.id : currentUser?.employeeId;
    const onLeave = isOnCampLeave(viewedId, viewed);
    const person = campPersonFor(viewedId, viewed?.name || currentUser?.name);
    const personal = tab === 'mine' || tab === 'person';
    const stage = CAMP_STAGES.find((x) => tab === 'stage:' + x.id);
    const grids = personal
      ? (person ? [personalGrid(person)] : [])
      : tab === 'general' ? [gridWithStudents(CAMP.general, links)]
      : tab === 'tasks' ? [CAMP.sheets['مهام الموظفين']]
      : stage ? stageGrids(stage.id) : [];
    const grid = grids[0] || CAMP.general;
    const title = personal
      ? `مهام المخيم — ${person?.name || viewed?.name || ''}`
      : tab === 'tasks' ? 'مهام موظفي مخيم تراؤف الشتوي'
      : stage ? `جدول فعاليات المرحلة ${stage.label} — مخيم تراؤف الشتوي`
      : 'جدول فعاليات مخيم تراؤف الشتوي';
    const file = (personal ? 'مهام-المخيم'
      : tab === 'tasks' ? 'مهام-موظفي-المخيم'
      : stage ? 'مخيم-تراؤف-' + stage.label
      : 'جدول-مخيم-تراؤف-الشتوي') + '.pdf';
    const naturalW = Math.max(...grids.map((g) =>
      g.widths.reduce((a, b) => a + b, 0) * 7), 1);
    const fit = boxW ? Math.min(1, boxW / naturalW) : 1;
    const scale = zoom ?? fit;
    const setScale = (v) => setZoom(Math.min(2, Math.max(fit, v)));

    const placed = tab === 'general' ? placedCells(CAMP.general) : [];
    const cell = (c, i, ri, col, stickyTop) => {
      const key = tab === 'general' ? activityKey(ri, col, c.v) : null;
      const linked = key ? (linksByKey.get(key) || []) : [];
      return h(stickyTop === undefined ? 'td' : 'th', {
        key: i, rowSpan: c.span?.[0], colSpan: c.span?.[1],
        className: stickyTop === undefined ? undefined : 'camp-sticky-head',
        scope: stickyTop === undefined ? undefined : 'col',
        style: {background: c.bg || '#fff', color: c.fg || NAVY,
          fontWeight: c.b ? 800 : 400, fontSize: Math.max(11, c.s || 12),
          border: '1px solid #b9c6cb', padding: 6, textAlign: 'center',
          verticalAlign: 'middle', whiteSpace: 'pre-line', fontFamily: FONT,
          ...(stickyTop === undefined ? {}
            : {position: 'sticky', top: stickyTop, zIndex: 4,
               boxShadow: '0 2px 0 #b9c6cb'})},
      }, String(c.v ?? ''),
        linked.length > 0 && h('div', {style: {marginTop: 6, display: 'flex',
          flexWrap: 'wrap', gap: 4, justifyContent: 'center'}},
          linked.map((l) => h('span', {key: l.id, title: 'أضافه ' + l.addedByName,
            style: {background: NAVY, color: '#fff', borderRadius: 999,
              padding: '2px 9px', fontSize: 12, fontWeight: 700}},
            '🎓 ' + l.studentName,
            manager && h('button', {type: 'button', disabled: busy,
              'aria-label': 'حذف ربط ' + l.studentName,
              onClick: () => removeStudent(l),
              style: {background: 'none', border: 'none', color: YELLOW,
                cursor: 'pointer', fontWeight: 900, padding: '0 2px'}}, '×')))),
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
      const src = tab === 'general' && gi === 0 ? CAMP.general : g;
      const head = campHeaderRows(src);
      return h('table', {
        key: gi, className: 'camp-table',
        style: {borderCollapse: 'collapse', width: w, minWidth: w,
          marginBottom: 22, boxShadow: '0 6px 24px rgba(18,52,61,0.18)'}},
        h('colgroup', null, g.widths.map((cw, i) =>
          h('col', {key: i, style: {width: cw * 7}}))),
        h('tbody', null, src.rows.map((r, ri) => {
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
              tab === 'general' ? cols[i] : i, stickyTop)));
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
        boxSizing: 'border-box', fontFamily: FONT, maxWidth: '100%'}},
      h('div', {className: 'camp-head', style: {display: 'flex', flexWrap: 'wrap',
        gap: 8, alignItems: 'center', marginBottom: 12}},
        h('strong', {className: 'camp-title',
          style: {fontSize: '1.15rem', color: NAVY, marginInlineEnd: 'auto'}},
          '🏕️ مخيم تراؤف الشتوي — ', CAMP.date),
        btn('جدولي الخاص', () => setTab('mine'), tab === 'mine'),
        btn('الجدول العام', () => setTab('general'), tab === 'general'),
        btn('مهام الموظفين', () => setTab('tasks'), tab === 'tasks'),
        CAMP_STAGES.map((x) => btn(x.icon + ' ' + x.label,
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
        btn('📤 مشاركة PDF', act(() => deliverPdf(grids, file, true)))),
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
      personal && onLeave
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
