// Save the teacher's displayed weekly schedule as a PNG image or a PDF,
// entirely on-device (canvas only, no external libraries). The export is
// built from the table currently shown on screen, so swaps/coverage that
// are visible are included and nothing hidden is exposed.

const clean = (text) => String(text || '').replace(/\s+/g, ' ').trim();

// Pure model builder (unit-tested): tables = [{heading, rows:[[cell,...]]}]
export function scheduleModel(title, tables) {
  const name = (String(title || '').match(/\(([^)]+)\)/) || [])[1] || '';
  const usable = (tables || [])
    .map((t) => ({
      heading: clean(t.heading),
      rows: (t.rows || []).map((r) => r.map(clean)).filter((r) => r.some(Boolean)),
    }))
    // The all-teachers matrix is wide; the personal schedule is narrow.
    // Never export other teachers' rows.
    .filter((t) => t.rows.length && Math.max(...t.rows.map((r) => r.length)) <= 8);
  return {name: clean(name), tables: usable};
}

function wrap(ctx, text, maxWidth) {
  const words = clean(text).split(' ').filter(Boolean);
  if (!words.length) return [''];
  const lines = [];
  let line = words[0];
  for (const word of words.slice(1)) {
    if (ctx.measureText(line + ' ' + word).width <= maxWidth) line += ' ' + word;
    else { lines.push(line); line = word; }
  }
  lines.push(line);
  return lines;
}

// Render the model to a high-resolution canvas (RTL: first column rightmost).
export function renderScheduleCanvas(model, doc = document) {
  const W = 1600, pad = 48, lineH = 34;
  const measure = doc.createElement('canvas').getContext('2d');
  const layout = [];
  let height = pad + 120;
  for (const table of model.tables) {
    const cols = Math.max(...table.rows.map((r) => r.length));
    const firstW = 230, colW = (W - pad * 2 - firstW) / Math.max(1, cols - 1);
    const widths = Array.from({length: cols}, (_, i) => (i === 0 ? firstW : colW));
    if (table.heading) height += 52;
    const rows = table.rows.map((row, ri) => {
      measure.font = `${ri === 0 ? 700 : 600} 27px system-ui, sans-serif`;
      const cells = widths.map((w, ci) => wrap(measure, row[ci] || '', w - 24));
      const h = Math.max(...cells.map((c) => c.length)) * lineH + 22;
      height += h;
      return {cells, h, head: ri === 0};
    });
    layout.push({table, widths, rows});
    height += 36;
  }
  height += pad;
  const canvas = doc.createElement('canvas');
  canvas.width = W; canvas.height = Math.ceil(height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, W, canvas.height);
  ctx.textAlign = 'center'; ctx.direction = 'rtl';
  ctx.fillStyle = '#0f766e'; ctx.font = '800 44px system-ui, sans-serif';
  ctx.fillText('جدولي الأسبوعي — برنامج التقوية', W / 2, pad + 44);
  ctx.fillStyle = '#134e4a'; ctx.font = '700 34px system-ui, sans-serif';
  ctx.fillText(model.name || 'المعلم', W / 2, pad + 96);
  let y = pad + 120;
  for (const {table, widths, rows} of layout) {
    if (table.heading) {
      ctx.fillStyle = '#0f766e'; ctx.font = '800 32px system-ui, sans-serif';
      ctx.fillText(table.heading, W / 2, y + 36); y += 52;
    }
    for (const row of rows) {
      let x = W - pad;
      row.cells.forEach((lines, ci) => {
        const w = widths[ci]; x -= w;
        ctx.fillStyle = row.head ? '#0f766e' : (ci === 0 ? '#f0fdfa' : '#ffffff');
        ctx.fillRect(x, y, w, row.h);
        ctx.strokeStyle = '#cbd5e1'; ctx.lineWidth = 1.5;
        ctx.strokeRect(x, y, w, row.h);
        ctx.fillStyle = row.head ? '#ffffff' : '#1e293b';
        ctx.font = `${row.head || ci === 0 ? 800 : 600} 27px system-ui, sans-serif`;
        lines.forEach((line, li) =>
          ctx.fillText(line, x + w / 2, y + 38 + li * lineH, w - 16));
      });
      y += row.h;
    }
    y += 36;
  }
  return canvas;
}

