/**
 * 小芯 V2 第二阶段：主动提示（xx_nudges）。
 *
 * 规则严格取自 deliverables/xiaoxin-v2/reference/next-phases.mjs 的 shouldOffer：
 * 最近 3 条检测步骤同为可识别失败信号（wiring|sum|carry）、三条草稿摘要互不相同、
 * 偏好 nudge=on、非受限、同 scope 只能用一次、距上一次提示 ≥10 分钟。
 *
 * claim 是唯一写入口：事务内复查 run 所有权、revision、班级/任务归属、无进行中复测，
 * 唯一键 (owner_id,scope,rule) + ON CONFLICT DO NOTHING 保证多标签并发只有一个成功。
 * 时间一律来自注入的 now()，测试可固定时钟。
 *
 * xx_run_steps 只由 hooks 在 diagnose/verify 写；本文件只读。
 */
import { isClassMember } from './retrieval.js';

export const NUDGE_RULE = 'repeat-same-signal';
export const NUDGE_SIGNALS = Object.freeze(['wiring', 'structure', 'sum', 'carry']);
export const NUDGE_COOLDOWN_MS = 10 * 60 * 1000;
export const NUDGE_TAIL = 3;
export const NUDGE_DECISIONS = Object.freeze(['accepted', 'dismissed']);

export function nudgeError(message, status = 400, code = null) {
  return Object.assign(new Error(message), { status, ...(code ? { code } : {}) });
}
const fail = nudgeError;

/** 与 reference/next-phases.mjs 逐字一致的规则函数（纯函数，可单测）。 */
export function shouldOffer({ steps = [], restricted = false, enabled = false, seen = false, now, last = null, threshold = NUDGE_TAIL } = {}) {
  if (restricted || !enabled || seen || !Number.isFinite(now)) return false;
  if (last !== null && (!Number.isFinite(last) || now - last < NUDGE_COOLDOWN_MS)) return false;
  const need = Number.isInteger(threshold) && threshold >= 1 ? threshold : NUDGE_TAIL;
  const tail = steps.slice(-need);
  const first = tail[0];
  return tail.length === need && new Set(tail.map((step) => step.draft)).size === need
    && tail.every((step) => step.draft && step.signal === first.signal && NUDGE_SIGNALS.includes(step.signal));
}

/** 任务作用域由服务器生成：有 taskId 用 task/ID，个人练习用 run/ID。 */
export function nudgeScopeOf(run) {
  return run?.task_id ? `task/${run.task_id}` : `run/${run?.id}`;
}

