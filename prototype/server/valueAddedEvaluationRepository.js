import { randomInt, randomUUID } from 'node:crypto';
import {
  VALUE_ADDED_MODULE_ID, formIdForRound, getEvaluationQuestions, gradeEvaluationRound,
} from '../src/shared/valueAddedEvaluation.js';

const ACTIVE_ROUND = new Set(['pre', 'post', 'transfer']);
const NEXT_STATUS = { pre: 'learning', post: 'transfer', transfer: 'completed' };
const ROUND_FOR_STATUS = { pre: 'pre', post: 'post', transfer: 'transfer' };
const MAX_ATTEMPTS = 10;
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
const parse = (value, fallback) => { try { return JSON.parse(value); } catch { return fallback; } };
const finite = value => value === null || value === undefined || value === ''
  ? null : Number.isFinite(Number(value)) ? Number(value) : null;

function valueAddedEvaluationTableSql(tableName, ifNotExists = false) {
  return `CREATE TABLE ${ifNotExists ? 'IF NOT EXISTS ' : ''}${tableName} (
    id TEXT PRIMARY KEY,
    student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    module_id TEXT NOT NULL,
    attempt_number INTEGER NOT NULL DEFAULT 1,
    form_order TEXT NOT NULL CHECK (form_order IN ('AB','BA')),
    status TEXT NOT NULL CHECK (status IN ('pre','learning','post','transfer','completed')),
    learning_seconds INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    completed_at TEXT,
    UNIQUE(student_id,module_id,attempt_number)
  )`;
}

function hasAttemptNumberUnique(db) {
  return db.prepare('PRAGMA index_list(value_added_evaluations)').all()
    .filter(index => index.unique)
    .some(index => {
      const columns = db.prepare('SELECT name FROM pragma_index_info(?) ORDER BY seqno').all(index.name)
        .map(column => column.name);
      return columns.join(',') === 'student_id,module_id,attempt_number';
    });
}

function migrateLegacyValueAddedEvaluations(db, hasAttemptNumber) {
  const foreignKeysEnabled = db.pragma('foreign_keys', { simple: true });
  if (foreignKeysEnabled) db.pragma('foreign_keys = OFF');
  try {
    db.transaction(() => {
      // 先复制到备份表，再替换原表；轮次表的外键始终指向原表名。
      db.exec('DROP TABLE IF EXISTS value_added_evaluations_attempt_migration');
      db.exec(valueAddedEvaluationTableSql('value_added_evaluations_attempt_migration'));
      db.prepare(`INSERT INTO value_added_evaluations_attempt_migration
        (id,student_id,module_id,attempt_number,form_order,status,learning_seconds,created_at,updated_at,completed_at)
        SELECT id,student_id,module_id,${hasAttemptNumber ? 'COALESCE(attempt_number,1)' : '1'},
          form_order,status,learning_seconds,created_at,updated_at,completed_at
        FROM value_added_evaluations`).run();
      db.exec('DROP TABLE value_added_evaluations');
      db.exec('ALTER TABLE value_added_evaluations_attempt_migration RENAME TO value_added_evaluations');
    })();
  } finally {
    if (foreignKeysEnabled) db.pragma('foreign_keys = ON');
  }
}

export function ensureValueAddedEvaluationTables(db) {
  db.exec(valueAddedEvaluationTableSql('value_added_evaluations', true));
  const columns = db.prepare('PRAGMA table_info(value_added_evaluations)').all().map(column => column.name);
  if (!columns.includes('attempt_number') || !hasAttemptNumberUnique(db)) {
    migrateLegacyValueAddedEvaluations(db, columns.includes('attempt_number'));
  }
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_value_added_student
      ON value_added_evaluations(student_id,module_id,created_at);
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

function attemptDto(row) {
  const preScore = finite(row.pre_score), postScore = finite(row.post_score), transferScore = finite(row.transfer_score);
  return {
    id: row.id,
    attemptNumber: row.attempt_number,
    status: row.status,
    preScore,
    postScore,
    gain: preScore === null || postScore === null ? null : postScore - preScore,
    transferScore,
    createdAt: row.created_at,
    completedAt: row.completed_at,
  };
}

function listValueAddedAttempts(db, studentId, moduleId) {
  return db.prepare(`SELECT e.id,e.attempt_number,e.status,e.created_at,e.completed_at,
      pre.score AS pre_score,post.score AS post_score,transfer.score AS transfer_score
    FROM value_added_evaluations e
    LEFT JOIN value_added_rounds pre ON pre.evaluation_id=e.id AND pre.round='pre'
    LEFT JOIN value_added_rounds post ON post.evaluation_id=e.id AND post.round='post'
    LEFT JOIN value_added_rounds transfer ON transfer.evaluation_id=e.id AND transfer.round='transfer'
    WHERE e.student_id=? AND e.module_id=?
    ORDER BY e.attempt_number DESC,e.created_at DESC,e.id DESC`).all(studentId, moduleId).map(attemptDto);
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
    attemptNumber: evaluation.attempt_number,
    status: evaluation.status,
    currentRound,
    questions: currentRound ? getEvaluationQuestions(formIdForRound(evaluation.form_order, currentRound)) : [],
    rounds,
    attempts: listValueAddedAttempts(db, studentId, evaluation.module_id),
    learningSeconds: evaluation.learning_seconds,
    createdAt: evaluation.created_at,
    updatedAt: evaluation.updated_at,
    completedAt: evaluation.completed_at,
    report,
  };
}

