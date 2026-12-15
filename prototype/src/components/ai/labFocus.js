// 定位联动：把「看看」这类定位命令落到当前画布上真实存在的节点/端口，
// 或退回到具体反例行。绝不改连线、不改模型、不提交。
//
// resolveFocus({command, model, run, liveFingerprint}) →
//   { targetType:'node'|'port'|'case', targetId, reason }
//   或 { fallback:'case', reason, targetId? , stale?:true }
//
// 规则（05 §P2.4-3）：
//   1. 目标必须来自当前模型的真实白名单；模型里找不到就不落点。
//   2. 版本/指纹与当前 run 不一致 → { reason:'stale' }（旧快照，不给落点）。
//   3. targetType 非 node/port/case → 退回反例行。

/** 允许的命令目标类型。 */
import { fingerprintOf } from '../useLearningCoach.js';

export const FOCUS_TARGET_TYPES = Object.freeze(['node', 'port', 'case']);

const TARGET_TYPES = new Set(FOCUS_TARGET_TYPES);

/** 定位命令只认这几个字段，多余字段一律忽略（不猜端口、不读自由文本）。 */
function readCommand(command) {
  if (!command || typeof command !== 'object') return null;
  return {
    challengeId: command.challengeId,
    runId: command.runId,
    revision: command.revision,
    targetType: command.targetType,
    targetId: command.targetId,
    fingerprint: command.fingerprint,
    liveFingerprint: command.liveFingerprint,
  };
}

function nodeIds(model) {
  const nodes = Array.isArray(model?.nodes) ? model.nodes : [];
  const ids = new Set();
  for (const node of nodes) if (node && typeof node.id === 'string') ids.add(node.id);
  return ids;
}

/** 端口白名单：端口是 `nodeId:portId`，两端都必须在同一模型里。 */
function portIds(model) {
  const ports = new Set();
  const nodes = Array.isArray(model?.nodes) ? model.nodes : [];
  for (const node of nodes) {
    if (!node || typeof node.id !== 'string') continue;
    const lists = [node.inputs, node.outputs, node.ports];
    for (const list of lists) {
      if (!Array.isArray(list)) continue;
      for (const port of list) {
        const portId = typeof port === 'string' ? port : port?.id;
        if (typeof portId === 'string' && portId) ports.add(`${node.id}:${portId}`);
      }
    }
  }
  return ports;
}

/** 依据 key 或编号定位一条 case 行（run.diagnosis.cases 的零基索引）。 */
function caseIndex(run, targetId) {
  const rows = run?.diagnosis?.cases;
  if (!Array.isArray(rows) || !rows.length) return null;
  if (Number.isSafeInteger(targetId) && targetId >= 0 && targetId < rows.length) return targetId;
  if (typeof targetId === 'string' && targetId) {
    const index = rows.findIndex(row => row && (row.caseKey === targetId || row.key === targetId));
    if (index >= 0) return index;
    if (/^\d+$/.test(targetId)) {
      const numeric = Number(targetId);
      if (numeric >= 0 && numeric < rows.length) return numeric;
    }
  }
  return null;
}

/** 第一条失败行（与 xiaoxinPolicy 的 counterexample 判定一致口径）。 */
export function firstFailingCase(run) {
  const rows = run?.diagnosis?.cases;
  if (!Array.isArray(rows)) return null;
  const index = rows.findIndex(row => row && row.passed === false);
  return index >= 0 ? index : null;
}

/**
 * 由已保存的诊断事实生成定位命令（不改线、不猜目标）。
 * focusMode='node' 时尝试用首个缺失连线的端点元件作为可核对目标；目标缺失或非 node 模式回到首个失败行。
 */
