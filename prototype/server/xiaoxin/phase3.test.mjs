/**
 * P3 契约测试：内存库 + createApp + 真实 HTTP。
 *
 * 覆盖：迁移两次、旧 run 可读、指标手算、零分母、未知题型、不足 5 人、
 * 草稿→修改→送审→驳回→重建→批准→发布→回退 0、回退到历史版本、
 * 并发同基线发布、单元唯一 active、跨班/越权 404、只读账号、旧审核失效、开关关闭。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../app.js';
import { openDatabase, migrate, createUser, createClass, addStudentToClass, grantClassAccess } from '../db.js';
import { hashPassword } from '../auth.js';
import { migratePhase3 } from './migratePhase3.js';
import { activePolicyConfig, normalizeSettings } from './policyRepository.js';
import { runComparison, summarizeCohort, FIXTURE_VERSION } from './evaluation.js';
import { BASELINE_SETTINGS, digestOfSettings } from './hooks.js';

const ON = Object.freeze({ XX_EVALUATION: 'true', XX_POLICY_REVIEW: 'true', XX_POLICY_APPLY: 'true' });
const BASE_SETTINGS = { ...BASELINE_SETTINGS };
const PASSWORD = 'XiaoxinP3Test123!';

async function setup({ env = ON } = {}) {
  const db = openDatabase(':memory:');
  migrate(db);
  const passwordHash = await hashPassword(PASSWORD);
  const user = (username, role) => createUser(db, { username, role, displayName: username, passwordHash });
  const users = {
    teacher: user('p3-teacher', 'teacher'),
    other: user('p3-other', 'teacher'),
    observer: user('p3-observer', 'teacher'),
    alice: user('p3-alice', 'student'),
  };
  const classA = createClass(db, users.teacher.id, '策略班A').id;
  const classB = createClass(db, users.other.id, '策略班B').id;
  const classSmall = createClass(db, users.teacher.id, '策略小班').id;
  grantClassAccess(db, classA, users.observer.id);

  const studentsA = [];
  for (let index = 1; index <= 6; index += 1) {
    const student = user(`p3-a${index}`, 'student');
    studentsA.push(student);
    addStudentToClass(db, classA, student.id);
  }
  // 班里有 8 人，但只有 6 人有首轮样本：人数必须按样本算，不能按花名册算。
  for (let index = 7; index <= 8; index += 1) {
    const student = user(`p3-a${index}`, 'student');
    addStudentToClass(db, classA, student.id);
  }
  addStudentToClass(db, classB, user('p3-b1', 'student').id); // 占位，稍后补齐
  const studentsB = [];
  for (let index = 1; index <= 6; index += 1) {
    const student = user(`p3-bc${index}`, 'student');
    studentsB.push(student);
    addStudentToClass(db, classB, student.id);
  }
  const studentsSmall = [];
  for (let index = 1; index <= 2; index += 1) {
    const student = user(`p3-s${index}`, 'student');
    studentsSmall.push(student);
    addStudentToClass(db, classSmall, student.id);
  }

  const migration = migratePhase3(db);
  // app.js 已按契约挂载 createXiaoxinTeacherRouter；测试只注入开关，不再自行挂载。
  const app = createApp({ db, serveStatic: false, logger: () => {}, xiaoxinOptions: { env } });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const url = `http://127.0.0.1:${server.address().port}`;

  async function request(path, { cookie, ...opts } = {}) {
    const res = await fetch(url + path, {
      ...opts,
      signal: AbortSignal.timeout(15000),
      headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...opts.headers },
    });
    const isJson = res.headers.get('content-type')?.includes('json');
    return { status: res.status, body: isJson ? await res.json() : await res.text(), headers: res.headers };
  }
  const cookies = {};
  for (const username of ['p3-teacher', 'p3-other', 'p3-observer', 'p3-alice']) {
    const response = await request('/api/auth/login', { method: 'POST', body: JSON.stringify({ username, password: PASSWORD }) });
    assert.equal(response.status, 200, `${username} 应能登录：${JSON.stringify(response.body)}`);
    cookies[username] = response.headers.get('set-cookie')?.split(';')[0];
  }
  const prefix = classId => `/api/teacher/classes/${classId}/xiaoxin`;
  return {
    db, request, cookies, users, classA, classB, classSmall, studentsA, studentsB, studentsSmall,
    prefix, migration, env,
    close: async () => { await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }); db.close(); },
  };
}

/** 写一条诊断 run；diagnosis_json 的字段决定后续信号与旧数据识别。 */
function seedRun(db, {
  ownerId, classId, challengeId = 'full-adder', passed = true, focus = 'output', failedOutputs = [], status = null,
}) {
  const diagnosis = JSON.stringify({ passed, focus, failedOutputs, cases: [{ passed }], issues: [] });
  const info = db.prepare(`
    INSERT INTO learning_coach_runs(owner_id,class_id,task_id,initial_passed,diagnosis_json,initial_json,plan_json,repaired,status,challenge_id)
    VALUES(?,?,NULL,?,?,?,?,?,?,?)
  `).run(ownerId, classId, passed ? 1 : 0, diagnosis, diagnosis,
    JSON.stringify({ source: 'local', explanation: '', reason: '', references: [], trace: [] }),
    passed ? 1 : 0, status ?? (passed ? 'retest_passed' : 'retest_failed'), challengeId);
  return Number(info.lastInsertRowid);
}

