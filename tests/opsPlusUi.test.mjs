import test from 'node:test';
import assert from 'node:assert/strict';
import {createOpsPlus, opsPlusAccess, parseDirectoryRows, riyadhToday} from '../src/timetable/OpsPlus.js';
import {createGateway} from '../src/timetable/gateway.js';

test('ops-plus access mirrors the Worker permission gates', () => {
  const operator = opsPlusAccess({id: 'EMP-31'});
  assert.equal(operator.canOpen, true);
  assert.deepEqual(operator.tabs,
    {cover: true, overview: true, passwords: false, directory: false, whatsapp: false, reports: true});

  const admin = opsPlusAccess({id: 'EMP-01', role: 'full_admin'});
  assert.deepEqual(admin.tabs,
    {cover: true, overview: true, passwords: true, directory: true, whatsapp: true, reports: true});

  const manager = opsPlusAccess({id: 'EMP-02', permissions: {manage_permissions: true}});
  assert.deepEqual(manager.tabs,
    {cover: false, overview: true, passwords: true, directory: true, whatsapp: true, reports: true});

  const approver = opsPlusAccess({id: 'EMP-03', permissions: {approve_exception: true}});
  assert.deepEqual(approver.tabs,
    {cover: true, overview: false, passwords: false, directory: false, whatsapp: false, reports: true});

  assert.equal(opsPlusAccess({id: 'EMP-04', permissions: {}}).canOpen, false);
  assert.equal(opsPlusAccess(null).canOpen, false);
});

test('directory parsing handles headers, delimiters, duplicates and junk', () => {
  const {rows, invalid} = parseDirectoryRows([
    'المعرف,الاسم',
    '1001,طالب أول',
    '1002\tطالب ثانٍ',
    '1001,طالب أول محدّث',
    'سطر بلا فاصل',
    ',اسم بلا معرف',
    '',
    '1003,"طالب, بفاصلة"',
  ].join('\n'));
  assert.deepEqual(rows, [
    {id: '1001', name: 'طالب أول محدّث'},
    {id: '1002', name: 'طالب ثانٍ'},
    {id: '1003', name: 'طالب, بفاصلة'},
  ]);
  assert.equal(invalid, 2);
  assert.deepEqual(parseDirectoryRows(''), {rows: [], invalid: 0});
});

test('riyadh today uses the Asia/Riyadh calendar day', () => {
  // 2026-12-21T22:30Z is already 2026-12-22 in Riyadh (UTC+3).
  assert.equal(riyadhToday(new Date('2026-12-21T22:30:00Z')), '2026-12-22');
  assert.equal(riyadhToday(new Date('2026-12-21T10:00:00Z')), '2026-12-21');
});

// Minimal React stand-in: enough to render the closed dialog once.
function fakeReact() {
  return {
    Fragment: Symbol('fragment'),
    createElement: (type, props, ...children) => ({type, props, children}),
    useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
    useRef: (init) => ({current: init}),
    useEffect: () => {},
  };
}
function texts(node, out = []) {
  if (typeof node === 'string') out.push(node);
  else if (Array.isArray(node)) node.forEach((child) => texts(child, out));
  else if (node && typeof node === 'object') texts(node.children, out);
  return out;
}
function render(actor) {
  const state = {
    employees: [actor, {id: 'EMP-10', name: 'معلم', accountStatus: 'نشط'}],
    weeklyCommitments: [], commitmentOverrides: {}, departments: [], fieldVisits: [],
  };
  const Button = createOpsPlus(fakeReact(),
    () => ({state, currentUser: {employeeId: actor.id}}),
    {request: async () => ({ok: true}), credentials: async () => ({ok: true})});
  return Button();
}

