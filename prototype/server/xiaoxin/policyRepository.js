/**
 * P3 策略仓库：草稿 → 送审 → 审核 → 发布 → 回退。
 *
 * 契约（docs/xiaoxin-v2-architecture.md §6 / 06-phase3.md §P3.4）：
 * - 策略单元固定 classId + challengeId + skill='tutoring'，每单元最多一个 active。
 * - version 是发布序号、永不复用；revision 是同一行的乐观锁。
 * - 状态：draft → review → approved → active → retired；review → rejected。
 * - 每次状态转换在一个短事务内做 WHERE id/class_id/revision/state 条件更新，
 *   校验 changes===1，追加 xx_policy_log；失败整笔回滚。
 * - 配置只来自白名单（normalizeSettings），模型与评测都在事务外完成。
 * - 摘要口径与 hooks.js 的 digestOfSettings 完全一致。
 */
import { readXiaoxinConfig } from './capabilities.js';
import {
  BASELINE_SETTINGS,
  REVIEW_VERSION,
  SETTINGS_CHOICES,
  SETTINGS_KEYS,
  design,
  factCheck,
  independentReview,
  normalizeSettings,
  runExpertPanel,
  settingsDiff,
  settingsDigest,
} from './reviewers.js';
import { buildEvidence, runComparison, summarizeCohort, evaluateCandidate } from './evaluation.js';

export {
  BASELINE_SETTINGS,
  REVIEW_VERSION,
  SETTINGS_CHOICES,
  SETTINGS_KEYS,
  normalizeSettings,
  settingsDiff,
  settingsDigest,
};

export const POLICY_SKILL = 'tutoring';
export const EVIDENCE_WINDOW_DAYS = 90;
export const MAX_HISTORY_PAGE_SIZE = 50;

export const POLICY_STATES = Object.freeze(['draft', 'review', 'approved', 'rejected', 'active', 'retired']);

export function policyError(message, status = 400, code = 'POLICY_INVALID') {
  return Object.assign(new Error(message), { status, code });
}

