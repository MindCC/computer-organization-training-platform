import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from './app.js';
import { addStudentToClass, createClass, createSession, createUser, migrate, openDatabase } from './db.js';
import { hashToken } from './auth.js';
import { getEvaluationQuestions } from '../src/shared/valueAddedEvaluation.js';
import {
  completeValueAddedLearning, createValueAddedEvaluation, getValueAddedEvaluation,
  submitValueAddedRound,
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
  assert.equal(createValueAddedEvaluation(db, student.id).created, false, '同一学生只有一份正式评价');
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
  completeFlow(db, students[0].id, 2, 0, 0); // 80 → 100，迁移100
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
    assert.equal(summary.startedStudents, 3);
    assert.equal(summary.completedStudents, 2);
    assert.equal(summary.count, 3);
    assert.equal(summary.averagePreScore, 60);
    assert.equal(summary.averagePostScore, 66.7);
    assert.equal(summary.averageGain, 6.7);
    assert.equal(summary.medianGain, 20);
    assert.equal(summary.positiveGainRate, 67);
    assert.equal(summary.averageTransferScore, 75);
    assert.equal(summary.transferAchievementRate, 50);
    assert.deepEqual(result.body.baselineGroups.map(group => [group.key, group.count, group.averageGain]), [
      ['low', 1, 20], ['medium', 1, -20], ['high', 1, 20],
    ]);
    assert.equal(result.body.students.find(student => student.username === 'value-student-3').status, 'transfer');
    assert.equal(JSON.stringify(result.body).includes('answers_json'), false);
  } finally {
    await new Promise(resolve => server.close(resolve));
    db.close();
  }
});
