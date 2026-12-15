/**
 * 小芯 V2 第二阶段路由：/api/student/xiaoxin/* 与教师撤回接口。
 *
 * 约定：
 * - 身份只取自 req.user；ownerId 不接收请求值。
 * - 所有响应 Cache-Control: no-store（个人数据）。
 * - 开关关闭时拒绝新功能写入与附带数据（403 + code:'DISABLED'），
 *   但**保留偏好查看与撤销**，撤回与权限重检始终生效。
 * - 教师接口 requireRole('teacher') + teacherOwnsClass 双重校验，跨班一律 404。
 */
import { Router } from 'express';
import { teacherOwnsClass } from '../db.js';
import { coachExperiments } from '../learningCoach.js';
import { readXiaoxinConfig, studentCapabilities } from './capabilities.js';
import { createPreferenceStore } from './preferences.js';
import { createNudgeService } from './nudges.js';
import { createXiaoxinHooks } from './hooks.js';
import {
  isKnownLab, readSource, searchSources, withdrawPublication,
} from './retrieval.js';

const STUDENT_BASE = '/student/xiaoxin';
const TEACHER_WITHDRAW = '/teacher/classes/:classId/learning-coach/sources/withdraw';
const SOURCE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/;

export function createXiaoxinRouter({ db, requireRole, options = {} }) {
  const router = Router();
  const env = () => options.env ?? process.env;
  const config = () => readXiaoxinConfig(env());
  const now = options.now ?? (() => Date.now());
  const preferences = createPreferenceStore({ db, now });
  const nudges = createNudgeService({
    db,
    now,
    // 开关按请求读取（依赖收敛已由 capabilities 完成：nudges 需要 preferences）。
    config: {
      get nudges() { return config().nudges; },
      get preferences() { return config().preferences; },
    },
    preferenceFor: ({ ownerId, challengeId }) => preferences.effective({ ownerId, challengeId }).nudge,
    policyForRun: (runId) => createXiaoxinHooks({ db, env: env(), now }).runPolicy(runId),
  });

  const action = (fn) => async (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    try {
      await fn(req, res);
    } catch (error) {
      if (error?.status) {
        return res.status(error.status).json({ error: error.message, ...(error.code ? { code: error.code } : {}) });
      }
      next(error);
    }
  };
  const refuseDisabled = (res, message) => res.status(403).json({ error: message, code: 'DISABLED' });

  router.use(STUDENT_BASE, requireRole('student'));

  router.get(STUDENT_BASE + '/capabilities', action((req, res) => {
    res.json(studentCapabilities(env()));
  }));

  router.post(STUDENT_BASE + '/search', action((req, res) => {
    if (!config().retrieval) return refuseDisabled(res, '资料检索未开启');
    const body = req.body ?? {};
    res.json(searchSources({
      db,
      ownerId: req.user.id,
      query: body.query,
      chapterId: body.chapterId,
      challengeId: body.challengeId ?? null,
      classId: body.classId ?? null,
      scopes: body.scopes ?? ['course'],
    }));
  }));

  router.post(STUDENT_BASE + '/read', action((req, res) => {
    if (!config().retrieval) return refuseDisabled(res, '资料检索未开启');
    const body = req.body ?? {};
    res.json(readSource({
      db,
      ownerId: req.user.id,
      ref: body.ref,
      version: body.version,
      digest: body.digest,
    }));
  }));

  // 偏好查看与撤销不受开关限制：关闭开关只能停止「新增/改写」，不能扣住已有偏好的出口。
  router.get(STUDENT_BASE + '/preferences', action((req, res) => {
    res.json(preferences.list({ ownerId: req.user.id, scope: req.query?.scope ?? null }));
  }));

  router.put(STUDENT_BASE + '/preferences/:key', action((req, res) => {
    if (!config().preferences) return refuseDisabled(res, '跨会话偏好未开启');
    const body = req.body ?? {};
    const result = preferences.put({
      ownerId: req.user.id,
      key: req.params.key,
      scope: body.scope,
      value: body.value,
      expectedVersion: body.expectedVersion,
      source: body.source,
      confirmed: body.confirmed,
    });
    res.status(result.created ? 201 : 200).json({ item: result.item });
  }));

  router.post(STUDENT_BASE + '/preferences/:key/revoke', action((req, res) => {
    const body = req.body ?? {};
    const result = preferences.revoke({
      ownerId: req.user.id,
      key: req.params.key,
      scope: body.scope,
      expectedVersion: body.expectedVersion,
    });
    res.json({ item: result.item, revoked: true });
  }));

  router.get(STUDENT_BASE + '/evidence', action((req, res) => {
    if (!config().preferences) return refuseDisabled(res, '学习证据未开启');
    const challengeId = req.query?.challengeId;
    if (!isKnownLab(challengeId)) {
      return res.status(400).json({ error: '请选择有效的实验' });
    }
    const rows = db.prepare(
      `SELECT status, updated_at AS at, hint_level AS hintLevel, retest_json AS retestJson
         FROM learning_coach_runs WHERE owner_id=? AND challenge_id=? ORDER BY id DESC LIMIT 3`,
    ).all(req.user.id, challengeId);
    res.json({
      items: rows.map((row) => {
        let coverage = null;
        if (row.retestJson) {
          try {
            const retest = JSON.parse(row.retestJson);
            coverage = retest?.coverage?.kind ?? (retest?.result ? 'retest' : null);
          } catch {
            coverage = null;
          }
        }
        // 只展示观察事实：状态、时间、提示层级、题型；不含答案、名单或教师评语。
        return { status: row.status, at: row.at, hintLevel: Number(row.hintLevel), coverage };
      }),
    });
  }));

  router.post(STUDENT_BASE + '/nudges/claim', action((req, res) => {
    if (!config().nudges) return refuseDisabled(res, '主动提示未开启');
    const body = req.body ?? {};
    const result = nudges.claim({ ownerId: req.user.id, runId: body.runId, revision: body.revision });
    res.status(result.offered ? 201 : 200).json(result);
  }));

  router.post(STUDENT_BASE + '/nudges/decision', action((req, res) => {
    if (!config().nudges) return refuseDisabled(res, '主动提示未开启');
    const body = req.body ?? {};
    const result = nudges.decide({
      ownerId: req.user.id,
      runId: body.runId,
      rule: body.rule,
      decision: body.decision,
    });
    res.json({ ...result, rule: body.rule });
  }));

  router.post(TEACHER_WITHDRAW, requireRole('teacher'), action((req, res) => {
    const classId = Number(req.params.classId);
    if (!Number.isSafeInteger(classId) || classId < 1 || !teacherOwnsClass(db, req.user.id, classId)) {
      return res.status(404).json({ error: '班级不存在或无权访问' });
    }
    const body = req.body ?? {};
    const challengeId = body.challengeId;
    if (!isKnownLab(challengeId)) return res.status(400).json({ error: '请选择有效的实验' });
    if (typeof body.sourceId !== 'string' || !SOURCE_ID.test(body.sourceId)) {
      return res.status(400).json({ error: '资料来源无效' });
    }
    if (!Number.isSafeInteger(body.version) || body.version < 1) {
      return res.status(400).json({ error: '资料版本无效' });
    }
    const result = withdrawPublication({
      db, classId, challengeId, sourceId: body.sourceId, version: body.version, now,
    });
    res.json({ state: result.state, version: result.version });
  }));

  // 便于测试与其他模块复用的只读元数据（不含个人数据）。
  router.get(STUDENT_BASE + '/experiments', action((req, res) => {
    res.json({ experiments: coachExperiments().map(({ id, title }) => ({ id, title })) });
  }));

  return router;
}