function parseJson(text, fallback = null) {
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

function nowIso(now) {
  return new Date(now()).toISOString();
}

function assertClassId(classId) {
  const id = Number(classId);
  if (!Number.isSafeInteger(id) || id < 1) throw policyError('班级不存在或无权访问', 404, 'CLASS_NOT_FOUND');
  return id;
}

function assertChallengeId(challengeId) {
  if (typeof challengeId !== 'string' || !/^[\w-]{1,64}$/.test(challengeId)) {
    throw policyError('请选择合法的实验', 400, 'CHALLENGE_INVALID');
  }
  return challengeId;
}

function assertReason(reason, { required = true, max = 500 } = {}) {
  if (reason === undefined || reason === null || reason === '') {
    if (required) throw policyError('请填写操作理由', 400, 'REASON_REQUIRED');
    return '';
  }
  if (typeof reason !== 'string') throw policyError('操作理由必须是文本', 400, 'REASON_INVALID');
  const text = reason.trim();
  if (!text) {
    if (required) throw policyError('请填写操作理由', 400, 'REASON_REQUIRED');
    return '';
  }
  if (text.length > max) throw policyError(`操作理由最多 ${max} 字`, 400, 'REASON_TOO_LONG');
  if (/https?:\/\//i.test(text)) throw policyError('操作理由不能包含链接', 400, 'REASON_INVALID');
  return text;
}

function rowOf(db, classId, id) {
  const policyId = Number(id);
  if (!Number.isSafeInteger(policyId) || policyId < 1) throw policyError('策略不存在', 404, 'POLICY_NOT_FOUND');
  const row = db.prepare('SELECT * FROM xx_policies WHERE id=? AND class_id=?').get(policyId, classId);
  if (!row) throw policyError('策略不存在或不属于该班级', 404, 'POLICY_NOT_FOUND');
  return row;
}

function activeRowOf(db, classId, challengeId, skill = POLICY_SKILL) {
  return db.prepare("SELECT * FROM xx_policies WHERE class_id=? AND challenge_id=? AND skill=? AND state='active'").get(classId, challengeId, skill) ?? null;
}

function maxVersionOf(db, classId, challengeId, skill = POLICY_SKILL) {
  return db.prepare('SELECT COALESCE(MAX(version),0) AS v FROM xx_policies WHERE class_id=? AND challenge_id=? AND skill=?').get(classId, challengeId, skill).v;
}

export function activeVersionOf(db, { classId, challengeId, skill = POLICY_SKILL } = {}) {
  const row = activeRowOf(db, assertClassId(classId), assertChallengeId(challengeId), skill);
  return row ? Number(row.version) : 0;
}

/**
 * hooks.policyFor 的只读版本：返回当前生效配置；无 active 版本返回 null。
 * 摘要口径与 hooks 一致（同一 digestOfSettings）。
 */
export function activePolicyConfig(db, { classId, challengeId, skill = POLICY_SKILL } = {}) {
  const id = Number(classId);
  if (!Number.isSafeInteger(id) || id < 1) return null;
  if (typeof challengeId !== 'string' || !challengeId) return null;
  const row = db.prepare("SELECT * FROM xx_policies WHERE class_id=? AND challenge_id=? AND skill=? AND state='active'").get(id, challengeId, skill);
  if (!row) return null;
  const settings = normalizeSettings(parseJson(row.settings_json, { ...BASELINE_SETTINGS }));
  return { id: row.id, version: Number(row.version), settings, digest: settingsDigest(settings) };
}

function logEntry(db, { policyId, revision, actorId = null, action, reason, at }) {
  db.prepare('INSERT OR REPLACE INTO xx_policy_log(policy_id,revision,actor_id,action,reason,created_at) VALUES(?,?,?,?,?,?)')
    .run(policyId, revision, actorId, action, reason ?? '', at);
}

function logOf(db, policyId) {
  return db.prepare(`
    SELECT l.revision, l.action, l.reason, l.actor_id AS actorId, l.created_at AS createdAt, u.display_name AS actor
    FROM xx_policy_log l LEFT JOIN users u ON u.id=l.actor_id
    WHERE l.policy_id=? ORDER BY l.revision ASC
  `).all(policyId);
}

function createdByOf(db, userId) {
  const row = db.prepare('SELECT id, display_name AS displayName, username FROM users WHERE id=?').get(userId);
  return row ? { id: row.id, name: row.displayName, username: row.username } : { id: userId, name: null, username: null };
}

/** 证据窗口：默认最近 90 天，服务端统一下界，不接受浏览器随意扩大范围。 */
export function evidenceWindow(now = () => Date.now(), from = null, to = null) {
  const end = to ? Date.parse(to) : now();
  if (!Number.isFinite(end)) throw policyError('证据区间无效', 400, 'WINDOW_INVALID');
  const start = from ? Date.parse(from) : end - EVIDENCE_WINDOW_DAYS * 86400000;
  if (!Number.isFinite(start) || start >= end) throw policyError('证据区间无效', 400, 'WINDOW_INVALID');
  return { from: new Date(start).toISOString(), to: new Date(end).toISOString() };
}

function recomputeEvidence(db, { classId, challengeId, now, from, to }) {
  const window = evidenceWindow(now, from, to);
  const metrics = summarizeCohort(db, { classId, challengeId, ...window });
  return { metrics, aliases: buildEvidence(metrics), window };
}

export function canEditState(state) {
  return state === 'draft';
}

function actionsFor({ state, capabilities = {}, readOnly = false } = {}) {
  const review = Boolean(capabilities.policyReview);
  const apply = Boolean(capabilities.policyApply);
  const blockedReason = readOnly
    ? '只读账号不能修改本班教学策略'
    : !review
      ? '教师策略审核未开启（XX_POLICY_REVIEW）'
      : null;
  const allow = flag => Boolean(flag) && !readOnly;
  return {
    canCreate: allow(review),
    canEdit: allow(review) && state === 'draft',
    canReview: allow(review) && state === 'draft',
    canDecide: allow(review) && state === 'review',
    canActivate: allow(apply) && state === 'approved',
    canRollback: allow(apply) && state === 'active',
    blockedReason: blockedReason ?? (state === 'approved' && !apply ? '策略发布未开启（XX_POLICY_APPLY）' : null),
  };
}

export function policyView(db, { classId, id, capabilities = {}, readOnly = false } = {}) {
  const cid = assertClassId(classId);
  const row = rowOf(db, cid, id);
  const settings = normalizeSettings(parseJson(row.settings_json, { ...BASELINE_SETTINGS }));
  const evidence = parseJson(row.evidence_json, {}) ?? {};
  const audit = logOf(db, row.id);
  const active = activeRowOf(db, row.class_id, row.challenge_id, row.skill);
  const activeSettings = active ? normalizeSettings(parseJson(active.settings_json, { ...BASELINE_SETTINGS })) : null;
  const createdBy = createdByOf(db, row.created_by);
  const digest = settingsDigest(settings);
  const reason = evidence?.draft?.reason ?? audit.find(entry => entry.action === 'created')?.reason ?? '';
  const review = evidence?.reviews ?? null;
  const actions = actionsFor({ state: row.state, capabilities, readOnly });
  return {
    policy: {
      id: row.id,
      classId: row.class_id,
      challengeId: row.challenge_id,
      skill: row.skill,
      version: Number(row.version),
      revision: Number(row.revision),
      baseVersion: Number(row.base_version),
      state: row.state,
      settings,
      settingsDigest: digest,
      reason,
      createdAt: audit[0]?.createdAt ?? row.updated_at,
      updatedAt: row.updated_at,
      createdBy: createdBy.name,
      createdById: createdBy.id,
    },
    baseline: { version: 0, settings: { ...BASELINE_SETTINGS } },
    diff: settingsDiff(BASELINE_SETTINGS, settings),
    activeDiff: activeSettings ? settingsDiff(activeSettings, settings) : null,
    evidence: {
      aliases: (evidence?.aliases ?? []).map(item => ({ id: item.id, label: item.text, count: item.count, type: item.type })),
      summary: evidence?.summary?.note ?? (evidence?.schema ? null : '尚未生成证据摘要'),
      sample: evidence?.summary?.sample ?? null,
      insufficientSample: Boolean(evidence?.metrics?.insufficientSample),
      digestAtReview: evidence?.digest ?? null,
      stale: Boolean(evidence?.digest && evidence.digest !== digest),
      window: evidence?.scope ?? null,
      metrics: evidence?.metrics ?? null,
      clearedAt: evidence?.clearedAt ?? null,
    },
    evaluation: evidence?.evaluation ?? null,
    comparison: evidence?.comparison ?? null,
    reviews: review,
    ruleReview: review ? review.mockMode !== false : true,
    audit,
    ...actions,
    canEdit: actions.canEdit,
    canReview: actions.canReview,
    canDecide: actions.canDecide,
    canActivate: actions.canActivate,
    canRollback: actions.canRollback,
    blockedReason: actions.blockedReason,
  };
}

/** 起草：服务器分配 version，revision=1，忽略客户端上报的任何指标。 */
export function createDraft(db, {
  classId, challengeId, settings, reason, actorId, baseVersion = null, now = () => Date.now(),
} = {}) {
  const cid = assertClassId(classId);
  const challenge = assertChallengeId(challengeId);
  const normalized = normalizeSettings(settings);
  const text = assertReason(reason, { required: false });
  const digest = settingsDigest(normalized);
  const current = activeVersionOf(db, { classId: cid, challengeId: challenge });
  const base = baseVersion === null || baseVersion === undefined ? current : Number(baseVersion);
  if (!Number.isSafeInteger(base) || base < 0) throw policyError('baseVersion 无效', 400, 'BASE_VERSION_INVALID');
  if (base !== current) throw policyError('当前生效版本已变更，请刷新后重新起草', 409, 'BASE_VERSION_CONFLICT');
  const at = nowIso(now);
  const { metrics, aliases, window } = recomputeEvidence(db, { classId: cid, challengeId: challenge, now });

  return db.transaction(() => {
    const version = maxVersionOf(db, cid, challenge, POLICY_SKILL) + 1;
    const evidence = {
      schema: 1,
      digest,
      generatedAt: at,
      clearedAt: null,
      scope: { classId: cid, challengeId: challenge, skill: POLICY_SKILL, ...window },
      summary: {
        note: metrics.insufficientSample ? '样本不足：先收集证据再讨论策略调整' : '已重算本班本区间首轮复测口径',
        sample: {
          students: metrics.cohort.students,
          started: metrics.cohort.started,
          submitted: metrics.cohort.submitted,
          passed: metrics.cohort.passed,
          missing: metrics.cohort.missing,
        },
        insufficientSample: metrics.insufficientSample,
      },
      metrics,
      aliases,
      draft: { reason: text, baseVersion: base, version },
      reviews: null,
      evaluation: null,
    };
    const info = db.prepare(`
      INSERT INTO xx_policies(class_id,challenge_id,skill,version,revision,base_version,state,settings_json,evidence_json,created_by,updated_at)
      VALUES(?,?,?,?,1,?,'draft',?,?,?,?)
    `).run(cid, challenge, POLICY_SKILL, version, base, JSON.stringify(normalized), JSON.stringify(evidence), actorId, at);
    const id = Number(info.lastInsertRowid);
    logEntry(db, { policyId: id, revision: 1, actorId, action: 'created', reason: text, at });
    const row = db.prepare('SELECT * FROM xx_policies WHERE id=?').get(id);
    if (row.base_version !== base || row.version !== version) throw policyError('起草结果校验失败', 500, 'DRAFT_INCONSISTENT');
    return policyView(db, { classId: cid, id });
  })();
}

/** 修改草稿：只允许 draft，清空失效评测与审核结果，revision+1。 */
export function updateDraft(db, {
  classId, id, revision, settings, reason, actorId, now = () => Date.now(),
} = {}) {
  const cid = assertClassId(classId);
  const row = rowOf(db, cid, id);
  if (row.state !== 'draft') throw policyError('只有草稿可以修改', 409, 'STATE_CONFLICT');
  if (Number(revision) !== Number(row.revision)) throw policyError('策略已更新，请刷新后重试', 409, 'REVISION_CONFLICT');
  const normalized = normalizeSettings(settings);
  const text = assertReason(reason, { required: false });
  const digest = settingsDigest(normalized);
  const at = nowIso(now);
  const { metrics, aliases, window } = recomputeEvidence(db, { classId: cid, challengeId: row.challenge_id, now });
  const previous = parseJson(row.evidence_json, {}) ?? {};

  return db.transaction(() => {
    const evidence = {
      schema: 1,
      digest,
      generatedAt: at,
      clearedAt: at,
      clearedReason: '配置已修改，旧评测与审核结果作废，需要重新送审',
      scope: { classId: cid, challengeId: row.challenge_id, skill: row.skill, ...window },
      summary: {
        note: '配置修改后重算证据',
        sample: {
          students: metrics.cohort.students,
          started: metrics.cohort.started,
          submitted: metrics.cohort.submitted,
          passed: metrics.cohort.passed,
          missing: metrics.cohort.missing,
        },
        insufficientSample: metrics.insufficientSample,
      },
      metrics,
      aliases,
      draft: { reason: text || previous?.draft?.reason || '', baseVersion: Number(row.base_version) },
      reviews: null,
      evaluation: null,
      superseded: { digest: previous.digest ?? null, state: previous.reviews ? 'reviewed' : 'draft' },
    };
    const info = db.prepare(`
      UPDATE xx_policies SET settings_json=?, evidence_json=?, revision=revision+1, updated_at=?
      WHERE id=? AND class_id=? AND revision=? AND state='draft'
    `).run(JSON.stringify(normalized), JSON.stringify(evidence), at, row.id, cid, Number(revision));
    if (info.changes !== 1) throw policyError('策略已更新，请刷新后重试', 409, 'REVISION_CONFLICT');
    logEntry(db, { policyId: row.id, revision: Number(revision) + 1, actorId, action: 'updated', reason: text || '修改草稿', at });
    return policyView(db, { classId: cid, id: row.id });
  })();
}

/**
 * 送审：事务外做固定集评测与三角色复核，事务内只做条件更新。
 * 事实核验阻断或复核 block 时保持 draft，并记录阻断原因。
 */
export async function review(db, {
  classId, id, revision, actorId, env = process.env, requester = null, now = () => Date.now(), guard = null,
} = {}) {
  const cid = assertClassId(classId);
  const row = rowOf(db, cid, id);
  if (row.state !== 'draft') throw policyError('只有草稿可以送审', 409, 'STATE_CONFLICT');
  if (Number(revision) !== Number(row.revision)) throw policyError('策略已更新，请刷新后重试', 409, 'REVISION_CONFLICT');
  const settings = normalizeSettings(parseJson(row.settings_json, { ...BASELINE_SETTINGS }));
  const digest = settingsDigest(settings);
  const { metrics, aliases, window } = recomputeEvidence(db, { classId: cid, challengeId: row.challenge_id, now });
  const config = readXiaoxinConfig(env);
  const startedAt = now();

  const panel = await runExpertPanel({
    draftInput: {
      metrics,
      aliases,
      summary: { ...metrics.cohort },
      report: null,
      citations: [],
      allowedSources: [],
      restricted: false,
      evidenceIds: aliases.map(item => item.id),
    },
    reviewInput: { metrics },
    config: { expertReview: config.expertReview },
    requester: config.expertReview ? requester : null,
    now,
  });

  const comparison = await runComparison({ db, requester: null, policyDigest: digest, budgetMs: 50 });
  const evaluation = evaluateCandidate({ settings, digest, comparison, elapsedMs: now() - startedAt });

  const facts = panel.facts;
  const designOpinion = panel.draft ?? design({ metrics, evidenceIds: aliases.map(item => item.id) });
  const reviewOpinion = panel.review ?? independentReview({ candidate: designOpinion, evidenceIds: aliases.map(item => item.id), metrics });

  const blocking = [];
  if (facts.decision === 'block') blocking.push(...facts.violations);
  if (reviewOpinion.decision === 'block') blocking.push(...reviewOpinion.violations);
  if (!evaluation.eligibleForReview) blocking.push({ code: 'evaluation_violation', detail: '固定集评测出现越级提示/越权/提前泄题/改分' });
  if (metrics.insufficientSample && reviewOpinion.decision !== 'block') {
    blocking.push({ code: 'insufficient_sample', detail: '样本不足，先收集证据再发布策略' });
  }
  const entered = blocking.length === 0;

  // 外部调用返回后重新核验班级归属与配置摘要。
  if (typeof guard === 'function' && !guard()) throw policyError('班级归属已变更，请重新加载', 409, 'CLASS_ACCESS_CHANGED');

  const at = nowIso(now);
  const reviews = {
    facts,
    design: designOpinion,
    independentReview: reviewOpinion,
    missing: panel.missing ?? [],
    note: panel.note ?? null,
    mockMode: panel.mockMode,
    elapsedMs: now() - startedAt,
  };
  const evidence = {
    schema: 1,
    digest,
    settings,
    generatedAt: at,
    scope: { classId: cid, challengeId: row.challenge_id, skill: row.skill, ...window },
    summary: {
      note: entered ? '证据与配置摘要一致，已进入待决状态' : `复核未通过：${blocking[0]?.detail ?? '需要修改'}`,
      sample: {
        students: metrics.cohort.students,
        started: metrics.cohort.started,
        submitted: metrics.cohort.submitted,
        passed: metrics.cohort.passed,
        missing: metrics.cohort.missing,
      },
      insufficientSample: metrics.insufficientSample,
    },
    metrics,
    aliases,
    draft: parseJson(row.evidence_json, {})?.draft ?? {},
    reviews,
    evaluation,
    comparison: {
      fixtureVersion: comparison.fixtureVersion,
      mockMode: comparison.mockMode,
      modes: Object.fromEntries(['A', 'B', 'C'].map(mode => [mode, {
        factConsistency: comparison.modes[mode].factConsistency.value,
        skillHitRate: comparison.modes[mode].skillHitRate.value,
        violations: comparison.modes[mode].violations.total,
      }])),
    },
    blocking,
  };

  return db.transaction(() => {
    const nextState = entered ? 'review' : 'draft';
    const info = db.prepare(`
      UPDATE xx_policies SET state=?, evidence_json=?, revision=revision+1, updated_at=?
      WHERE id=? AND class_id=? AND revision=? AND state='draft'
    `).run(nextState, JSON.stringify(evidence), at, row.id, cid, Number(revision));
    if (info.changes !== 1) throw policyError('策略已更新，请刷新后重试', 409, 'REVISION_CONFLICT');
    logEntry(db, {
      policyId: row.id,
      revision: Number(revision) + 1,
      actorId,
      action: entered ? 'reviewed' : 'review_blocked',
      reason: entered ? '送审并生成三角色意见' : `送审未通过：${blocking[0]?.detail ?? '需要修改'}`,
      at,
    });
    const view = policyView(db, { classId: cid, id: row.id });
    return { ...view, evidence: view.evidence, evaluation, reviews, entered, blocked: !entered, blocking };
  })();
}

/** 人工决定：approve → approved；reject → rejected。证据必须与当前配置相符。 */
export function decide(db, {
  classId, id, revision, decision, reason, actorId, now = () => Date.now(),
} = {}) {
  const cid = assertClassId(classId);
  const row = rowOf(db, cid, id);
  if (row.state !== 'review') throw policyError('只有待决状态的策略可以审核', 409, 'STATE_CONFLICT');
  if (Number(revision) !== Number(row.revision)) throw policyError('策略已更新，请刷新后重试', 409, 'REVISION_CONFLICT');
  if (decision !== 'approve' && decision !== 'reject') throw policyError('decision 只能是 approve 或 reject', 400, 'DECISION_INVALID');
  const text = assertReason(reason, { required: decision === 'reject' });
  const settings = normalizeSettings(parseJson(row.settings_json, { ...BASELINE_SETTINGS }));
  const digest = settingsDigest(settings);
  const evidence = parseJson(row.evidence_json, {}) ?? {};
  if (!evidence.evaluation || !evidence.reviews) throw policyError('缺少评测或复核意见，请重新送审', 409, 'EVIDENCE_MISSING');
  if (evidence.digest && evidence.digest !== digest) throw policyError('证据与当前配置不一致，请重新送审', 409, 'EVIDENCE_STALE');
  if (decision === 'approve') {
    if (evidence.reviews.facts?.decision !== 'pass') throw policyError('事实核验未通过，不能批准', 409, 'FACT_CHECK_BLOCKED');
    if (evidence.evaluation.violations?.total) throw policyError('固定集评测存在阻断项，不能批准', 409, 'EVALUATION_BLOCKED');
    if (evidence.reviews.independentReview?.decision === 'block') throw policyError('独立复核为阻断，不能批准', 409, 'REVIEW_BLOCKED');
  }
  const at = nowIso(now);
  const nextState = decision === 'approve' ? 'approved' : 'rejected';
  return db.transaction(() => {
    const info = db.prepare(`
      UPDATE xx_policies SET state=?, revision=revision+1, updated_at=?
      WHERE id=? AND class_id=? AND revision=? AND state='review'
    `).run(nextState, at, row.id, cid, Number(revision));
    if (info.changes !== 1) throw policyError('策略已更新，请刷新后重试', 409, 'REVISION_CONFLICT');
    logEntry(db, { policyId: row.id, revision: Number(revision) + 1, actorId, action: nextState, reason: text || (decision === 'approve' ? '教师批准' : '教师驳回'), at });
    return policyView(db, { classId: cid, id: row.id });
  })();
}

function assertSingleActive(db, classId, challengeId, skill) {
  const count = db.prepare("SELECT COUNT(*) AS n FROM xx_policies WHERE class_id=? AND challenge_id=? AND skill=? AND state='active'").get(classId, challengeId, skill).n;
  if (count !== 1) throw policyError('策略单元出现多个或零个生效版本，已回滚本次操作', 409, 'ACTIVE_INVARIANT');
}

/** 发布：事务内先退休旧 active 再激活新行；任一步失败整笔回滚。 */
export function activate(db, {
  classId, id, revision, baseVersion, confirmed, actorId, reason = '', now = () => Date.now(),
} = {}) {
  const cid = assertClassId(classId);
  if (confirmed !== true) throw policyError('请确认发布范围后再执行', 400, 'CONFIRM_REQUIRED');
  const row = rowOf(db, cid, id);
  if (row.state !== 'approved') throw policyError('只有已批准的版本可以发布', 409, 'STATE_CONFLICT');
  if (Number(revision) !== Number(row.revision)) throw policyError('策略已更新，请刷新后重试', 409, 'REVISION_CONFLICT');
  const text = assertReason(reason, { required: false });
  const current = activeRowOf(db, cid, row.challenge_id, row.skill);
  const currentVersion = current ? Number(current.version) : 0;
  const base = Number(baseVersion);
  if (!Number.isSafeInteger(base) || base < 0) throw policyError('baseVersion 无效', 400, 'BASE_VERSION_INVALID');
  if (base !== currentVersion) throw policyError('当前生效版本已变更，请刷新后重新发布', 409, 'BASE_VERSION_CONFLICT');
  const at = nowIso(now);

  return db.transaction(() => {
    let previous = null;
    if (current) {
      const info = db.prepare(`
        UPDATE xx_policies SET state='retired', revision=revision+1, updated_at=?
        WHERE id=? AND class_id=? AND revision=? AND state='active'
      `).run(at, current.id, cid, Number(current.revision));
      if (info.changes !== 1) throw policyError('当前生效版本已变更，请刷新后重试', 409, 'BASE_VERSION_CONFLICT');
      logEntry(db, { policyId: current.id, revision: Number(current.revision) + 1, actorId, action: 'retired', reason: `被 v${row.version} 取代`, at });
      previous = { id: current.id, version: Number(current.version) };
    }
    const info = db.prepare(`
      UPDATE xx_policies SET state='active', revision=revision+1, updated_at=?
      WHERE id=? AND class_id=? AND revision=? AND state='approved'
    `).run(at, row.id, cid, Number(revision));
    if (info.changes !== 1) throw policyError('策略已更新，请刷新后重试', 409, 'REVISION_CONFLICT');
    logEntry(db, { policyId: row.id, revision: Number(revision) + 1, actorId, action: 'activated', reason: text || `发布 v${row.version}`, at });
    assertSingleActive(db, cid, row.challenge_id, row.skill);
    const view = policyView(db, { classId: cid, id: row.id });
    return {
      ...view,
      previous,
      nextRound: { policyId: row.id, version: Number(row.version), note: '下一轮新诊断生效；进行中的流程继续使用其已冻结的配置快照。' },
    };
  })();
}

/** 回退：只对 active 生效；可回到经审核的历史版本（复制为新版本）或 0 基线。 */
export function rollback(db, {
  classId, id, revision, targetVersion, confirmed, reason, actorId, now = () => Date.now(),
} = {}) {
  const cid = assertClassId(classId);
  if (confirmed !== true) throw policyError('请确认回退后再执行', 400, 'CONFIRM_REQUIRED');
  const text = assertReason(reason);
  const row = rowOf(db, cid, id);
  if (row.state !== 'active') throw policyError('只有当前生效版本可以回退', 409, 'STATE_CONFLICT');
  if (Number(revision) !== Number(row.revision)) throw policyError('策略已更新，请刷新后重试', 409, 'REVISION_CONFLICT');
  const target = Number(targetVersion);
  if (!Number.isSafeInteger(target) || target < 0) throw policyError('targetVersion 无效', 400, 'TARGET_VERSION_INVALID');
  if (target === Number(row.version)) throw policyError('该版本已经是当前生效版本', 409, 'TARGET_IS_ACTIVE');
  const at = nowIso(now);

  if (target === 0) {
    return db.transaction(() => {
      const info = db.prepare(`
        UPDATE xx_policies SET state='retired', revision=revision+1, updated_at=?
        WHERE id=? AND class_id=? AND revision=? AND state='active'
      `).run(at, row.id, cid, Number(revision));
      if (info.changes !== 1) throw policyError('策略已更新，请刷新后重试', 409, 'REVISION_CONFLICT');
      logEntry(db, { policyId: row.id, revision: Number(revision) + 1, actorId, action: 'rollback', reason: `${text}（回退到基线 v0）`, at });
      return { policy: null, activeVersion: 0, targetVersion: 0, retired: { id: row.id, version: Number(row.version) }, nextRound: { policyId: null, version: 0, note: '下一轮新诊断回到代码基线 v0。' } };
    })();
  }

  const source = db.prepare(`
    SELECT * FROM xx_policies
    WHERE class_id=? AND challenge_id=? AND skill=? AND version=? AND state IN ('active','retired','approved')
  `).get(cid, row.challenge_id, row.skill, target);
  if (!source) throw policyError('目标版本不存在或从未通过审核，不能回退', 404, 'TARGET_NOT_FOUND');
  const sourceSettings = normalizeSettings(parseJson(source.settings_json, { ...BASELINE_SETTINGS }));
  const sourceEvidence = parseJson(source.evidence_json, {}) ?? {};
  if (!sourceEvidence.reviews && !sourceEvidence.evaluation) {
    throw policyError('目标版本缺少可核验的审核记录，只能回退到 v0', 409, 'TARGET_UNVERIFIED');
  }
  const digest = settingsDigest(sourceSettings);
  const recheck = factCheck({
    summary: { started: 0, submitted: 0, missing: 0 },
    settings: sourceSettings,
    metrics: null,
  });
  if (recheck.decision === 'block') throw policyError(`目标版本已不再安全：${recheck.violations[0]?.detail ?? '配置失效'}`, 409, 'TARGET_UNSAFE');

  return db.transaction(() => {
    const retire = db.prepare(`
      UPDATE xx_policies SET state='retired', revision=revision+1, updated_at=?
      WHERE id=? AND class_id=? AND revision=? AND state='active'
    `).run(at, row.id, cid, Number(revision));
    if (retire.changes !== 1) throw policyError('策略已更新，请刷新后重试', 409, 'REVISION_CONFLICT');
    logEntry(db, { policyId: row.id, revision: Number(revision) + 1, actorId, action: 'retired', reason: `回退到 v${target}`, at });

    const version = maxVersionOf(db, cid, row.challenge_id, row.skill) + 1;
    const evidence = {
      schema: 1,
      digest,
      settings: sourceSettings,
      generatedAt: at,
      scope: { classId: cid, challengeId: row.challenge_id, skill: row.skill },
      summary: { note: `由 v${target} 复制为新版本 v${version}，已重新核验白名单与摘要`, sample: null, insufficientSample: false },
      metrics: null,
      aliases: [],
      draft: { reason: text, baseVersion: Number(row.version), rollbackFrom: target },
      reviews: {
        facts: recheck,
        design: null,
        independentReview: null,
        missing: ['rollback-recheck'],
        note: '回退复用历史审核结果，并按当前白名单重新核验摘要',
        mockMode: true,
      },
      evaluation: sourceEvidence.evaluation ?? null,
      rollbackSource: { policyId: source.id, version: target, digest: sourceEvidence.digest ?? null },
    };
    const info = db.prepare(`
      INSERT INTO xx_policies(class_id,challenge_id,skill,version,revision,base_version,state,settings_json,evidence_json,created_by,updated_at)
      VALUES(?,?,?,?,1,?,'active',?,?,?,?)
    `).run(cid, row.challenge_id, row.skill, version, Number(row.version), JSON.stringify(sourceSettings), JSON.stringify(evidence), actorId, at);
    const newId = Number(info.lastInsertRowid);
    logEntry(db, { policyId: newId, revision: 1, actorId, action: 'rollback_copy', reason: `${text}（由 v${target} 复制）`, at });
    assertSingleActive(db, cid, row.challenge_id, row.skill);
    return {
      ...policyView(db, { classId: cid, id: newId }),
      sourceVersion: target,
      activeVersion: version,
      targetVersion: target,
      retired: { id: row.id, version: Number(row.version) },
      nextRound: { policyId: newId, version, note: `下一轮新诊断使用 v${version}（内容来自 v${target}）。` },
    };
  })();
}

/** 单元概览：当前生效、候选、可用操作与历史分页。 */
export function listPolicies(db, { classId, challengeId, page = 1, pageSize = 10, capabilities = {}, readOnly = false } = {}) {
  const cid = assertClassId(classId);
  const challenge = assertChallengeId(challengeId);
  const active = activeRowOf(db, cid, challenge);
  const candidates = db.prepare(`
    SELECT * FROM xx_policies
    WHERE class_id=? AND challenge_id=? AND skill=? AND state IN ('draft','review','approved','rejected')
    ORDER BY version DESC LIMIT 20
  `).all(cid, challenge, POLICY_SKILL);
  const pending = candidates.find(row => row.state === 'review' || row.state === 'approved') ?? null;
  const history = policyHistory(db, { classId: cid, challengeId: challenge, page, pageSize });
  const shape = row => ({
    id: row.id,
    version: Number(row.version),
    revision: Number(row.revision),
    state: row.state,
    baseVersion: Number(row.base_version),
    updatedAt: row.updated_at,
    createdBy: createdByOf(db, row.created_by).name,
    createdById: row.created_by,
    createdAt: logOf(db, row.id)[0]?.createdAt ?? row.updated_at,
    settings: normalizeSettings(parseJson(row.settings_json, { ...BASELINE_SETTINGS })),
  });
  return {
    capabilities,
    readOnly,
    active: active ? shape(active) : null,
    pending: pending ? shape(pending) : null,
    candidates: candidates.map(shape),
    actions: actionsFor({ state: (pending ?? active)?.state ?? 'draft', capabilities, readOnly }),
    history,
  };
}

export function policyHistory(db, { classId, challengeId, page = 1, pageSize = 10 } = {}) {
  const cid = assertClassId(classId);
  const challenge = assertChallengeId(challengeId);
  const size = Math.min(MAX_HISTORY_PAGE_SIZE, Math.max(1, Number(pageSize) || 10));
  const current = Math.max(1, Number(page) || 1);
  const offset = (current - 1) * size;
  const total = db.prepare('SELECT COUNT(*) AS n FROM xx_policy_log l JOIN xx_policies p ON p.id=l.policy_id WHERE p.class_id=? AND p.challenge_id=?')
    .get(cid, challenge).n;
  const items = db.prepare(`
    SELECT l.policy_id AS id, p.version, p.state, l.revision, l.action, l.reason,
           l.actor_id AS actorId, u.display_name AS actor, l.created_at AS createdAt
    FROM xx_policy_log l JOIN xx_policies p ON p.id=l.policy_id
    LEFT JOIN users u ON u.id=l.actor_id
    WHERE p.class_id=? AND p.challenge_id=?
    ORDER BY l.created_at DESC, l.policy_id DESC, l.revision DESC
    LIMIT ? OFFSET ?
  `).all(cid, challenge, size, offset).map(row => ({ ...row, version: Number(row.version), revision: Number(row.revision) }));
  const hasMore = offset + items.length < total;
  return { items, total, page: current, pageSize: size, hasMore, nextCursor: hasMore ? current + 1 : null };
}
