import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from './app.js';
import { addStudentToClass, createClass, createSession, createUser, migrate, openDatabase } from './db.js';
import { hashToken } from './auth.js';
import { getEvaluationQuestions } from '../src/shared/valueAddedEvaluation.js';
import {
  completeValueAddedLearning, createValueAddedEvaluation, ensureValueAddedEvaluationTables,
  getCurrentValueAddedEvaluation, getValueAddedEvaluation, submitValueAddedRound,
} from './valueAddedEvaluationRepository.js';

const CORRECT = {
  A: { A1: 1, A2: 0, A3: 291, A4: 15, A5: 1, A6: 36, A7: 57, A8: 45, A9: 58, A10: 69 },
  B: { B1: 1, B2: 2, B3: 2874, B4: 30, B5: 2, B6: 54, B7: 64, B8: 63, B9: 76, B10: 95 },
  T: { T1: 81, T2: 67, T3: 92, T4: 73 },
};
let sequence = 0;
const submissionId = label => `value-added-test-${label}-${++sequence}`;
function answers(db, evaluationId, round, wrongCount = 0) {
  const evaluation = db.prepare('SELECT form_order FROM value_added_evaluations WHERE id=?').get(evaluationId);
  const formId = round === 'transfer' ? 'T' : round === 'pre'
    ? evaluation.form_order === 'AB' ? 'A' : 'B'
    : evaluation.form_order === 'AB' ? 'B' : 'A';
  return Object.fromEntries(getEvaluationQuestions(formId).map((question, index) => {
    const answer = CORRECT[formId][question.id];
    if (index >= wrongCount) return [question.id, answer];
    return [question.id, question.type === 'choice' ? (answer + 1) % question.options.length : answer + 1];
  }));
}
function submit(db, studentId, evaluationId, round, wrongCount = 0) {
  return submitValueAddedRound(db, studentId, evaluationId, round, {
    answers: answers(db, evaluationId, round, wrongCount), elapsedSeconds: 30,
    clientSubmissionId: submissionId(`${studentId}-${round}`),
  });
}
function completeFlow(db, studentId, preWrong, postWrong, transferWrong = null) {
  const { evaluation } = createValueAddedEvaluation(db, studentId);
  submit(db, studentId, evaluation.id, 'pre', preWrong);
  completeValueAddedLearning(db, studentId, evaluation.id, { learningSeconds: 90 });
  submit(db, studentId, evaluation.id, 'post', postWrong);
  if (transferWrong !== null) submit(db, studentId, evaluation.id, 'transfer', transferWrong);
  return evaluation.id;
}

test('增值评价锁定顺序和首次提交，完成后才开放解析并计算个人增值', () => {
  const db = openDatabase(':memory:');
  migrate(db);
  const student = createUser(db, { username: 'value-student', displayName: '评价学生', role: 'student', passwordHash: 'x' });
  const other = createUser(db, { username: 'value-other', displayName: '其他学生', role: 'student', passwordHash: 'x' });
  const { evaluation, created } = createValueAddedEvaluation(db, student.id);
  assert.equal(created, true);
  assert.equal(evaluation.status, 'pre');
  assert.equal(evaluation.questions.length, 10);
  assert.ok(evaluation.questions.every(question => !Object.hasOwn(question, 'answer') && !Object.hasOwn(question, 'explanation')));
  const preAnswers = answers(db, evaluation.id, 'pre', 2);
  const payload = { answers: preAnswers, elapsedSeconds: 30, clientSubmissionId: submissionId('pre-idempotent') };
  const pre = submitValueAddedRound(db, student.id, evaluation.id, 'pre', payload);
  assert.equal(pre.status, 'learning');
  assert.equal(pre.rounds.pre.score, 80);
  assert.equal(pre.rounds.pre.results, undefined, '学习阶段不开放前测解析');
  assert.equal(submitValueAddedRound(db, student.id, evaluation.id, 'pre', { ...payload, elapsedSeconds: 31 }).status, 'learning');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM value_added_rounds').get().n, 1);
  assert.throws(() => submitValueAddedRound(db, student.id, evaluation.id, 'pre', { ...payload, clientSubmissionId: submissionId('pre-retake') }), error => error.status === 409);
  assert.throws(() => submit(db, student.id, evaluation.id, 'post', 0), error => error.status === 409);
  const postReady = completeValueAddedLearning(db, student.id, evaluation.id, { learningSeconds: 90 });
  assert.equal(postReady.status, 'post');
  assert.equal(postReady.questions.length, 10);
  submit(db, student.id, evaluation.id, 'post', 0);
  const completed = submit(db, student.id, evaluation.id, 'transfer', 0);
  assert.equal(completed.status, 'completed');
  assert.equal(completed.report.preScore, 80);
  assert.equal(completed.report.postScore, 100);
  assert.equal(completed.report.gain, 20);
  assert.equal(completed.report.transferAchieved, true);
  assert.equal(completed.report.baselineBand, 'high');
  assert.equal(completed.rounds.pre.results.length, 10, '完成后才开放分题解析');
  assert.equal(getValueAddedEvaluation(db, other.id, evaluation.id), null);
  const next = createValueAddedEvaluation(db, student.id);
  assert.equal(next.created, true, '完成后可以创建下一次评价');
  assert.equal(next.evaluation.attemptNumber, 2);
  db.close();
});