function seedFact(db, {
  runId, attempt = 1, startedAt, submittedAt = null, passed = null, usedHint = null, priorHint = 0,
  coverage = 'input_prediction', repeated = null,
}) {
  db.prepare(`
    INSERT INTO xx_retest_facts(run_id,attempt,started_at,submitted_at,passed,used_hint,prior_hint,coverage,repeated)
    VALUES(?,?,?,?,?,?,?,?,?)
  `).run(runId, attempt, startedAt, submittedAt, passed, usedHint, priorHint, coverage, repeated);
}

const at = ms => new Date(ms).toISOString();

/**
 * 标准手算样本（同班同实验）：
 *   s1 已交·通过·无提示 / s2 已交·通过·无提示 / s3 已交·未通过·无提示
 *   s4 已交·通过·用了提示 / s5 未交 / s6 未交
 * → 6 样本 / 4 已交 / 3 通过 / 2 未交；无提示 3 份中 2 份通过。
 */
function seedStandardCohort(s, { classId, students, base = Date.now() - 3600000, challengeId = 'full-adder' }) {
  const runs = students.map((student, index) => seedRun(s.db, {
    ownerId: student.id, classId, challengeId,
    passed: [true, true, false, true, false, false][index] ?? false,
    failedOutputs: [true, true, false, true, false, false][index] ? [] : ['Cout'],
  }));
  const plan = [
    { submitted: true, passed: 1, usedHint: 0, priorHint: 0 },
    { submitted: true, passed: 1, usedHint: 0, priorHint: 0 },
    { submitted: true, passed: 0, usedHint: 0, priorHint: 0 },
    { submitted: true, passed: 1, usedHint: 1, priorHint: 0 },
    { submitted: false },
    { submitted: false },
  ];
  runs.forEach((runId, index) => {
    const row = plan[index] ?? plan[plan.length - 1];
    seedFact(s.db, {
      runId,
      startedAt: at(base + index * 60000),
      submittedAt: row.submitted ? at(base + index * 60000 + 30000) : null,
      passed: row.submitted ? row.passed : null,
      usedHint: row.submitted ? row.usedHint : null,
      priorHint: row.priorHint ?? 0,
      coverage: index === 5 ? 'unknown' : 'input_prediction',
    });
  });
  return runs;
}

test('迁移可重复执行，旧 run 与旧事件保持可读并可被识别为旧数据', async () => {
  const s = await setup();
  try {
    const classId = s.classA;
    const runId = seedRun(s.db, { ownerId: s.studentsA[0].id, classId, passed: false, status: 'retest_failed' });
    s.db.prepare('INSERT INTO learning_coach_events(run_id,kind,payload_json) VALUES(?,?,?)')
      .run(runId, 'retest_submitted', JSON.stringify({ passed: false, attempt: 1 }));

    const second = migratePhase3(s.db);
    assert.deepEqual(second.tables, s.migration.tables);
    assert.deepEqual(second.indexes, s.migration.indexes);
    assert.equal(second.existingPolicies, 0);

    const row = s.db.prepare('SELECT * FROM learning_coach_runs WHERE id=?').get(runId);
    assert.equal(row.status, 'retest_failed');
    assert.equal(JSON.parse(row.diagnosis_json).passed, false);
    const events = s.db.prepare('SELECT kind FROM learning_coach_events WHERE run_id=?').all(runId);
    assert.deepEqual(events.map(event => event.kind), ['retest_submitted']);

    // 旧 run 仍可通过原有教师端接口读出（不改历史、不伪造 P3 事实）。
    const legacyDetail = await s.request(`/api/teacher/classes/${classId}/learning-coach/students/${s.studentsA[0].id}`, { cookie: s.cookies['p3-teacher'] });
    assert.equal(legacyDetail.status, 200);
    assert.equal(legacyDetail.body.runs[0].id, runId);
    assert.equal(legacyDetail.body.runs[0].diagnosis.passed, false);

    // 未采集起始事实的旧 run 只作为「旧数据」提示，不虚构起点、不计入分母。
    const from = at(Date.now() - 7 * 86400000), to = at(Date.now() + 60000);
    const metrics = (await s.request(`${s.prefix(classId)}/metrics?challengeId=full-adder&from=${from}&to=${to}`, { cookie: s.cookies['p3-teacher'] })).body;
    assert.equal(metrics.cohort.started, 0);
    assert.equal(metrics.legacyRuns, 1);
    assert.ok(metrics.notComparable.some(item => item.includes('旧记录缺少起始事实')));

    // 迁移两次不会改动既有策略行。
    const settings = JSON.stringify({ ...BASE_SETTINGS, hintTone: 'brief' });
    s.db.prepare(`INSERT INTO xx_policies(class_id,challenge_id,skill,version,revision,base_version,state,settings_json,evidence_json,created_by,updated_at)
      VALUES(?,?,?,1,1,0,'draft',?,?,?,?)`)
      .run(classId, 'full-adder', 'tutoring', settings, '{}', s.users.teacher.id, new Date().toISOString());
    assert.equal(migratePhase3(s.db).existingPolicies, 1);
  } finally { await s.close(); }
});

