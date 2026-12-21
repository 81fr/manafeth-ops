import test from 'node:test';
import assert from 'node:assert/strict';
import {scheduleModel, pdfFromJpeg} from '../src/timetable/scheduleExport.js';

test('model keeps the personal schedule and drops the wide all-teachers matrix', () => {
  const model = scheduleModel('جدولي وتكليفاتي المعتمدة (أحمد مقبل) — برنامج التقوية', [
    {heading: 'الأسبوع 1', rows: [['اليوم', 'الأولى'], ['الأحد', 'رياضيات — ثالث ابتدائي']]},
    {heading: '', rows: [Array(17).fill('معلم آخر')]},
  ]);
  assert.equal(model.name, 'أحمد مقبل');
  assert.equal(model.tables.length, 1);
  assert.equal(model.tables[0].rows[1][1], 'رياضيات — ثالث ابتدائي');
});

test('pdf wrapper produces a valid single-page document', () => {
  const pdf = pdfFromJpeg(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), 1600, 900);
  const text = new TextDecoder('latin1').decode(pdf);
  assert.ok(text.startsWith('%PDF-1.4'));
  assert.ok(text.includes('/Subtype /Image'));
  assert.ok(text.trimEnd().endsWith('%%EOF'));
});