// Minimal single-page PDF wrapping a JPEG image (no library needed).
export function pdfFromJpeg(jpeg, width, height) {
  const pageW = 842, pageH = Math.round(pageW * height / width);
  const enc = new TextEncoder();
  const parts = []; let length = 0; const offsets = [];
  const push = (data) => { const b = typeof data === 'string' ? enc.encode(data) : data; parts.push(b); length += b.length; };
  push('%PDF-1.4\n');
  const obj = (n, body) => { offsets[n] = length; push(`${n} 0 obj\n`); push(body); push('\nendobj\n'); };
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  obj(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources << /XObject << /Im 4 0 R >> >> /Contents 5 0 R >>`);
  offsets[4] = length;
  push(`4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`);
  push(jpeg); push('\nendstream\nendobj\n');
  const content = `q ${pageW} 0 0 ${pageH} 0 0 cm /Im Do Q`;
  obj(5, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  const xref = length;
  push('xref\n0 6\n0000000000 65535 f \n');
  for (let n = 1; n <= 5; n++) push(String(offsets[n]).padStart(10, '0') + ' 00000 n \n');
  push(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);
  const out = new Uint8Array(length); let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

const blobOf = (canvas, type, quality) =>
  new Promise((resolve) => canvas.toBlob(resolve, type, quality));

async function deliver(blob, filename) {
  const file = new File([blob], filename, {type: blob.type});
  if (navigator.canShare?.({files: [file]})) {
    try { await navigator.share({files: [file], title: 'جدولي الأسبوعي'}); return; }
    catch (err) { if (err?.name === 'AbortError') return; }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function extract(card) {
  const title = card.querySelector('.card-title')?.textContent || '';
  const tables = [...card.querySelectorAll('table')].map((table) => {
    let heading = '';
    let node = table.closest('.table-wrap') || table;
    for (let i = 0; i < 4 && node; i++) {
      node = node.previousElementSibling;
      const text = clean(node?.textContent);
      if (/الأسبوع/.test(text) && text.length < 90) { heading = text; break; }
    }
    return {
      heading,
      rows: [...table.querySelectorAll('tr')].map((tr) =>
        [...tr.querySelectorAll('th,td')].map((cell) => cell.innerText)),
    };
  });
  return scheduleModel(title, tables);
}

async function save(card, kind, button) {
  const model = extract(card);
  if (!model.tables.length) { alert('افتح «ما يخصني» أولًا ثم احفظ جدولك.'); return; }
  button.disabled = true;
  try {
    const canvas = renderScheduleCanvas(model);
    const base = 'جدولي' + (model.name ? '-' + model.name.replace(/\s+/g, '-') : '');
    if (kind === 'png') {
      await deliver(await blobOf(canvas, 'image/png'), base + '.png');
    } else {
      const jpeg = new Uint8Array(await (await blobOf(canvas, 'image/jpeg', 0.92)).arrayBuffer());
      const pdf = pdfFromJpeg(jpeg, canvas.width, canvas.height);
      await deliver(new Blob([pdf], {type: 'application/pdf'}), base + '.pdf');
    }
  } finally { button.disabled = false; }
}

// Inject the two buttons into the personal-schedule card header.
export function installScheduleExport() {
  const scan = () => {
    for (const title of document.querySelectorAll('.card-title')) {
      if (!title.textContent.includes('جدولي وتكليفاتي')) continue;
      const header = title.parentElement;
      const actions = header?.children?.[1];
      const card = title.closest('.card');
      if (!actions || !card || actions.dataset.scheduleExport) continue;
      actions.dataset.scheduleExport = '1';
      for (const [kind, label] of [['png', '🖼️ حفظ كصورة'], ['pdf', '📄 حفظ PDF']]) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'btn btn-sm btn-teal';
        button.textContent = label;
        button.style.minHeight = '40px';
        button.addEventListener('click', () => save(card, kind, button));
        actions.appendChild(button);
      }
    }
  };
  scan();
  new MutationObserver(scan).observe(document.body, {childList: true, subtree: true});
}
