import test from 'node:test';
import assert from 'node:assert/strict';
import { selectSkill, teachingFor, SKILLS, SKILL_VERSION } from './skills.js';
import { BASELINE_SETTINGS, digestOfSettings, draftDigestOf, normalizeSettings, signalOf } from './hooks.js';

const row = (over = {}) => ({ passed: false, focus: 'carry', issues: [], cases: [], actualUnknown: false, ...over });
const failedCase = { inputs: { A: 0, B: 1, Cin: 1 }, expected: { S: 0, Cout: 1 }, actual: { S: 0, Cout: 0 }, passed: false };
const passedCase = { inputs: { A: 0, B: 0, Cin: 0 }, expected: { S: 0, Cout: 0 }, actual: { S: 0, Cout: 0 }, passed: true };

test('技能注册表按 04 的顺序选择，且只返回有限枚举', () => {
  assert.deepEqual([...SKILLS], ['restricted', 'resume', 'review', 'transfer', 'structure', 'counterexample', 'concept', 'clarify']);
  // restricted 优先级最高，压过一切运行状态
  assert.equal(selectSkill({ restricted: true, run: { status: 'retest_passed' }, report: row() }).skill, 'restricted');
  // 进行中的复测 → resume，而不是新建议
  assert.equal(selectSkill({ run: { status: 'retesting' }, report: row() }).skill, 'resume');
  // 已通过本轮复测 → review
  assert.equal(selectSkill({ run: { status: 'retest_passed' }, report: row({ passed: true }) }).skill, 'review');
  // 已修复且证据一致 → transfer
  assert.equal(selectSkill({ run: { status: 'repaired', repaired: true }, report: row({ passed: true }) }).skill, 'transfer');
  // 结构问题优先于反例
  assert.equal(selectSkill({ report: row({ issues: [{ message: '端口未连接' }], cases: [failedCase] }) }).skill, 'structure');
  // 未知输出也算结构问题，不当成 0 计算
  assert.equal(selectSkill({ report: row({ cases: [{ ...failedCase, actual: { S: 'unknown', Cout: 0 } }] }) }).skill, 'structure');
  // 存在有效失败行 → counterexample，并指向该行的零基索引
  const indexed = selectSkill({ report: row({ cases: [passedCase, passedCase, failedCase] }) });
  assert.equal(indexed.skill, 'counterexample');
  assert.equal(indexed.caseIndex, 2);
  // 无诊断意图 → concept
  assert.equal(selectSkill({}).skill, 'concept');
  // 事实不足 → clarify，不能凭计数猜连线
  assert.equal(selectSkill({ report: row({ cases: [] }) }).skill, 'clarify');
});

test('每个技能都带版本与前端可映射的动作枚举', () => {
  const actions = {};
  for (const scenario of [
    { restricted: true }, { run: { status: 'retesting' } }, { run: { status: 'retest_passed' } },
    { run: { status: 'repaired', repaired: true }, report: row({ passed: true }) },
    { report: row({ issues: [{}] }) }, { report: row({ cases: [failedCase] }) }, {}, { report: row({ cases: [] }) },
  ]) {
    const result = selectSkill(scenario);
    assert.equal(result.version, SKILL_VERSION);
    assert.ok(SKILLS.includes(result.skill));
    assert.equal(typeof result.action, 'string');
    actions[result.skill] = result.action;
  }
  assert.deepEqual(actions, {
    restricted: 'limited', resume: 'answer', review: 'summary', transfer: 'retest',
    structure: 'inspect', counterexample: 'compare', concept: 'explain', clarify: 'ask',
  });
});

test('teachingFor 派生 teaching 并标注为按当前规则回放', () => {
  const teaching = teachingFor({ status: 'diagnosed', repaired: 0 }, row({ cases: [failedCase] }));
  assert.equal(teaching.skill, 'counterexample');
  assert.equal(teaching.caseIndex, 0);
  assert.equal(teaching.replayed, true);
  assert.equal(teachingFor(null), null);
});

test('设置白名单只接受四个允许键的枚举值', () => {
  assert.deepEqual(normalizeSettings({}), { ...BASELINE_SETTINGS });
  assert.deepEqual(
    normalizeSettings({ explanationOrder: 'counterexample_first', nudgeAfter: 4, focusMode: 'node', hintTone: 'brief' }),
    { explanationOrder: 'counterexample_first', nudgeAfter: 4, focusMode: 'node', hintTone: 'brief' },
  );
  const rejected = normalizeSettings({ nudgeAfter: 5, hintTone: 'loud', script: 'rm -rf', endpoint: 'https://x' });
  assert.equal(rejected.nudgeAfter, 3);
  assert.equal(rejected.hintTone, 'standard');
  assert.ok(!('script' in rejected) && !('endpoint' in rejected));
  assert.equal(digestOfSettings(BASELINE_SETTINGS), digestOfSettings({ ...BASELINE_SETTINGS }));
  assert.notEqual(digestOfSettings(BASELINE_SETTINGS), digestOfSettings({ ...BASELINE_SETTINGS, hintTone: 'brief' }));
});

test('草稿摘要忽略连线顺序、坐标与姓名，只保留端点', () => {
  const a = { circuitEdges: [{ from: { nodeId: 'n1', portId: 'out' }, to: { nodeId: 'n2', portId: 'in' }, x: 10, label: '张三' }] };
  const b = { circuitEdges: [{ from: { nodeId: 'n1', portId: 'out' }, to: { nodeId: 'n2', portId: 'in' } }] };
  assert.equal(draftDigestOf(a), draftDigestOf(b));
  const c = { circuitEdges: [{ from: { nodeId: 'n2', portId: 'out' }, to: { nodeId: 'n1', portId: 'in' } }] };
  assert.notEqual(draftDigestOf(a), draftDigestOf(c));
});

test('检测信号归一化：结构优先，其次区分和位与进位', () => {
  assert.equal(signalOf({ passed: true, cases: [passedCase], issues: [] }), 'pass');
  assert.equal(signalOf({ cases: [failedCase], issues: [{ message: 'missing' }] }), 'structure');
  assert.equal(signalOf({ cases: [failedCase], issues: [], focus: 'carry' }), 'carry');
  const sumOnly = { inputs: {}, expected: { S: 1, Cout: 0 }, actual: { S: 0, Cout: 0 }, passed: false };
  assert.equal(signalOf({ cases: [sumOnly], issues: [], focus: 'sum' }), 'sum');
  assert.equal(signalOf(null), 'other');
});