export function createNudgeService({ db, now = () => Date.now(), preferenceFor = () => null, policyForRun = () => null, config = {} } = {}) {
  const selectRun = db.prepare('SELECT * FROM learning_coach_runs WHERE id=? AND owner_id=?');
  const selectTask = db.prepare('SELECT id,class_id,challenge_id,student_id FROM learning_coach_tasks WHERE id=?');
  const selectSteps = db.prepare(
    'SELECT revision,signal,draft_digest FROM xx_run_steps WHERE run_id=? ORDER BY revision DESC LIMIT 4',
  );
  const selectNudge = db.prepare('SELECT * FROM xx_nudges WHERE owner_id=? AND scope=? AND rule=?');
  const selectLastShown = db.prepare('SELECT max(shown_at) AS shownAt FROM xx_nudges WHERE owner_id=?');
  const insertNudge = db.prepare(
    `INSERT INTO xx_nudges(owner_id,scope,rule,shown_at,decision,updated_at)
     VALUES(?,?,?,?,'offered',?) ON CONFLICT(owner_id,scope,rule) DO NOTHING`,
  );
  const decideNudge = db.prepare(
    `UPDATE xx_nudges SET decision=?,updated_at=?
      WHERE owner_id=? AND scope=? AND rule=? AND decision='offered'`,
  );

  function ownedRun(ownerId, runId) {
    if (!Number.isSafeInteger(runId) || runId < 1) throw fail('诊断记录不存在或无权访问', 404);
    const run = selectRun.get(runId, ownerId);
    if (!run) throw fail('诊断记录不存在或无权访问', 404);
    return run;
  }

  function tailSteps(runId) {
    return selectSteps.all(runId).reverse().map((row) => ({ draft: row.draft_digest, signal: row.signal }));
  }

  function lastShownAt(ownerId) {
    const raw = selectLastShown.get(ownerId)?.shownAt;
    if (!raw) return null;
    const parsed = Date.parse(raw);
    return Number.isFinite(parsed) ? parsed : null;
  }

  /** 归属复查：班级仍在且本人仍在班，任务仍属于本人且与实验一致。 */
  function scopeIntact(run) {
    if (run.class_id && !isClassMember(db, run.owner_id, Number(run.class_id))) return false;
    if (run.task_id) {
      const task = selectTask.get(run.task_id);
      if (!task || task.student_id !== run.owner_id) return false;
      if (task.challenge_id !== run.challenge_id) return false;
      if (task.class_id !== run.class_id) return false;
    }
    return true;
  }

  function retestInProgress(run) {
    if (!run.retest_json) return false;
    try {
      const retest = JSON.parse(run.retest_json);
      return Boolean(retest) && !retest.result;
    } catch {
      return true;
    }
  }

  /**
   * 受限/评测阶段抑制：班级正在上课（live/paused 课堂会话）或班级已归档时，
   * 不弹出主动提示。判定只依据服务端可核验的事实，不看客户端传来的状态。
   */
  function restrictedStage(run) {
    if (!run.class_id) return false;
    const liveSession = db.prepare(
      `SELECT 1 FROM classroom_sessions WHERE class_id=? AND status IN ('live','paused') LIMIT 1`,
    ).get(run.class_id);
    if (liveSession) return true;
    const archived = db.prepare("SELECT 1 FROM classes WHERE id=? AND status='active'").get(run.class_id);
    return !archived;
  }

  /**
   * 申领一次提示机会。
   * @returns {{offered:true,rule:string,scope:string,shownAt:string}|{offered:false,reason:string}}
   */
  function claim({ ownerId, runId, revision }) {
    if (!Number.isSafeInteger(revision) || revision < 1) throw fail('请提交当前记录版本');
    const run = ownedRun(ownerId, runId);
    if (revision !== Number(run.revision)) return { offered: false, reason: 'stale' };
    if (!scopeIntact(run)) return { offered: false, reason: 'scope' };
    if (retestInProgress(run)) return { offered: false, reason: 'retest' };
    if (restrictedStage(run)) return { offered: false, reason: 'restricted' };

    const scope = nudgeScopeOf(run);
    const preference = preferenceFor({ ownerId, challengeId: run.challenge_id }) ?? null;
    const enabled = Boolean(config.nudges) && Boolean(config.preferences) && preference === 'on';
    if (!enabled) return { offered: false, reason: 'disabled' };

    const seen = Boolean(selectNudge.get(ownerId, scope, NUDGE_RULE));
    const last = lastShownAt(ownerId);
    const steps = tailSteps(run.id);
    const at = now();
    // 教师发布策略的 nudgeAfter 决定连续几次同类信号才签发；未发布/旧 run 沿用基线 3。
    const policy = policyForRun(run.id) ?? null;
    const threshold = Number(policy?.settings?.nudgeAfter) === 4 ? 4 : NUDGE_TAIL;
    if (!shouldOffer({ steps, restricted: false, enabled, seen, now: at, last, threshold })) {
      if (seen) return { offered: false, reason: 'seen' };
      if (last !== null && at - last < NUDGE_COOLDOWN_MS) return { offered: false, reason: 'cooldown' };
      return { offered: false, reason: 'steps' };
    }

    const shownAt = new Date(at).toISOString();
    // 事务 + 唯一键：多标签并发时只有一个请求拿到 changes===1。
    const changes = db.transaction(() => insertNudge.run(ownerId, scope, NUDGE_RULE, shownAt, shownAt).changes)();
    if (changes !== 1) return { offered: false, reason: 'seen' };
    return { offered: true, rule: NUDGE_RULE, scope, shownAt, signal: steps.at(-1)?.signal ?? 'wiring' };
  }

  /**
   * 学生对提示的选择：只允许 offered → accepted / dismissed。
   * 相同选择幂等返回 changed:false；已有不同选择 409。
   */
  function decide({ ownerId, runId, rule, decision }) {
    if (!NUDGE_DECISIONS.includes(decision)) throw fail('提示选择无效');
    const run = ownedRun(ownerId, runId);
    if (typeof rule !== 'string' || rule !== NUDGE_RULE) throw fail('提示规则无效');
    const scope = nudgeScopeOf(run);
    const updatedAt = new Date(now()).toISOString();
    return db.transaction(() => {
      const row = selectNudge.get(ownerId, scope, rule);
      if (!row) throw fail('提示不存在或已失效', 404);
      if (row.decision === decision) return { decision, scope, changed: false };
      if (row.decision !== 'offered') throw fail('该提示已有不同选择，请刷新后重试', 409);
      const info = decideNudge.run(decision, updatedAt, ownerId, scope, rule);
      if (info.changes !== 1) throw fail('该提示状态已变化，请刷新后重试', 409);
      return { decision, scope, changed: true };
    })();
  }

  /** 只读：前端重开页面时判断是否已有本 scope 的提示。 */
  function status({ ownerId, runId }) {
    const run = ownedRun(ownerId, runId);
    const scope = nudgeScopeOf(run);
    const row = selectNudge.get(ownerId, scope, NUDGE_RULE);
    return row
      ? { scope, rule: row.rule, decision: row.decision, shownAt: row.shown_at }
      : { scope, rule: NUDGE_RULE, decision: null, shownAt: null };
  }

  return { claim, decide, status, shouldOffer };
}
