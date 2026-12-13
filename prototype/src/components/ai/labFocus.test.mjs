// labFocus 单测：合法节点 / 缺失节点 / 过期草稿 / 非法 targetType，外加不改连线的证明。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FOCUS_TARGET_TYPES, HIGHLIGHT_MS, resolveFocus, firstFailingCase, isStaleCommand, isResolved, highlightDuration,
} from './labFocus.js';

const model = () => ({
  id: 'full-adder',
  nodes: [
    { id: 'A', type: 'input', outputs: [{ id: 'out' }] },
    { id: 'B', type: 'input', outputs: [{ id: 'out' }] },
    { id: 'XOR1', type: 'xor', inputs: [{ id: 'a' }, { id: 'b' }], outputs: ['s', 'p'] },
    { id: 'AND1', type: 'and', inputs: ['a', 'b'], outputs: ['c'] },
  ],
  edges: [{ from: { nodeId: 'A', portId: 'out' }, to: { nodeId: 'XOR1', portId: 'a' } }],
});

const run = (overrides = {}) => ({
  id: 7,
  revision: 4,
  status: 'diagnosed',
  diagnosis: {
    cases: [
      { input: { a: 0, b: 0, cin: 0 }, expected: { s: 0, cout: 0 }, actual: { s: 0, cout: 0 }, passed: true },
      { input: { a: 0, b: 1, cin: 1 }, expected: { s: 0, cout: 1 }, actual: { s: 0, cout: 0 }, passed: false, caseKey: 'c-011' },
      { input: { a: 1, b: 1, cin: 1 }, expected: { s: 1, cout: 1 }, actual: { s: 1, cout: 0 }, passed: false },
    ],
  },
  ...overrides,
});

const command = (overrides = {}) => ({
  challengeId: 'full-adder', runId: 7, revision: 4, targetType: 'node', targetId: 'XOR1', ...overrides,
});

/* ───────────── 合法落点 ───────────── */

test('合法节点：当前模型里存在的节点直接落点', () => {
  assert.deepEqual(resolveFocus({ command: command(), model: model(), run: run() }), {
    targetType: 'node', targetId: 'XOR1', reason: 'live-node',
  });
});

test('合法端口：nodeId:portId 必须两端都在模型里', () => {
  assert.deepEqual(
    resolveFocus({ command: command({ targetType: 'port', targetId: 'XOR1:a' }), model: model(), run: run() }),
    { targetType: 'port', targetId: 'XOR1:a', reason: 'live-port' },
  );
  assert.deepEqual(
    resolveFocus({ command: command({ targetType: 'port', targetId: 'AND1:c' }), model: model(), run: run() }),
    { targetType: 'port', targetId: 'AND1:c', reason: 'live-port' },
  );
});

test('合法 case：索引与 caseKey 都能落到实际失败行', () => {
  assert.deepEqual(
    resolveFocus({ command: command({ targetType: 'case', targetId: 1 }), model: model(), run: run() }),
    { targetType: 'case', targetId: 1, reason: 'case-row' },
  );
  assert.deepEqual(
    resolveFocus({ command: command({ targetType: 'case', targetId: 'c-011' }), model: model(), run: run() }),
    { targetType: 'case', targetId: 1, reason: 'case-row' },
  );
  assert.equal(resolveFocus({ command: command({ targetType: 'case', targetId: '2' }), model: model(), run: run() }).targetId, 2);
});

/* ───────────── 缺失节点 / 端口 / case ───────────── */

test('缺失节点：模型里没有 → 退回反例行，不猜', () => {
  const result = resolveFocus({ command: command({ targetId: 'NOR9' }), model: model(), run: run() });
  assert.equal(result.fallback, 'case');
  assert.equal(result.reason, 'missing-node');
  assert.equal(result.targetId, 1);
  assert.ok(!('targetType' in result));
});

test('缺失节点：模型为空或没有 nodes → missing-model', () => {
  assert.equal(resolveFocus({ command: command(), model: null, run: run() }).reason, 'missing-model');
  assert.equal(resolveFocus({ command: command(), model: { nodes: [] }, run: run() }).reason, 'missing-model');
  assert.equal(resolveFocus({ command: command(), model: { nodes: 'bad' }, run: run() }).reason, 'missing-model');
});

test('缺失端口：节点存在但端口不存在 → missing-port', () => {
  assert.equal(resolveFocus({ command: command({ targetType: 'port', targetId: 'XOR1:zzz' }), model: model(), run: run() }).reason, 'missing-port');
  assert.equal(resolveFocus({ command: command({ targetType: 'port', targetId: 'NOR9:a' }), model: model(), run: run() }).reason, 'missing-port');
  assert.equal(resolveFocus({ command: command({ targetType: 'port', targetId: 'XOR1' }), model: model(), run: run() }).reason, 'missing-port');
});