test('多次评价逐次保存，最多10次且历史不包含答案或解析', () => {
  const db = openDatabase(':memory:');
  migrate(db);
  const student = createUser(db, { username: 'value-ten-attempts', displayName: '十次评价学生', role: 'student', passwordHash: 'x' });
  const evaluationIds = [];
  let latest;
  for (let attempt = 1; attempt <= 10; attempt += 1) {
    const created = createValueAddedEvaluation(db, student.id);
    assert.equal(created.created, true);
    assert.equal(created.evaluation.attemptNumber, attempt);
    evaluationIds.push(created.evaluation.id);
    const resumed = createValueAddedEvaluation(db, student.id);
    assert.equal(resumed.created, false);
    assert.equal(resumed.evaluation.id, created.evaluation.id, '未完成时继续返回当前评价');
    assert.equal(getCurrentValueAddedEvaluation(db, student.id).id, created.evaluation.id);
    submit(db, student.id, created.evaluation.id, 'pre', attempt === 1 ? 5 : 0);
    completeValueAddedLearning(db, student.id, created.evaluation.id, { learningSeconds: 60 + attempt });
    submit(db, student.id, created.evaluation.id, 'post', attempt === 2 ? 2 : 0);
    latest = submit(db, student.id, created.evaluation.id, 'transfer', attempt === 3 ? 1 : 0);
    assert.equal(latest.status, 'completed');
    assert.equal(getCurrentValueAddedEvaluation(db, student.id).id, created.evaluation.id, '全部完成时返回最近完成记录');
  }
  assert.throws(() => createValueAddedEvaluation(db, student.id), error => error.status === 409 && /最多进行10次/.test(error.message));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM value_added_evaluations').get().n, 10);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM value_added_rounds').get().n, 30);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM value_added_rounds WHERE evaluation_id=?').get(evaluationIds[0]).n, 3);
  assert.equal(getValueAddedEvaluation(db, student.id, evaluationIds[0]).report.preScore, 50);
  assert.equal(getValueAddedEvaluation(db, student.id, evaluationIds[1]).report.preScore, 100, '各次轮次和成绩互不影响');
  assert.equal(getValueAddedEvaluation(db, student.id, evaluationIds[1]).report.postScore, 80);
  assert.equal(latest.attempts.length, 10);
  assert.deepEqual(latest.attempts.map(attempt => attempt.attemptNumber), [10, 9, 8, 7, 6, 5, 4, 3, 2, 1]);
  assert.deepEqual(Object.keys(latest.attempts[0]), [
    'id', 'attemptNumber', 'status', 'preScore', 'postScore', 'gain', 'transferScore', 'createdAt', 'completedAt',
  ]);
  assert.equal(latest.attempts.find(attempt => attempt.attemptNumber === 3).transferScore, 75);
  assert.equal(JSON.stringify(latest.attempts).includes('answers'), false);
  assert.equal(JSON.stringify(latest.attempts).includes('results'), false);
  db.close();
});

