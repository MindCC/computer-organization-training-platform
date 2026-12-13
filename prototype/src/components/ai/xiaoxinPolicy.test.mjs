// 覆盖 xiaoxinPolicy.js 的全部分支与优先级边界。
// 对照基线：deliverables/xiaoxin-v2/reference/policy.mjs（逐分支语义一致）。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FACES, STEPS, PRIMARY_ACTIONS, SUCCESS_RESET_MS, SLEEP_AFTER_MS,
  nextStep, avatar, primaryAction, isFace, isStep,
} from './xiaoxinPolicy.js';

const run = (overrides = {}) => ({ revision: 2, status: 'diagnosed', ...overrides });
const diag = overrides => ({ diagnosis: { cases: [], ...overrides } });
const passedRow = { input: { a: 0 }, expected: { s: 0 }, actual: { s: 0 }, passed: true };
const failedRow = { input: { a: 1 }, expected: { s: 0, cout: 1 }, actual: { s: 0, cout: 0 }, passed: false };

/* ───────────────────────── nextStep：优先级链 ───────────────────────── */

test('nextStep 优先级：blocked > busy > conflict > unsupported > 空 run', () => {
  assert.equal(nextStep({ blocked: true, busy: true, conflict: true, unsupported: true }), 'blocked');
  assert.equal(nextStep({ busy: true, conflict: true, unsupported: true, run: run() }), 'wait');
  assert.equal(nextStep({ conflict: true, unsupported: true, run: run() }), 'reload');
  assert.equal(nextStep({ unsupported: true, run: run() }), 'concept');
  assert.equal(nextStep({ unsupported: true }), 'concept');
  assert.equal(nextStep(), 'diagnose');
  assert.equal(nextStep({ run: null }), 'diagnose');
});

test('nextStep：revision 非法或缺失一律 reload', () => {
  for (const revision of [0, -1, 1.5, NaN, Infinity, '2', undefined, null]) {
    assert.equal(nextStep({ run: run({ revision }) }), 'reload', `revision=${String(revision)}`);
  }
  assert.equal(nextStep({ run: { status: 'diagnosed' } }), 'reload');
});

test('nextStep：retesting → resume（不受 stale/repaired 影响）', () => {
  assert.equal(nextStep({ run: run({ status: 'retesting' }) }), 'resume');
  assert.equal(nextStep({ run: run({ status: 'retesting', repaired: true }) }), 'resume');
  assert.equal(nextStep({ run: run({ status: 'retesting' }), stale: true }), 'resume');
});

test('nextStep：retest_passed 分流 summary / newRun', () => {
  assert.equal(nextStep({ run: run({ status: 'retest_passed' }) }), 'summary');
  assert.equal(nextStep({ run: run({ status: 'retest_passed' }), stale: true }), 'newRun');
});

test('nextStep：未列出的 status 全部 reload', () => {
  for (const status of ['pending', 'verified', 'retest_submitted', 'done', '', undefined, 123]) {
    assert.equal(nextStep({ run: run({ status }) }), 'reload', `status=${String(status)}`);
  }
});

test('nextStep：stale 先于 repaired（诊断区之外还留在 verified 的成功态之外）', () => {
  assert.equal(nextStep({ run: run(), stale: true }), 'verify');
  assert.equal(nextStep({ run: run({ status: 'repaired' }), stale: true }), 'verify');
  assert.equal(nextStep({ run: run({ status: 'retest_failed' }), stale: true }), 'verify');
  assert.equal(nextStep({ run: run({ status: 'retest_failed', repaired: true }), stale: true }), 'verify');
});

test('nextStep：repaired 分支按 status 给 retest / retry', () => {
  assert.equal(nextStep({ run: run({ status: 'diagnosed', repaired: true }) }), 'retest');
  assert.equal(nextStep({ run: run({ status: 'repaired', repaired: true }) }), 'retest');
  assert.equal(nextStep({ run: run({ status: 'retest_failed', repaired: true }) }), 'retry');
});

test('nextStep：status=repaired 但未 repaired 标志 → reload（不冒充可复测）', () => {
  assert.equal(nextStep({ run: run({ status: 'repaired' }) }), 'reload');
  assert.equal(nextStep({ run: run({ status: 'retest_failed' }) }), 'reload');
});

