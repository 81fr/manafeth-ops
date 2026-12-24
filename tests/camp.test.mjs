import test from 'node:test';
import assert from 'node:assert/strict';
import {CAMP} from '../src/timetable/campData.js';
import {campForEmployee, campPersonFor, linkedRows, personalRows,
  personalGrid, personStageInfo, referenceLine, stageManagers} from '../src/timetable/camp.js';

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
  assert.equal(rows.length, 9);
  assert.match(rows[0][2], /استقبال طلاب أول ابتدائي/);
  assert.match(rows.at(-1)[2], /الحافلة رقم 1/);
  const faisal = campForEmployee('EMP-38');
  assert.equal(faisal.main, 'مسؤول الابتدائي');
  assert.ok(personalRows(faisal).every((r) => !r.join(' ').includes('مبارك')));
  assert.equal(campForEmployee('EMP-26'), null);
  assert.equal(personalGrid(faisal).widths.length, 5);
});

test('sparse personal schedule is filled with name-linked general activities', () => {
  // نظام staff had a single personal row; the general sheet ties them to
  // «النظام — ثابتون طوال الفعالية» and فريق العمل.
  for (const id of ['EMP-21', 'EMP-34']) {
    const rows = personalRows(campForEmployee(id));
    assert.equal(rows.length, 3, id);
    assert.match(rows[1][2], /النظام/);
    assert.equal(rows[2][2], 'فريق العمل');
  }
  // صالح/أحمد غانم also get their الفترة الأولى place row (2026-12-24).
  for (const id of ['EMP-15', 'EMP-35']) {
    const rows = personalRows(campForEmployee(id));
    assert.equal(rows.length, 4, id);
    assert.equal(rows[1][0], '4:15', id);
    assert.match(rows[2][2], /النظام/);
    assert.equal(rows[3][2], 'فريق العمل');
  }
  const fahad = personalRows(campForEmployee('EMP-30'));
  assert.equal(fahad.length, 2);
  assert.equal(fahad[1][2], 'مسؤول الفعالية');
});

test('no camp tasks: name-linked activities stand in, absent names stay empty', () => {
  const awad = campPersonFor(null, 'محمد عواد رمضان البذالي');
  assert.ok(awad);
  const rows = personalRows(awad);
  assert.match(rows[0][2], /النظام/);
  assert.equal(rows[0][3], 'من المدخل إلى خيمة الضيافة');
  // The four employees with no mention anywhere in the sheet get no rows,
  // and a shared family name alone never matches somebody else's activity.
  // EMP-37 now stands in via his student helper ساكت مبارك (helpers test).
  for (const [id, name] of [['EMP-16', 'ريان عيد العنزي'],
      ['EMP-26', 'عبدالله حباس العنزي'],
      ['EMP-36', 'عبدالعزيز عايض العنزي']]) {
    assert.equal(campPersonFor(id, name), null, id);
    assert.deepEqual(linkedRows(name), [], id);
  }
});

test('full personal schedules are not duplicated by linked activities', () => {
  const faisal = personalRows(campForEmployee('EMP-38'));
  assert.equal(faisal.length, 9);
  const youssef = personalRows(campForEmployee('EMP-22'));
  assert.equal(youssef.length, 9);
  assert.equal(new Set(youssef.map((r) => r.join('|'))).size, 9);
});

test('camp manager picker and leave notice are identity-scoped', async () => {
  const {isCampManager, isOnCampLeave, CAMP_MANAGERS} =
    await import('../src/timetable/camp.js');
  assert.deepEqual(CAMP_MANAGERS, ['EMP-37', 'EMP-38', 'EMP-00', 'EMP-30', 'EMP-31', 'EMP-17']);
  for (const id of ['EMP-30', 'EMP-31', 'EMP-17']) assert.equal(isCampManager(id), true, id);
  assert.equal(isCampManager('EMP-37'), true);
  assert.equal(isCampManager('EMP-01'), false);
  assert.equal(isCampManager(undefined), false);
  assert.equal(isOnCampLeave('EMP-26'), true);
  assert.equal(isOnCampLeave('EMP-01', {onLeave: true}), true);
  assert.equal(isOnCampLeave('EMP-01', {}), false);
});