test('daily-operations button renders only for entitled staff', () => {
  const operator = render({id: 'EMP-31', name: 'مشغّل', accountStatus: 'نشط'});
  assert.ok(texts(operator).includes('التشغيل اليومي'));
  assert.ok(texts(operator).includes('تغطية الغياب'));
  assert.ok(!texts(operator).includes('كلمات المرور'));

  const manager = render({id: 'EMP-02', name: 'مدير صلاحيات', accountStatus: 'نشط',
    permissions: {manage_permissions: true}});
  assert.ok(texts(manager).includes('كلمات المرور'));
  assert.ok(texts(manager).includes('دليل الطلاب'));

  assert.equal(render({id: 'EMP-10', name: 'معلم', accountStatus: 'نشط'}), null);
});

test('gateway fails closed when the Worker is not authVersion 2', async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    return {ok: true, status: 200,
      json: async () => ({ok: true, backend: 'cloudflare-d1', counts: {employees: 38}})};
  };
  try {
    const gateway = createGateway('https://example.invalid');
    const result = await gateway.login('someone', 'whatever', []);
    assert.equal(result.ok, false);
    assert.match(result.error, /الدخول الآمنة/);
    assert.deepEqual(calls, ['https://example.invalid/api/health']);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

function fakeStorage() {
  const map = new Map();
  return {getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, v),
    removeItem: (k) => map.delete(k), map};
}
const EMP = {id: 'EMP-10', name: 'معلم', accountStatus: 'نشط'};
function gatewayFetch(calls, {mustChange = false} = {}) {
  return async (url, opts = {}) => {
    const path = String(url);
    calls.push(path);
    const reply = (status, body) => ({ok: status < 300, status, json: async () => body});
    if (path.endsWith('/api/health')) return reply(200, {ok: true, backend: 'cloudflare-d1', authVersion: 2});
    if (path.endsWith('/api/login')) return reply(200,
      {ok: true, token: 'A'.repeat(43), employeeId: EMP.id, expiresAt: Date.now() + 3600000, mustChange: false});
    if (path.includes('/api/bootstrap')) {
      if (!/Bearer A{43}/.test(opts.headers?.Authorization || '')) return reply(401, {ok: false});
      if (mustChange) return reply(403, {ok: false, mustChange: true});
      return reply(200, {ok: true, sessionExpiresAt: Date.now()+7200000, state: {employees: [EMP]}});
    }
    if (path.endsWith('/api/logout')) return reply(200, {ok: true});
    if (path.endsWith('/api/session/activity')) return reply(200, {ok: true, sessionExpiresAt: Date.now()+7200000});
    if (path.endsWith('/api/credentials')) return reply(200, {ok: true, username: 'emp10'});
    return reply(404, {ok: false});
  };
}

test('session persists across refresh/close in local storage and clears on logout', async () => {
  const originalFetch = globalThis.fetch;
  const storage = fakeStorage();
  const calls = [];
  globalThis.fetch = gatewayFetch(calls);
  try {
    const first = createGateway('https://example.invalid', storage);
    assert.equal((await first.login('emp10', 'whatever-pass', [EMP])).ok, true);
    assert.equal(storage.map.size, 1);
    assert.ok(![...storage.map.values()].join('').includes('whatever-pass'));
    const saved=JSON.parse([...storage.map.values()][0]);
    assert.ok(Math.abs(Date.now()-saved.lastActivityAt)<5000);
    // Simulated refresh: a fresh gateway restores without a password.
    const second = createGateway('https://example.invalid', storage);
    const restored = await second.restore([EMP]);
    assert.equal(restored.ok, true);
    assert.equal(restored.employee.id, EMP.id);
    second.logout();
    assert.equal(storage.map.size, 0);
    const third = createGateway('https://example.invalid', storage);
    assert.equal((await third.restore([EMP])).ok, false);
  } finally { globalThis.fetch = originalFetch; }
});

test('restore fails closed and clears storage for must-change or expired sessions', async () => {
  const originalFetch = globalThis.fetch;
  try {
    const storage = fakeStorage();
    storage.setItem('manafeth_ops_session_v1', JSON.stringify(
      {token: 'A'.repeat(43), employeeId: EMP.id, expiresAt: Date.now() + 3600000}));
    globalThis.fetch = gatewayFetch([], {mustChange: true});
    const gated = createGateway('https://example.invalid', storage);
    assert.equal((await gated.restore([EMP])).ok, false);
    assert.equal(storage.map.size, 0);
    storage.setItem('manafeth_ops_session_v1', JSON.stringify(
      {token: 'A'.repeat(43), employeeId: EMP.id, expiresAt: Date.now() - 1000}));
    const expired = createGateway('https://example.invalid', storage);
    assert.equal((await expired.restore([EMP])).ok, false);
    assert.equal(storage.map.size, 0);
  } finally { globalThis.fetch = originalFetch; }
});

