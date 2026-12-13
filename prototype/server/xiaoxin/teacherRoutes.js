/**
 * P3 教师端接口：/api/teacher/classes/:classId/xiaoxin
 *
 * 契约（docs/xiaoxin-v2-architecture.md §6 / 06-phase3.md §P3.4）：
 * - 班级与归属用 teacherOwnsClass 校验；跨班 ID 一律 404，客户端不能指定 actor。
 * - 写请求额外要求直接归属（只读协作/演示账号只能读）、班级未归档、revision 匹配。
 * - GET 全部 no-store；外部调用返回后重新核验归属。
 * - 开关从 options.env ?? process.env 读取，默认全关。
 */
import { Router } from 'express';
import { teacherOwnsClass, teacherOwnsClassDirectly } from '../db.js';
import { coachExperiments } from '../learningCoach.js';
import { readXiaoxinConfig, teacherCapabilities } from './capabilities.js';
import { buildEvidence, summarizeCohort } from './evaluation.js';
import {
  activate,
  activePolicyConfig,
  createDraft,
  decide,
  listPolicies,
  policyError,
  policyHistory,
  policyView,
  review,
  rollback,
  updateDraft,
} from './policyRepository.js';
import { runExpertPanel } from './reviewers.js';

const MAX_WINDOW_DAYS = 180;
const DEFAULT_WINDOW_DAYS = 30;
const SUGGESTION_LIMIT = 6;

function parseTime(value, label) {
  if (value === null || value === undefined || value === '') return NaN;
  if (typeof value === 'number') return value;
  const text = String(value).trim();
  const parsed = /^\d+$/.test(text) ? Number(text) : Date.parse(text);
  if (!Number.isFinite(parsed)) throw policyError(`${label} 不是合法时间`, 400, 'WINDOW_INVALID');
  return parsed;
}

function windowOf(req, now = Date.now()) {
  const toMs = req.query.to ? parseTime(req.query.to, 'to') : now;
  const fromMs = req.query.from ? parseTime(req.query.from, 'from') : toMs - DEFAULT_WINDOW_DAYS * 86400000;
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || fromMs >= toMs) throw policyError('时间区间无效：需要 from 早于 to', 400, 'WINDOW_INVALID');
  if (toMs - fromMs > MAX_WINDOW_DAYS * 86400000) throw policyError(`时间区间最多 ${MAX_WINDOW_DAYS} 天`, 400, 'WINDOW_TOO_LARGE');
  return { from: new Date(fromMs).toISOString(), to: new Date(toMs).toISOString() };
}

function revisionOf(body) {
  const revision = Number(body?.revision);
  if (!Number.isSafeInteger(revision) || revision < 1) throw policyError('缺少有效的 revision，请刷新后重试', 400, 'REVISION_REQUIRED');
  return revision;
}

function challengeOf(value, { required = true } = {}) {
  if (value === undefined || value === null || value === '') {
    if (required) throw policyError('请选择实验', 400, 'CHALLENGE_REQUIRED');
    return null;
  }
  const id = String(value);
  if (!coachExperiments().some(item => item.id === id)) throw policyError('该实验尚未接入教学策略', 400, 'CHALLENGE_INVALID');
  return id;
}

/** 指标按契约口径展示：分母 0 → null，「未记录」与真实 0 分开。 */
function metricsPayload(metrics) {
  const coverageRows = metrics.coverage?.items ?? [];
  const countOf = type => coverageRows.find(row => row.type === type)?.started ?? null;
  const missingFields = [];
  const coverage = {
    inputPrediction: countOf('input_prediction'),
    transferItem: countOf('transfer_item'),
    unknown: countOf('unknown'),
  };
  if (coverage.inputPrediction === null) missingFields.push('coverage.inputPrediction：本区间没有同规格输入预测记录');
  if (coverage.transferItem === null) missingFields.push('coverage.transferItem：本区间没有登记变式题（transfer_item）记录');
  if (coverage.unknown === null) missingFields.push('coverage.unknown：本区间没有题型未记录的首轮复测');
  if (metrics.rates.firstPassWithoutHint === null) missingFields.push('rates.firstPassWithoutHint：无提示首轮已提交数为 0');
  if (metrics.insufficientSample) missingFields.push('byVersion：样本不足，已隐藏版本细分');
  return {
    ...metrics,
    range: { from: metrics.from, to: metrics.to },
    windowCount: metrics.cohort.started,
    students: metrics.cohort.students,
    cohort: {
      started: metrics.cohort.started,
      submitted: metrics.cohort.submitted,
      passed: metrics.cohort.passed,
      missing: metrics.cohort.missing,
      students: metrics.cohort.students,
      tasks: metrics.cohort.tasks,
      taskSamples: metrics.cohort.taskSamples,
    },
    byVersion: (metrics.byVersion ?? []).map(row => ({
      ...row,
      notComparableReason: metrics.insufficientSample ? '样本不足（少于 5 名不同学生），已隐藏细分' : null,
    })),
    coverage,
    missingFields,
    notComparable: metrics.incomparable,
    insufficientSample: metrics.insufficientSample,
  };
}