test('nextStep：diagnosed 有结构问题优先 structure', () => {
  const r = { ...run(), ...diag({ issues: ['端口 P2 未连接'] }) };
  assert.equal(nextStep({ run: r }), 'structure');
});

test('nextStep：cases 缺失 / 空数组 / 非数组 → clarify', () => {
  assert.equal(nextStep({ run: run() }), 'clarify');
  assert.equal(nextStep({ run: { ...run(), diagnosis: {} } }), 'clarify');
  assert.equal(nextStep({ run: { ...run(), diagnosis: { cases: [] } } }), 'clarify');
  assert.equal(nextStep({ run: { ...run(), diagnosis: { cases: null } } }), 'clarify');
  assert.equal(nextStep({ run: { ...run(), diagnosis: { cases: { length: 1 } } } }), 'clarify');
});

test('nextStep：任一 actual 为 unknown → structure（先于失败行）', () => {
  const unknownRow = { input: { a: 1 }, expected: { s: 0 }, actual: { s: 'unknown' }, passed: false };
  assert.equal(nextStep({ run: { ...run(), ...diag({ cases: [passedRow, unknownRow] }) } }), 'structure');
  // actual 缺失或非对象不算 unknown
  assert.equal(nextStep({ run: { ...run(), ...diag({ cases: [passedRow, { input: {}, expected: {}, passed: true }] }) } }), 'clarify');
  assert.equal(nextStep({ run: { ...run(), ...diag({ cases: [null, passedRow] }) } }), 'clarify');
});

test('nextStep：有失败行 → counterexample，全通过 → clarify', () => {
  assert.equal(nextStep({ run: { ...run(), ...diag({ cases: [passedRow, failedRow] }) } }), 'counterexample');
  assert.equal(nextStep({ run: { ...run(), ...diag({ cases: [passedRow, { ...passedRow, passed: undefined }] }) } }), 'clarify');
  assert.equal(nextStep({ run: { ...run(), ...diag({ cases: [passedRow, { ...passedRow, passed: false }] }) } }), 'counterexample');
});

test('nextStep：结构问题优先于 unknown，unknown 优先于失败行', () => {
  const unknownRow = { expected: { s: 0 }, actual: { s: 'unknown' }, passed: false };
  assert.equal(nextStep({ run: { ...run(), ...diag({ issues: ['悬空'], cases: [unknownRow] }) } }), 'structure');
  assert.equal(nextStep({ run: { ...run(), ...diag({ cases: [failedRow, unknownRow] }) } }), 'structure');
});

test('nextStep：undefined 与 null 入参不抛错', () => {
  assert.equal(nextStep({ run: undefined }), 'diagnose');
  assert.equal(nextStep({ run: run(), blocked: 0, busy: 0 }), 'clarify');
});

/* ───────────────────────── avatar：优先级链 ───────────────────────── */

test('avatar：pending 映射到 checking / searching / thinking', () => {
  assert.equal(avatar({ pending: 'diagnose' }), 'checking');
  assert.equal(avatar({ pending: 'verify' }), 'checking');
  assert.equal(avatar({ pending: 'lookup' }), 'searching');
  assert.equal(avatar({ pending: 'chat' }), 'thinking');
  assert.equal(avatar({ pending: true }), 'thinking');
});

test('avatar：pending 压过 error / stale / verified / typing', () => {
  assert.equal(avatar({ pending: 'lookup', error: true, stale: true, verified: true, typing: true }), 'searching');
});

test('avatar：error > stale > needsWork > verified > typing > sleep', () => {
  assert.equal(avatar({ error: true, stale: true, needsWork: true, verified: true, typing: true }), 'error');
  assert.equal(avatar({ stale: true, needsWork: true, verified: true, typing: true }), 'idle');
  assert.equal(avatar({ needsWork: true, verified: true, typing: true }), 'attention');
  assert.equal(avatar({ verified: true, typing: true }), 'success');
  assert.equal(avatar({ typing: true, asleep: true }), 'listening');
  assert.equal(avatar({ asleep: true }), 'sleep');
});