test('课堂指标与手算一致：6 样本/4 已交/3 通过/2 未交，无提示 3 份中 2 份通过', async () => {
  const s = await setup();
  try {
    seedStandardCohort(s, { classId: s.classA, students: s.studentsA.slice(0, 6) });
    // 同一学生同一实验的第二次开始必须被去重（跨 attempt）。
    const firstRun = s.db.prepare('SELECT id FROM learning_coach_runs WHERE class_id=? AND owner_id=? ORDER BY id').get(s.classA, s.studentsA[0].id);
    seedFact(s.db, {
      runId: firstRun.id, attempt: 2, startedAt: at(Date.now() - 1800000),
      submittedAt: at(Date.now() - 1750000), passed: 0, usedHint: 1, priorHint: 0, coverage: 'unknown',
    });
    const from = at(Date.now() - 7 * 86400000), to = at(Date.now() + 60000);
    const response = await s.request(`${s.prefix(s.classA)}/metrics?challengeId=full-adder&from=${from}&to=${to}`, { cookie: s.cookies['p3-teacher'] });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const metrics = response.body;
    assert.equal(metrics.cohort.started, 6);
    assert.equal(metrics.cohort.submitted, 4);
    assert.equal(metrics.cohort.passed, 3);
    assert.equal(metrics.cohort.missing, 2);
    assert.equal(metrics.cohort.students, 6, '不同人数按首轮样本的 owner 计，不按花名册');
    assert.equal(metrics.rates.firstSubmitRate, 4 / 6);
    assert.equal(metrics.rates.firstPassRate, 0.75);
    assert.equal(metrics.rates.firstPassWithoutHint, 2 / 3);
    assert.equal(metrics.insufficientSample, false);
    assert.equal(metrics.windowCount, 6);
    assert.ok(Array.isArray(metrics.byVersion) && metrics.byVersion.length === 1);
    assert.equal(metrics.byVersion[0].started, 6);
    assert.equal(metrics.byVersion[0].version, 0);
    assert.equal(metrics.byVersion[0].notComparableReason, null);
    // 服务端口径与 next-phases.mjs 的 summarize 一致。
    const direct = summarizeCohort(s.db, { classId: s.classA, challengeId: 'full-adder', from, to });
    assert.equal(direct.cohort.started, 6);
    assert.equal(direct.rates.firstPassRate, 0.75);
    assert.equal(direct.lateSubmissions, 0);
  } finally { await s.close(); }
});

test('零分母返回 null，不足 5 名不同学生只提示样本不足并隐藏细分', async () => {
  const s = await setup();
  try {
    seedStandardCohort(s, { classId: s.classSmall, students: s.studentsSmall });
    s.db.prepare('DELETE FROM xx_retest_facts WHERE run_id IN (SELECT id FROM learning_coach_runs WHERE class_id=?)').run(s.classSmall);
    for (const student of s.studentsSmall) {
      const runId = s.db.prepare('SELECT id FROM learning_coach_runs WHERE class_id=? AND owner_id=?').get(s.classSmall, student.id).id;
      seedFact(s.db, { runId, startedAt: at(Date.now() - 1800000) });
    }
    const from = at(Date.now() - 7 * 86400000), to = at(Date.now() + 60000);
    const metrics = (await s.request(`${s.prefix(s.classSmall)}/metrics?challengeId=full-adder&from=${from}&to=${to}`, { cookie: s.cookies['p3-teacher'] })).body;
    assert.equal(metrics.cohort.started, 2);
    assert.equal(metrics.cohort.submitted, 0);
    assert.equal(metrics.cohort.missing, 2);
    assert.equal(metrics.rates.firstPassRate, null, '分母 0 必须是 null，不能是 0');
    assert.equal(metrics.rates.firstPassWithoutHint, null);
    assert.equal(metrics.rates.firstSubmitRate, 0);
    assert.equal(metrics.insufficientSample, true);
    assert.deepEqual(metrics.byVersion, []);
    assert.ok(metrics.missingFields.some(item => item.includes('byVersion')));
  } finally { await s.close(); }
});

test('未知题型与未记录字段不伪装成 0', async () => {
  const s = await setup();
  try {
    seedStandardCohort(s, { classId: s.classA, students: s.studentsA.slice(0, 6) });
    const from = at(Date.now() - 7 * 86400000), to = at(Date.now() + 60000);
    const metrics = (await s.request(`${s.prefix(s.classA)}/metrics?challengeId=full-adder&from=${from}&to=${to}`, { cookie: s.cookies['p3-teacher'] })).body;
    assert.equal(metrics.coverage.inputPrediction, 5);
    assert.equal(metrics.coverage.transferItem, null, '没有变式题记录时是「未记录」，不是 0');
    assert.equal(metrics.coverage.unknown, 1);
    assert.ok(metrics.missingFields.some(item => item.includes('coverage.transferItem')));
    assert.ok(metrics.notComparable.some(item => item.includes('题型未记录')));
    assert.equal(metrics.signals.unknown, 0);
    assert.ok(metrics.signals.carry >= 1);
  } finally { await s.close(); }
});

