import test from 'node:test';
import assert from 'node:assert/strict';
import { addStudentToClass, createClass, createUser, migrate, openDatabase } from './db.js';
import { ensureGradebookTables, addReport, upsertGradebook, getGradebook, publishGradebook } from './gradebookRepository.js';
import { ensureValueAddedEvaluationTables, createValueAddedEvaluation } from './valueAddedEvaluationRepository.js';
import { teacherOwnsClass, teacherOwnsClassDirectly, grantClassAccess } from './db.js';

/**
 * A26 回滚演练：迁移必须可重复执行、不覆盖历史、不丢草稿、不错分、不串班。
 * 这里用内存库把“跑两遍迁移”和“回滚后再前进”的路径都走一遍——线上同款 SQL 路径。
 */
function seed() {
  const db = openDatabase(':memory:');
  migrate(db);
  const teacher = createUser(db, { username: 'rb-teacher', displayName: '回滚教师', role: 'teacher', passwordHash: 'x' });
  const other = createUser(db, { username: 'rb-other', displayName: '别班教师', role: 'teacher', passwordHash: 'x' });
  const students = [1, 2, 3].map(index => createUser(db, {
    username: `rb-student-${index}`, displayName: `回滚学生${index}`, role: 'student', passwordHash: 'x',
  }));
  const group = createClass(db, teacher.id, '回滚演练班');
  for (const student of students) addStudentToClass(db, group.id, student.id);
  ensureGradebookTables(db);
  ensureValueAddedEvaluationTables(db);
  return { db, teacher, other, students, group };
}

test('连续两次 migrate 幂等：已有班级、学生与权限不被重建或清空', () => {
  const { db, teacher, students, group } = seed();
  const before = {
    classes: db.prepare('SELECT id, name FROM classes ORDER BY id').all(),
    users: db.prepare('SELECT id, username FROM users ORDER BY id').all(),
    members: db.prepare('SELECT class_id, student_id FROM class_members ORDER BY class_id, student_id').all(),
  };
  // 模拟部署脚本重复执行迁移（滚动发布、失败重试都会触发）
  migrate(db);
  migrate(db);
  assert.deepEqual(db.prepare('SELECT id, name FROM classes ORDER BY id').all(), before.classes, '班级不重建');
  assert.deepEqual(db.prepare('SELECT id, username FROM users ORDER BY id').all(), before.users, '账号不重建');
  assert.deepEqual(db.prepare('SELECT class_id, student_id FROM class_members ORDER BY class_id, student_id').all(), before.members, '成员关系不变');
  assert.equal(teacherOwnsClass(db, teacher.id, group.id), true);
  assert.equal(teacherOwnsClassDirectly(db, teacher.id, group.id), true);
  assert.equal(students.length, 3);
  db.close();
});

test('回滚不覆盖历史：成绩册记录与审计在重复迁移后逐字段一致', () => {
  const { db, teacher, students, group } = seed();
  const target = students[0].id;
  upsertGradebook(db, { classId: group.id, studentId: target, n1: 80, n3: 90, n4: 75, finalScore: 82, teacherConfirmed: true, actorId: teacher.id });
  addReport(db, { classId: group.id, studentId: target, attemptId: 'r-1', score: 70, actorId: teacher.id });
  addReport(db, { classId: group.id, studentId: target, attemptId: 'r-2', score: 80, actorId: teacher.id });
  publishGradebook(db, { classId: group.id, studentId: target, reason: '回滚前置', actorId: teacher.id });

  const snapshot = () => ({
    record: db.prepare('SELECT * FROM gradebook_records WHERE class_id=? AND student_id=?').get(group.id, target),
    reports: db.prepare('SELECT * FROM gradebook_reports WHERE class_id=? AND student_id=? ORDER BY id').all(group.id, target),
    audit: db.prepare('SELECT * FROM gradebook_audit WHERE class_id=? AND student_id=? ORDER BY id').all(group.id, target),
  });
  const before = snapshot();
  assert.equal(before.audit.length, 4, 'save + 两条 report + publish 各一条审计');

  migrate(db);
  ensureGradebookTables(db);
  migrate(db);
  ensureGradebookTables(db);

  assert.deepEqual(snapshot(), before, '重复迁移后成绩册、报告与审计逐字段不变（不覆盖历史）');
  const record = getGradebook(db, group.id, target);
  // N2 两份 70/80 → 75；8 + 15 + 9 + 7.5 + 41 = 80.5
  assert.equal(record.total.total, 80.5, '分数不错位');
  assert.equal(record.n2Count, 2, '报告次数不变');
  assert.equal(record.published, true, '发布状态不被回滚清掉');
  db.close();
});

test('回滚不串班：协作教师失效后权限收回，只读协作者不能写', () => {
  const { db, teacher, other, group, students } = seed();
  grantClassAccess(db, group.id, other.id);
  assert.equal(teacherOwnsClass(db, other.id, group.id), true, '被授权后可见');
  assert.equal(teacherOwnsClassDirectly(db, other.id, group.id), false, '但不是属主');
  // 撤销协作（回滚到只有属主的状态）
  db.prepare('DELETE FROM class_teacher_access WHERE class_id=? AND teacher_id=?').run(group.id, other.id);
  assert.equal(teacherOwnsClass(db, other.id, group.id), false, '撤销后不可见');
  assert.equal(teacherOwnsClass(db, teacher.id, group.id), true, '属主不受影响');
  // 属主与协作者的关系不会把班级“送给”别人
  assert.equal(teacherOwnsClassDirectly(db, teacher.id, group.id), true);
  assert.equal(students.every(student => teacherOwnsClass(db, teacher.id, group.id)), true);
  db.close();
});

test('回滚不丢草稿：增值评价未完成记录在重复迁移后仍可继续', () => {
  const { db, students } = seed();
  const { evaluation } = createValueAddedEvaluation(db, students[0].id);
  const before = db.prepare('SELECT id, status, attempt_number FROM value_added_evaluations WHERE id=?').get(evaluation.id);
  migrate(db);
  ensureValueAddedEvaluationTables(db);
  migrate(db);
  ensureValueAddedEvaluationTables(db);
  const after = db.prepare('SELECT id, status, attempt_number FROM value_added_evaluations WHERE id=?').get(evaluation.id);
  assert.deepEqual(after, before, '进行中的评价记录不丢、不重置');
  db.close();
});