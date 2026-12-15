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
import { LEARNING_ITEMS } from '../src/platformLogic.js';
import { COURSE_LAB_CHALLENGES } from '../src/courseLabChallenges.js';

function linkCourseLabReport(db, { studentId, classId, labId, attemptId, score, passed, requestId }) {
  db.prepare(`INSERT INTO course_lab_reports
    (student_id, class_id, lab_id, filename, size, score, passed, content, attempt_id, request_id, request_hash)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    studentId, classId, labId, `${labId}.docx`, 16, score, Number(passed),
    Buffer.from('test-docx'), attemptId, requestId, `hash-${requestId}`,
  );
}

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
      seconds: 30, errorCount: 2, hints: 1, score: 87, errors: ['接线错误'],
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
    assert.equal(result.body.version, 2, '新口径带版本标签');
    assert.equal(result.body.legacy.version, 1, '旧口径并行保留版本标签');
    const summary = result.body.summary;
    assert.equal(summary.enrolledStudents, 2);
    assert.equal(summary.recordedStudents, 2);
    assert.equal(summary.participationRate.value, 100);
    assert.deepEqual(
      { value: summary.participationRate.value, numerator: summary.participationRate.numerator, denominator: summary.participationRate.denominator, unit: summary.participationRate.unit },
      { value: 100, numerator: 2, denominator: 2, unit: '人' },
    );
    for (const key of ['value', 'numerator', 'denominator', 'unit', 'scope', 'asOf', 'missingCount']) {
      assert.ok(key in summary.participationRate, `比率结构包含 ${key}`);
    }
    assert.equal(summary.activityCount, 5, '纯计时演示参与统计，但不增加可完成任务分母');
    assert.equal(summary.completionEligibleActivities, 4);
    assert.equal(summary.completedActivities, 4);
    assert.equal(summary.completionRate.value, 100);
    assert.equal(summary.completionRate.unit, '项');
    assert.equal(summary.submissionCount, 6);
    assert.equal(summary.attemptCount, 6);
    assert.equal(summary.firstPassRate.value, 50);
    assert.equal(summary.finalPassRate.value, 100);
    assert.equal(summary.averageFirstScore, 72);
    assert.equal(summary.averageLatestScore, 97);
    assert.equal(summary.averageBestScore, 97);
    assert.equal(summary.averageScoreImprovement, 25);
    assert.equal(summary.failedSubmissionRate.value, 33.3);
    assert.equal(summary.observedMinutes, 1.75);
    assert.equal(summary.estimatedMinutes, 15);

    const demo = result.body.modules.find(module => module.key === 'demo');
    assert.equal(demo.recordedStudents, 2);
    assert.equal(demo.activityCount, 2);
    assert.equal(demo.completionEligibleActivities, 1);
    assert.equal(demo.firstPassRate.value, null, '演示没有通过规则时不伪造通过率');
    assert.equal(demo.firstPassRate.denominator, 0);
    assert.equal(demo.finalPassRate.value, null);
    assert.equal(demo.averageFirstScore, 50);
    assert.equal(demo.averageBestScore, 100);
    assert.equal(demo.observedMinutes, 1.25);
    assert.equal(demo.estimatedMinutes, 0);
    const practice = result.body.modules.find(module => module.key === 'assembly-practice');
    assert.equal(practice.averageFirstScore, 87);
    assert.equal(practice.firstPassRate.value, null);
    assert.equal(practice.observedMinutes, 0.5);
    assert.equal(result.body.quality.invalidPracticeDocuments, 0);
    assert.ok(result.body.modules.some(module => module.key === 'course-lab'), '新增讲义实验报告模块');

    const emptyResult = await get(1, empty.id);
    assert.equal(emptyResult.status, 200);
    assert.equal(emptyResult.body.summary.participationRate.value, null, '空班分母为 0 不虚构百分比');
    assert.equal(emptyResult.body.summary.participationRate.denominator, 0);
    assert.equal(emptyResult.body.summary.completionRate.value, null);
    assert.equal(emptyResult.body.summary.wholeCourseCompletionRate.value, null);
    assert.equal(emptyResult.body.summary.personPassRate.value, null);
    assert.equal(emptyResult.body.summary.courseGoalScore.value, null);
    assert.equal(emptyResult.body.summary.averageFirstScore, null);
  } finally {
    await new Promise(resolve => server.close(resolve));
    db.close();
  }
});

test('A05 讲义实验单独归类、重交不增活动、尝试与修订分列，未知 ID 进待映射', async () => {
  const db = openDatabase(':memory:');
  const app = createApp({ db, serveStatic: false, logger: () => {} });
  const teacher = createUser(db, { username: 'a05-teacher', displayName: '教师', role: 'teacher', passwordHash: 'x' });
  const studentA = createUser(db, { username: 'a05-s1', displayName: '学生甲', role: 'student', passwordHash: 'x' });
  const studentB = createUser(db, { username: 'a05-s2', displayName: '学生乙', role: 'student', passwordHash: 'x' });
  const studentC = createUser(db, { username: 'a05-s3', displayName: '学生丙', role: 'student', passwordHash: 'x' });
  const group = createClass(db, teacher.id, 'A05 班');
  const other = createClass(db, teacher.id, 'A05 另一班');
  addStudentToClass(db, group.id, studentA.id);
  addStudentToClass(db, group.id, studentB.id);
  addStudentToClass(db, group.id, studentC.id);
  addStudentToClass(db, other.id, studentA.id);
  createSession(db, teacher.id, hashToken('a05-teacher-token'), new Date(Date.now() + 60000));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const getMeasurement = async (classId = group.id) => {
    const response = await fetch(`${base}/api/teacher/classes/${classId}/learning-measurement`, {
      headers: { cookie: 'zcyl_session=a05-teacher-token' },
    });
    return { status: response.status, body: await response.json() };
  };
  try {
    // 1) 仅提交一次实验一：讲义报告活动 1，普通画布 0
    recordStudentAttempt(db, studentA.id, 'dsvlab-alu', { passed: false, score: 80, errors: [], elapsedMinutes: 0 });
    const firstAttempt = db.prepare('SELECT id FROM challenge_attempts WHERE student_id=? AND challenge_id=? ORDER BY id DESC LIMIT 1')
      .get(studentA.id, 'dsvlab-alu').id;
    linkCourseLabReport(db, { studentId: studentA.id, classId: group.id, labId: 'dsvlab-alu', attemptId: firstAttempt, score: 80, passed: false, requestId: 'a05-run-1' });
    let result = await getMeasurement();
    assert.equal(result.status, 200);
    let courseLab = result.body.modules.find(module => module.key === 'course-lab');
    let canvas = result.body.modules.find(module => module.key === 'canvas');
    assert.equal(courseLab.activityCount, 1, '只交实验一时报告活动数为 1');
    assert.equal(canvas.activityCount, 0, '讲义实验不再归入普通画布');
    assert.equal(courseLab.attemptCount, 1);
    assert.equal(result.body.legacy.modules.find(module => module.key === 'canvas').activityCount, 1, '旧口径并行计算仍把讲义实验计入画布');

    // 2) 重交同一项：活动数仍为 1，尝试数 2，首分保留
    recordStudentAttempt(db, studentA.id, 'dsvlab-alu', { passed: true, score: 100, errors: [], elapsedMinutes: 0 });
    const secondAttempt = db.prepare('SELECT id FROM challenge_attempts WHERE student_id=? AND challenge_id=? ORDER BY id DESC LIMIT 1')
      .get(studentA.id, 'dsvlab-alu').id;
    linkCourseLabReport(db, { studentId: studentA.id, classId: group.id, labId: 'dsvlab-alu', attemptId: secondAttempt, score: 100, passed: true, requestId: 'a05-run-2' });
    result = await getMeasurement();
    courseLab = result.body.modules.find(module => module.key === 'course-lab');
    canvas = result.body.modules.find(module => module.key === 'canvas');
    assert.equal(courseLab.activityCount, 1, '重交不增加活动数');
    assert.equal(canvas.activityCount, 0);
    assert.equal(courseLab.attemptCount, 2, '尝试次数分开统计');
    assert.equal(courseLab.reportCount, 2);
    assert.equal(courseLab.revisionCount, 1, '修订版与尝试次数分别显示');
    assert.equal(courseLab.averageFirstScore, 80, '首分保留为第一次提交成绩');
    assert.equal(courseLab.averageLatestScore, 100);
    assert.equal(courseLab.averageBestScore, 100);
    assert.equal(courseLab.firstPassRate.value, 0, '首次提交未通过');
    assert.equal(courseLab.finalPassRate.value, 100, '曾达标按至少通过一次统计');
    assert.equal(courseLab.personPassRate.value, 100);

    // 报告列表与导出引用同一份聚合
    const reportResponse = await fetch(`${base}/api/teacher/classes/${group.id}/course-lab-reports`, {
      headers: { cookie: 'zcyl_session=a05-teacher-token' },
    });
    const reportOverview = await reportResponse.json();
    assert.equal(reportOverview.reports.length, 1, '报告列表按学生＋实验只显示最新版本');
    assert.equal(reportOverview.reports[0].attemptCount, 2);
    assert.equal(reportOverview.reports[0].reportCount, 2);
    assert.equal(reportOverview.reports[0].revisionCount, 1);
    assert.equal(reportOverview.reports[0].firstScore, 80);
    assert.equal(reportOverview.reports[0].latestScore, 100);
    const csvResponse = await fetch(`${base}/api/teacher/classes/${group.id}/export.csv`, {
      headers: { cookie: 'zcyl_session=a05-teacher-token' },
    });
    const csv = await csvResponse.text();
    assert.match(csv, /运算器组成报告状态/);
    assert.match(csv, /completed,80,100,2,1/);
    const rosterA = result.body.students.find(student => student.studentId === studentA.id);
    assert.equal(rosterA.courseLab['dsvlab-alu'].firstScore, 80);
    assert.equal(rosterA.courseLab['dsvlab-alu'].latestScore, 100);
    assert.equal(rosterA.courseLab['dsvlab-alu'].attempts, 2);
    assert.equal(rosterA.courseLab['dsvlab-alu'].revisionCount, 1);

    // 3) 正式装机、练习、演示、参与项与未知历史 ID 分列
    recordStudentAttempt(db, studentB.id, HARDWARE_GAME_CASES[0].id, { passed: true, score: 88, errors: [], elapsedMinutes: 6 });
    createAssemblyPracticeRepository(db).save(studentB.id, HARDWARE_GAME_CASES[0].id, {
      operationId: 'a05-practice', baseRevision: 0,
      document: { version: 1, active: null, history: [{
        id: 'a05-practice-row', mode: 'guided', fault: 'power', completedAt: 1000,
        seconds: 30, errorCount: 1, hints: 1, score: 92, errors: ['接线错误'],
      }] },
    });
    recordDemoAttempt(db, studentB.id, 'twos-complement', { score: 100, total: 2, correct: 2, errors: [], elapsedMinutes: 0.5 }, 'a05-demo');
    recordStudentAttempt(db, studentB.id, 'computer-components', { passed: true, score: 0, errors: [], elapsedMinutes: 2 });
    recordStudentAttempt(db, studentB.id, 'legacy-old-lab', { passed: true, score: 70, errors: [], elapsedMinutes: 1 });
    result = await getMeasurement();
    const byKey = Object.fromEntries(result.body.modules.map(module => [module.key, module]));
    assert.equal(byKey.assembly.activityCount, 1, '正式装机单列');
    assert.equal(byKey['assembly-practice'].activityCount, 1, '装机练习单列');
    assert.equal(byKey.demo.activityCount, 1, '互动演示单列');
    assert.equal(byKey.canvas.activityCount, 1, '参与型画布活动计入画布，未知历史 ID 不归入画布');
    assert.equal(byKey['course-lab'].activityCount, 1, '讲义实验单列');
    assert.equal(result.body.pendingMapping.activityCount, 1, '未知历史 ID 进入待映射');
    assert.deepEqual(result.body.pendingMapping.activityIds, ['legacy-old-lab']);
    assert.equal(result.body.summary.scoredActivities, 4, '参与项无分不计入均分分母');
    assert.equal(result.body.summary.averageFirstScore, 90, '参与项 0 分不拉低均分');
    assert.equal(result.body.summary.passEligibleActivities, 2, '参与项不进及格率分母');
    assert.equal(result.body.summary.everPassedActivities, 2);
    assert.equal(byKey.canvas.firstPassRate.denominator, 0, '仅参与项时画布不伪造通过率');

    // 4) 多班归属按提交时班级核对；缺班级旧记录明确标记
    addStudentToClass(db, other.id, studentB.id);
    recordStudentAttempt(db, studentB.id, 'dsvlab-memory', { passed: true, score: 100, errors: [], elapsedMinutes: 0 });
    const memoryAttempt = db.prepare('SELECT id FROM challenge_attempts WHERE student_id=? AND challenge_id=? ORDER BY id DESC LIMIT 1')
      .get(studentB.id, 'dsvlab-memory').id;
    // 提交时明确记在 A05 班，即使学生同时属于另一班也只计入 A05 班
    linkCourseLabReport(db, { studentId: studentB.id, classId: group.id, labId: 'dsvlab-memory', attemptId: memoryAttempt, score: 100, passed: true, requestId: 'a05-memory-1' });
    const otherResult = await getMeasurement(other.id);
    assert.equal(otherResult.body.modules.find(module => module.key === 'course-lab').activityCount, 0, '提交到 A05 班的报告不计入另一班');
    result = await getMeasurement();
    assert.equal(result.body.modules.find(module => module.key === 'course-lab').activityCount, 2);
    // 缺班级旧记录：无报告、直接产生尝试（旧数据）保留并标缺失
    recordStudentAttempt(db, studentC.id, 'dsvlab-datapath', { passed: true, score: 70, errors: [], elapsedMinutes: 0 });
    result = await getMeasurement();
    const lab = result.body.modules.find(module => module.key === 'course-lab');
    assert.equal(lab.activityCount, 3);
    assert.equal(lab.missingClassAttempts, 1, '缺班级旧记录明确标缺失');
    assert.equal(result.body.quality.missingClassAttempts, 1);
    assert.equal(result.body.courseLab.missingClassCount, 1);
  } finally {
    await new Promise(resolve => server.close(resolve));
    db.close();
  }
});

test('A06 百分比携带分母：20 人 36 项 71 记录 57 完成得 80.3% 与 7.9%，空班显示暂无', async () => {
  const db = openDatabase(':memory:');
  const app = createApp({ db, serveStatic: false, logger: () => {} });
  const teacher = createUser(db, { username: 'a06-teacher', displayName: '教师', role: 'teacher', passwordHash: 'x' });
  const group = createClass(db, teacher.id, 'A06 二十人班');
  const empty = createClass(db, teacher.id, 'A06 空班');
  createSession(db, teacher.id, hashToken('a06-teacher-token'), new Date(Date.now() + 60000));
  const students = Array.from({ length: 20 }, (_, index) => {
    const student = createUser(db, { username: `a06-s${String(index + 1).padStart(2, '0')}`, displayName: `学生${index + 1}`, role: 'student', passwordHash: 'x' });
    addStudentToClass(db, group.id, student.id);
    return student;
  });
  assert.equal(LEARNING_ITEMS.length, 36, '全课程原路线为 36 项');
  const scoredItems = LEARNING_ITEMS.filter(item => item.grading !== 'participation');
  let recorded = 1;
  let passedScored = 0;
  recordStudentAttempt(db, students[0].id, 'computer-components', { passed: true, score: 0, errors: [], elapsedMinutes: 1 });
  const target = 71;
  for (const item of scoredItems) {
    for (const student of students) {
      if (recorded >= target) break;
      const passed = passedScored < 56;
      recordStudentAttempt(db, student.id, item.id, {
        passed, score: passed ? 100 : 0, errors: passed ? [] : ['未通过'], elapsedMinutes: 1,
      });
      recorded++;
      if (passed) passedScored++;
    }
    if (recorded >= target) break;
  }
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const get = async (classId) => {
    const response = await fetch(`${base}/api/teacher/classes/${classId}/learning-measurement`, {
      headers: { cookie: 'zcyl_session=a06-teacher-token' },
    });
    return { status: response.status, body: await response.json() };
  };
  try {
    const result = await get(group.id);
    assert.equal(result.status, 200);
    const summary = result.body.summary;
    assert.equal(summary.enrolledStudents, 20);
    assert.equal(summary.recordedStudents, 20);
    assert.equal(summary.activityCount, 71);
    assert.equal(summary.completionEligibleActivities, 71);
    assert.equal(summary.completedActivities, 57);
    assert.deepEqual(
      { value: summary.completionRate.value, numerator: summary.completionRate.numerator, denominator: summary.completionRate.denominator, unit: summary.completionRate.unit, missingCount: summary.completionRate.missingCount },
      { value: 80.3, numerator: 57, denominator: 71, unit: '项', missingCount: 14 },
      '按已记录活动完成 57/71 = 80.3%',
    );
    assert.deepEqual(
      { value: summary.wholeCourseCompletionRate.value, numerator: summary.wholeCourseCompletionRate.numerator, denominator: summary.wholeCourseCompletionRate.denominator, unit: summary.wholeCourseCompletionRate.unit, missingCount: summary.wholeCourseCompletionRate.missingCount },
      { value: 7.9, numerator: 57, denominator: 720, unit: '人次', missingCount: 663 },
      '全课程应完成人次 57/(20×36) = 7.9%',
    );
    assert.equal(summary.courseItemCount, 36, '全课程分母保持 36 项，未被 40 个可提交项替换');
    assert.ok(summary.wholeCourseCompletionRate.scope.includes('36') && summary.wholeCourseCompletionRate.scope.includes('20'));
    assert.equal(summary.participationRate.value, 100);
    assert.equal(summary.participationRate.denominator, 20);
    assert.equal(summary.scoredActivities, 70, '参与型条目 1 项不计分');
    assert.equal(summary.averageFirstScore, 80, '参与项 0 分不进均分');
    assert.equal(summary.averageLatestScore, 80);
    assert.equal(summary.courseGoalScore.denominator, 70);
    assert.equal(summary.courseGoalScore.value, 80);
    assert.equal(summary.passEligibleActivities, 70);
    assert.equal(summary.finalPassedActivities, 56);
    assert.equal(summary.passEligibleStudents, 20);
    assert.equal(summary.passedStudents, 6);
    assert.equal(summary.personPassRate.value, 30);
    assert.equal(summary.personPassRate.unit, '人');
    assert.equal(summary.firstPassRate.unit, '项');
    assert.equal(summary.failedSubmissionRate.unit, '尝试');
    for (const metric of [summary.participationRate, summary.completionRate, summary.wholeCourseCompletionRate, summary.firstPassRate, summary.finalPassRate, summary.personPassRate, summary.failedSubmissionRate]) {
      assert.deepEqual(Object.keys(metric).sort(), ['asOf', 'denominator', 'missingCount', 'numerator', 'scope', 'unit', 'value'].sort());
      assert.ok(metric.asOf);
      assert.ok(metric.scope);
    }
    // 学习记录行的课程口径与导出 CSV 一致
    const csv = await (await fetch(`${base}/api/teacher/classes/${group.id}/export.csv`, {
      headers: { cookie: 'zcyl_session=a06-teacher-token' },
    })).text();
    const csvLine = csv.split('\n').find(line => line.startsWith('a06-s01,'));
    assert.ok(csvLine);
    const [username, displayName, completionRate, averageScore, totalAttempts] = csvLine.split(',');
    const roster = result.body.students.find(student => student.username === 'a06-s01');
    assert.equal(username, roster.username);
    assert.equal(displayName, roster.displayName);
    assert.equal(completionRate, `${roster.course.completionRate}%`);
    assert.equal(Number(averageScore), roster.course.averageScore);
    assert.equal(Number(totalAttempts), roster.course.totalAttempts);

    // 空班：分母 0 一律显示暂无，不虚构百分比
    const emptyResult = await get(empty.id);
    assert.equal(emptyResult.status, 200);
    const emptySummary = emptyResult.body.summary;
    for (const metric of [emptySummary.participationRate, emptySummary.completionRate, emptySummary.wholeCourseCompletionRate, emptySummary.firstPassRate, emptySummary.finalPassRate, emptySummary.personPassRate, emptySummary.failedSubmissionRate]) {
      assert.equal(metric.value, null);
      assert.equal(metric.denominator, 0);
    }
    assert.equal(emptySummary.courseGoalScore.value, null);
    assert.equal(emptySummary.averageFirstScore, null);
    assert.equal(emptyResult.body.students.length, 0);
    assert.equal(emptyResult.body.legacy.summary.participationRate, 0, '旧口径空班仍保留原 0 值以并行对照');
  } finally {
    await new Promise(resolve => server.close(resolve));
    db.close();
  }
});