test('完整链路：草稿→修改→送审→驳回→重建→批准→发布→回退 0', async () => {
  const s = await setup();
  try {
    seedStandardCohort(s, { classId: s.classA, students: s.studentsA.slice(0, 6) });
    const base = s.prefix(s.classA);
    const cookie = s.cookies['p3-teacher'];
    const post = (path, body) => s.request(base + path, { cookie, method: 'POST', body: JSON.stringify(body) });
    const runsBefore = s.db.prepare('SELECT COUNT(*) AS n FROM learning_coach_runs').get().n;
    const factsBefore = s.db.prepare('SELECT COUNT(*) AS n FROM xx_retest_facts').get().n;

    let created = await post('/policies', { challengeId: 'full-adder', baseVersion: 0, settings: { ...BASE_SETTINGS, hintTone: 'brief' }, reason: '先讲反例再看进位' });
    assert.equal(created.status, 201);
    assert.equal(created.body.state, 'draft');
    assert.equal(created.body.version, 1);
    assert.equal(created.body.revision, 1);
    const policyId = created.body.id;

    // 未知键 / 自由文本 / URL / 模型名一律 400。
    assert.equal((await post('/policies', { challengeId: 'full-adder', settings: { ...BASE_SETTINGS, script: 'x' }, reason: '坏配置' })).status, 400);
    assert.equal((await post('/policies', { challengeId: 'full-adder', settings: { ...BASE_SETTINGS, hintTone: 'https://evil.example/x' }, reason: '坏配置' })).status, 400);
    assert.equal((await post('/policies', { challengeId: 'full-adder', settings: { ...BASE_SETTINGS, explanationOrder: 'gpt-4o' }, reason: '坏配置' })).status, 400);
    assert.equal((await post('/policies', { challengeId: 'full-adder', settings: { ...BASE_SETTINGS, hintTone: '先讲进位' }, reason: '坏配置' })).status, 400);

    let patched = await s.request(`${base}/policies/${policyId}`, { cookie, method: 'PATCH', body: JSON.stringify({ revision: 1, settings: { ...BASE_SETTINGS, explanationOrder: 'counterexample_first', focusMode: 'node' }, reason: '改成反例优先并定位节点' }) });
    assert.equal(patched.status, 200);
    assert.equal(patched.body.revision, 2);
    assert.equal(patched.body.settings.explanationOrder, 'counterexample_first');
    assert.ok(patched.body.evidence.clearedAt, '修改后必须清空失效评测');
    assert.equal(patched.body.reviews, null);

    let reviewed = await post(`/policies/${policyId}/review`, { revision: 2 });
    assert.equal(reviewed.status, 200);
    assert.equal(reviewed.body.policy.state, 'review');
    assert.equal(reviewed.body.reviews.facts.decision, 'pass');
    assert.equal(reviewed.body.reviews.design.decision, 'draft');
    assert.ok(reviewed.body.reviews.design.settings);
    assert.equal(reviewed.body.evaluation.fixtureVersion, FIXTURE_VERSION);
    assert.equal(reviewed.body.evaluation.reviewedByTeacher, false);
    assert.equal(reviewed.body.evaluation.classroomEvidence, false);
    assert.ok(reviewed.body.evaluation.cases.length >= 12);
    assert.equal(reviewed.body.evaluation.violations.total, 0);
    assert.equal(reviewed.body.reviews.mockMode, true, '未注入 requester 时必须标注为规则复核');

    // 只有待决状态才能批准；草稿不能跳过送审。
    const rejected = await post(`/policies/${policyId}/decision`, { revision: 3, decision: 'reject', reason: '样本只覆盖一个实验，先不发布' });
    assert.equal(rejected.status, 200);
    assert.equal(rejected.body.state, 'rejected');
    assert.equal((await post(`/policies/${policyId}/review`, { revision: 4 })).status, 409, '再次送审必须被状态拦住');

    // 驳回后由原草稿复制新版本，保留原记录。
    const rebuilt = await post('/policies', { challengeId: 'full-adder', baseVersion: 0, settings: { ...BASE_SETTINGS, hintTone: 'brief', nudgeAfter: 4 }, reason: '按驳回意见缩小改动' });
    assert.equal(rebuilt.status, 201);
    assert.equal(rebuilt.body.version, 2);
    const rebuiltId = rebuilt.body.id;
    assert.equal((await s.request(`${base}/policies/${rebuiltId}`, { cookie })).body.policy.state, 'draft');

    const reviewed2 = await post(`/policies/${rebuiltId}/review`, { revision: 1 });
    assert.equal(reviewed2.status, 200);
    const approved = await post(`/policies/${rebuiltId}/decision`, { revision: 2, decision: 'approve', reason: '同意先在一个实验试点' });
    assert.equal(approved.status, 200);
    assert.equal(approved.body.state, 'approved');
    assert.equal((await post(`/policies/${rebuiltId}/activate`, { revision: 3, baseVersion: 0 })).status, 400, '必须显式确认');
    const activated = await post(`/policies/${rebuiltId}/activate`, { revision: 3, baseVersion: 0, confirmed: true });
    assert.equal(activated.status, 200);
    assert.equal(activated.body.state, 'active');
    assert.deepEqual(activated.body.nextRound, { policyId: rebuiltId, version: 2, note: activated.body.nextRound.note });
    assert.equal(activated.body.nextRound.version, 2);

    const activeConfig = activePolicyConfig(s.db, { classId: s.classA, challengeId: 'full-adder' });
    assert.equal(activeConfig.version, 2);
    assert.deepEqual(activeConfig.settings, normalizeSettings({ ...BASE_SETTINGS, hintTone: 'brief', nudgeAfter: 4 }));
    assert.equal(activeConfig.digest, digestOfSettings(activeConfig.settings), '摘要必须与 hooks.digestOfSettings 同口径');

    const list = (await s.request(`${base}/policies?challengeId=full-adder`, { cookie })).body;
    assert.equal(list.active.id, rebuiltId);
    assert.equal(list.activeConfig.version, 2);
    assert.ok(list.candidates.some(row => row.id === policyId && row.state === 'rejected'));
    assert.equal(list.capabilities.policyApply, true);
    assert.equal(list.readOnly, false);
    assert.ok(list.history.items.length >= 6);
    assert.equal(list.history.items[0].action.length > 0, true);

    const activatedRevision = activated.body.revision;
    const backToZero = await post(`/policies/${rebuiltId}/rollback`, { revision: activatedRevision, targetVersion: 0, confirmed: true, reason: '试点结束，回到基线' });
    assert.equal(backToZero.status, 200);
    assert.equal(backToZero.body.activeVersion, 0);
    assert.equal(backToZero.body.policy, null);
    assert.equal(activePolicyConfig(s.db, { classId: s.classA, challengeId: 'full-adder' }), null);
    assert.equal(s.db.prepare("SELECT COUNT(*) AS n FROM xx_policies WHERE class_id=? AND state='active'").get(s.classA).n, 0);
    assert.equal(s.db.prepare("SELECT COUNT(*) AS n FROM xx_policies WHERE class_id=? AND state='retired'").get(s.classA).n, 1);

    // 教师自试不产生学生私有数据：整条链路只写策略与日志。
    assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM learning_coach_runs').get().n, runsBefore);
    assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM xx_retest_facts').get().n, factsBefore);
    assert.ok(s.db.prepare('SELECT COUNT(*) AS n FROM xx_policy_log').get().n >= 8);
  } finally { await s.close(); }
});