export function createXiaoxinTeacherRouter({ db, requireRole, options = {} }) {
  const router = Router();
  const env = options.env ?? process.env;
  const requester = options.requester ?? options.expertRequester ?? null;
  const suggestionHits = new Map();
  const base = '/teacher/classes/:classId/xiaoxin';

  const action = fn => async (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    try {
      await fn(req, res);
    } catch (error) {
      if (error?.status) {
        res.status(error.status).json({
          error: error.message,
          code: error.code ?? null,
          ...(error.view ? { policy: error.view, evaluation: error.evaluation ?? null, reviews: error.reviews ?? null } : {}),
        });
      } else {
        next(error);
      }
    }
  };

  router.use(base, requireRole('teacher'), (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    const classId = Number(req.params.classId);
    if (!Number.isSafeInteger(classId) || classId < 1 || !teacherOwnsClass(db, req.user.id, classId)) {
      return res.status(404).json({ error: '班级不存在或无权访问', code: 'CLASS_NOT_FOUND' });
    }
    req.xxClassId = classId;
    req.xxReadOnly = !teacherOwnsClassDirectly(db, req.user.id, classId);
    req.xxClassStatus = db.prepare('SELECT status FROM classes WHERE id=?').get(classId)?.status ?? 'active';
    next();
  });

  const requireFeature = key => (req, res, next) => {
    const config = readXiaoxinConfig(env);
    if (!config[key]) {
      return res.status(503).json({
        error: `该功能未开启（${key === 'evaluation' ? 'XX_EVALUATION' : key === 'policyReview' ? 'XX_POLICY_REVIEW' : 'XX_POLICY_APPLY'}）`,
        code: 'FEATURE_OFF',
        capabilities: teacherCapabilities(env),
      });
    }
    req.xxConfig = config;
    next();
  };

  const writeGate = requireFeature('policyReview');
  const applyGate = requireFeature('policyApply');

  function assertWritable(req) {
    if (req.xxReadOnly) throw policyError('只读账号不能修改本班教学策略', 403, 'CLASS_READ_ONLY');
    if (req.xxClassStatus === 'archived') throw policyError('班级已归档，不能修改教学策略', 409, 'CLASS_ARCHIVED');
  }

  function caps() {
    return teacherCapabilities(env);
  }

  router.get(base + '/capabilities', action((req, res) => {
    res.json({ capabilities: caps(), readOnly: req.xxReadOnly, classId: req.xxClassId });
  }));

  router.get(base + '/metrics', requireFeature('evaluation'), action((req, res) => {
    const challengeId = challengeOf(req.query.challengeId, { required: false });
    const window = windowOf(req);
    const metrics = summarizeCohort(db, { classId: req.xxClassId, challengeId, ...window });
    res.json(metricsPayload(metrics));
  }));

  router.get(base + '/policies', requireFeature('evaluation'), action((req, res) => {
    const challengeId = challengeOf(req.query.challengeId);
    const page = Number(req.query.page) || 1;
    const payload = listPolicies(db, {
      classId: req.xxClassId,
      challengeId,
      page,
      pageSize: Number(req.query.pageSize) || 10,
      capabilities: caps(),
      readOnly: req.xxReadOnly,
    });
    res.json({
      ...payload,
      classId: req.xxClassId,
      challengeId,
      experiments: coachExperiments(),
      activeConfig: activePolicyConfig(db, { classId: req.xxClassId, challengeId }),
      // 「当前使用」= active；「下一轮生效」= 已批准但尚未发布的候选。
      nextRound: payload.candidates.find(row => row.state === 'approved') ?? null,
    });
  }));

  router.get(base + '/policies/:id', requireFeature('evaluation'), action((req, res) => {
    const view = policyView(db, { classId: req.xxClassId, id: Number(req.params.id), capabilities: caps(), readOnly: req.xxReadOnly });
    res.json({ ...view, capabilities: caps(), readOnly: req.xxReadOnly });
  }));

  router.get(base + '/history', requireFeature('evaluation'), action((req, res) => {
    const challengeId = challengeOf(req.query.challengeId);
    res.json(policyHistory(db, { classId: req.xxClassId, challengeId, page: Number(req.query.page) || 1, pageSize: Number(req.query.pageSize) || 10 }));
  }));

  router.post(base + '/suggestions', writeGate, action(async (req, res) => {
    assertWritable(req);
    const challengeId = challengeOf(req.body?.challengeId);
    const window = windowOf({ query: req.body ?? {} });
    const now = Date.now(), hits = (suggestionHits.get(req.user.id) ?? []).filter(at => now - at < 60000);
    if (hits.length >= SUGGESTION_LIMIT) throw policyError('生成建议过于频繁，请稍后再试', 429, 'RATE_LIMITED');
    suggestionHits.set(req.user.id, [...hits, now]);
    const metrics = summarizeCohort(db, { classId: req.xxClassId, challengeId, ...window });
    const aliases = buildEvidence(metrics);
    const mode = req.body?.mode === 'rules' ? 'rules' : 'auto';
    const config = readXiaoxinConfig(env);
    const panel = await runExpertPanel({
      draftInput: { metrics, aliases, summary: { ...metrics.cohort }, report: null, citations: [], allowedSources: [], evidenceIds: aliases.map(item => item.id) },
      reviewInput: { metrics },
      config: { expertReview: config.expertReview && mode !== 'rules' },
      requester: config.expertReview && mode !== 'rules' ? requester : null,
    });
    // 外部调用返回后重新核验归属与只读状态。
    assertWritable(req);
    if (!teacherOwnsClassDirectly(db, req.user.id, req.xxClassId)) throw policyError('班级归属已变更，请重新加载', 409, 'CLASS_ACCESS_CHANGED');
    res.json({
      suggestion: panel.draft,
      evidence: { aliases, summary: metrics.rates, insufficientSample: metrics.insufficientSample },
      reviews: { facts: panel.facts, independentReview: panel.review },
      ruleOnly: panel.mockMode,
      missing: panel.missing,
      note: panel.note,
      mode,
      window,
    });
  }));

  router.post(base + '/policies', writeGate, action((req, res) => {
    assertWritable(req);
    const challengeId = challengeOf(req.body?.challengeId);
    const view = createDraft(db, {
      classId: req.xxClassId,
      challengeId,
      settings: req.body?.settings,
      reason: req.body?.reason,
      baseVersion: req.body?.baseVersion,
      actorId: req.user.id,
    });
    res.status(201).json({ ...view, id: view.policy.id, version: view.policy.version, revision: view.policy.revision, state: view.policy.state, settings: view.policy.settings });
  }));

  router.patch(base + '/policies/:id', writeGate, action((req, res) => {
    assertWritable(req);
    const revision = revisionOf(req.body);
    const updated = updateDraft(db, {
      classId: req.xxClassId,
      id: Number(req.params.id),
      revision,
      settings: req.body?.settings,
      reason: req.body?.reason,
      actorId: req.user.id,
    });
    res.json({ ...updated, id: updated.policy.id, version: updated.policy.version, revision: updated.policy.revision, state: updated.policy.state, settings: updated.policy.settings });
  }));

  router.post(base + '/policies/:id/review', writeGate, action(async (req, res) => {
    assertWritable(req);
    const revision = revisionOf(req.body);
    const result = await review(db, {
      classId: req.xxClassId,
      id: Number(req.params.id),
      revision,
      actorId: req.user.id,
      env,
      requester,
      guard: () => teacherOwnsClassDirectly(db, req.user.id, req.xxClassId),
    });
    if (!teacherOwnsClassDirectly(db, req.user.id, req.xxClassId)) throw policyError('班级归属已变更，请重新加载', 409, 'CLASS_ACCESS_CHANGED');
    if (result.blocked) {
      return res.status(409).json({
        error: result.blocking?.[0]?.detail ?? '复核未通过，需要修改后重新送审',
        code: 'REVIEW_BLOCKED',
        blockings: result.blocking ?? [],
        policy: result.policy,
        evaluation: result.evaluation,
        reviews: result.reviews,
        evidence: result.evidence,
      });
    }
    const refreshed = policyView(db, {
      classId: req.xxClassId,
      id: Number(req.params.id),
      capabilities: caps(),
      readOnly: req.xxReadOnly,
    });
    res.json({ ...refreshed, evaluation: result.evaluation, reviews: result.reviews, evidence: result.evidence, entered: true });
  }));

  router.post(base + '/policies/:id/decision', writeGate, action((req, res) => {
    assertWritable(req);
    const revision = revisionOf(req.body);
    const decision = req.body?.decision === 'approve' ? 'approve' : req.body?.decision === 'reject' ? 'reject' : req.body?.decision;
    const view = decide(db, {
      classId: req.xxClassId,
      id: Number(req.params.id),
      revision,
      decision,
      reason: req.body?.reason,
      actorId: req.user.id,
    });
    res.json({ ...view, id: view.policy.id, version: view.policy.version, revision: view.policy.revision, state: view.policy.state, settings: view.policy.settings });
  }));

  router.post(base + '/policies/:id/activate', applyGate, action((req, res) => {
    assertWritable(req);
    const revision = revisionOf(req.body);
    const view = activate(db, {
      classId: req.xxClassId,
      id: Number(req.params.id),
      revision,
      baseVersion: req.body?.baseVersion,
      confirmed: req.body?.confirmed,
      reason: req.body?.reason,
      actorId: req.user.id,
    });
    res.json({
      ...view,
      id: view.policy.id,
      version: view.policy.version,
      revision: view.policy.revision,
      state: view.policy.state,
      settings: view.policy.settings,
      nextRound: view.nextRound,
    });
  }));

  router.post(base + '/policies/:id/rollback', applyGate, action((req, res) => {
    assertWritable(req);
    const revision = revisionOf(req.body);
    const view = rollback(db, {
      classId: req.xxClassId,
      id: Number(req.params.id),
      revision,
      targetVersion: req.body?.targetVersion,
      confirmed: req.body?.confirmed,
      reason: req.body?.reason,
      actorId: req.user.id,
    });
    res.json({ ...view, nextRound: view.nextRound ?? null });
  }));

  return router;
}
