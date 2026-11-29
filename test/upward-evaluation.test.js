/* "Direct Report's Evaluation": employees evaluate the Senior Manager of THEIR OWN department; the employee's name is recorded. The database is stubbed with fetch. */
process.env.EMPLOYEE_SESSION_SECRET = 'y'.repeat(48);
process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_secret_test';

const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../api/_employee.js');
const evaluate = require('../api/employee-evaluate.js');

const ME = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const FORM = 'f2f2f2f2-f2f2-4f2f-8f2f-f2f2f2f2f2f2';
const SM_LEGAL = 'c3c3c3c3-c3c3-4c3c-8c3c-c3c3c3c3c3c3', SM_STAFF = 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1';
const COOKIE = 'sng_emp=' + E.makeToken({ id: ME, employee_no: 'HRS-0001' }, 1);
const ANSWERS = [{ id: 'q1', rating: 4 }];
const JPG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/yQALCAABAAEBAREA/8wABgAQEAX/2gAIAQEAAD8A0s8g/9k=';

/* opts: dept (the employee's department), formDept (the form's department), existing (evaluations already sent), columnMissing (sm_evaluations.sql not run yet), evaluationFails */
function fakeDb(opts = {}) {
  const o = Object.assign({ dept: 'legal', formDept: 'legal', existing: [], columnMissing: false, evaluationFails: false }, opts);
  const writes = [];
  const evals = o.existing.slice();
  global.fetch = async (url, opt = {}) => {
    const u = String(url), method = opt.method || 'GET', dec = decodeURIComponent(u);
    const reply = (status, data) => ({ ok: status < 400, status, json: async () => data });
    const body = opt.body ? JSON.parse(opt.body) : null;
    if (method !== 'GET') writes.push({ method, table: u.split('/rest/v1/')[1].split('?')[0], body, url: u });
    if (u.includes('/employee_secrets')) return reply(200, [{ session_version: 1 }]);
    if (u.includes('select=department') && u.includes('/employees?')) return reply(200, [{ department: o.dept }]);
    if (u.includes('/employees?id=eq.')) return reply(200, [{ id: ME, employee_no: 'HRS-0001', full_name: 'Maria', position: 'X', active: true, pin_set: true }]);
    if (u.includes('/profiles?')) {
      const rows = [{ id: SM_LEGAL, full_name: 'Lea Legal', email: 'l@x', department: 'legal', avatar: JPG }, { id: SM_STAFF, full_name: 'Sam Staffing', email: 's@x', department: 'staffing', avatar: 'javascript:alert(1)' }];
      const m = dec.match(/department=eq\.(\w+)/);
      return reply(200, rows.filter((r) => !m || r.department === m[1]));
    }
    if (u.includes('/scorecards?')) {
      const f = { id: FORM, title: 'Direct Report\'s Evaluation', category: 'upward', period: '2026', scale_max: 5, description: '', labels: [], criteria: [{ id: 'q1', type: 'rating', title: 'Support', weight: 1, required: true }], opens_on: null, closes_on: null, department: o.formDept };
      return reply(200, /category=eq\.upward|category=in/.test(dec) ? [f] : []);
    }
    if (u.includes('/evaluations')) {
      if (method === 'POST') {
        if (o.columnMissing) return reply(400, { message: "Could not find the 'subject_profile_id' column of 'evaluations' in the schema cache" });
        if (o.evaluationFails) return reply(400, { message: 'boom' });
        evals.push(body);
        return reply(201, [Object.assign({ id: 'ev1' }, body)]);
      }
      const eq = (k) => (dec.match(new RegExp(k + '=eq\\.([\\w-]+)')) || [])[1];
      return reply(200, evals.filter((x) => (!eq('subject_profile_id') || x.subject_profile_id === eq('subject_profile_id')) && (!eq('evaluator_employee_id') || x.evaluator_employee_id === eq('evaluator_employee_id'))));
    }
    if (u.includes('/audit_log')) return reply(200, []);
    return reply(200, []);
  };
  return { writes, evals };
}
function call(method, body) {
  return new Promise((resolve) => {
    const res = { headers: {}, setHeader() {}, status(c) { this.code = c; return this; }, json(d) { resolve({ status: this.code, data: d }); } };
    evaluate({ method, query: {}, headers: { cookie: COOKIE, host: 'x.test', 'content-type': 'application/json' }, body }, res);
  });
}
const send = (over) => call('POST', Object.assign({ action: 'upward', form_id: FORM, sm_id: SM_LEGAL, answers: ANSWERS, overall: 'Great support.' }, over));