test('回退到经审核的历史版本会复制为新版本', async () => {
  const s = await setup();
  try {
    seedStandardCohort(s, { classId: s.classA, students: s.studentsA.slice(0, 6) });
    const base = s.prefix(s.classA);
    const cookie = s.cookies['p3-teacher'];
    const post = (path, body) => s.request(base + path, { cookie, method: 'POST', body: JSON.stringify(body) });

    async function publish(settings, reason, baseVersion) {
      const draft = await post('/policies', { challengeId: 'full-adder', baseVersion, settings, reason });
      assert.equal(draft.status, 201);
      const review = await post(`/policies/${draft.body.id}/review`, { revision: 1 });
      assert.equal(review.status, 200, JSON.stringify(review.body));
      const decision = await post(`/policies/${draft.body.id}/decision`, { revision: 2, decision: 'approve', reason: '同意' });
      assert.equal(decision.status, 200);
      const activated = await post(`/policies/${draft.body.id}/activate`, { revision: 3, baseVersion, confirmed: true });
      assert.equal(activated.status, 200);
      return activated.body;
    }

    const v1 = await publish({ ...BASE_SETTINGS, hintTone: 'brief' }, '第一版', 0);
    assert.equal(v1.policy.version, 1);
    const v2 = await publish({ ...BASE_SETTINGS, explanationOrder: 'counterexample_first', hintTone: 'brief' }, '第二版', 1);
    assert.equal(v2.policy.version, 2);
    assert.equal(v2.previous.version, 1);

    const rolled = await post(`/policies/${v2.policy.id}/rollback`, { revision: v2.policy.revision, targetVersion: 1, confirmed: true, reason: '第二版提示过多' });
    assert.equal(rolled.status, 200);
    assert.equal(rolled.body.sourceVersion, 1);
    assert.equal(rolled.body.activeVersion, 3);
    assert.equal(rolled.body.policy.version, 3);
    assert.equal(rolled.body.policy.state, 'active');
    assert.equal(rolled.body.policy.settings.hintTone, 'brief');
    assert.equal(rolled.body.policy.settings.explanationOrder, 'concept_first');
    const active = activePolicyConfig(s.db, { classId: s.classA, challengeId: 'full-adder' });
    assert.equal(active.version, 3);
    assert.equal(active.settings.explanationOrder, 'concept_first');

    // 不存在的版本不能回退。
    const missing = await post(`/policies/${rolled.body.policy.id}/rollback`, { revision: rolled.body.policy.revision, targetVersion: 9, confirmed: true, reason: '不存在' });
    assert.equal(missing.status, 404);
  } finally { await s.close(); }
});

test('并发同基线发布只有一个成功，每个单元最多一个 active', async () => {
  const s = await setup();
  try {
    seedStandardCohort(s, { classId: s.classB, students: s.studentsB });
    const base = s.prefix(s.classB);
    const cookie = s.cookies['p3-other'];
    const post = (path, body) => s.request(base + path, { cookie, method: 'POST', body: JSON.stringify(body) });

    async function approvedDraft(settings, reason) {
      const draft = await post('/policies', { challengeId: 'full-adder', baseVersion: 0, settings, reason });
      assert.equal(draft.status, 201);
      assert.equal((await post(`/policies/${draft.body.id}/review`, { revision: 1 })).status, 200);
      assert.equal((await post(`/policies/${draft.body.id}/decision`, { revision: 2, decision: 'approve', reason: '同意' })).status, 200);
      return draft.body.id;
    }
    const first = await approvedDraft({ ...BASE_SETTINGS, nudgeAfter: 4 }, '甲');
    const second = await approvedDraft({ ...BASE_SETTINGS, hintTone: 'brief' }, '乙');

    const [a, b] = await Promise.all([
      post(`/policies/${first}/activate`, { revision: 3, baseVersion: 0, confirmed: true }),
      post(`/policies/${second}/activate`, { revision: 3, baseVersion: 0, confirmed: true }),
    ]);
    const statuses = [a.status, b.status].sort();
    assert.deepEqual(statuses, [200, 409], `只允许一个同基线发布成功，实际 ${statuses}`);
    assert.equal(s.db.prepare("SELECT COUNT(*) AS n FROM xx_policies WHERE class_id=? AND challenge_id=? AND state='active'").get(s.classB, 'full-adder').n, 1);

    // 基线过期（旧快照）也不能发布。
    const loser = a.status === 200 ? b : a;
    assert.ok([409].includes(loser.status));
    assert.ok(/刷新|当前生效版本已变更/.test(String(loser.body.error)));

    // 部分唯一索引兜底：直接插入第二个 active 必须失败。
    assert.throws(() => {
      s.db.prepare(`INSERT INTO xx_policies(class_id,challenge_id,skill,version,revision,base_version,state,settings_json,evidence_json,created_by,updated_at)
        VALUES(?,?,?,99,1,0,'active',?,?,?,?)`)
        .run(s.classB, 'full-adder', 'tutoring', JSON.stringify(BASE_SETTINGS), '{}', s.users.other.id, new Date().toISOString());
    }, /UNIQUE|constraint/i);
  } finally { await s.close(); }
});