export function nudgeFocusCommand({ run, focusMode = 'case' } = {}) {
  const diagnosis = run?.diagnosis;
  if (!run || !diagnosis) return null;
  const base = {
    challengeId: run.challengeId ?? diagnosis.challengeId,
    runId: run.id,
    revision: run.revision,
    fingerprint: fingerprintOf(diagnosis.evidence),
  };
  if (focusMode === 'node') {
    const missing = Array.isArray(diagnosis.missing) ? diagnosis.missing : [];
    for (const edge of missing) {
      const nodeId = edge?.from?.nodeId ?? edge?.to?.nodeId;
      if (typeof nodeId === 'string' && nodeId) return { ...base, targetType: 'node', targetId: nodeId };
    }
  }
  const failed = firstFailingCase(run);
  return { ...base, targetType: 'case', ...(failed != null ? { targetId: failed } : {}) };
}

/**
 * 指纹 / 版本是否过期。命令自带 liveFingerprint 优先，其次入参。
 * 任一侧缺失时不判定过期（无法证明失效就不要谎报 stale）。
 */
export function isStaleCommand({ command, run, liveFingerprint }) {
  if (!command) return true;
  if (run && command.runId != null && run.id != null && String(command.runId) !== String(run.id)) return true;
  if (run && Number.isSafeInteger(run.revision) && Number.isSafeInteger(command.revision) && command.revision !== run.revision) return true;
  const live = command.liveFingerprint ?? liveFingerprint;
  const expected = command.fingerprint;
  if (typeof live === 'string' && typeof expected === 'string') return live !== expected;
  return false;
}

/**
 * @param {{command?:object, model?:{nodes?:unknown[]}, run?:object, liveFingerprint?:string}} input
 * @returns {{targetType:'node'|'port'|'case', targetId:string|number, reason:string}
 *   | {fallback:'case', reason:string, targetId?:number|null}}
 */
export function resolveFocus({ command, model, run, liveFingerprint } = {}) {
  const parsed = readCommand(command);
  if (!parsed) return { fallback: 'case', reason: 'missing-command', targetId: firstFailingCase(run) };

  if (isStaleCommand({ command: parsed, run, liveFingerprint })) {
    return { fallback: 'case', reason: 'stale', stale: true, targetId: firstFailingCase(run) };
  }

  if (parsed.targetType === 'case') {
    const index = caseIndex(run, parsed.targetId);
    if (index == null) return { fallback: 'case', reason: 'missing-case', targetId: firstFailingCase(run) };
    return { targetType: 'case', targetId: index, reason: 'case-row' };
  }

  if (!TARGET_TYPES.has(parsed.targetType)) {
    return { fallback: 'case', reason: 'invalid-target-type', targetId: firstFailingCase(run) };
  }

  if (parsed.targetType === 'node') {
    const ids = nodeIds(model);
    if (!ids.size) return { fallback: 'case', reason: 'missing-model', targetId: firstFailingCase(run) };
    if (typeof parsed.targetId !== 'string' || !ids.has(parsed.targetId)) {
      return { fallback: 'case', reason: 'missing-node', targetId: firstFailingCase(run) };
    }
    return { targetType: 'node', targetId: parsed.targetId, reason: 'live-node' };
  }

  // port：只接受当前模型里真实存在的端口，不按文本推断
  const ports = portIds(model);
  if (!ports.size) return { fallback: 'case', reason: 'missing-model', targetId: firstFailingCase(run) };
  if (typeof parsed.targetId !== 'string' || !ports.has(parsed.targetId)) {
    return { fallback: 'case', reason: 'missing-port', targetId: firstFailingCase(run) };
  }
  return { targetType: 'port', targetId: parsed.targetId, reason: 'live-port' };
}

/** 是否是一个可落点的结果（对外展示用）。 */
export const isResolved = result => Boolean(result && (result.targetType === 'node' || result.targetType === 'port' || result.targetType === 'case') && !result.stale);

/** 高亮时长：正常 2 秒；减少动态效果时静态描边（调用方不启动定时器）。 */
export const HIGHLIGHT_MS = 2000;

export function highlightDuration(reducedMotion) {
  return reducedMotion ? 0 : HIGHLIGHT_MS;
}