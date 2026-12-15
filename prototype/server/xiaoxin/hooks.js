import { createHash } from 'node:crypto';
import { readXiaoxinConfig } from './capabilities.js';

// 策略基线：代码内经过校验的默认值。version 0 表示没有教师发布版本。
export const BASELINE_SETTINGS = Object.freeze({
  explanationOrder: 'concept_first',
  nudgeAfter: 3,
  focusMode: 'case',
  hintTone: 'standard',
});
export const BASELINE_VERSION = 0;

export const SETTING_KEYS = Object.freeze(Object.keys(BASELINE_SETTINGS));

function hasTable(db, name) {
  try {
    return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name));
  } catch {
    return false;
  }
}

function sha256(value) {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/** 归一化草稿摘要：只保留连线的 from/to，排序后求摘要；不含坐标、姓名与界面标签。 */
export function draftDigestOf(evidence) {
  const edges = Array.isArray(evidence?.circuitEdges) ? evidence.circuitEdges : [];
  const normalized = edges
    .map(edge => [
      edge?.from?.nodeId ?? '', edge?.from?.portId ?? '', edge?.to?.nodeId ?? '', edge?.to?.portId ?? '',
    ].join('>'))
    .sort();
  const nodes = Array.isArray(evidence?.circuitNodes)
    ? evidence.circuitNodes.map(node => `${node?.type}:${node?.id ?? ''}`).sort()
    : [];
  return sha256(JSON.stringify([normalized, nodes]));
}

/**
 * 把一次检测归一化为可比较的信号。结构问题优先，其次按失败输出来区分数值类原因。
 * 仅用于主动提示的连续性与策略排序，不参与评分。
 */
export function signalOf(report) {
  if (!report) return 'other';
  const issues = Array.isArray(report.issues) ? report.issues : [];
  const cases = Array.isArray(report.cases) ? report.cases : [];
  const hasUnknown = cases.some(row => Object.values(row?.actual ?? {}).some(value => value === 'unknown'));
  if (issues.length > 0 || hasUnknown) return 'structure';
  if (report.passed) return 'pass';
  const failed = cases.filter(row => row?.passed === false);
  if (!failed.length) return 'other';
  const onlyCarry = failed.every(row => {
    const keys = Object.keys(row.expected ?? {});
    const sumKey = keys.find(key => /^(S|sum|和位)$/i.test(key));
    return sumKey ? row.actual?.[sumKey] === row.expected?.[sumKey] : false;
  });
  const onlySum = failed.every(row => {
    const keys = Object.keys(row.expected ?? {});
    const carryKey = keys.find(key => /^(Cout|C|carry|进位)$/i.test(key));
    return carryKey ? row.actual?.[carryKey] === row.expected?.[carryKey] : false;
  });
  if (onlyCarry) return 'carry';
  if (onlySum) return 'sum';
  if (report.focus === 'carry' || report.focus === 'sum') return report.focus;
  return 'wiring';
}

export function normalizeSettings(raw) {
  const settings = { ...BASELINE_SETTINGS };
  if (!raw || typeof raw !== 'object') return settings;
  if (raw.explanationOrder === 'concept_first' || raw.explanationOrder === 'counterexample_first') settings.explanationOrder = raw.explanationOrder;
  if (raw.nudgeAfter === 3 || raw.nudgeAfter === 4) settings.nudgeAfter = raw.nudgeAfter;
  if (raw.focusMode === 'case' || raw.focusMode === 'node') settings.focusMode = raw.focusMode;
  if (raw.hintTone === 'brief' || raw.hintTone === 'standard') settings.hintTone = raw.hintTone;
  return settings;
}

export function digestOfSettings(settings) {
  return sha256(JSON.stringify(SETTING_KEYS.map(key => [key, settings[key]])));
}

/**
 * 阶段 2/3 的统一写点。全部为同步、无外部调用、可重复执行的短事务补充动作；
 * 表尚未迁移（或功能未开启）时安静降级，绝不影响主流程与原始判分。
 */
export function createXiaoxinHooks({ db, env = process.env, now = () => Date.now() } = {}) {
  const config = readXiaoxinConfig(env);
  const hasRunPolicy = () => hasTable(db, 'xx_run_policy');
  const hasRunSteps = () => hasTable(db, 'xx_run_steps');
  const hasRetestFacts = () => hasTable(db, 'xx_retest_facts');
  const hasPolicies = () => hasTable(db, 'xx_policies');

  function baslinePolicy() {
    return {
      policyId: null,
      version: BASELINE_VERSION,
      settings: { ...BASELINE_SETTINGS },
      digest: digestOfSettings(BASELINE_SETTINGS),
      source: 'baseline',
    };
  }

  function activePolicyRow(classId, challengeId) {
    if (!classId || !hasPolicies()) return null;
    try {
      return db.prepare(
        "SELECT id,version,settings_json FROM xx_policies WHERE class_id=? AND challenge_id=? AND skill='tutoring' AND state='active' LIMIT 1",
      ).get(classId, challengeId) ?? null;
    } catch {
      return null;
    }
  }

  /** 本 run 应采用的配置快照：教师已发布版本（开关开启时）或代码基线。 */
  function policyFor({ classId = null, challengeId = null } = {}) {
    if (!config.policyApply) return baslinePolicy();
    const row = activePolicyRow(classId, challengeId);
    if (!row) return baslinePolicy();
    let parsed = null;
    try {
      parsed = JSON.parse(row.settings_json);
    } catch {
      parsed = null;
    }
    const settings = normalizeSettings(parsed);
    return { policyId: row.id, version: Number(row.version), settings, digest: digestOfSettings(settings), source: 'teacher' };
  }

  function writeRunPolicy({ runId, policy }) {
    if (!hasRunPolicy()) return;
    db.prepare(
      `INSERT INTO xx_run_policy(run_id,policy_id,policy_version,config_digest,effective_json,created_at)
       VALUES(?,?,?,?,?,?) ON CONFLICT(run_id) DO NOTHING`,
    ).run(runId, policy.policyId, policy.version, policy.digest, JSON.stringify(policy.settings), new Date(now()).toISOString());
  }

  function writeRunStep({ runId, revision, kind, signal, draftDigest, skill, skillVersion }) {
    if (!hasRunSteps()) return;
    db.prepare(
      `INSERT INTO xx_run_steps(run_id,revision,kind,signal,draft_digest,skill,skill_version,created_at)
       VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(run_id,revision) DO NOTHING`,
    ).run(runId, revision, kind, signal, draftDigest, skill, skillVersion, new Date(now()).toISOString());
  }

  /** 诊断创建：配置快照在外部调用前已冻结，此处与 run 同事务落库。 */
  function onDiagnose({ runId, classId, challengeId, report, revision = 1, skill = 'clarify', skillVersion = 1, evidence = null, policy: preset = null }) {
    const policy = preset ?? policyFor({ classId, challengeId });
    writeRunPolicy({ runId, policy });
    writeRunStep({
      runId, revision, kind: 'diagnosed', signal: signalOf(report),
      draftDigest: draftDigestOf(evidence ?? report?.evidence), skill, skillVersion,
    });
    return { config: policy };
  }

  function onVerify({ runId, revision, report, evidence = null, skill = 'clarify', skillVersion = 1 }) {
    writeRunStep({
      runId, revision, kind: 'verified', signal: signalOf(report),
      draftDigest: draftDigestOf(evidence ?? report?.evidence), skill, skillVersion,
    });
    return { config: runPolicy(runId) };
  }

  function runPolicy(runId) {
    if (!hasRunPolicy()) return { ...baslinePolicy(), snapshotMissing: true };
    const row = db.prepare('SELECT policy_id,policy_version,config_digest,effective_json FROM xx_run_policy WHERE run_id=?').get(runId);
    if (!row) return { ...baslinePolicy(), snapshotMissing: true };
    let settings = { ...BASELINE_SETTINGS };
    try {
      settings = normalizeSettings(JSON.parse(row.effective_json));
    } catch {
      settings = { ...BASELINE_SETTINGS };
    }
    return {
      policyId: row.policy_id ?? null,
      version: Number(row.policy_version ?? 0),
      settings,
      digest: row.config_digest,
      source: row.policy_id ? 'teacher' : 'baseline',
      snapshotMissing: false,
    };
  }

  /** 复测开始：记录服务器时间、开始前是否已领提示，题型与重复标记由调用方按真实生成器给出。 */
  function onRetestStart({ runId, attempt, priorHint = false, coverage = 'unknown', repeated = null }) {
    if (!config.evaluation || !hasRetestFacts()) return;
    db.prepare(
      `INSERT INTO xx_retest_facts(run_id,attempt,started_at,submitted_at,passed,used_hint,prior_hint,coverage,repeated)
       VALUES(?,?,?,NULL,NULL,NULL,?,?,?) ON CONFLICT(run_id,attempt) DO NOTHING`,
    ).run(runId, attempt, new Date(now()).toISOString(), priorHint ? 1 : 0, coverage, repeated === null ? null : (repeated ? 1 : 0));
  }

  /** 复测提交：只在 submitted_at IS NULL 时写一次，重复提交沿用原 409。 */
  function onRetestSubmit({ runId, attempt, result, usedHint = false, coverage = 'unknown', repeated = null }) {
    if (!config.evaluation || !hasRetestFacts()) return { updated: 0 };
    const info = db.prepare(
      `UPDATE xx_retest_facts SET submitted_at=?,passed=?,used_hint=?,coverage=?,repeated=?
       WHERE run_id=? AND attempt=? AND submitted_at IS NULL`,
    ).run(new Date(now()).toISOString(), result?.passed ? 1 : 0, usedHint ? 1 : 0, coverage, repeated === null ? null : (repeated ? 1 : 0), runId, attempt);
    return { updated: info.changes };
  }

  return { config, policyFor, runPolicy, onDiagnose, onVerify, onRetestStart, onRetestSubmit };
}