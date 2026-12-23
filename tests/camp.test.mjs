import test from 'node:test';
import assert from 'node:assert/strict';
import {CAMP} from '../src/timetable/campData.js';
import {campForEmployee, personalRows, personalGrid} from '../src/timetable/camp.js';

test('camp data: general sheet and 34 staff, one unmatched name', () => {
  assert.equal(CAMP.general.rows.length, 48);
  assert.equal(CAMP.general.widths.length, 13);
  assert.equal(CAMP.staff.length, 34);
  assert.deepEqual(CAMP.staff.filter((s) => !s.emp).map((s) => s.name),
    ['محمد عواد رمضان البذالي']);
  assert.equal(new Set(CAMP.staff.map((s) => s.emp).filter(Boolean)).size, 33);
});

test('personal schedule filters to the signed-in employee only', () => {
  const mubarak = campForEmployee('EMP-01');
  assert.equal(mubarak.name, 'مبارك سليمان سلمان الرشيدي');
  const rows = personalRows(mubarak);
  assert.equal(rows.length, 10);
  assert.match(rows[0][2], /استقبال طلاب أول ابتدائي/);
  assert.match(rows.at(-1)[2], /الحافلة رقم 1/);
  const faisal = campForEmployee('EMP-38');
  assert.equal(faisal.main, 'مسؤول الابتدائي');
  assert.ok(personalRows(faisal).every((r) => !r.join(' ').includes('مبارك')));
  assert.equal(campForEmployee('EMP-26'), null);
  assert.equal(personalGrid(faisal).widths.length, 5);
});
