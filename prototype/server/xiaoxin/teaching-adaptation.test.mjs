import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../app.js';
import { openDatabase, migrate, createUser, createClass, addStudentToClass } from '../db.js';
import { hashPassword } from '../auth.js';
import { FULL_ADDER_CIRCUIT } from '../../src/circuit/challengeCircuitModel.js';
import { inspectAdder } from '../learningCoach.js';
import { signalOf, draftDigestOf } from './hooks.js';

const ENV = {
  XX_RETRIEVAL: 'true', XX_PREFERENCES: 'true', XX_NUDGES: 'true',
  XX_EVALUATION: 'true', XX_POLICY_REVIEW: 'true', XX_POLICY_APPLY: 'true',
};
const BASELINE = { explanationOrder: 'concept_first', nudgeAfter: 3, focusMode: 'case', hintTone: 'standard' };

const keyOf = edge => `${edge.from.nodeId}.${edge.from.portId}>${edge.to.nodeId}.${edge.to.portId}`;
const baseEdges = () => FULL_ADDER_CIRCUIT.requiredEdges.map(edge => ({ from: { ...edge.from }, to: { ...edge.to } }));
const swapOutputs = () => {
  const edges = baseEdges();
  const sumKey = 'xor-2.s>sum-output.in', coutKey = 'carry-logic.out>cout-output.in';
  const sum = edges.find(edge => keyOf(edge) === sumKey), cout = edges.find(edge => keyOf(edge) === coutKey);
  return edges.map(edge => keyOf(edge) === sumKey ? { from: { ...cout.from }, to: { ...edge.to } }
    : keyOf(edge) === coutKey ? { from: { ...sum.from }, to: { ...edge.to } } : edge);
};
const rewire = (targetKey, source) => baseEdges().map(edge => keyOf(edge) === targetKey ? { from: { ...source }, to: { ...edge.to } } : edge);
// 四份结构完整但功能错误、同属 wiring 信号且草稿摘要互不相同的全加器夹具
const D1 = swapOutputs();
const D2 = rewire('input-a.out>xor-1.a', { nodeId: 'input-b', portId: 'out' });
const D3 = rewire('input-a.out>xor-1.a', { nodeId: 'input-cin', portId: 'out' });
const D4 = rewire('input-b.out>xor-1.b', { nodeId: 'input-cin', portId: 'out' });

test('夹具自检：结构无问题、同属 wiring 且草稿摘要互不相同', () => {
  const digests = [D1, D2, D3, D4].map(edges => {
    const report = inspectAdder({ circuitEdges: edges });
    assert.equal(report.issues.length, 0);
    assert.equal(report.passed, false);
    assert.equal(signalOf(report), 'wiring');
    return draftDigestOf({ circuitEdges: edges });
  });
  assert.equal(new Set(digests).size, 4);
});

