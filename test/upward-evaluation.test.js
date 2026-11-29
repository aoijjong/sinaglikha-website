/* "Direct Report's Evaluation": employees evaluate the Senior Manager of THEIR OWN department, anonymously. The database is stubbed with fetch. */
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

/* opts: dept (the employee's department), formDept (the form's department), submissions (already sent), tableMissing, evaluationFails */
function fakeDb(opts = {}) {
  const o = Object.assign({ dept: 'legal', formDept: 'legal', submissions: [], tableMissing: false, evaluationFails: false }, opts);
  const writes = [];
  const subs = o.submissions.slice();
  global.fetch = async (url, opt = {}) => {
    const u = String(url), method = opt.method || 'GET', dec = decodeURIComponent(u);
    const reply = (status, data) => ({ ok: status < 400, status, json: async () => data });
    const body = opt.body ? JSON.parse(opt.body) : null;
    if (method !== 'GET') writes.push({ method, table: u.split('/rest/v1/')[1].split('?')[0], body, url: u });
    if (u.includes('/employee_secrets')) return reply(200, [{ session_version: 1 }]);
    if (u.includes('select=department') && u.includes('/employees?')) return reply(200, [{ department: o.dept }]);
    if (u.includes('/employees?id=eq.')) return reply(200, [{ id: ME, employee_no: 'HRS-0001', full_name: 'Maria', position: 'X', active: true, pin_set: true }]);
    if (u.includes('/profiles?')) {
      const rows = [{ id: SM_LEGAL, full_name: 'Lea Legal', email: 'l@x', department: 'legal' }, { id: SM_STAFF, full_name: 'Sam Staffing', email: 's@x', department: 'staffing' }];
      const m = dec.match(/department=eq\.(\w+)/);
      return reply(200, rows.filter((r) => !m || r.department === m[1]));
    }
    if (u.includes('/scorecards?')) {
      const f = { id: FORM, title: 'Direct Report\'s Evaluation', category: 'upward', period: '2026', scale_max: 5, description: '', labels: [], criteria: [{ id: 'q1', type: 'rating', title: 'Support', weight: 1, required: true }], opens_on: null, closes_on: null, department: o.formDept };
      return reply(200, /category=eq\.upward|category=in/.test(dec) ? [f] : []);
    }
    if (u.includes('/evaluation_submissions')) {
      if (o.tableMissing) return reply(404, { code: '42P01' });
      if (method === 'POST') {
        const dup = subs.some((x) => x.subject_profile_id === body.subject_profile_id && x.employee_id === body.employee_id);
        if (dup) return reply(409, { code: '23505' });
        subs.push(body); return reply(201, []);
      }
      if (method === 'DELETE') { subs.length = 0; return reply(204, []); }
      return reply(200, subs);
    }
    if (u.includes('/evaluations')) {
      if (method === 'POST') return o.evaluationFails ? reply(400, { message: 'boom' }) : reply(201, [Object.assign({ id: 'ev1' }, body)]);
      return reply(200, []);
    }
    if (u.includes('/audit_log')) return reply(200, []);
    return reply(200, []);
  };
  return { writes, subs };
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

test('sending saves the answers with NO employee and NO evaluator, and notes only that this employee has sent theirs', async () => {
  const { writes, subs } = fakeDb();
  const r = await send();
  assert.equal(r.status, 200);
  const ev = writes.find((x) => x.table === 'evaluations' && x.method === 'POST').body;
  assert.equal(ev.subject_profile_id, SM_LEGAL);
  assert.ok(!('employee_id' in ev) && !('evaluator_employee_id' in ev) && !('evaluator_name' in ev) && !('evaluator_id' in ev), 'nobody is attached to the answers');
  assert.ok(!JSON.stringify(ev).includes(ME), 'the employee id appears nowhere in the evaluation');
  assert.equal(ev.status, 'final');
  assert.equal(subs.length, 1);
  assert.equal(subs[0].employee_id, ME);
  assert.ok(!writes.some((x) => x.table === 'audit_log'), 'no audit entry ties the employee to these answers');
});

test('an employee can send it once per Senior Manager: a second try is refused and saves nothing', async () => {
  const { writes } = fakeDb();
  assert.equal((await send()).status, 200);
  const again = await send();
  assert.equal(again.status, 409);
  assert.equal(writes.filter((x) => x.table === 'evaluations').length, 1, 'only one set of answers exists');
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
  const { writes, subs } = fakeDb();
  assert.equal((await send({ answers: [{ id: 'q1', rating: 9 }] })).status, 400);
  assert.equal(subs.length, 0);
  assert.ok(!writes.some((x) => x.table === 'evaluations'));
});

test('if saving the answers fails, the place is given back so they can try again', async () => {
  const { subs, writes } = fakeDb({ evaluationFails: true });
  const r = await send();
  assert.equal(r.status, 400);
  assert.equal(subs.length, 0, 'not marked as sent');
  assert.ok(writes.some((x) => x.method === 'DELETE' && x.table === 'evaluation_submissions'));
});

test('before the SQL is run it says it is not switched on, and saves nothing', async () => {
  const { writes } = fakeDb({ tableMissing: true });
  const r = await send();
  assert.equal(r.status, 503);
  assert.ok(!writes.some((x) => x.table === 'evaluations'));
});