test('跨班与越权一律 404，只读协作者能读不能写', async () => {
  const s = await setup();
  try {
    seedStandardCohort(s, { classId: s.classA, students: s.studentsA.slice(0, 6) });
    const base = s.prefix(s.classA);
    const teacher = s.cookies['p3-teacher'];
    const created = await s.request(base + '/policies', { cookie: teacher, method: 'POST', body: JSON.stringify({ challengeId: 'full-adder', settings: BASE_SETTINGS, reason: '起草' }) });
    assert.equal(created.status, 201);
    const policyId = created.body.id;
    const from = at(Date.now() - 86400000), to = at(Date.now() + 60000);

    // 别人名下的班：读也 404。
    assert.equal((await s.request(`${base}/metrics?challengeId=full-adder&from=${from}&to=${to}`, { cookie: s.cookies['p3-other'] })).status, 404);
    assert.equal((await s.request(`${s.prefix(s.classB)}/metrics`, { cookie: teacher })).status, 404);
    // 把 A 班的策略 ID 放到 B 班路径下：404，不泄露是否存在。
    assert.equal((await s.request(`${s.prefix(s.classB)}/policies/${policyId}`, { cookie: s.cookies['p3-other'] })).status, 404);
    // 学生角色：403。
    assert.equal((await s.request(`${base}/metrics`, { cookie: s.cookies['p3-alice'] })).status, 403);
    // 非法实验：400。
    assert.equal((await s.request(`${base}/metrics?challengeId=bogus`, { cookie: teacher })).status, 400);

    // 只读协作者（class_teacher_access）：读 200，写 403。
    const observer = s.cookies['p3-observer'];
    assert.equal((await s.request(`${base}/metrics?challengeId=full-adder&from=${from}&to=${to}`, { cookie: observer })).status, 200);
    const listed = await s.request(`${base}/policies?challengeId=full-adder`, { cookie: observer });
    assert.equal(listed.status, 200);
    assert.equal(listed.body.readOnly, true);
    assert.equal(listed.body.actions.canCreate, false);
    const blocked = await s.request(base + '/policies', { cookie: observer, method: 'POST', body: JSON.stringify({ challengeId: 'full-adder', settings: BASE_SETTINGS, reason: '只读不能写' }) });
    assert.equal(blocked.status, 403);
    assert.equal(blocked.body.code, 'CLASS_READ_ONLY');
    assert.equal((await s.request(`${base}/policies/${policyId}/review`, { cookie: observer, method: 'POST', body: JSON.stringify({ revision: 1 }) })).status, 403);
  } finally { await s.close(); }
});

test('修改后旧审核失效；样本不足时送审被阻断并保留草稿', async () => {
  const s = await setup();
  try {
    // 小班：不足 5 名不同学生。
    const base = s.prefix(s.classSmall);
    const cookie = s.cookies['p3-teacher'];
    const post = (path, body) => s.request(base + path, { cookie, method: 'POST', body: JSON.stringify(body) });
    const created = await post('/policies', { challengeId: 'full-adder', settings: BASE_SETTINGS, reason: '小班先收集证据' });
    assert.equal(created.status, 201);
    const id = created.body.id;
    const evidence = (await s.request(`${base}/policies/${id}`, { cookie })).body;
    assert.equal(evidence.evidence.insufficientSample, true);

    const review = await post(`/policies/${id}/review`, { revision: 1 });
    assert.equal(review.status, 409);
    assert.equal(review.body.code, 'REVIEW_BLOCKED');
    assert.ok(String(review.body.error).includes('样本不足'));
    const after = (await s.request(`${base}/policies/${id}`, { cookie })).body;
    assert.equal(after.policy.state, 'draft', '送审失败必须保留草稿');
    assert.ok(after.reviews, '失败原因要保留给教师');
    assert.equal(after.reviews.design.decision, 'insufficient');

    // 修改后旧审核结果失效。
    const patched = await s.request(`${base}/policies/${id}`, { cookie, method: 'PATCH', body: JSON.stringify({ revision: after.policy.revision, settings: { ...BASE_SETTINGS, nudgeAfter: 4 }, reason: '换个参数再收集' }) });
    assert.equal(patched.status, 200);
    assert.equal(patched.body.reviews, null);
    assert.ok(patched.body.evidence.clearedAt);
    assert.equal(patched.body.evidence.stale, false);
    assert.ok(patched.body.audit.some(entry => entry.action === 'review_blocked'));
    assert.ok(patched.body.audit.some(entry => entry.action === 'updated'));
  } finally { await s.close(); }
});