test('the employee is offered the form with only the Senior Manager(s) of their own department counted', async () => {
  fakeDb();
  const r = await call('GET');
  assert.equal(r.status, 200);
  assert.equal(r.data.upward.length, 1);
  assert.equal(r.data.upward[0].total, 1, 'one Senior Manager in Legal');
  assert.equal(r.data.upward[0].done, 0);
  const l = await call('POST', { action: 'upward_list', form_id: FORM });
  assert.deepEqual(l.data.managers.map((m) => m.name), ['Lea Legal'], 'Sam in Staffing is not listed');
});

test('a form for another department is not offered', async () => {
  fakeDb({ formDept: 'rewards' });
  assert.equal((await call('GET')).data.upward.length, 0);
  assert.equal((await call('POST', { action: 'upward_list', form_id: FORM })).status, 404);
});

test('sending records the employee\'s name with the evaluation (as the evaluator), about the Senior Manager\'s account, and logs it', async () => {
  const { writes, evals } = fakeDb();
  const r = await send();
  assert.equal(r.status, 200);
  const ev = writes.find((x) => x.table === 'evaluations' && x.method === 'POST').body;
  assert.equal(ev.subject_profile_id, SM_LEGAL);
  assert.equal(ev.evaluator_employee_id, ME, 'the employee who wrote it is recorded');
  assert.ok(!('employee_id' in ev), 'it is about a Senior Manager account, not an employee');
  assert.equal(ev.status, 'final');
  assert.equal(evals.length, 1);
  const audit = writes.find((x) => x.table === 'audit_log');
  assert.ok(audit, 'it is written to the activity log, like a peer evaluation');
});

test('an employee can evaluate a Senior Manager once: a second try is refused and saves nothing', async () => {
  const { writes } = fakeDb();
  assert.equal((await send()).status, 200);
  const again = await send();
  assert.equal(again.status, 409);
  assert.equal(writes.filter((x) => x.table === 'evaluations' && x.method === 'POST').length, 1, 'only one evaluation exists');
});

test('only the Senior Manager of the employee\'s own department can be evaluated', async () => {
  const { writes } = fakeDb();
  assert.equal((await send({ sm_id: SM_STAFF })).status, 403);
  assert.equal((await send({ sm_id: 'nope' })).status, 400);
  assert.equal((await send({ sm_id: ME })).status, 403, 'not just any id');
  assert.ok(!writes.some((x) => x.table === 'evaluations'));
});

test('an employee with no department cannot evaluate anyone yet', async () => {
  const { writes } = fakeDb({ dept: null });
  assert.equal((await send()).status, 404, 'the form is not even open to them');
  assert.ok(!writes.some((x) => x.table === 'evaluations'));
});

test('answers that are out of range are refused, and nothing is saved', async () => {
  const { writes } = fakeDb();
  assert.equal((await send({ answers: [{ id: 'q1', rating: 9 }] })).status, 400);
  assert.ok(!writes.some((x) => x.table === 'evaluations' && x.method === 'POST'));
});

test('the offered form counts how many Senior Managers this employee has already done', async () => {
  fakeDb({ existing: [{ scorecard_id: FORM, subject_profile_id: SM_LEGAL, evaluator_employee_id: ME }] });
  const r = await call('GET');
  assert.equal(r.data.upward[0].done, 1);
  const l = await call('POST', { action: 'upward_list', form_id: FORM });
  assert.equal(l.data.managers[0].done, true);
});

test('before the SQL is run it says it is not switched on, and saves nothing', async () => {
  const { evals } = fakeDb({ columnMissing: true });
  const r = await send();
  assert.equal(r.status, 503);
  assert.equal(evals.length, 0);
});

test('if saving fails for another reason, it says so and can be tried again', async () => {
  const { evals } = fakeDb({ evaluationFails: true });
  const r = await send();
  assert.equal(r.status, 400);
  assert.equal(evals.length, 0);
});

test("the Senior Manager is listed with their profile photo, sent once; an unsafe picture value is never sent", async () => {
  fakeDb();
  const l = await call('POST', { action: 'upward_list', form_id: FORM });
  assert.equal(l.status, 200);
  assert.equal(l.data.photos.length, 1);
  assert.equal(l.data.photos[0], JPG);
  assert.equal(l.data.managers[0].pic, 0, 'Lea Legal points at her photo');
  assert.ok(!JSON.stringify(l.data).includes('javascript:'), 'nothing unsafe leaves the server');
});

test('a Senior Manager with no photo has no picture entry', async () => {
  fakeDb();
  const real = global.fetch;
  global.fetch = async (url, opt) => {
    const r = await real(url, opt);
    if (String(url).includes('/profiles?') && String(url).includes('select=id,avatar')) return { ok: true, status: 200, json: async () => [{ id: SM_LEGAL, avatar: null }] };
    return r;
  };
  const l = await call('POST', { action: 'upward_list', form_id: FORM });
  assert.deepEqual(l.data.photos, []);
  assert.equal(l.data.managers[0].pic, undefined);
});
