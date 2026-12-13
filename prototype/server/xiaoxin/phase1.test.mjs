import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../app.js';
import { openDatabase, migrate, createUser, createClass, addStudentToClass } from '../db.js';
import { hashPassword } from '../auth.js';
import { FULL_ADDER_CIRCUIT } from '../../src/circuit/challengeCircuitModel.js';
import { readXiaoxinConfig, studentCapabilities, teacherCapabilities } from './capabilities.js';
import { selectSkill } from './skills.js';

async function setup(env = {}) {
  const db = openDatabase(':memory:');
  migrate(db);
  const passwordHash = await hashPassword('XiaoxinTest123!');
  const users = {};
  for (const [username, role] of [['alice', 'student'], ['bob', 'student'], ['teacher', 'teacher'], ['other', 'teacher']]) {
    users[username] = createUser(db, { username, role, displayName: username, passwordHash });
  }
  const classId = createClass(db, users.teacher.id, '小芯 V2 试用班').id;
  addStudentToClass(db, classId, users.alice.id);
  addStudentToClass(db, classId, users.bob.id);
  const otherClass = createClass(db, users.other.id, '另一班').id;
  const app = createApp({ db, serveStatic: false, logger: () => {}, learningCoachOptions: { env: {} }, xiaoxinOptions: { env } });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  async function request(path, { cookie, ...opts } = {}) {
    const res = await fetch(base + path, {
      ...opts,
      headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...opts.headers },
    });
    const isJson = res.headers.get('content-type')?.includes('json');
    return { status: res.status, body: isJson ? await res.json() : await res.text(), headers: res.headers };
  }
  const cookies = {};
  for (const username of Object.keys(users)) {
    cookies[username] = (await request('/api/auth/login', { method: 'POST', body: JSON.stringify({ username, password: 'XiaoxinTest123!' }) })).headers.get('set-cookie')?.split(';')[0];
  }
  return {
    db, request, cookies, users, classId, otherClass,
    close: async () => { await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }); db.close(); },
  };
}

const missingEdges = { circuitEdges: [] };
const fixedEdges = { circuitEdges: FULL_ADDER_CIRCUIT.requiredEdges };

test('开关默认全关，且依赖关系被收敛', () => {
  assert.deepEqual(readXiaoxinConfig({}), {
    retrieval: false, preferences: false, nudges: false, labLink: false,
    evaluation: false, policyReview: false, policyApply: false, expertReview: false,
  });
  // 只开 nudges 不开 preferences 时，主动提示仍是关
  assert.equal(readXiaoxinConfig({ XX_NUDGES: 'true' }).nudges, false);
  assert.equal(readXiaoxinConfig({ XX_NUDGES: 'true', XX_PREFERENCES: '1' }).nudges, true);
  // policyApply 需要 evaluation + policyReview
  assert.equal(readXiaoxinConfig({ XX_POLICY_APPLY: 'true' }).policyApply, false);
  assert.equal(readXiaoxinConfig({ XX_POLICY_APPLY: 'true', XX_EVALUATION: 'true', XX_POLICY_REVIEW: 'true' }).policyApply, true);
  assert.deepEqual(studentCapabilities({ XX_RETRIEVAL: 'on' }), { retrieval: true, preferences: false, nudges: false, labLink: false });
  assert.equal(teacherCapabilities({ XX_EVALUATION: 'yes' }).evaluation, true);
});