test('缺失 case：越界 / 未知 key / 无诊断 → 退回第一条失败行或 null', () => {
  assert.equal(resolveFocus({ command: command({ targetType: 'case', targetId: 99 }), model: model(), run: run() }).reason, 'missing-case');
  assert.equal(resolveFocus({ command: command({ targetType: 'case', targetId: 'nope' }), model: model(), run: run() }).reason, 'missing-case');
  const noRun = resolveFocus({ command: command({ targetType: 'case', targetId: 0 }), model: model(), run: null });
  assert.equal(noRun.fallback, 'case');
  assert.equal(noRun.reason, 'missing-case');
  assert.equal(noRun.targetId, null);
});

/* ───────────── 过期草稿 ───────────── */

test('过期草稿：指纹不符 → reason=stale 且不给落点', () => {
  const result = resolveFocus({
    command: command({ fingerprint: 'fp-old' }),
    model: model(), run: run(), liveFingerprint: 'fp-new',
  });
  assert.equal(result.reason, 'stale');
  assert.equal(result.stale, true);
  assert.equal(result.fallback, 'case');
  assert.equal(result.targetId, 1);
  assert.equal(isResolved(result), false);
});

test('过期草稿：revision 与当前 run 不一致 → stale', () => {
  const result = resolveFocus({ command: command({ revision: 3 }), model: model(), run: run({ revision: 4 }) });
  assert.equal(result.reason, 'stale');
  assert.equal(result.stale, true);
});

test('过期草稿：runId 与当前 run 不一致 → stale（不跨 run 落点）', () => {
  const result = resolveFocus({ command: command({ runId: 6 }), model: model(), run: run({ id: 7 }) });
  assert.equal(result.reason, 'stale');
});

test('指纹一致时不误判 stale；缺指纹不谎报 stale', () => {
  assert.equal(
    resolveFocus({ command: command({ fingerprint: 'fp' }), model: model(), run: run(), liveFingerprint: 'fp' }).reason,
    'live-node',
  );
  assert.equal(resolveFocus({ command: command(), model: model(), run: run(), liveFingerprint: 'fp-new' }).reason, 'live-node');
  assert.equal(isStaleCommand({ command: null }), true);
  assert.equal(isStaleCommand({ command: command(), run: { id: 7, revision: 4 } }), false);
});

test('命令自带的 liveFingerprint 优先于入参', () => {
  assert.equal(
    resolveFocus({ command: command({ fingerprint: 'a', liveFingerprint: 'a' }), model: model(), run: run(), liveFingerprint: 'b' }).reason,
    'live-node',
  );
  assert.equal(
    resolveFocus({ command: command({ fingerprint: 'a', liveFingerprint: 'b' }), model: model(), run: run(), liveFingerprint: 'a' }).reason,
    'stale',
  );
});

/* ───────────── 非法输入 ───────────── */

test('非法 targetType：wire / 自由文本 / 空值全部退回反例行', () => {
  for (const targetType of ['wire', 'edge', 'text', '', null, undefined, 1, {}]) {
    const result = resolveFocus({ command: command({ targetType }), model: model(), run: run() });
    assert.equal(result.fallback, 'case', `targetType=${String(targetType)}`);
    assert.equal(result.reason, 'invalid-target-type');
    assert.equal(result.targetId, 1);
  }
});

test('缺少命令对象不抛错', () => {
  assert.equal(resolveFocus().reason, 'missing-command');
  assert.equal(resolveFocus({ command: null, run: run() }).targetId, 1);
  assert.equal(resolveFocus({ command: 'XOR1', run: run() }).reason, 'missing-command');
});

test('targetType 白名单只有 node / port / case', () => {
  assert.deepEqual([...FOCUS_TARGET_TYPES], ['node', 'port', 'case']);
});

/* ───────────── 副作用与口径 ───────────── */

test('绝不改连线：输入模型与 run 在调用前后逐字节一致', () => {
  const before = JSON.stringify({ model: model(), run: run() });
  const m = model();
  const r = run();
  resolveFocus({ command: command(), model: m, run: r });
  resolveFocus({ command: command({ targetType: 'port', targetId: 'NOPE:p' }), model: m, run: r });
  resolveFocus({ command: command({ revision: 1 }), model: m, run: r });
  assert.equal(JSON.stringify({ model: m, run: r }), before);
  assert.equal(m.edges.length, 1);
});

test('firstFailingCase 与 highlightDuration', () => {
  assert.equal(firstFailingCase(run()), 1);
  assert.equal(firstFailingCase(run({ diagnosis: { cases: [] } })), null);
  assert.equal(firstFailingCase(null), null);
  assert.equal(highlightDuration(false), HIGHLIGHT_MS);
  assert.equal(highlightDuration(true), 0);
  assert.equal(HIGHLIGHT_MS, 2000);
});

test('结果形状稳定：要么带 targetType，要么带 fallback', () => {
  const inputs = [
    {},
    { command: command(), model: model(), run: run() },
    { command: command({ targetId: 'missing' }), model: model(), run: run() },
    { command: command({ revision: 1 }), model: model(), run: run() },
  ];
  for (const input of inputs) {
    const result = resolveFocus(input);
    assert.ok('targetType' in result || 'fallback' in result);
    if ('targetType' in result) assert.ok(FOCUS_TARGET_TYPES.includes(result.targetType));
    if ('fallback' in result) assert.equal(result.fallback, 'case');
    assert.equal(typeof result.reason, 'string');
  }
});