export function getCurrentValueAddedEvaluation(db, studentId, moduleId = VALUE_ADDED_MODULE_ID) {
  const row = db.prepare(`SELECT id FROM value_added_evaluations WHERE student_id=? AND module_id=?
    ORDER BY CASE WHEN status='completed' THEN 1 ELSE 0 END,attempt_number DESC,created_at DESC,id DESC
    LIMIT 1`).get(studentId, moduleId);
  return row ? getValueAddedEvaluation(db, studentId, row.id) : null;
}

export function createValueAddedEvaluation(db, studentId, moduleId = VALUE_ADDED_MODULE_ID) {
  if (moduleId !== VALUE_ADDED_MODULE_ID) fail('当前仅开放第5章指令系统增值评价');
  return db.transaction(() => {
    const incomplete = db.prepare(`SELECT id FROM value_added_evaluations
      WHERE student_id=? AND module_id=? AND status<>'completed'
      ORDER BY attempt_number DESC,created_at DESC,id DESC LIMIT 1`).get(studentId, moduleId);
    if (incomplete) return { evaluation: getValueAddedEvaluation(db, studentId, incomplete.id), created: false };
    const progress = db.prepare(`SELECT COUNT(*) AS attemptCount,COALESCE(MAX(attempt_number),0) AS maxAttempt
      FROM value_added_evaluations WHERE student_id=? AND module_id=?`).get(studentId, moduleId);
    if (progress.attemptCount >= MAX_ATTEMPTS || progress.maxAttempt >= MAX_ATTEMPTS) {
      fail('增值评价最多进行10次，当前次数已达上限', 409);
    }
    const id = randomUUID(), now = new Date().toISOString();
    const attemptNumber = progress.maxAttempt + 1;
    const formOrder = randomInt(2) === 0 ? 'AB' : 'BA';
    db.prepare(`INSERT INTO value_added_evaluations
      (id,student_id,module_id,attempt_number,form_order,status,learning_seconds,created_at,updated_at)
      VALUES (?,?,?,?,?,'pre',0,?,?)`).run(id, studentId, moduleId, attemptNumber, formOrder, now, now);
    return { evaluation: getValueAddedEvaluation(db, studentId, id), created: true };
  })();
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
  const evaluations = db.prepare(`SELECT e.*,
      pre.score AS pre_score,post.score AS post_score,transfer.score AS transfer_score
    FROM value_added_evaluations e
    JOIN class_members cm ON cm.student_id=e.student_id
    LEFT JOIN value_added_rounds pre ON pre.evaluation_id=e.id AND pre.round='pre'
    LEFT JOIN value_added_rounds post ON post.evaluation_id=e.id AND post.round='post'
    LEFT JOIN value_added_rounds transfer ON transfer.evaluation_id=e.id AND transfer.round='transfer'
    WHERE cm.class_id=? AND e.module_id=?
    ORDER BY e.student_id,e.attempt_number DESC,e.created_at DESC,e.id DESC`).all(classId, moduleId);
  const byStudent = new Map();
  for (const evaluation of evaluations) {
    if (!byStudent.has(evaluation.student_id)) byStudent.set(evaluation.student_id, []);
    byStudent.get(evaluation.student_id).push(evaluation);
  }
  const latestPair = attempts => attempts.find(attempt =>
    finite(attempt.pre_score) !== null && finite(attempt.post_score) !== null);
  const latestTransfer = attempts => attempts.find(attempt => finite(attempt.transfer_score) !== null);
  /** 汇总口径的唯一来源标注：第几次、哪一天，前后测与迁移可能来自不同次，必须分别标出。 */
  const sourceOf = attempt => attempt ? {
    attemptNumber: attempt.attempt_number,
    date: (attempt.completed_at ?? attempt.created_at ?? '').slice(0, 10) || null,
    sameAttempt: true,
  } : null;
  const pairSources = [...byStudent.values()].map(latestPair).filter(Boolean);
  const transferSources = [...byStudent.values()].map(latestTransfer).filter(Boolean);
  const distinctSources = [...new Set([
    ...pairSources.map(attempt => attempt.id), ...transferSources.map(attempt => attempt.id),
  ])];
  const pairs = pairSources
    .map(attempt => ({ pre: Number(attempt.pre_score), post: Number(attempt.post_score) }));
  const transferScores = transferSources
    .map(attempt => Number(attempt.transfer_score));
  const bands = [
    { key: 'low', label: '前测基础 < 60', test: pre => pre < 60 },
    { key: 'medium', label: '前测基础 60–79', test: pre => pre >= 60 && pre < 80 },
    { key: 'high', label: '前测基础 ≥ 80', test: pre => pre >= 80 },
  ].map(band => ({ key: band.key, label: band.label, ...summarizePairs(pairs.filter(pair => band.test(pair.pre))) }));
  return {
    moduleId,
    title: '第5章 · 指令系统与寻址方式增值评价',
    scope: { classId, basis: 'up-to-10-attempts-per-student/current-class-members' },
    summary: {
      enrolledStudents: students.length,
      startedStudents: byStudent.size,
      completedStudents: [...byStudent.values()].filter(attempts => attempts.some(attempt => attempt.status === 'completed')).length,
      totalAttempts: evaluations.length,
      maxAttempts: MAX_ATTEMPTS,
      ...summarizePairs(pairs),
      transferStudents: transferScores.length,
      averageTransferScore: average(transferScores),
      transferAchievementRate: percent(transferScores.filter(score => score >= 80).length, transferScores.length),
      /**
       * 汇总来源：前后测与迁移各自取自哪一次、哪一天。
       * 两者取自不同次评价时 splitSources 为 true，界面必须分开标注，不能暗示来自同一次。
       */
      sources: {
        prePost: {
          label: '最近一次有效前后测',
          students: pairSources.length,
          attemptNumbers: [...new Set(pairSources.map(attempt => attempt.attempt_number))].sort((a, b) => a - b),
          dates: [...new Set(pairSources.map(attempt => sourceOf(attempt).date).filter(Boolean))].sort(),
          latest: pairSources.length
            ? sourceOf(pairSources.reduce((best, attempt) =>
              (attempt.completed_at ?? attempt.created_at) > (best.completed_at ?? best.created_at) ? attempt : best))
            : null,
        },
        transfer: {
          label: '最近一次迁移任务',
          students: transferSources.length,
          attemptNumbers: [...new Set(transferSources.map(attempt => attempt.attempt_number))].sort((a, b) => a - b),
          dates: [...new Set(transferSources.map(attempt => sourceOf(attempt).date).filter(Boolean))].sort(),
          latest: transferSources.length
            ? sourceOf(transferSources.reduce((best, attempt) =>
              (attempt.completed_at ?? attempt.created_at) > (best.completed_at ?? best.created_at) ? attempt : best))
            : null,
        },
        splitSources: pairSources.some(attempt => transferSources.some(other => other.id !== attempt.id)),
        distinctAttempts: distinctSources.length,
        note: '班级汇总按学生去重：增值取最近一次有效前后测，迁移取最近一次迁移成绩；两者可能来自不同次评价，界面上分别注明来源次数与日期。',
      },
    },
    baselineGroups: bands,
    students: students.map(student => {
      const attempts = byStudent.get(student.studentId) ?? [];
      const current = attempts.find(attempt => attempt.status !== 'completed') ?? attempts[0];
      const paired = latestPair(attempts), transferred = latestTransfer(attempts);
      const pre = finite(paired?.pre_score), post = finite(paired?.post_score), transfer = finite(transferred?.transfer_score);
      const pairSource = sourceOf(paired), transferSource = sourceOf(transferred);
      return {
        studentId: student.studentId, username: student.username, displayName: student.displayName,
        status: current?.status ?? 'not-started', attemptCount: attempts.length,
        attempts: attempts.map(attemptDto), preScore: pre, postScore: post,
        gain: pre === null || post === null ? null : post - pre,
        baselineBand: pre === null ? null : baselineBand(pre), transferScore: transfer,
        pairSource, transferSource,
        /** 同一学生前后测与迁移是否取自同一次评价；false 时界面要把两个来源分开写。 */
        sameSource: Boolean(paired && transferred && paired.id === transferred.id),
        learningSeconds: current?.learning_seconds ?? 0,
      };
    }),
    definitions: {
      design: '每名学生最多进行10次评价，每次独立完成A/B等值前后测；班级汇总按学生去重，采用最近一次有效前后测与迁移成绩，学习和普通练习记录不计入。',
      gain: '每次评价的阶段增值=后测首次成绩−前测首次成绩；班级汇总使用每名学生最近一次有效前后测，并报告中位数、正向增值学生比例与前测基础分组。',
      transfer: '迁移任务达到80分记为达成；高前测学生重点查看迁移而非强行追求分数提升。',
      sources: '汇总来源分开标注：增值标注所取前后测来自第几次评价及日期，迁移标注所取迁移成绩来自第几次评价及日期；两者不是同一次时写明“分属两次”，不作合并暗示。',
    },
  };
}