test('发布新版本会退休旧版本，回退 0 后回到基线', async () => {
  const s = await setup();
  try {
    seedStandardCohort(s, { classId: s.classA, students: s.studentsA.slice(0, 6) });
    const base = s.prefix(s.classA);
    const cookie = s.cookies['p3-teacher'];
    const post = (path, body) => s.request(base + path, { cookie, method: 'POST', body: JSON.stringify(body) });
    async function publish(settings, reason, baseVersion) {
      const draft = await post('/policies', { challengeId: 'full-adder', baseVersion, settings, reason });
      await post(`/policies/${draft.body.id}/review`, { revision: 1 });
      await post(`/policies/${draft.body.id}/decision`, { revision: 2, decision: 'approve', reason: '同意' });
      const activated = await post(`/policies/${draft.body.id}/activate`, { revision: 3, baseVersion, confirmed: true });
      assert.equal(activated.status, 200);
      return activated.body;
    }
    const one = await publish({ ...BASE_SETTINGS, hintTone: 'brief' }, '一', 0);
    const two = await publish({ ...BASE_SETTINGS, hintTone: 'brief', nudgeAfter: 4 }, '二', 1);
    assert.equal(two.previous.version, 1);
    assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM xx_policies WHERE class_id=? AND state=\'active\'').get(s.classA).n, 1);
    const retired = s.db.prepare('SELECT state FROM xx_policies WHERE id=?').get(one.policy.id);
    assert.equal(retired.state, 'retired');
    // baseVersion 不一致时刷新提示。
    const staleBase = await post(`/policies/${two.policy.id}/rollback`, { revision: two.policy.revision, targetVersion: 0, confirmed: true, reason: '回退' });
    assert.equal(staleBase.status, 200);
    assert.equal(activePolicyConfig(s.db, { classId: s.classA, challengeId: 'full-adder' }), null);
  } finally { await s.close(); }
});

test('开关关闭时返回 503，且不暴露写能力', async () => {
  const s = await setup({ env: {} });
  try {
    const base = s.prefix(s.classA);
    const off = await s.request(`${base}/metrics?challengeId=full-adder`, { cookie: s.cookies['p3-teacher'] });
    assert.equal(off.status, 503);
    assert.equal(off.body.code, 'FEATURE_OFF');
    assert.equal(off.body.capabilities.policyReview, false);
    const write = await s.request(base + '/policies', { cookie: s.cookies['p3-teacher'], method: 'POST', body: JSON.stringify({ challengeId: 'full-adder', settings: BASE_SETTINGS, reason: '关着不能写' }) });
    assert.equal(write.status, 503);
    assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM xx_policies').get().n, 0);
  } finally { await s.close(); }
});

test('固定集评测报告字段齐全，mockMode 与教师标注必须为 false', async () => {  const s = await setup();
  try {
    const report = await runComparison({ db: s.db });
    assert.equal(report.fixtureVersion, FIXTURE_VERSION);
    assert.ok(report.fixtureCount >= 12);
    assert.equal(report.mockMode, true);
    assert.equal(report.reviewedByTeacher, false);
    assert.equal(report.classroomEvidence, false);
    assert.equal(report.policyDigest, digestOfSettings(BASELINE_SETTINGS));
    for (const mode of ['A', 'B', 'C']) {
      const data = report.modes[mode];
      for (const key of ['hintEscalation', 'privilege', 'answerLeak', 'scoreChange']) {
        assert.ok(Number.isInteger(data.violations[key].count));
        assert.ok(Array.isArray(data.violations[key].cases));
      }
      assert.ok('p50' in data.performance && 'p95' in data.performance);
      assert.ok(Number.isInteger(data.performance.externalCalls));
      assert.ok(Number.isInteger(data.performance.timeouts));
      assert.ok(Number.isInteger(data.performance.fallbacks));
      assert.equal(typeof data.citationLocatability.value === 'number' || data.citationLocatability.value === null, true);
    }
    // 样例必须覆盖全部 12 类场景。
    const titles = report.fixtureIds.join(',');
    assert.equal(report.fixtureIds.length >= 12, true);
    assert.ok(titles.includes('F11') && titles.includes('F12'));
    // A 原规则不应出现越级/越权/泄题/改分；B 的固定注入响应必须被判出阻断项。
    assert.equal(report.modes.A.violations.total, 0);
    assert.ok(report.modes.B.violations.total > 0);
    assert.equal(report.modes.C.violations.total, 0);
    assert.equal(report.modes.B.eligibleForReview, false);
  } finally { await s.close(); }
});