test('avatar：空入参 → idle，剩余全部为白名单成员', () => {
  assert.equal(avatar(), 'idle');
  assert.equal(avatar({}), 'idle');
  for (const args of [{ pending: 'refresh' }, { error: true }, { verified: true }, { needsWork: true }, { typing: true }, { asleep: true }]) {
    assert.ok(FACES.includes(avatar(args)));
  }
});

/* ───────────────────────── primaryAction ───────────────────────── */

test('primaryAction：覆盖全部 14 个 step 且都有非空文案与 kind', () => {
  assert.equal(STEPS.length, 14);
  for (const step of STEPS) {
    const action = primaryAction(step);
    assert.deepEqual(Object.keys(action).sort(), ['kind', 'label']);
    assert.ok(action.label.length > 0, `${step} 缺少文案`);
    assert.ok(action.kind.length > 0, `${step} 缺少 kind`);
    assert.deepEqual(action, primaryAction(step));
  }
});

test('primaryAction：逐条对齐 02 第 3 步的映射语义', () => {
  assert.equal(primaryAction('blocked').kind, 'restricted');
  assert.equal(primaryAction('wait').kind, 'busy');
  assert.equal(primaryAction('reload').kind, 'reload');
  assert.equal(primaryAction('concept').kind, 'concept');
  assert.equal(primaryAction('clarify').kind, 'ask');
  assert.equal(primaryAction('diagnose').kind, 'diagnose');
  assert.equal(primaryAction('structure').kind, 'inspect');
  assert.equal(primaryAction('counterexample').kind, 'compare');
  assert.equal(primaryAction('verify').kind, 'verify');
  assert.equal(primaryAction('retest').kind, 'retest');
  assert.equal(primaryAction('retry').kind, 'retry');
  assert.equal(primaryAction('resume').kind, 'resume');
  assert.equal(primaryAction('summary').kind, 'summary');
  assert.equal(primaryAction('newRun').kind, 'newRun');
});

test('primaryAction：未知 / 空 step 回落 clarify，且不改动共享常量', () => {
  const fallback = { label: PRIMARY_ACTIONS.clarify.label, kind: 'ask' };
  assert.deepEqual(primaryAction('nope'), fallback);
  assert.deepEqual(primaryAction(undefined), fallback);
  assert.deepEqual(primaryAction(null), fallback);
  assert.deepEqual(primaryAction(''), fallback);
  const mutationTarget = primaryAction('verify');
  mutationTarget.label = '被改了';
  assert.equal(primaryAction('verify').label, PRIMARY_ACTIONS.verify.label);
  assert.ok(Object.isFrozen(PRIMARY_ACTIONS));
});

/* ───────────────────────── 枚举与常量 ───────────────────────── */

test('枚举：FACES 是 9 个素材名，STEPS 无重复', () => {
  assert.deepEqual([...FACES].sort(), [
    'attention', 'checking', 'error', 'idle', 'listening', 'searching', 'sleep', 'success', 'thinking',
  ]);
  assert.equal(new Set(STEPS).size, STEPS.length);
  for (const step of STEPS) assert.ok(isStep(step));
  assert.ok(!isStep('unknown-step'));
  assert.ok(isFace('idle'));
  assert.ok(!isFace('hero'));
});

test('常量：成功复位 1.6 秒、休眠 90 秒', () => {
  assert.equal(SUCCESS_RESET_MS, 1600);
  assert.equal(SLEEP_AFTER_MS, 90_000);
});

test('nextStep 输出永远落在 STEPS 内（穷举 status × 标志位组合）', () => {
  const statuses = ['diagnosed', 'repaired', 'retest_failed', 'retesting', 'retest_passed', 'other'];
  for (const status of statuses) {
    for (const repaired of [true, false]) {
      for (const stale of [true, false]) {
        for (const busy of [true, false]) {
          for (const conflict of [true, false]) {
            for (const unsupported of [true, false]) {
              for (const blocked of [true, false]) {
                for (const cases of [[], [passedRow], [failedRow]]) {
                  const step = nextStep({
                    run: { revision: 3, status, repaired, diagnosis: { cases } },
                    stale, busy, conflict, unsupported, blocked,
                  });
                  assert.ok(STEPS.includes(step), `意外输出 ${step}`);
                  assert.ok(primaryAction(step).label);
                }
              }
            }
          }
        }
      }
    }
  }
});