test('教师班级报告按前测基础分组统计增值、迁移与权限', async () => {
  const db = openDatabase(':memory:');
  migrate(db);
  const teacher = createUser(db, { username: 'value-teacher', displayName: '教师', role: 'teacher', passwordHash: 'x' });
  const otherTeacher = createUser(db, { username: 'value-other-teacher', displayName: '其他教师', role: 'teacher', passwordHash: 'x' });
  const students = [1, 2, 3].map(index => createUser(db, { username: `value-student-${index}`, displayName: `学生${index}`, role: 'student', passwordHash: 'x' }));
  [teacher, otherTeacher, ...students].forEach((user, index) => createSession(db, user.id, hashToken(`value-token-${index}`), new Date(Date.now() + 60000)));
  const group = createClass(db, teacher.id, '增值评价班');
  students.forEach(student => addStudentToClass(db, group.id, student.id));
  completeFlow(db, students[0].id, 2, 0, 0); // 第1次：80 → 100，迁移100
  completeFlow(db, students[0].id, 0, 2, 4); // 第2次：100 → 80，迁移0
  const current = createValueAddedEvaluation(db, students[0].id).evaluation; // 第3次仅完成前测，不覆盖最近有效成绩
  submit(db, students[0].id, current.id, 'pre', 5);
  completeValueAddedLearning(db, students[0].id, current.id, { learningSeconds: 123 });
  completeFlow(db, students[1].id, 6, 4, 2); // 40 → 60，迁移50
  completeFlow(db, students[2].id, 4, 6); // 60 → 40，尚未迁移
  const app = createApp({ db, serveStatic: false, logger: () => {} });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const get = async index => {
    const response = await fetch(`${base}/api/teacher/classes/${group.id}/value-added-evaluation?moduleId=instruction-system`, {
      headers: index === null ? {} : { cookie: `zcyl_session=value-token-${index}` },
    });
    return { status: response.status, body: await response.json() };
  };
  try {
    assert.equal((await get(null)).status, 401);
    assert.equal((await get(2)).status, 403);
    assert.equal((await get(1)).status, 404);
    const result = await get(0);
    assert.equal(result.status, 200);
    const summary = result.body.summary;
    assert.equal(summary.enrolledStudents, 3);
    assert.equal(summary.startedStudents, 3, '多次评价不放大已开始人数');
    assert.equal(summary.completedStudents, 2);
    assert.equal(summary.totalAttempts, 5);
    assert.equal(summary.maxAttempts, 10);
    assert.equal(summary.count, 3, '每名学生只贡献最近一次有效前后测');
    assert.equal(summary.averagePreScore, 66.7);
    assert.equal(summary.averagePostScore, 60);
    assert.equal(summary.averageGain, -6.7);
    assert.equal(summary.medianGain, -20);
    assert.equal(summary.positiveGainRate, 33);
    assert.equal(summary.averageTransferScore, 25);
    assert.equal(summary.transferAchievementRate, 0);
    assert.deepEqual(result.body.baselineGroups.map(group => [group.key, group.count, group.averageGain]), [
      ['low', 1, 20], ['medium', 1, -20], ['high', 1, -20],
    ]);
    const repeated = result.body.students.find(student => student.username === 'value-student-1');
    assert.equal(repeated.status, 'post');
    assert.equal(repeated.attemptCount, 3);
    assert.equal(repeated.learningSeconds, 123);
    assert.deepEqual(repeated.attempts.map(attempt => attempt.attemptNumber), [3, 2, 1]);
    assert.deepEqual(repeated.attempts[0], {
      id: current.id, attemptNumber: 3, status: 'post', preScore: 50, postScore: null,
      gain: null, transferScore: null, createdAt: current.createdAt, completedAt: null,
    });
    assert.equal(repeated.preScore, 100);
    assert.equal(repeated.postScore, 80);
    assert.equal(repeated.gain, -20);
    assert.equal(repeated.transferScore, 0, '最新一次没有迁移成绩时取最近有效迁移记录');
    assert.equal(result.body.students.find(student => student.username === 'value-student-3').status, 'transfer');
    assert.match(result.body.definitions.design, /最多进行10次/);
    assert.match(result.body.definitions.design, /最近一次有效前后测/);
    assert.equal(JSON.stringify(result.body).includes('answers_json'), false);

    // A21/U32：汇总来源必须分开标注——前后测与迁移各自来自第几次、哪一天。
    const sources = summary.sources;
    assert.equal(sources.prePost.students, 3);
    assert.equal(sources.transfer.students, 2, '第 3 名学生尚未迁移，不计入迁移来源');
    assert.deepEqual(sources.prePost.attemptNumbers, [1, 2], '第 1 名学生取第 2 次、第 2/3 名学生取第 1 次');
    assert.deepEqual(sources.transfer.attemptNumbers, [1, 2]);
    assert.ok(sources.prePost.dates.length >= 1, '来源日期必须给出');
    assert.ok(sources.prePost.dates.every(date => /^\d{4}-\d{2}-\d{2}$/.test(date)), '日期格式为 YYYY-MM-DD');
    assert.equal(sources.splitSources, true, '第 1 名学生迁移取第 1 次、前后测取第 2 次，分属两次');
    assert.deepEqual(repeated.pairSource, { attemptNumber: 2, date: repeated.pairSource.date, sameAttempt: true });
    assert.equal(repeated.transferSource.attemptNumber, 2, '迁移同样取最近一次含迁移的记录');
    assert.equal(repeated.sameSource, true, '该生第 2 次同时含前后测与迁移，来源相同');
    assert.match(result.body.definitions.sources, /分属两次/);
    const sameSourceStudent = result.body.students.find(student => student.username === 'value-student-2');
    assert.equal(sameSourceStudent.pairSource.attemptNumber, 1, '该生只有第 1 次评价');
    assert.equal(sameSourceStudent.transferSource.attemptNumber, 1, '该生迁移也取自第 1 次');
    assert.equal(sameSourceStudent.sameSource, true, '同一次评价取得前后测与迁移时为 true');
  } finally {
    await new Promise(resolve => server.close(resolve));
    db.close();
  }
});

