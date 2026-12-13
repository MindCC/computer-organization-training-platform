// 小芯 V2 界面策略。逐分支对齐 deliverables/xiaoxin-v2/reference/policy.mjs。
// 只决定「界面推荐哪一步」和「显示哪张脸」；授权、检测、评分始终由服务端负责。
// 这里不复制 run 状态、不发请求、不做正则判断事实。

/** 状态白名单，与 XiaoxinAvatar 的 9 张素材一一对应。 */
export const FACES = Object.freeze([
  'idle', 'listening', 'thinking', 'checking', 'searching', 'attention', 'success', 'sleep', 'error',
]);

const FACE_SET = new Set(FACES);

/** nextStep 的全部返回值（顺序即优先级）。 */
export const STEPS = Object.freeze([
  'blocked', 'wait', 'reload', 'concept', 'diagnose', 'resume', 'summary', 'newRun',
  'verify', 'retest', 'retry', 'structure', 'counterexample', 'clarify',
]);

const STEP_SET = new Set(STEPS);

/** run.status 中允许继续给出「修正/复测」建议的三种取值。 */
const ACTIONABLE_STATUS = Object.freeze(['diagnosed', 'repaired', 'retest_failed']);

/** 主操作映射表（02 第 3 步）。kind 是界面按钮语义，不是服务端动作名。 */
export const PRIMARY_ACTIONS = Object.freeze({
  blocked: Object.freeze({ label: '看看当前能做什么', kind: 'restricted' }),
  wait: Object.freeze({ label: '正在处理，请稍候', kind: 'busy' }),
  reload: Object.freeze({ label: '重新载入服务器版本', kind: 'reload' }),
  concept: Object.freeze({ label: '先讲这个概念', kind: 'concept' }),
  clarify: Object.freeze({ label: '补充一个具体条件', kind: 'ask' }),
  diagnose: Object.freeze({ label: '检查当前电路', kind: 'diagnose' }),
  structure: Object.freeze({ label: '先看第一条结构问题', kind: 'inspect' }),
  counterexample: Object.freeze({ label: '对照一组失败输入', kind: 'compare' }),
  verify: Object.freeze({ label: '重新验证当前线路', kind: 'verify' }),
  retest: Object.freeze({ label: '开始变式复测', kind: 'retest' }),
  retry: Object.freeze({ label: '换一组题再复测', kind: 'retry' }),
  resume: Object.freeze({ label: '继续上次复测', kind: 'resume' }),
  summary: Object.freeze({ label: '看本次记录', kind: 'summary' }),
  newRun: Object.freeze({ label: '保留旧记录并开始新诊断', kind: 'newRun' }),
});

const isSafeRevision = value => Number.isSafeInteger(value) && value >= 1;

function valuesContainUnknown(actual) {
  if (!actual || typeof actual !== 'object') return false;
  for (const value of Object.values(actual)) if (value === 'unknown') return true;
  return false;
}

/**
 * 推荐下一步。传入的必须是当前 run 与请求状态的派生值，不要另存一份可写 run。
 * @returns {string} STEPS 之一
 */
export function nextStep({ run, blocked = false, busy = false, stale = false, unsupported = false, conflict = false } = {}) {
  if (blocked) return 'blocked';
  if (busy) return 'wait';
  if (conflict) return 'reload';
  if (unsupported) return 'concept';
  if (!run) return 'diagnose';
  if (!isSafeRevision(run.revision)) return 'reload';
  if (run.status === 'retesting') return 'resume';
  if (run.status === 'retest_passed') return stale ? 'newRun' : 'summary';
  if (!ACTIONABLE_STATUS.includes(run.status)) return 'reload';
  if (stale) return 'verify';
  if (run.repaired) return run.status === 'retest_failed' ? 'retry' : 'retest';
  if (run.status !== 'diagnosed') return 'reload';
  if (run.diagnosis?.issues?.length) return 'structure';
  const rows = run.diagnosis?.cases;
  if (!Array.isArray(rows) || !rows.length) return 'clarify';
  if (rows.some(row => valuesContainUnknown(row?.actual))) return 'structure';
  return rows.some(row => row?.passed === false) ? 'counterexample' : 'clarify';
}

/**
 * 表情。pending 优先于一切（正在进行的请求才是真实状态），
 * 其次 error / stale / needsWork / verified / typing / asleep。
 * @returns {string} FACES 之一
 */
export function avatar({ pending, error, stale, verified, needsWork, typing, asleep } = {}) {
  if (pending) return ({ diagnose: 'checking', verify: 'checking', lookup: 'searching' })[pending] ?? 'thinking';
  if (error) return 'error';
  if (stale) return 'idle';
  if (needsWork) return 'attention';
  if (verified) return 'success';
  if (typing) return 'listening';
  return asleep ? 'sleep' : 'idle';
}

/** 主操作。未知 step 回落成 clarify 的安全操作，避免渲染出空按钮。 */
export function primaryAction(step) {
  const entry = PRIMARY_ACTIONS[STEP_SET.has(step) ? step : 'clarify'];
  return { label: entry.label, kind: entry.kind };
}

/** success 表情 1.6 秒后复位，文字保留（01 第 3 节）。 */
export const SUCCESS_RESET_MS = 1600;
/** 面板关闭且 90 秒无操作进入 sleep。 */
export const SLEEP_AFTER_MS = 90_000;

export const isFace = value => FACE_SET.has(value);
export const isStep = value => STEP_SET.has(value);