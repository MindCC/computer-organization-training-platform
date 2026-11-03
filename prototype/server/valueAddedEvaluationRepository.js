import { randomInt, randomUUID } from 'node:crypto';
import {
  VALUE_ADDED_MODULE_ID, formIdForRound, getEvaluationQuestions, gradeEvaluationRound,
} from '../src/shared/valueAddedEvaluation.js';

const ACTIVE_ROUND = new Set(['pre', 'post', 'transfer']);
const NEXT_STATUS = { pre: 'learning', post: 'transfer', transfer: 'completed' };
const ROUND_FOR_STATUS = { pre: 'pre', post: 'post', transfer: 'transfer' };
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
const parse = (value, fallback) => { try { return JSON.parse(value); } catch { return fallback; } };
const finite = value => Number.isFinite(Number(value)) ? Number(value) : null;

export function ensureValueAddedEvaluationTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS value_added_evaluations (
      id TEXT PRIMARY KEY,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      module_id TEXT NOT NULL,
      form_order TEXT NOT NULL CHECK (form_order IN ('AB','BA')),
      status TEXT NOT NULL CHECK (status IN ('pre','learning','post','transfer','completed')),
      learning_seconds INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      completed_at TEXT,
      UNIQUE(student_id,module_id)
    );
    CREATE INDEX IF NOT EXISTS idx_value_added_student ON value_added_evaluations(student_id,module_id);
    CREATE TABLE IF NOT EXISTS value_added_rounds (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      evaluation_id TEXT NOT NULL REFERENCES value_added_evaluations(id) ON DELETE CASCADE,
      round TEXT NOT NULL CHECK (round IN ('pre','post','transfer')),
      form_id TEXT NOT NULL,
      score INTEGER NOT NULL,
      answers_json TEXT NOT NULL,
      results_json TEXT NOT NULL,
      elapsed_seconds INTEGER NOT NULL DEFAULT 0,
      client_submission_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(evaluation_id,round),
      UNIQUE(evaluation_id,client_submission_id)
    );
    CREATE INDEX IF NOT EXISTS idx_value_added_rounds_evaluation ON value_added_rounds(evaluation_id,round);
  `);
}

function roundDto(row, includeResults) {
  return {
    score: row.score,
    elapsedSeconds: row.elapsed_seconds,
    submittedAt: row.created_at,
    ...(includeResults ? { results: parse(row.results_json, []) } : {}),
  };
}

export function getValueAddedEvaluation(db, studentId, evaluationId) {
  const evaluation = db.prepare('SELECT * FROM value_added_evaluations WHERE id=? AND student_id=?').get(evaluationId, studentId);
  if (!evaluation) return null;
  const rows = db.prepare('SELECT * FROM value_added_rounds WHERE evaluation_id=? ORDER BY id').all(evaluation.id);
  const completed = evaluation.status === 'completed';
  const rounds = Object.fromEntries(rows.map(row => [row.round, roundDto(row, completed)]));
  const currentRound = ROUND_FOR_STATUS[evaluation.status] ?? null;
  const report = completed ? personalReport(rounds) : null;
  return {
    id: evaluation.id,
    moduleId: evaluation.module_id,
    status: evaluation.status,
    currentRound,
    questions: currentRound ? getEvaluationQuestions(formIdForRound(evaluation.form_order, currentRound)) : [],
    rounds,
    learningSeconds: evaluation.learning_seconds,
    createdAt: evaluation.created_at,
    updatedAt: evaluation.updated_at,
    completedAt: evaluation.completed_at,
    report,
  };
}

export function getCurrentValueAddedEvaluation(db, studentId, moduleId = VALUE_ADDED_MODULE_ID) {
  const row = db.prepare('SELECT id FROM value_added_evaluations WHERE student_id=? AND module_id=?').get(studentId, moduleId);
  return row ? getValueAddedEvaluation(db, studentId, row.id) : null;
}

export function createValueAddedEvaluation(db, studentId, moduleId = VALUE_ADDED_MODULE_ID) {
  if (moduleId !== VALUE_ADDED_MODULE_ID) fail('当前仅开放第5章指令系统增值评价');
  const existing = getCurrentValueAddedEvaluation(db, studentId, moduleId);
  if (existing) return { evaluation: existing, created: false };
  const id = randomUUID(), now = new Date().toISOString();
  const formOrder = randomInt(2) === 0 ? 'AB' : 'BA';
  db.prepare(`INSERT INTO value_added_evaluations
    (id,student_id,module_id,form_order,status,learning_seconds,created_at,updated_at)
    VALUES (?,?,?,?,'pre',0,?,?)`).run(id, studentId, moduleId, formOrder, now, now);
  return { evaluation: getValueAddedEvaluation(db, studentId, id), created: true };
}

function normalizeElapsed(value) {
  const seconds = Number(value ?? 0);
  if (!Number.isInteger(seconds) || seconds < 0 || seconds > 7200) fail('本轮计时无效');
  return seconds;
}
function normalizeClientId(value) {
  if (typeof value !== 'string' || !/^[\w-]{8,100}$/.test(value)) fail('提交标识无效，请重新提交');
  return value;
}
function canonicalAnswers(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('答案格式无效');
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]));
}

export function submitValueAddedRound(db, studentId, evaluationId, round, payload) {
  if (!ACTIVE_ROUND.has(round)) fail('评价阶段无效');
  const clientSubmissionId = normalizeClientId(payload?.clientSubmissionId);
  const elapsedSeconds = normalizeElapsed(payload?.elapsedSeconds);
  const answers = canonicalAnswers(payload?.answers);
  const answerJson = JSON.stringify(answers);
  return db.transaction(() => {
    const owned = db.prepare('SELECT * FROM value_added_evaluations WHERE id=? AND student_id=?').get(evaluationId, studentId);
    if (!owned) fail('评价记录不存在', 404);
    const previous = db.prepare('SELECT * FROM value_added_rounds WHERE evaluation_id=? AND round=?').get(evaluationId, round);
    if (previous) {
      if (previous.client_submission_id === clientSubmissionId && previous.answers_json === answerJson) {
        return getValueAddedEvaluation(db, studentId, evaluationId);
      }
      fail('本轮已经提交，不能重复作答或修改答案', 409);
    }
    if (owned.status !== round) fail('请按前测、互动学习、后测、迁移的顺序完成评价', 409);
    const reusedClientId = db.prepare('SELECT round FROM value_added_rounds WHERE evaluation_id=? AND client_submission_id=?').get(evaluationId, clientSubmissionId);
    if (reusedClientId) fail('提交标识已用于其他阶段，请刷新后重试', 409);
    const formId = formIdForRound(owned.form_order, round);
    const graded = gradeEvaluationRound(formId, answers);
    const now = new Date().toISOString();
    db.prepare(`INSERT INTO value_added_rounds
      (evaluation_id,round,form_id,score,answers_json,results_json,elapsed_seconds,client_submission_id,created_at)
      VALUES (?,?,?,?,?,?,?,?,?)`).run(evaluationId, round, formId, graded.score, answerJson,
      JSON.stringify(graded.results), elapsedSeconds, clientSubmissionId, now);
    const status = NEXT_STATUS[round];
    db.prepare(`UPDATE value_added_evaluations SET status=?,updated_at=?,completed_at=? WHERE id=?`)
      .run(status, now, status === 'completed' ? now : null, evaluationId);
    return getValueAddedEvaluation(db, studentId, evaluationId);
  })();
}

export function completeValueAddedLearning(db, studentId, evaluationId, payload) {
  const learningSeconds = Number(payload?.learningSeconds ?? 0);
  if (!Number.isInteger(learningSeconds) || learningSeconds < 0 || learningSeconds > 14400) fail('互动学习计时无效');
  return db.transaction(() => {
    const owned = db.prepare('SELECT * FROM value_added_evaluations WHERE id=? AND student_id=?').get(evaluationId, studentId);
    if (!owned) fail('评价记录不存在', 404);
    if (owned.status !== 'learning') {
      if (['post', 'transfer', 'completed'].includes(owned.status)) return getValueAddedEvaluation(db, studentId, evaluationId);
      fail('请先完成前测', 409);
    }
    db.prepare("UPDATE value_added_evaluations SET status='post',learning_seconds=?,updated_at=? WHERE id=?")
      .run(learningSeconds, new Date().toISOString(), evaluationId);
    return getValueAddedEvaluation(db, studentId, evaluationId);
  })();
}

function baselineBand(preScore) {
  return preScore < 60 ? 'low' : preScore < 80 ? 'medium' : 'high';
}
function personalReport(rounds) {
  const pre = finite(rounds.pre?.score), post = finite(rounds.post?.score), transfer = finite(rounds.transfer?.score);
  const gain = pre === null || post === null ? null : post - pre;
  return {
    preScore: pre, postScore: post, gain, transferScore: transfer,
    baselineBand: pre === null ? null : baselineBand(pre),
    transferAchieved: transfer === null ? null : transfer >= 80,
    interpretation: gain === null ? '完成全部阶段后生成评价报告。'
      : pre >= 80 ? '前测基础较高，重点结合迁移与延迟保持评价学习效果。'
      : gain > 0 ? '后测高于前测，并结合新情境迁移任务核对学习增值。'
      : '后测未高于前测，建议结合分题结果进行针对性复习后再次进行非正式练习。',
  };
}

const average = values => values.length ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length * 10) / 10 : null;
const percent = (count, total) => total ? Math.round(count / total * 100) : null;
function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b), middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}
function summarizePairs(pairs) {
  const gains = pairs.map(pair => pair.post - pair.pre);
  return {
    count: pairs.length,
    averagePreScore: average(pairs.map(pair => pair.pre)),
    averagePostScore: average(pairs.map(pair => pair.post)),
    averageGain: average(gains),
    medianGain: median(gains),
    positiveGainStudents: gains.filter(gain => gain > 0).length,
    positiveGainRate: percent(gains.filter(gain => gain > 0).length, pairs.length),
  };
}

export function buildClassValueAddedReport(db, classId, moduleId = VALUE_ADDED_MODULE_ID) {
  if (moduleId !== VALUE_ADDED_MODULE_ID) fail('当前仅开放第5章指令系统增值评价');
  const students = db.prepare(`SELECT u.id AS studentId,u.username,u.display_name AS displayName
    FROM class_members cm JOIN users u ON u.id=cm.student_id WHERE cm.class_id=? ORDER BY u.username`).all(classId);
  const evaluations = db.prepare(`SELECT e.* FROM value_added_evaluations e
    JOIN class_members cm ON cm.student_id=e.student_id WHERE cm.class_id=? AND e.module_id=?`).all(classId, moduleId);
  const rounds = db.prepare(`SELECT r.evaluation_id AS evaluationId,r.round,r.score FROM value_added_rounds r
    JOIN value_added_evaluations e ON e.id=r.evaluation_id
    JOIN class_members cm ON cm.student_id=e.student_id WHERE cm.class_id=? AND e.module_id=?`).all(classId, moduleId);
  const scores = new Map();
  for (const row of rounds) {
    if (!scores.has(row.evaluationId)) scores.set(row.evaluationId, {});
    scores.get(row.evaluationId)[row.round] = row.score;
  }
  const byStudent = new Map(evaluations.map(evaluation => [evaluation.student_id, { ...evaluation, scores: scores.get(evaluation.id) ?? {} }]));
  const pairs = evaluations.filter(evaluation => finite(scores.get(evaluation.id)?.pre) !== null && finite(scores.get(evaluation.id)?.post) !== null)
    .map(evaluation => ({ pre: scores.get(evaluation.id).pre, post: scores.get(evaluation.id).post }));
  const transferScores = evaluations.map(evaluation => finite(scores.get(evaluation.id)?.transfer)).filter(value => value !== null);
  const bands = [
    { key: 'low', label: '前测基础 < 60', test: pre => pre < 60 },
    { key: 'medium', label: '前测基础 60–79', test: pre => pre >= 60 && pre < 80 },
    { key: 'high', label: '前测基础 ≥ 80', test: pre => pre >= 80 },
  ].map(band => ({ key: band.key, label: band.label, ...summarizePairs(pairs.filter(pair => band.test(pair.pre))) }));
  return {
    moduleId,
    title: '第5章 · 指令系统与寻址方式增值评价',
    scope: { classId, basis: 'one-formal-evaluation-per-student/current-class-members' },
    summary: {
      enrolledStudents: students.length,
      startedStudents: evaluations.length,
      completedStudents: evaluations.filter(evaluation => evaluation.status === 'completed').length,
      ...summarizePairs(pairs),
      transferStudents: transferScores.length,
      averageTransferScore: average(transferScores),
      transferAchievementRate: percent(transferScores.filter(score => score >= 80).length, transferScores.length),
    },
    baselineGroups: bands,
    students: students.map(student => {
      const evaluation = byStudent.get(student.studentId);
      const pre = finite(evaluation?.scores.pre), post = finite(evaluation?.scores.post), transfer = finite(evaluation?.scores.transfer);
      return {
        studentId: student.studentId, username: student.username, displayName: student.displayName,
        status: evaluation?.status ?? 'not-started', preScore: pre, postScore: post,
        gain: pre === null || post === null ? null : post - pre,
        baselineBand: pre === null ? null : baselineBand(pre), transferScore: transfer,
        learningSeconds: evaluation?.learning_seconds ?? 0,
      };
    }),
    definitions: {
      design: '同一学生完成A/B等值前后测，正式轮次仅允许提交一次；学习和普通练习记录不计入前后测成绩。',
      gain: '阶段增值=后测首次成绩−前测首次成绩；同时报告中位数、正向增值学生比例与前测基础分组。',
      transfer: '迁移任务达到80分记为达成；高前测学生重点查看迁移而非强行追求分数提升。',
    },
  };
}