test('旧表结构幂等迁移保留评价与轮次数据，旧记录作为第1次', () => {
  const db = openDatabase(':memory:');
  migrate(db);
  const student = createUser(db, { username: 'value-legacy-student', displayName: '旧表学生', role: 'student', passwordHash: 'x' });
  db.exec(`
    DROP TABLE value_added_rounds;
    DROP TABLE value_added_evaluations;
    CREATE TABLE value_added_evaluations (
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
    CREATE INDEX idx_value_added_student ON value_added_evaluations(student_id,module_id);
    CREATE TABLE value_added_rounds (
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
    CREATE INDEX idx_value_added_rounds_evaluation ON value_added_rounds(evaluation_id,round);
  `);
  const legacy = {
    id: 'legacy-evaluation', student_id: student.id, module_id: 'instruction-system', form_order: 'BA',
    status: 'completed', learning_seconds: 321, created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T01:00:00.000Z', completed_at: '2026-01-01T01:00:00.000Z',
  };
  db.prepare(`INSERT INTO value_added_evaluations
    (id,student_id,module_id,form_order,status,learning_seconds,created_at,updated_at,completed_at)
    VALUES (?,?,?,?,?,?,?,?,?)`).run(legacy.id, legacy.student_id, legacy.module_id, legacy.form_order,
    legacy.status, legacy.learning_seconds, legacy.created_at, legacy.updated_at, legacy.completed_at);
  const legacyRound = {
    id: 41, evaluation_id: legacy.id, round: 'pre', form_id: 'B', score: 80,
    answers_json: '{"B1":1}', results_json: '[{"correct":true}]', elapsed_seconds: 45,
    client_submission_id: 'legacy-client-submission', created_at: '2026-01-01T00:10:00.000Z',
  };
  db.prepare(`INSERT INTO value_added_rounds
    (id,evaluation_id,round,form_id,score,answers_json,results_json,elapsed_seconds,client_submission_id,created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?)`).run(legacyRound.id, legacyRound.evaluation_id, legacyRound.round,
    legacyRound.form_id, legacyRound.score, legacyRound.answers_json, legacyRound.results_json,
    legacyRound.elapsed_seconds, legacyRound.client_submission_id, legacyRound.created_at);

  ensureValueAddedEvaluationTables(db);
  const migrated = db.prepare('SELECT * FROM value_added_evaluations WHERE id=?').get(legacy.id);
  assert.deepEqual(migrated, { ...legacy, attempt_number: 1 });
  assert.deepEqual(db.prepare('SELECT * FROM value_added_rounds WHERE id=41').get(), legacyRound);
  assert.deepEqual(db.pragma('foreign_key_check'), []);
  assert.deepEqual(db.prepare('SELECT name FROM pragma_index_info(?) ORDER BY seqno').all('idx_value_added_student')
    .map(column => column.name), ['student_id', 'module_id', 'created_at']);
  assert.equal(getCurrentValueAddedEvaluation(db, student.id).attemptNumber, 1);
  assert.equal(getCurrentValueAddedEvaluation(db, student.id).attempts[0].preScore, 80);

  ensureValueAddedEvaluationTables(db);
  assert.deepEqual(db.prepare('SELECT * FROM value_added_evaluations WHERE id=?').get(legacy.id), migrated);
  const next = createValueAddedEvaluation(db, student.id);
  assert.equal(next.created, true);
  assert.equal(next.evaluation.attemptNumber, 2);
  ensureValueAddedEvaluationTables(db);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM value_added_evaluations').get().n, 2);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM value_added_rounds').get().n, 1);
  assert.deepEqual(db.prepare('SELECT * FROM value_added_evaluations WHERE id=?').get(legacy.id), migrated);
  assert.deepEqual(db.prepare('SELECT * FROM value_added_rounds WHERE id=41').get(), legacyRound);
  assert.deepEqual(db.pragma('foreign_key_check'), []);
  db.close();
});
