import test from 'node:test';
import assert from 'node:assert/strict';
import { nudgeFocusCommand, resolveFocus, firstFailingCase } from './labFocus.js';
import { nudgeClosePlan } from './nudgePreference.js';
import { fingerprintOf } from '../useLearningCoach.js';

const evidence = {
  mode: 'fixed',
  circuitEdges: [{ from: { nodeId: 'xor-1', portId: 's' }, to: { nodeId: 'xor-2', portId: 'a' } }],
};
const run = {
  id: 5,
  revision: 2,
  challengeId: 'full-adder',
  diagnosis: {
    evidence,
    cases: [{ passed: true }, { passed: false }],
    missing: [{ from: { nodeId: 'xor-1', portId: 's' }, to: { nodeId: 'sum-output', portId: 'in' } }],
  },
};

test('提示定位命令：node 模式取缺失连线端点，指纹过期或目标缺失回到首个失败行', () => {
  const model = { nodes: [{ id: 'xor-1' }, { id: 'xor-2' }] };
  assert.equal(firstFailingCase(run), 1);
  const command = nudgeFocusCommand({ run, focusMode: 'node' });
  assert.equal(command.targetType, 'node');
  assert.equal(command.targetId, 'xor-1');
  assert.equal(command.fingerprint, fingerprintOf(evidence));

  const ok = resolveFocus({ command, model, run, liveFingerprint: fingerprintOf(evidence) });
  assert.equal(ok.targetType, 'node');
  assert.equal(ok.targetId, 'xor-1');

  const stale = resolveFocus({ command, model, run, liveFingerprint: fingerprintOf({ ...evidence, circuitEdges: [] }) });
  assert.equal(stale.fallback, 'case');
  assert.equal(stale.reason, 'stale');
  assert.equal(stale.targetId, 1);

  const noModel = resolveFocus({ command, model: { nodes: [] }, run, liveFingerprint: fingerprintOf(evidence) });
  assert.equal(noModel.fallback, 'case');
  assert.equal(noModel.reason, 'missing-model');
  assert.equal(noModel.targetId, 1);
});

test('提示定位命令：case 模式或没有缺失连线时聚焦首个失败行', () => {
  const byCase = nudgeFocusCommand({ run, focusMode: 'case' });
  assert.equal(byCase.targetType, 'case');
  assert.equal(byCase.targetId, 1);
  const noMissing = nudgeFocusCommand({ run: { ...run, diagnosis: { ...run.diagnosis, missing: [] } }, focusMode: 'node' });
  assert.equal(noMissing.targetType, 'case');
  assert.equal(noMissing.targetId, 1);
  assert.equal(nudgeFocusCommand({ run: null }), null);
});

test('关闭主动提示：实验级开启覆盖课程级，撤销后回落课程级，首次从版本 0 开始', () => {
  const items = [
    { key: 'nudge', scope: 'course', value: 'on', version: 3, revokedAt: null },
    { key: 'nudge', scope: 'full-adder', value: 'on', version: 2, revokedAt: null },
  ];
  assert.deepEqual(nudgeClosePlan(items, 'full-adder'), { scope: 'full-adder', expectedVersion: 2 });
  assert.deepEqual(nudgeClosePlan([{ key: 'nudge', scope: 'course', value: 'on', version: 3 }, { key: 'nudge', scope: 'full-adder', value: null, version: 2, revokedAt: '2026-01-01' }], 'full-adder'), { scope: 'course', expectedVersion: 3 });
  assert.deepEqual(nudgeClosePlan([], 'full-adder'), { scope: 'course', expectedVersion: 0 });
});