test('camp activity cells and linked students in print grid', async () => {
  const {activityKey, gridWithStudents} = await import('../src/timetable/camp.js');
  assert.equal(activityKey(5, 6, 'الضيافة'), '5:6');
  assert.equal(activityKey(28, 0, 'إيتكيت المجالس'), '28:0');
  assert.equal(activityKey(5, 2, 'مبارك'), null);
  assert.equal(activityKey(18, 4, '—'), null);
  const grid = gridWithStudents(CAMP.general, [
    {activityKey: '28:0', studentName: 'طالب تجريبي'}]);
  assert.match(grid.rows[28].cells[0].v, /🎓 طالب تجريبي/);
  assert.doesNotMatch(CAMP.general.rows[28].cells[0].v, /طالب تجريبي/);
});

test('camp is an in-platform page, table scaled to fit, no popup', async () => {
  const fs = await import('node:fs');
  const js = fs.readFileSync(new URL('../src/timetable/camp.js', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../src/timetable/swap.css', import.meta.url), 'utf8');
  const integration = fs.readFileSync(
    new URL('../src/timetable/integration.js', import.meta.url), 'utf8');
  // Faisal 2026-12-23: no dialog/popup; a section inside the platform,
  // whole table shrunk to screen width with zoom controls.
  assert.doesNotMatch(js, /h\('dialog'/);
  assert.doesNotMatch(js, /showModal/);
  assert.match(js, /className: 'camp-page'/);
  // zoom, not transform: scale — a transformed ancestor breaks the
  // sticky time/period header (measured 2026-12-23).
  assert.match(js, /zoom: scale/);
  assert.doesNotMatch(js, /transform: `scale/);
  assert.match(js, /onNavigate\?\.\('camp'\)/);
  assert.match(integration, /he==="camp"&&e\.jsx\(OpsCampPage/);
  assert.match(css, /\.camp-page\{overflow:hidden\}/);
});

test('personal reference is the stage manager, not the event manager', () => {
  assert.deepEqual(stageManagers().map((x) => [x.label, x.name]), [
    ['الابتدائي', 'فيصل كساب عبدالله العتيبي'],
    ['المتوسط', 'مشهور محمد عبيد العنزي'],
    ['الثانوي', 'سعد عوض حامد المطيري'],
  ]);
  // Class supervisors already carry their stage manager.
  assert.equal(referenceLine(campForEmployee('EMP-01')),
    'مرجعيتك: مسؤول المرحلة: فيصل كساب عبدالله العتيبي');
  assert.match(referenceLine(campForEmployee('EMP-09')), /مشهور محمد/);
  assert.match(referenceLine(campForEmployee('EMP-19')), /سعد عوض/);
  // Stage managers themselves no longer point at Fahad.
  assert.match(referenceLine(campForEmployee('EMP-38')), /أنت مسؤول المرحلة \(الابتدائي\)/);
  assert.doesNotMatch(referenceLine(campForEmployee('EMP-38')), /فهد زامل/);
  // Activity staff tied to one stage in the general sheet.
  assert.match(referenceLine(campForEmployee('EMP-10')), /مسؤول المرحلة \(الابتدائي\): فيصل كساب/);
  // Unknown stage (النظام) and the event manager keep مسؤول الفعالية.
  assert.match(referenceLine(campForEmployee('EMP-15')), /مسؤول الفعالية: فهد زامل/);
  assert.match(referenceLine(campForEmployee('EMP-30')), /مسؤول الفعالية: فهد زامل/);
  // The printed/PDF personal grid carries the same reference line.
  const head = personalGrid(campForEmployee('EMP-01')).rows[4].cells[0].v;
  assert.match(head, /مرجعيتك: مسؤول المرحلة: فيصل كساب/);
});

test('personal schedule shows the stage from the general sheet (Ibrahim)', () => {
  // Faisal 2026-12-24: Ibrahim Hammoud is مسؤول صف ثالث متوسط in the
  // general sheet; his personal schedule must say his stage/group and who
  // he prays with instead of a bare «الصلاة مع طلابه».
  const ibrahim = campForEmployee('EMP-13');
  assert.deepEqual(personStageInfo(ibrahim).stages, ['المتوسطة']);
  assert.deepEqual(personStageInfo(ibrahim).groups, ['ثالث متوسط']);
  const grid = personalGrid(ibrahim);
  assert.match(grid.rows[3].cells[0].v, /المرحلة: المتوسطة.*المجموعة: ثالث متوسط/);
  const rows = personalRows(ibrahim);
  for (const prayer of ['صلاة المغرب', 'صلاة العشاء']) {
    const row = rows.find((r) => r[4].startsWith(prayer));
    assert.ok(row, prayer);
    assert.equal(row[3], 'مع طلاب ثالث متوسط (المتوسطة)');
  }
  // Asr place is now the middle-stage prep place (Faisal 2026-12-24),
  // with who he prays with still said in المطلوب.
  const asr = rows.find((r) => r[4].startsWith('صلاة العصر'));
  assert.equal(asr[3], 'المصلى');
  assert.match(asr[4], /مع طلاب ثالث متوسط \(المتوسطة\)/);
  assert.match(rows[0][4], /الاستقبال: مع طلاب ثالث متوسط/);
  assert.match(rows.at(-1)[4], /مع طلاب ثالث متوسط/);
  // One of each stage, read from the general sheet.
  assert.equal(personStageInfo(campForEmployee('EMP-01')).label,
    'المرحلة: الأولية   |   المجموعة: أول ابتدائي');
  assert.equal(personStageInfo(campForEmployee('EMP-02')).label,
    'المرحلة: العليا   |   المجموعة: ثالث ابتدائي');
  assert.equal(personStageInfo(campForEmployee('EMP-17')).label,
    'المرحلة: المتوسطة');
  assert.equal(personStageInfo(campForEmployee('EMP-11')).label,
    'المرحلة: الثانوية   |   المجموعة: نجوم الأثر');
  // Multi-stage activity staff show every stage they serve.
  assert.deepEqual(personStageInfo(campForEmployee('EMP-24')).stages,
    ['العليا', 'المتوسطة', 'الثانوية']);
  assert.deepEqual(personStageInfo(campForEmployee('EMP-38')).stages,
    ['الأولية', 'العليا']);
  // نظام / event manager: no invented stage.
  for (const id of ['EMP-15', 'EMP-21', 'EMP-34', 'EMP-35', 'EMP-30'])
    assert.equal(personStageInfo(campForEmployee(id)).label, '', id);
  const withStage = CAMP.staff.filter((s) => personStageInfo(s).label);
  assert.equal(withStage.length, 26);
  assert.equal(CAMP.staff.length - withStage.length, 8);
});

import {CAMP_STAGES, stageGrids} from '../src/timetable/camp.js';
test('all workbook sheets present; stage view = stage table + detail', () => {
  assert.deepEqual(Object.keys(CAMP.sheets).sort(), [
    'جدول الأولية', 'جدول الثانوي', 'جدول العليا', 'جدول المتوسط',
    'تفصيل الابتدائي', 'تفصيل الثانوي', 'تفصيل المتوسط', 'مهام الموظفين'].sort());
  assert.equal(CAMP.sheets['مهام الموظفين'].rows.length, 44);
  for (const stage of CAMP_STAGES) {
    const grids = stageGrids(stage.id);
    assert.equal(grids.length, stage.sheets.length + 1, stage.id);
    assert.match(grids[0].rows[0].cells[0].v, /الدليل التنفيذي/);
    assert.match(JSON.stringify(grids), /توزيع الطلاب والمشرفين/, stage.id);
  }
  // Word draft is formatting only: its proposed counts are not in the data.
  assert.ok(!JSON.stringify(CAMP).includes('حضور وتشجيع مسابقة الحلى'));
  assert.ok(!('wordMiddle' in CAMP));
});

import {campHeaderRows, gridPrintHtml, stageHeaderGrid, CAMP_STAGES as STAGES2} from '../src/timetable/camp.js';
test('time/period header rows detected in every camp table; print repeats them', async () => {
  assert.deepEqual(campHeaderRows(CAMP.general), [3, 4]);
  assert.deepEqual(campHeaderRows(CAMP.sheets['مهام الموظفين']), [2, 3]);
  for (const name of ['جدول الأولية', 'جدول العليا', 'جدول المتوسط', 'جدول الثانوي',
      'تفصيل الابتدائي', 'تفصيل المتوسط', 'تفصيل الثانوي'])
    assert.deepEqual(campHeaderRows(CAMP.sheets[name]), [2], name);
  assert.deepEqual(campHeaderRows(personalGrid(campForEmployee('EMP-01'))), [5]);
  assert.deepEqual(campHeaderRows(stageHeaderGrid(STAGES2[0])), []);
  // Print: header in <thead> (repeats each page), title rows before it.
  const html = gridPrintHtml(CAMP.general);
  assert.match(html, /<thead>[\s\S]*الفترة الأولى[\s\S]*3:15 – 3:35[\s\S]*<\/thead>/);
  assert.ok(html.indexOf('مسؤول الفعالية') < html.indexOf('<thead>'));
  assert.match(gridPrintHtml(personalGrid(campForEmployee('EMP-01'))),
    /<thead>[\s\S]*المطلوب منك[\s\S]*<\/thead>/);
  // Screen: sticky header cells inside the scrolling viewport.
  const fs = await import('node:fs');
  const js = fs.readFileSync(new URL('../src/timetable/camp.js', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../src/timetable/swap.css', import.meta.url), 'utf8');
  assert.match(js, /camp-sticky-head/);
  assert.match(js, /position: 'sticky', top: stickyTop/);
  assert.match(js, /maxHeight: 'calc\(100dvh - 210px\)'/);
  assert.match(css, /\.camp-sticky-head\{position:sticky/);
  assert.match(js, /thead\{display:table-header-group\}/);
});

import {nowNext, parseClock, applyOverrides, searchCamp, coverSuggestions,
  attendanceCounts, campWhatsappText} from '../src/timetable/camp.js';
test('camp improvements: now/next, overrides, search, cover, counts, whatsapp', () => {
  const rows = personalRows(campForEmployee('EMP-38'));
  const nn = nowNext(rows, parseClock('3:45 م'));
  assert.match(nn.current[2], /الصلاة مع المرحلة/);
  assert.ok(nn.next);
  assert.equal(nowNext(rows, parseClock('1:00 م')).current, null);
  const edited = applyOverrides(CAMP.general, {'2:0': 'مسؤول الفعالية: اختبار'});
  assert.equal(edited.rows[2].cells[0].v, 'مسؤول الفعالية: اختبار');
  assert.notEqual(CAMP.general.rows[2].cells[0].v, 'مسؤول الفعالية: اختبار');
  assert.ok(searchCamp('مبارك', [{studentName: 'طالب مبارك', activityKey: '5:4',
    activityTitle: 'x'}]).some((r) => r.kind === 'طالب'));
  assert.ok(coverSuggestions('EMP-01', 2).length > 0);
  assert.deepEqual(attendanceCounts([
    {activityKey: '5:4', present: true}, {activityKey: '5:4', present: false}]),
    {'5:4': {registered: 2, present: 1}});
  assert.match(campWhatsappText(campForEmployee('EMP-38')), /مخيم تراؤف الشتوي/);
});

test('camp round 2: countdown, checklist, survey, sync diff, alert, contact', async () => {
  const {countdownParts, checklistProgress, surveySummary, sheetDiff,
    alertDue, stageManagerFor, CAMP_GATHER_AT} =
    await import('../src/timetable/camp.js');
  const before = new Date(CAMP_GATHER_AT).getTime() - 90 * 60000;
  assert.equal(countdownParts(CAMP_GATHER_AT, before).minutes, 90);
  assert.equal(countdownParts(CAMP_GATHER_AT, before + 91 * 60000).done, true);
  assert.deepEqual(checklistProgress([{done: true}, {done: false}]),
    {done: 1, total: 2, percent: 50});
  const sum = surveySummary([{kind: 'staff', rating: 5},
    {kind: 'student', rating: 4}, {kind: 'student', rating: 2}]);
  assert.equal(sum.staff.average, 5);
  assert.equal(sum.student.average, 3);
  const grid = {widths: [10], rows: [{cells: [{v: 'أ'}]}, {cells: [{v: 'ب'}]}]};
  assert.deepEqual(sheetDiff(grid, {'0:0': 'أ', '1:0': 'ج'}),
    [{key: '1:0', from: 'ب', to: 'ج'}]);
  const rows = [['2:00 م', '2:45 م', 'استقبال', 'البوابة', ''],
    ['2:45 م', '3:15 م', 'صلاة', 'المصلى', '']];
  assert.equal(alertDue(rows, 14 * 60 + 41).inMinutes, 4);
  assert.equal(alertDue(rows, 14 * 60 + 30), null);
  const ref = stageManagerFor(campForEmployee('EMP-01'));
  assert.equal(ref.emp, 'EMP-38');
  assert.equal(ref.isSelf, false);
  const fs = await import('node:fs');
  const js = fs.readFileSync(new URL('../src/timetable/camp.js', import.meta.url), 'utf8');
  for (const marker of ['قائمة تحقق قبل الانطلاق', 'استبيان تقييم',
    'أرشيف نسخة المخيم', 'مزامنة ملف الإكسل', 'خط كبير وتباين عالٍ',
    'تنبيه قبل الفترة', 'التجمع للحافلات', 'تصدير كامل', 'مسؤول مرحلتك'])
    assert.match(js, new RegExp(marker), marker);
});

test('camp student helpers from Faisal PDF tied to supervisors', async () => {
  const {CAMP_HELPERS, helpersForPerson, helpersGrid, campPersonFor,
    personalGrid, searchCamp} = await import('../src/timetable/camp.js');
  assert.equal(CAMP_HELPERS.length, 19);
  assert.equal(new Set(CAMP_HELPERS.map((x) => x.student)).size, 19);
  const noaman = helpersForPerson(campForEmployee('EMP-06'));
  assert.equal(noaman.length, 5);
  assert.ok(noaman.some((x) => x.student === 'سلطان محمد جدعي'));
  const razzaq = campPersonFor('EMP-37', 'عبدالرزاق محمد');
  assert.deepEqual(helpersForPerson(razzaq).map((x) => x.student),
    ['ساكت مبارك الشمري']);
  const gridText = JSON.stringify(personalGrid(campForEmployee('EMP-06')));
  assert.match(gridText, /الطلاب المساعدون معك \(5\)/);
  assert.match(gridText, /راكان أحمد العنزي/);
  assert.match(JSON.stringify(helpersGrid()), /راكان علي الطيار/);
  assert.match(JSON.stringify(helpersGrid()), /قاسم سعود العنزي/);
  assert.equal(searchCamp('يعقوب محمد')[0].emp, 'EMP-30');
  const fs = await import('node:fs');
  const js = fs.readFileSync(new URL('../src/timetable/camp.js', import.meta.url), 'utf8');
  assert.match(js, /🧑‍🎓 الطلاب المساعدون/);
});

import {CAMP_GATHER_AT, CAMP_DEPART_AT} from '../src/timetable/camp.js';
test('camp retimed 2026-12-23 evening: arrival 3:15, first 4:15, isha 7:00, exit 8:30', () => {
  assert.deepEqual(CAMP.times, ['3:15 – 3:35 م','3:35 – 4:15 م','4:15 – 5:00 م',
    '5:00 – 5:30 م','5:30 – 6:05 م','6:10 – 6:50 م','7:00 – 7:30 م',
    '7:30 – 8:00 م','8:00 – 8:30 م']);
  assert.equal(CAMP.periods[3], 'صلاة المغرب');
  assert.equal(CAMP.periods[6], 'صلاة العشاء');
  assert.equal(CAMP_GATHER_AT, '2026-12-24T20:00:00+03:00');
  assert.equal(CAMP_DEPART_AT, '2026-12-24T20:30:00+03:00');
  assert.ok(!JSON.stringify(CAMP).includes('2:00 – 2:45'));
  assert.ok(!JSON.stringify(CAMP).includes('7:00 – 7:30 م') === false);
});

import {CAMP_PARTICIPANTS, participantsGrids, participantCount}
  from '../src/timetable/campParticipants.js';
test('camp participants tab data matches Faisal files 2026-12-24', () => {
  const byId = Object.fromEntries(CAMP_PARTICIPANTS.map((a) => [a.id, a]));
  assert.equal(participantCount(byId.chef), 6);
  assert.equal(participantCount(byId.guests), 17);
  assert.deepEqual(byId.guests.groups.map((g) => g.students.length),
    [3, 6, 4, 2, 2]);
  assert.equal(participantCount(byId['etiquette-sec']), 22);
  assert.equal(participantCount(byId['etiquette-mid']), 28);
  assert.equal(participantCount(byId['etiquette-primary']), 26);
  assert.deepEqual(byId['etiquette-primary'].groups.map((g) => g.students.length),
    [13, 13]);
  assert.match(byId['etiquette-primary'].period, /الثالثة/);
  assert.match(byId['etiquette-primary'].time, /6:10/);
  assert.deepEqual(byId.merchant.groups.map((g) => g.students.length),
    [9, 6, 3]);
  assert.equal(participantCount(byId['games-mid']), 68);
  assert.equal(participantCount(byId['games-sec']), 24);
  // current (retimed) schedule, not the files' old times
  assert.match(byId.chef.time, /5:30/);
  assert.match(byId['etiquette-sec'].period, /الأولى/);
  assert.match(byId['etiquette-mid'].period, /الثانية/);
  const grids = participantsGrids();
  assert.equal(grids.length, 8);
  assert.ok(grids.every((g) => g.widths.length === 3 && g.rows.length > 5));
});

import {participantsFor} from '../src/timetable/campParticipants.js';
import {filteredGeneralGrid, filteredTasksGrid, visibleStages, helpersForPerson}
  from '../src/timetable/camp.js';
test('camp section is personal by default (الخاص بي), الكل for managers only', async () => {
  // Participants tied to their supervisor only.
  assert.deepEqual(participantsFor('EMP-20').list.map((a) => a.id),
    ['etiquette-sec', 'etiquette-mid', 'etiquette-primary']);
  assert.equal(participantsFor('EMP-20').fallback, false);
  assert.deepEqual(participantsFor('EMP-06').list.map((a) => a.id),
    ['games-mid', 'games-sec']);
  // No participants activity -> whole list with fallback flag (notice in UI).
  assert.equal(participantsFor('EMP-01').fallback, true);
  assert.equal(participantsFor('EMP-01').list.length, 8);
  // Department head with an activity would open on his own; heads/managers
  // without one fall back to all. (EMP-17/31/30/37/38/00 supervise none.)
  for (const id of ['EMP-17', 'EMP-31', 'EMP-30', 'EMP-37', 'EMP-38', 'EMP-00'])
    assert.equal(participantsFor(id).fallback, true, id);
  // General grid filtered to his stage/rows, header kept.
  const ahmed = campForEmployee('EMP-20');
  const gen = filteredGeneralGrid(ahmed);
  assert.equal(gen.fallback, false);
  assert.ok(gen.grid.rows.length < CAMP.general.rows.length);
  assert.deepEqual(gen.grid.rows.slice(0, 5).map((r) => r._ri), [0, 1, 2, 3, 4]);
  assert.ok(gen.rows.has(28)); // إتيكيت المجالس activity row
  const mubarakGen = filteredGeneralGrid(campForEmployee('EMP-01'));
  assert.ok(mubarakGen.rows.has(5)); // أول ابتدائي row
  assert.ok(!mubarakGen.rows.has(14)); // secondary row hidden
  // Manager with nothing personal in the general sheet sees it whole.
  const razzaq = campPersonFor('EMP-37', 'عبدالرزاق محمد العنزي');
  assert.equal(filteredGeneralGrid(razzaq).fallback, true);
  assert.equal(filteredGeneralGrid(razzaq).grid.rows.length, 48);
  // Tasks: only his own line (+ group header + table header).
  const tasks = filteredTasksGrid(ahmed);
  assert.equal(tasks.fallback, false);
  assert.ok(tasks.grid.rows.length <= 6);
  assert.match(JSON.stringify(tasks.grid), /أحمد مقبل/);
  assert.doesNotMatch(JSON.stringify(tasks.grid), /مبارك سليمان/);
  assert.equal(filteredTasksGrid(razzaq).fallback, true);
  // Stage tabs: only his stage; no stage -> all.
  assert.deepEqual(visibleStages(campForEmployee('EMP-01')).map((x) => x.id),
    ['primary']);
  assert.deepEqual(visibleStages(campForEmployee('EMP-17')).map((x) => x.id),
    ['middle']);
  assert.equal(visibleStages(campForEmployee('EMP-15')).length, 3);
  // Helpers: only his own.
  assert.equal(helpersForPerson(ahmed).length, 1);
  // Scoped search does not leak other supervisors' participants/helpers.
  const scoped = {participants: participantsFor('EMP-20').list,
    helpers: helpersForPerson(ahmed), generalRows: gen.rows, staffEmp: 'EMP-20'};
  assert.ok(searchCamp('عايد جمال', [], CAMP.general, scoped)
    .some((r) => r.kind === 'مشارك'));
  assert.equal(searchCamp('فراج سالم', [], CAMP.general, scoped)
    .filter((r) => r.kind === 'مشارك' || r.kind === 'طالب مساعد').length, 0);
  // UI: الخاص بي default, الكل button manager-only.
  const fs = await import('node:fs');
  const js = fs.readFileSync(new URL('../src/timetable/camp.js', import.meta.url), 'utf8');
  assert.match(js, /btn\('👤 الخاص بي'/);
  assert.match(js, /manager && btn\('🌐 الكل'/);
  assert.match(js, /لا فعالية مشاركين مرتبطة بك، يعرض الكل/);
});

import {placesGrid, placesForPerson} from '../src/timetable/camp.js';
test('camp places layer: Faisal 2026-12-24 places/distributions', () => {
  const rowAt = (id, from) => personalRows(campForEmployee(id))
    .find((r) => r[0].trim() === from);
  // الفترة الأولى (عليا) places, incl. inserted rows for نظام staff.
  assert.equal(rowAt('EMP-35', '4:15')[3], 'الملعب');
  assert.match(rowAt('EMP-35', '4:15')[2], /مشرف النظام/);
  assert.equal(rowAt('EMP-15', '4:15')[3],
    'واحة الألعاب (الطين والألعاب الصغيرة)');
  assert.match(rowAt('EMP-15', '4:15')[4], /مساعدك علي لافي/);
  assert.equal(rowAt('EMP-04', '4:15')[3], 'الملعب');
  assert.equal(rowAt('EMP-07', '4:15')[3], 'الملعب');
  assert.equal(rowAt('EMP-14', '4:15')[3], 'الطائرة');
  assert.equal(rowAt('EMP-02', '4:15')[3], 'السكوترات');
  assert.match(rowAt('EMP-02', '4:15')[4], /مساعدك سند عبدالله/);
  assert.equal(rowAt('EMP-12', '4:15')[3], 'النطيطات');
  assert.match(rowAt('EMP-12', '4:15')[4], /مساعدك نواف عبدالعزيز/);
  assert.equal(rowAt('EMP-10', '4:15')[3], 'بوابة التاجر الصغير');
  assert.match(rowAt('EMP-10', '4:15')[4], /خالد لافي الشمري/);
  // المتوسط – فعاليات العريض.
  assert.equal(rowAt('EMP-09', '4:15')[3], 'يمين المسرح');
  assert.equal(rowAt('EMP-18', '4:15')[3], 'يسار المسرح');
  assert.equal(rowAt('EMP-13', '4:15')[3], 'مقابل المسرح');
  assert.match(rowAt('EMP-24', '4:15')[4], /مع العريض في المسرح/);
  // التحضير بعد صلاة العصر by stage + distribution note.
  assert.equal(rowAt('EMP-13', '3:35')[3], 'المصلى');
  assert.equal(rowAt('EMP-01', '3:35 م')[3], 'الخيمة الكبيرة');
  assert.equal(rowAt('EMP-02', '3:35')[3], 'الخيمة الكبيرة');
  assert.equal(rowAt('EMP-11', '3:35')[3], 'الساحة أمام خيمة الضيافة');
  for (const id of ['EMP-13', 'EMP-02', 'EMP-11', 'EMP-10'])
    assert.match(rowAt(id, '3:35')[4],
      /بعد التحضير والوجبة يتم توزيع الطلاب المشاركين/, id);
  // الفترة الثانية – توزيع المساعدين (original helper links untouched).
  assert.match(rowAt('EMP-02', '5:30')[4], /مساعدك سند عبدالله – صف ثالث متوسط/);
  assert.match(rowAt('EMP-07', '5:30')[4], /مساعدك علي لافي – صف سادس/);
  assert.match(rowAt('EMP-04', '5:30')[4], /مساعدك نواف عبدالعزيز – صف رابع/);
  // Grouped places grid: all for managers, filtered in الخاص بي.
  const all = JSON.stringify(placesGrid());
  for (const text of ['السكوترات', 'النطيطات', 'بوابة التاجر الصغير',
    'يمين المسرح', 'مقابل المسرح', 'الخيمة الكبيرة',
    'الساحة أمام خيمة الضيافة', 'صف ثالث متوسط'])
    assert.ok(all.includes(text), text);
  const ahmedPlaces = JSON.stringify(
    placesGrid(campForEmployee('EMP-35')));
  assert.ok(ahmedPlaces.includes('أحمد غانم'));
  assert.ok(!ahmedPlaces.includes('السكوترات'));
  assert.ok(JSON.stringify(placesGrid(campForEmployee('EMP-13'), 'middle'))
    .includes('مقابل المسرح'));
  // Scoped search does not leak other people's places.
  assert.equal(searchCamp('السكوترات', [], CAMP.general,
    {places: placesForPerson(campForEmployee('EMP-35'))})
    .filter((r) => r.kind === 'مكان').length, 0);
  assert.ok(searchCamp('السكوترات')
    .some((r) => r.kind === 'مكان'));
});