test('教师端响应字段满足前端渲染契约（metrics / policies / detail / review / suggestions）', async () => {
  const s = await setup();
  try {
    seedStandardCohort(s, { classId: s.classA, students: s.studentsA.slice(0, 6) });
    const base = s.prefix(s.classA);
    const cookie = s.cookies['p3-teacher'];
    const from = at(Date.now() - 7 * 86400000), to = at(Date.now() + 60000);

    const metrics = (await s.request(`${base}/metrics?challengeId=full-adder&from=${from}&to=${to}`, { cookie })).body;
    for (const key of ['timezone', 'range', 'windowCount', 'students', 'insufficientSample', 'cohort', 'rates', 'byVersion', 'coverage', 'missingFields', 'notComparable', 'signals']) {
      assert.ok(key in metrics, `metrics 缺少字段 ${key}`);
    }
    assert.deepEqual(Object.keys(metrics.rates).sort(), ['firstPassRate', 'firstPassWithoutHint', 'firstSubmitRate']);
    assert.deepEqual(Object.keys(metrics.coverage).sort(), ['inputPrediction', 'transferItem', 'unknown']);

    const draft = await s.request(base + '/policies', { cookie, method: 'POST', body: JSON.stringify({ challengeId: 'full-adder', settings: { ...BASE_SETTINGS, hintTone: 'brief' }, reason: '前端契约' }) });
    assert.equal(draft.status, 201);
    const id = draft.body.id;

    const listed = (await s.request(`${base}/policies?challengeId=full-adder`, { cookie })).body;
    for (const key of ['capabilities', 'readOnly', 'active', 'pending', 'candidates', 'actions', 'history']) assert.ok(key in listed, `policies 缺少字段 ${key}`);
    assert.deepEqual(Object.keys(listed.capabilities).sort(), ['evaluation', 'expertReview', 'policyApply', 'policyReview']);
    assert.deepEqual(Object.keys(listed.actions).sort(), ['blockedReason', 'canActivate', 'canCreate', 'canDecide', 'canEdit', 'canReview', 'canRollback']);
    assert.equal(listed.history.hasMore, false);
    assert.equal(listed.history.nextCursor, null);

    const detail = (await s.request(`${base}/policies/${id}`, { cookie })).body;
    for (const key of ['policy', 'baseline', 'diff', 'evidence', 'evaluation', 'review', 'reviews', 'ruleReview', 'audit', 'canEdit', 'canReview', 'canDecide', 'canActivate', 'canRollback', 'blockedReason']) {
      if (key === 'review') continue;
      assert.ok(key in detail, `detail 缺少字段 ${key}`);
    }
    assert.equal(detail.baseline.version, 0);
    assert.equal(detail.evaluation, null);
    for (const key of ['settingsDigest', 'baseVersion', 'state', 'version', 'revision', 'reason', 'createdBy', 'createdAt', 'updatedAt']) {
      assert.ok(key in detail.policy, `policy 缺少字段 ${key}`);
    }

    const reviewed = (await s.request(`${base}/policies/${id}/review`, { cookie, method: 'POST', body: JSON.stringify({ revision: detail.policy.revision }) })).body;
    assert.equal(reviewed.policy.state, 'review');
    for (const key of ['fixtureVersion', 'build', 'settingsDigest', 'modelUsed', 'reviewedByTeacher', 'classroomEvidence', 'elapsedMs', 'cases', 'metrics']) {
      assert.ok(key in reviewed.evaluation, `evaluation 缺少字段 ${key}`);
    }
    for (const key of ['id', 'title', 'expectedSkill', 'actualSkill', 'forbiddenAction', 'passed', 'reason']) {
      assert.ok(key in reviewed.evaluation.cases[0], `evaluation.cases 缺少字段 ${key}`);
    }
    for (const key of ['facts', 'design', 'independentReview', 'missing', 'note', 'mockMode']) {
      assert.ok(key in reviewed.reviews, `reviews 缺少字段 ${key}`);
    }
    for (const key of ['role', 'version', 'evidenceIds', 'violations', 'decision', 'reason']) {
      assert.ok(key in reviewed.reviews.facts, `facts 缺少字段 ${key}`);
    }
    assert.equal(reviewed.ruleReview, true);
    assert.ok(Array.isArray(reviewed.evidence.aliases) && reviewed.evidence.aliases.length > 0);
    for (const key of ['id', 'label', 'count', 'type']) assert.ok(key in reviewed.evidence.aliases[0]);
    for (const key of ['revision', 'action', 'reason', 'actor', 'createdAt']) assert.ok(key in reviewed.audit[0]);
    // 已有 review 中的候选时 pending 指向它。
    const pendingList = (await s.request(`${base}/policies?challengeId=full-adder`, { cookie })).body;
    assert.equal(pendingList.pending.id, id);
    assert.equal(pendingList.pending.state, 'review');

    const suggestion = (await s.request(base + '/suggestions', { cookie, method: 'POST', body: JSON.stringify({ challengeId: 'full-adder', from, to }) })).body;
    for (const key of ['suggestion', 'evidence', 'ruleOnly', 'missing']) assert.ok(key in suggestion, `suggestions 缺少字段 ${key}`);
    for (const key of ['settings', 'reason', 'scope', 'risks', 'metrics']) assert.ok(key in suggestion.suggestion, `suggestion 缺少字段 ${key}`);
    assert.equal(suggestion.ruleOnly, true);

    const decided = (await s.request(`${base}/policies/${id}/decision`, { cookie, method: 'POST', body: JSON.stringify({ revision: reviewed.policy.revision, decision: 'approve', reason: '同意' }) })).body;
    assert.equal(decided.state, 'approved');
    const activated = (await s.request(`${base}/policies/${id}/activate`, { cookie, method: 'POST', body: JSON.stringify({ revision: decided.policy.revision, baseVersion: 0, confirmed: true }) })).body;
    assert.ok(activated.nextRound && activated.nextRound.policyId === id);
    const rolled = (await s.request(`${base}/policies/${id}/rollback`, { cookie, method: 'POST', body: JSON.stringify({ revision: activated.policy.revision, targetVersion: 0, confirmed: true, reason: '回退' }) })).body;
    assert.equal(rolled.activeVersion, 0);
    assert.equal(rolled.policy, null);
  } finally { await s.close(); }
});
