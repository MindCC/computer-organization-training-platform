import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { hashPassword } from './auth.js';
import {
  addStudentToClass,
  createClass,
  createUser,
  getClassOverview,
  getTeacherStudentDetail,
  grantClassAccess,
  migrate,
  recordStudentAttempt,
} from './db.js';

/** 每个用例一个内存库，避免相互影响。 */
function freshDb() {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  migrate(db);
  return db;
}

/**
 * 只读演示教师（demo-teacher）通过 class_teacher_access 看到正式教师的真实班级。
 * 班级概览、学生列表都放行，点“详情”也必须能读到同一个学生 —— 否则界面会报
 * “加载学生详情失败：学生不存在”，而这份数据明明就在当前班级列表里。
 */
test('被授权访问班级的协作者（只读演示教师）能读取该班学生详情', async () => {
  const db = freshDb();
  const passwordHash = await hashPassword('Teacher123!');
  const owner = createUser(db, { username: 'owner', displayName: '属主教师', role: 'teacher', passwordHash });
  const viewer = createUser(db, { username: 'demo-teacher', displayName: '演示教师', role: 'teacher', passwordHash });
  const student = createUser(db, { username: '2026001', displayName: '陈同学', role: 'student', passwordHash });

  const classRow = createClass(db, owner.id, '26计算机科学与技术(专升本)9');
  addStudentToClass(db, classRow.id, student.id);
  recordStudentAttempt(db, student.id, 'computer-components', { passed: true, score: 92, errors: [] });
  grantClassAccess(db, classRow.id, viewer.id);

  // 前提：概览里能看到这名学生（列表与详情必须口径一致）
  const overview = getClassOverview(db, classRow.id);
  assert.equal(overview.students.length, 1);
  assert.equal(overview.students[0].id, student.id);

  // 属主读得到
  assert.ok(getTeacherStudentDetail(db, owner.id, student.id, classRow.id));

  // 协作者同样读得到（只读浏览口径，这正是线上“学生不存在”的断点）
  const detail = getTeacherStudentDetail(db, viewer.id, student.id, classRow.id, { allowSharedAccess: true });
  assert.ok(detail, '有班级访问权的教师应能读取该班学生详情');
  assert.equal(detail.id, student.id);
  assert.equal(detail.classId, classRow.id);

  // 没有访问权的教师仍然读不到，避免越权
  const stranger = createUser(db, { username: 'stranger', displayName: '无关教师', role: 'teacher', passwordHash });
  assert.equal(getTeacherStudentDetail(db, stranger.id, student.id, classRow.id, { allowSharedAccess: true }), null);

  // 跨班仍然读不到：协作者只有本班权限
  const otherClass = createClass(db, owner.id, '另一个班');
  assert.equal(getTeacherStudentDetail(db, viewer.id, student.id, otherClass.id, { allowSharedAccess: true }), null);

  // 写入路径（禁用/启用）保持属主限定：协作者不能借共享访问拿到可写入口
  assert.equal(getTeacherStudentDetail(db, viewer.id, student.id, null), null);

  db.close();
});