test('restore after 2h idle fails closed; legacy sessionStorage migrates', async () => {
  const originalFetch = globalThis.fetch;
  try {
    const storage = fakeStorage(), legacy = fakeStorage();
    globalThis.fetch = gatewayFetch([]);
    storage.setItem('manafeth_ops_session_v1', JSON.stringify(
      {token: 'A'.repeat(43), employeeId: EMP.id,
       expiresAt: Date.now()+3600000, lastActivityAt: Date.now()-2*3600000-1000}));
    assert.equal((await createGateway('https://example.invalid', storage, legacy)
      .restore([EMP])).ok, false);
    assert.equal(storage.map.size, 0);
    // Pre-update entry in sessionStorage (no lastActivityAt) migrates.
    legacy.setItem('manafeth_ops_session_v1', JSON.stringify(
      {token: 'A'.repeat(43), employeeId: EMP.id, expiresAt: Date.now()+3600000}));
    const restored = await createGateway('https://example.invalid', storage, legacy)
      .restore([EMP]);
    assert.equal(restored.ok, true);
    assert.equal(storage.map.size, 1);
    assert.ok(JSON.parse([...storage.map.values()][0]).lastActivityAt > 0);
  } finally { globalThis.fetch = originalFetch; }
});

test('employee-page password button shows for managers and own row only', async () => {
  const {createEmployeePasswordButton} = await import('../src/timetable/OpsPlus.js');
  const manager = {id: 'EMP-02', name: 'مدير', accountStatus: 'نشط',
    permissions: {manage_permissions: true}};
  const renderFor = (actor, employee) => {
    const Button = createEmployeePasswordButton(fakeReact(),
      () => ({state: {employees: [manager, EMP]}, currentUser: {employeeId: actor.id}}),
      {request: async () => ({ok: true}), credentials: async () => ({ok: true})});
    return Button({employee});
  };
  assert.ok(texts(renderFor(manager, EMP)).includes('كلمة السر'));
  assert.ok(texts(renderFor(EMP, EMP)).includes('تغيير كلمة السر'));
  assert.equal(renderFor(EMP, manager), null);
});

test('home password button: self change for all, reset picker for managers only', async () => {
  const {createHomePasswordButton, createForgotPasswordButton} =
    await import('../src/timetable/OpsPlus.js');
  const manager = {id: 'EMP-02', name: 'مدير', accountStatus: 'نشط',
    permissions: {manage_permissions: true}};
  const renderHome = (actor) => {
    const Button = createHomePasswordButton(fakeReact(),
      () => ({state: {employees: [manager, EMP]}, currentUser: {employeeId: actor.id}}),
      {request: async () => ({ok: true}), credentials: async () => ({ok: true})});
    return Button();
  };
  const staffTexts = texts(renderHome(EMP));
  assert.ok(staffTexts.some((t) => t.includes('تغيير كلمة السر')));
  assert.ok(staffTexts.includes('شروط كلمة المرور الجديدة'));
  assert.ok(!staffTexts.some((t) => t.includes('إعادة تعيين كلمة سر موظف')));
  const managerTexts = texts(renderHome(manager));
  assert.ok(managerTexts.some((t) => t.includes('إعادة تعيين كلمة سر موظف')));
  // Pre-login forgot button renders without any session.
  const Forgot = createForgotPasswordButton(fakeReact(), {forgot: async () => ({ok: true})});
  const forgotTexts = texts(Forgot());
  assert.ok(forgotTexts.includes('نسيت كلمة السر؟'));
  assert.ok(forgotTexts.includes('إرسال طلب إعادة التعيين'));
});