async function setup({ requester = null, env = {}, now } = {}) {
  const db = openDatabase(':memory:');
  migrate(db);
  const passwordHash = await hashPassword('Teach123!');
  const users = {};
  for (const [username, role] of [['alice', 'student'], ['teacher', 'teacher']]) {
    users[username] = createUser(db, { username, role, displayName: username, passwordHash });
  }
  const classId = createClass(db, users.teacher.id, '教学适配班').id;
  addStudentToClass(db, classId, users.alice.id);
  const mergedEnv = { ...ENV, ...env };
  const app = createApp({
    db, serveStatic: false, logger: () => {},
    learningCoachOptions: { env: mergedEnv, ...(requester ? { requester } : {}), ...(now ? { now } : {}) },
    xiaoxinOptions: { env: mergedEnv, ...(now ? { now } : {}) },
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  async function request(path, { cookie, ...opts } = {}) {
    const res = await fetch(base + path, {
      ...opts,
      headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    });
    const isJson = res.headers.get('content-type')?.includes('json');
    return {
      status: res.status,
      body: isJson ? await res.json() : await res.text(),
      cookie: res.headers.get('set-cookie')?.split(';')[0],
    };
  }
  const cookies = {};
  for (const username of Object.keys(users)) {
    cookies[username] = (await request('/api/auth/login', { method: 'POST', body: JSON.stringify({ username, password: 'Teach123!' }) })).cookie;
  }
  return { db, request, cookies, users, classId, close: async () => { await new Promise(r => { server.close(r); server.closeAllConnections(); }); db.close(); } };
}

function setActivePolicy(s, settings) {
  const challengeId = 'full-adder', classId = s.classId;
  s.db.prepare("UPDATE xx_policies SET state='retired' WHERE class_id=? AND challenge_id=? AND skill='tutoring' AND state='active'").run(classId, challengeId);
  const version = Number(s.db.prepare("SELECT coalesce(max(version),0)+1 AS v FROM xx_policies WHERE class_id=? AND challenge_id=? AND skill='tutoring'").get(classId, challengeId).v);
  const info = s.db.prepare(
    `INSERT INTO xx_policies(class_id,challenge_id,skill,version,revision,base_version,state,settings_json,evidence_json,created_by,updated_at)
     VALUES(?,?,?,?,?,?,'active',?,'{}',?,?)`,
  ).run(classId, challengeId, 'tutoring', version, 1, version - 1, JSON.stringify(settings), s.users.teacher.id, new Date().toISOString());
  return Number(info.lastInsertRowid);
}
function retirePolicies(s) {
  s.db.prepare("UPDATE xx_policies SET state='retired' WHERE class_id=?").run(s.classId);
}

test('教师策略四参数①：explanationOrder 与 hintTone 按 run 快照生效，回退后恢复默认；学生风格偏好优先', async () => {
  const s = await setup();
  try {
    const base = '/api/student/learning-coach';
    const post = (path, body) => s.request(path, { cookie: s.cookies.alice, method: 'POST', body: JSON.stringify(body) });
    const diagnose = edges => post(base + '/diagnose', { challengeId: 'full-adder', classId: s.classId, evidence: { circuitEdges: edges } });
    const readHints = async run => {
      const details = [];
      for (let level = 1; level <= 4; level += 1) {
        const response = await post(`${base}/runs/${run.id}/hint`, { revision: run.revision, level });
        assert.equal(response.status, 200);
        run = response.body.run;
        details.push(run.hints[level - 1]);
      }
      return details;
    };

    // 基线（无教师策略）
    let run = (await diagnose(D1)).body.run;
    assert.equal(run.policy.version, 0);
    assert.equal(run.policy.source, 'baseline');
    assert.ok(!run.plan.explanation.startsWith('先看反例：'));
    const standardHints = await readHints(run);
    assert.deepEqual(standardHints.map(hint => hint.level), [1, 2, 3, 4]);

    // 发布策略 v1：反例优先 + 精简提示 + nudgeAfter=4 + node 聚焦
    const v1 = setActivePolicy(s, { explanationOrder: 'counterexample_first', nudgeAfter: 4, focusMode: 'node', hintTone: 'brief' });
    let counterRun = (await diagnose(D1)).body.run;
    assert.equal(counterRun.policy.version, 1);
    assert.equal(counterRun.policy.policyId, v1);
    assert.deepEqual(counterRun.policy.settings, { explanationOrder: 'counterexample_first', nudgeAfter: 4, focusMode: 'node', hintTone: 'brief' });
    assert.ok(counterRun.plan.explanation.startsWith('先看反例：'), 'counterexample_first 首段应先给反例：' + counterRun.plan.explanation);
    assert.match(counterRun.plan.explanation, /实际.*预期/);
    assert.equal(counterRun.plan.teachingOrder, 'counterexample_first');
    const briefHints = await readHints(counterRun);
    for (let index = 0; index < 4; index += 1) {
      assert.equal(briefHints[index].title, standardHints[index].title, '提示层级边界保持一致');
      assert.ok(briefHints[index].detail.length < standardHints[index].detail.length, `level ${index + 1} brief 应更短`);
    }
    assert.match(briefHints[1].detail, /输入.*实际.*预期/, '精简提示仍保留关键反例证据');
    // 快照已与 run 同事务落库
    const saved = s.db.prepare('SELECT policy_id,policy_version,effective_json FROM xx_run_policy WHERE run_id=?').get(counterRun.id);
    assert.equal(saved.policy_version, 1);
    assert.equal(saved.policy_id, v1);
    const latest = await s.request(`${base}?challengeId=full-adder`, { cookie: s.cookies.alice });
    assert.equal(latest.body.latest.policy.version, 1);
    assert.equal(latest.body.latest.policy.settings.hintTone, 'brief');

    // 回退到 0：后续新 run 回到系统默认
    retirePolicies(s);
    const defaultRun = (await diagnose(D1)).body.run;
    assert.equal(defaultRun.policy.version, 0);
    assert.ok(!defaultRun.plan.explanation.startsWith('先看反例：'));

    // 学生表达偏好优先于教师策略：课程 example_first → 实验 question_first → 撤销实验回落课程
    setActivePolicy(s, { ...BASELINE, explanationOrder: 'counterexample_first' });
    assert.equal((await s.request('/api/student/xiaoxin/preferences/style', {
      cookie: s.cookies.alice, method: 'PUT',
      body: JSON.stringify({ scope: 'course', value: 'example_first', expectedVersion: 0, confirmed: true, source: 'settings' }),
    })).status, 201);
    const exampleRun = (await diagnose(D1)).body.run;
    assert.ok(exampleRun.plan.explanation.startsWith('先看一个例子：'), exampleRun.plan.explanation);
    assert.equal(exampleRun.plan.teachingOrder, 'example_first');
    assert.equal((await s.request('/api/student/xiaoxin/preferences/style', {
      cookie: s.cookies.alice, method: 'PUT',
      body: JSON.stringify({ scope: 'full-adder', value: 'question_first', expectedVersion: 0, confirmed: true, source: 'settings' }),
    })).status, 201);
    const questionRun = (await diagnose(D1)).body.run;
    assert.ok(questionRun.plan.explanation.startsWith('先想一想：'), questionRun.plan.explanation);
    assert.equal(questionRun.plan.teachingOrder, 'question_first');
    // 撤销实验偏好后回到课程 example_first
    const items = (await s.request('/api/student/xiaoxin/preferences', { cookie: s.cookies.alice })).body.items;
    const experimentStyle = items.find(item => item.key === 'style' && item.scope === 'full-adder');
    assert.equal((await s.request('/api/student/xiaoxin/preferences/style/revoke', {
      cookie: s.cookies.alice, method: 'POST',
      body: JSON.stringify({ scope: 'full-adder', expectedVersion: experimentStyle.version }),
    })).status, 200);
    const fallbackRun = (await diagnose(D1)).body.run;
    assert.ok(fallbackRun.plan.explanation.startsWith('先看一个例子：'), fallbackRun.plan.explanation);
  } finally { await s.close(); }
});

test('教师策略四参数②③：nudgeAfter=4 第四次才签发，阈值 3 第三次签发；关闭偏好仍生效', async () => {
  let clock = Date.parse('2026-12-14T02:00:00.000Z');
  const s = await setup({ now: () => clock });
  try {
    const base = '/api/student/learning-coach';
    const post = (path, body, cookie = s.cookies.alice) => s.request(path, { cookie, method: 'POST', body: JSON.stringify(body) });
    const claim = (run, revision = run.revision) => post('/api/student/xiaoxin/nudges/claim', { runId: run.id, revision });
    // 学生开启主动提示
    assert.equal((await s.request('/api/student/xiaoxin/preferences/nudge', {
      cookie: s.cookies.alice, method: 'PUT',
      body: JSON.stringify({ scope: 'course', value: 'on', expectedVersion: 0, confirmed: true, source: 'settings' }),
    })).status, 201);

    const buildRun = async drafts => {
      let run = (await post(base + '/diagnose', { challengeId: 'full-adder', classId: s.classId, evidence: { circuitEdges: drafts[0] } })).body.run;
      for (const draft of drafts.slice(1)) {
        const response = await post(`${base}/runs/${run.id}/verify`, { revision: run.revision, evidence: { circuitEdges: draft } });
        assert.equal(response.status, 200);
        run = response.body.run;
      }
      return run;
    };

    // 基线阈值 3：三条同类记录第三次签发
    const runThree = await buildRun([D1, D2, D3]);
    const offeredThree = await claim(runThree);
    assert.equal(offeredThree.status, 201);
    assert.equal(offeredThree.body.offered, true);
    assert.equal(offeredThree.body.signal, 'wiring');

    // 发布 nudgeAfter=4：三条同类记录不签发，第四次才签发
    setActivePolicy(s, { ...BASELINE, nudgeAfter: 4 });
    clock += 11 * 60 * 1000;
    let runFour = await buildRun([D1, D2, D3]);
    assert.equal(runFour.policy.settings.nudgeAfter, 4);
    const early = await claim(runFour);
    assert.equal(early.status, 200);
    assert.deepEqual(early.body, { offered: false, reason: 'steps' });
    const verify4 = await post(`${base}/runs/${runFour.id}/verify`, { revision: runFour.revision, evidence: { circuitEdges: D4 } });
    assert.equal(verify4.status, 200);
    runFour = verify4.body.run;
    const offeredFour = await claim(runFour);
    assert.equal(offeredFour.status, 201);
    assert.equal(offeredFour.body.offered, true);
    assert.equal(offeredFour.body.signal, 'wiring');

    // 关闭偏好后即使满足阈值也不签发
    const items = (await s.request('/api/student/xiaoxin/preferences', { cookie: s.cookies.alice })).body.items;
    const nudgeItem = items.find(item => item.key === 'nudge' && item.scope === 'course');
    assert.equal((await post('/api/student/xiaoxin/preferences/nudge/revoke', { scope: 'course', expectedVersion: nudgeItem.version })).status, 200);
    clock += 11 * 60 * 1000;
    const runOff = await buildRun([D1, D2, D3, D4]);
    const off = await claim(runOff);
    assert.equal(off.status, 200);
    assert.deepEqual(off.body, { offered: false, reason: 'disabled' });
  } finally { await s.close(); }
});

test('教师策略四参数④：模型等待中发布新策略，在途 run 沿用旧快照，之后新开 run 使用新版本', async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let enteredResolve;
  const entered = new Promise(resolve => { enteredResolve = resolve; });
  let calls = 0;
  const requester = async (config, messages) => {
    calls += 1;
    if (calls === 1) { enteredResolve(); await gate; }
    const gotToolResult = messages.some(message => String(message.content ?? '').includes('工具结果'));
    return gotToolResult
      ? JSON.stringify({ tool: 'propose_remediation', args: { sourceIds: ['adder-meaning-v1'], explanation: '进位路径可能没有完整传播，先核对两条路径的输入。' } })
      : JSON.stringify({ tool: 'lookup_course_sources', args: { sourceIds: ['adder-meaning-v1'] } });
  };
  const s = await setup({ requester, env: { DEEPSEEK_API_KEY: 'test-key' } });
  try {
    const base = '/api/student/learning-coach';
    const post = (path, body) => s.request(path, { cookie: s.cookies.alice, method: 'POST', body: JSON.stringify(body) });
    const v1Settings = { explanationOrder: 'counterexample_first', nudgeAfter: 4, focusMode: 'node', hintTone: 'brief' };
    const v1 = setActivePolicy(s, v1Settings);

    const pendingDiagnose = post(base + '/diagnose', {
      challengeId: 'full-adder', classId: s.classId, consent: 'selected-circuit-evidence', evidence: { circuitEdges: D1 },
    });
    await entered;
    // 模型等待期间发布新版本 v2
    const v2Settings = { explanationOrder: 'concept_first', nudgeAfter: 3, focusMode: 'case', hintTone: 'standard' };
    const v2 = setActivePolicy(s, v2Settings);
    assert.notEqual(v1, v2);
    release();
    const first = await pendingDiagnose;
    assert.equal(first.status, 201);
    const inFlight = first.body.run;
    assert.equal(inFlight.plan.source, 'ai', '模拟模型规划应通过校验');
    assert.equal(inFlight.policy.version, 1, '在途 run 保留发布时的版本');
    assert.equal(inFlight.policy.policyId, v1);
    assert.deepEqual(inFlight.policy.settings, v1Settings);
    assert.ok(inFlight.plan.explanation.startsWith('先看反例：'), '在途 run 输出与旧快照一致');
    const stored = s.db.prepare('SELECT policy_id,policy_version,effective_json FROM xx_run_policy WHERE run_id=?').get(inFlight.id);
    assert.equal(stored.policy_id, v1);
    assert.equal(stored.policy_version, 1);
    assert.deepEqual(JSON.parse(stored.effective_json), v1Settings);

    // 该 run 后续提示继续使用旧快照的 hintTone=brief
    const oldHint = await post(`${base}/runs/${inFlight.id}/hint`, { revision: inFlight.revision, level: 1 });
    assert.equal(oldHint.status, 200);
    assert.equal(oldHint.body.run.policy.version, 1);
    const briefDetail = oldHint.body.run.hints[0].detail;

    // 之后新开的 run 接到已发布版本 v2
    const second = await post(base + '/diagnose', {
      challengeId: 'full-adder', classId: s.classId, consent: 'selected-circuit-evidence', evidence: { circuitEdges: D1 },
    });
    const next = second.body.run;
    assert.equal(second.status, 201);
    assert.equal(next.policy.version, 2);
    assert.equal(next.policy.policyId, v2);
    assert.deepEqual(next.policy.settings, v2Settings);
    assert.ok(!next.plan.explanation.startsWith('先看反例：'), '新 run 按新策略 default concept_first 输出');
    const newHint = await post(`${base}/runs/${next.id}/hint`, { revision: next.revision, level: 1 });
    assert.equal(newHint.status, 200);
    assert.ok(newHint.body.run.hints[0].detail.length > briefDetail.length, '新 run 使用 standard 详略');
  } finally { await s.close(); }
});