test('诊断回包带 teaching 技能建议，且不因开关关闭而改变既有事实', async () => {
  const s = await setup();
  try {
    const post = (path, body, who = s.cookies.alice) => s.request(path, { cookie: who, method: 'POST', body: JSON.stringify(body) });
    const base = '/api/student/learning-coach';
    const created = await post(base + '/diagnose', { challengeId: 'full-adder', classId: s.classId, evidence: missingEdges });
    assert.equal(created.status, 201);
    const { run } = created.body;
    assert.equal(run.diagnosis.passed, false);
    // 空电路：结构问题优先，技能必须是 structure
    assert.ok(run.diagnosis.issues.length > 0);
    assert.equal(run.teaching.skill, 'structure');
    assert.equal(run.teaching.version, 1);
    assert.equal(run.teaching.action, 'inspect');
    assert.equal(run.teaching.replayed, true);
    // 阶段三关闭时，配置就是代码基线（version 0），不得伪造教师版本
    assert.equal(run.policy.version, 0);
    assert.equal(run.policy.policyId, null);
    assert.equal(run.policy.settings.hintTone, 'standard');
    // 修正后 → transfer
    const verified = await post(`${base}/runs/${run.id}/verify`, { revision: run.revision, evidence: fixedEdges });
    assert.equal(verified.status, 200);
    assert.equal(verified.body.run.teaching.skill, 'transfer');
    assert.equal(verified.body.run.teaching.action, 'retest');
    // 进入复测 → resume
    const retesting = await post(`${base}/runs/${run.id}/retest`, { revision: verified.body.run.revision });
    assert.equal(retesting.status, 200);
    assert.equal(retesting.body.run.teaching.skill, 'resume');
    // 已通过本轮复测 → review
    const questions = retesting.body.run.retest.questions;
    const answers = Object.fromEntries(questions.map(q => [q.id, [(q.a + q.b + q.cin) & ((1 << q.width) - 1), (q.a + q.b + q.cin) >> q.width]]));
    const submitted = await post(`${base}/runs/${run.id}/retest/submit`, { revision: retesting.body.run.revision, answers });
    assert.equal(submitted.body.run.status, 'retest_passed');
    assert.equal(submitted.body.run.teaching.skill, 'review');
    // 教师回放同一 run：teaching 由已保存事实派生，不能泄露未提交复测答案
    const replay = await s.request(`/api/teacher/classes/${s.classId}/learning-coach/students/${s.users.alice.id}`, { cookie: s.cookies.teacher });
    assert.equal(replay.status, 200);
    assert.equal(replay.body.runs[0].teaching.skill, 'review');
    // 教师回放：复测题目不含隐藏答案（caseKey/expected 不得下发）
    const retestView = replay.body.runs[0].retest;
    assert.ok(retestView);
    assert.ok(retestView.questions.every(question => !('expected' in question) && !('caseKey' in question)));
  } finally { await s.close(); }
});

test('受限上下文优先于新的教学建议（服务端按权限派生）', () => {
  // 正在复测 + 受限：restricted 必须压过 resume
  assert.equal(selectSkill({ restricted: true, run: { status: 'retesting' } }).skill, 'restricted');
});

test('诊断期间的检测步骤与提示不会被开关关闭时的表结构拒绝', async () => {
  const s = await setup();
  try {
    const post = (path, body) => s.request(path, { cookie: s.cookies.alice, method: 'POST', body: JSON.stringify(body) });
    const base = '/api/student/learning-coach';
    const { run } = (await post(base + '/diagnose', { challengeId: 'full-adder', evidence: missingEdges })).body;
    // 第一阶段口径：xx_run_steps 已按诊断写入一条（真实事实，可被第二阶段读取）
    const steps = s.db.prepare('SELECT kind,signal,draft_digest FROM xx_run_steps WHERE run_id=?').all(run.id);
    assert.equal(steps.length, 1);
    assert.equal(steps[0].kind, 'diagnosed');
    assert.equal(steps[0].signal, 'structure');
    assert.match(steps[0].draft_digest, /^[0-9a-f]{64}$/);
    // XX_EVALUATION 关闭时不得写复测事实（避免旧数据被伪造成策略样本）
    const verify = await post(`${base}/runs/${run.id}/verify`, { revision: run.revision, evidence: fixedEdges });
    const retest = await post(`${base}/runs/${run.id}/retest`, { revision: verify.body.run.revision });
    assert.equal(retest.status, 200);
    assert.equal(s.db.prepare('SELECT count(*) AS n FROM xx_retest_facts').get().n, 0);
  } finally { await s.close(); }
});