import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from './app.js';
import {
  addStudentToClass, createClass, createSession, createUser,
  openDatabase, recordDemoAttempt, recordStudentAttempt,
} from './db.js';
import { hashToken } from './auth.js';
import { createAssemblyPracticeRepository } from './assemblyPracticeRepository.js';
import { HARDWARE_GAME_CASES } from '../src/hardwareGame.js';

test('班级统一测量使用公共口径并保留时间、成绩和通过规则边界', async () => {
  const db = openDatabase(':memory:');
  const app = createApp({ db, serveStatic: false, logger: () => {} });
  const users = ['teacher', 'teacher', 'student', 'student', 'student'].map((role, index) =>
    createUser(db, { username: `measure-${index}`, displayName: `用户${index}`, role, passwordHash: 'x' }));
  users.forEach((user, index) => createSession(db, user.id, hashToken(`measure-token-${index}`), new Date(Date.now() + 60000)));
  const group = createClass(db, users[0].id, '统一测量班');
  const empty = createClass(db, users[1].id, '空班');
  addStudentToClass(db, group.id, users[2].id);
  addStudentToClass(db, group.id, users[3].id);

  recordStudentAttempt(db, users[2].id, 'half-adder', { passed: false, score: 50, errors: ['进位错误'], elapsedMinutes: 4 });
  recordStudentAttempt(db, users[2].id, 'half-adder', { passed: true, score: 100, errors: [], elapsedMinutes: 5 });
  recordStudentAttempt(db, users[2].id, HARDWARE_GAME_CASES[0].id, { passed: true, score: 100, errors: [], elapsedMinutes: 6 });
  recordDemoAttempt(db, users[2].id, 'twos-complement', { score: 0, total: 0, correct: 0, errors: [], elapsedMinutes: 0.5 }, 'measure-demo-time');
  recordDemoAttempt(db, users[2].id, 'twos-complement', { score: 50, total: 2, correct: 1, errors: [], elapsedMinutes: 0.25 }, 'measure-demo-first');
  recordDemoAttempt(db, users[2].id, 'twos-complement', { score: 100, total: 2, correct: 2, errors: [], elapsedMinutes: 0.25 }, 'measure-demo-second');
  recordDemoAttempt(db, users[3].id, 'cpu', { score: 0, total: 0, correct: 0, errors: [], elapsedMinutes: 0.25 }, 'measure-demo-other-time');
  createAssemblyPracticeRepository(db).save(users[2].id, HARDWARE_GAME_CASES[0].id, {
    operationId: 'measure-practice', baseRevision: 0,
    document: { version: 1, active: null, history: [{
      id: 'practice-one', mode: 'guided', fault: 'power', completedAt: 1000,
      seconds: 30, errorCount: 2, hints: 1, score: 0, errors: ['接线错误'],
    }] },
  });

  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const get = async (index, classId = group.id) => {
    const response = await fetch(`${base}/api/teacher/classes/${classId}/learning-measurement`, {
      headers: index === null ? {} : { cookie: `zcyl_session=measure-token-${index}` },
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
    assert.equal(summary.enrolledStudents, 2);
    assert.equal(summary.recordedStudents, 2);
    assert.equal(summary.participationRate, 100);
    assert.equal(summary.activityCount, 5, '纯计时演示参与统计，但不增加可完成任务分母');
    assert.equal(summary.completionEligibleActivities, 4);
    assert.equal(summary.completedActivities, 4);
    assert.equal(summary.completionRate, 100);
    assert.equal(summary.submissionCount, 6);
    assert.equal(summary.firstPassRate, 50);
    assert.equal(summary.finalPassRate, 100);
    assert.equal(summary.averageFirstScore, 72);
    assert.equal(summary.averageBestScore, 97);
    assert.equal(summary.averageScoreImprovement, 25);
    assert.equal(summary.failedSubmissionRate, 33);
    assert.equal(summary.observedMinutes, 1.75);
    assert.equal(summary.estimatedMinutes, 15);

    const demo = result.body.modules.find(module => module.key === 'demo');
    assert.equal(demo.recordedStudents, 2);
    assert.equal(demo.activityCount, 2);
    assert.equal(demo.completionEligibleActivities, 1);
    assert.equal(demo.firstPassRate, null, '演示没有通过规则时不伪造通过率');
    assert.equal(demo.finalPassRate, null);
    assert.equal(demo.averageFirstScore, 50);
    assert.equal(demo.averageBestScore, 100);
    assert.equal(demo.observedMinutes, 1.25);
    assert.equal(demo.estimatedMinutes, 0);
    const practice = result.body.modules.find(module => module.key === 'assembly-practice');
    assert.equal(practice.averageFirstScore, 87);
    assert.equal(practice.firstPassRate, null);
    assert.equal(practice.observedMinutes, 0.5);
    assert.equal(result.body.quality.invalidPracticeDocuments, 0);

    const emptyResult = await get(1, empty.id);
    assert.equal(emptyResult.status, 200);
    assert.equal(emptyResult.body.summary.participationRate, 0);
    assert.equal(emptyResult.body.summary.completionRate, null);
    assert.equal(emptyResult.body.summary.averageFirstScore, null);
  } finally {
    await new Promise(resolve => server.close(resolve));
    db.close();
  }
});
