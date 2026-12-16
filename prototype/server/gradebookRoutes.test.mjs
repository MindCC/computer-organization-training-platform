import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from './app.js';
import { addStudentToClass, createClass, createSession, createUser, grantClassAccess, migrate, openDatabase } from './db.js';
import { hashToken } from './auth.js';

/**
 * A22 / A31 回归：四人合成验收班，创建教师必须能读到本班成绩册并走完放分→确认→发布→撤回。
 * 旧实现把 requireRole 当中间件读返回值，创建教师恒得 403，本文件锁住该缺陷不再复发。
 */
async function bootstrap() {
  const db = openDatabase(':memory:');
  migrate(db);
  const teacher = createUser(db, { username: 'gb-teacher', displayName: '成绩册教师', role: 'teacher', passwordHash: 'x' });
  const otherTeacher = createUser(db, { username: 'gb-other', displayName: '别班教师', role: 'teacher', passwordHash: 'x' });
  const readonly = createUser(db, { username: 'gb-readonly', displayName: '只读协作者', role: 'teacher', passwordHash: 'x' });
  const demoTeacher = createUser(db, { username: 'gb-demo', displayName: '演示教师', role: 'teacher', passwordHash: 'x' });
  const students = [1, 2, 3, 4].map(index => createUser(db, {
    username: `gb-student-${index}`, displayName: `合成学生${index}`, role: 'student', passwordHash: 'x',
  }));
  const users = [teacher, otherTeacher, readonly, demoTeacher, ...students];
  users.forEach((user, index) => createSession(db, user.id, hashToken(`gb-token-${index}`), new Date(Date.now() + 600_000)));
  const group = createClass(db, teacher.id, '成绩册合成验收班');
  students.forEach(student => addStudentToClass(db, group.id, student.id));
  grantClassAccess(db, group.id, readonly.id);
  const otherClass = createClass(db, otherTeacher.id, '别班');
  addStudentToClass(db, otherClass.id, students[0].id);
  const app = createApp({ db, serveStatic: false, logger: () => {} });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const token = user => users.findIndex(item => item.id === user.id);
  const call = async (index, path, init = {}) => {
    const cors = new URL(base).origin;
    const response = await fetch(`${base}/api${path}`, {
      ...init,
      body: init.body ? JSON.stringify(init.body) : undefined,
      headers: {
        origin: cors,
        ...(index === null ? {} : { cookie: `zcyl_session=gb-token-${index}` }),
        ...(init.body ? { 'content-type': 'application/json' } : {}),
        ...(init.headers ?? {}),
      },
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  };
  return {
    db, server, base, call, group, otherClass, students, teacher, otherTeacher, readonly, token,
    close: () => new Promise(resolve => server.close(resolve)),
  };
}

test('创建教师读取本班成绩册返回 200，并按名单列出四名缺项学生', async () => {
  const ctx = await bootstrap();
  try {
    const result = await ctx.call(ctx.token(ctx.teacher), `/teacher/classes/${ctx.group.id}/gradebook`);
    assert.equal(result.status, 200, '创建教师读取本班成绩册必须是 200');
    assert.equal(result.body.students, 4, '空成绩册按名单初始化四行');
    assert.equal(result.body.complete, 0);
    assert.equal(result.body.incomplete, 4);
    assert.equal(result.body.average, null, '没有完整记录时不给虚构均分');
    assert.deepEqual(result.body.records.map(record => record.studentId).sort(), ctx.students.map(user => user.id).sort());
    assert.deepEqual(result.body.weights, { n1: 0.1, n2: 0.2, n3: 0.1, n4: 0.1, final: 0.5 });
    assert.equal(result.body.records[0].total.status, 'incomplete');
    assert.equal(result.body.records[0].total.total, null, '缺项不给总分');
  } finally { await ctx.close(); ctx.db.close(); }
});

test('成绩册身份与班级归属：401/403/404 分别成立，且不泄露他班', async () => {
  const ctx = await bootstrap();
  try {
    assert.equal((await ctx.call(null, `/teacher/classes/${ctx.group.id}/gradebook`)).status, 401, '未登录 401');
    assert.equal((await ctx.call(ctx.token(ctx.students[0]), `/teacher/classes/${ctx.group.id}/gradebook`)).status, 403, '学生不能读教师成绩册');
    assert.equal((await ctx.call(ctx.token(ctx.otherTeacher), `/teacher/classes/${ctx.group.id}/gradebook`)).status, 404, '别班教师 404 不泄露');
    assert.equal((await ctx.call(ctx.token(ctx.teacher), '/teacher/classes/999999/gradebook')).status, 404, '不存在的班 404');
    assert.equal((await ctx.call(ctx.token(ctx.teacher), '/teacher/classes/abc/gradebook')).status, 400, '非法编号 400');
    const shared = await ctx.call(ctx.token(ctx.readonly), `/teacher/classes/${ctx.group.id}/gradebook`);
    assert.equal(shared.status, 200, '被授权的协作者可读');
  } finally { await ctx.close(); ctx.db.close(); }
});

test('放分→确认→发布→撤回全链路，N2 重交不加次数，缺项禁止静默发布', async () => {
  const ctx = await bootstrap();
  try {
    const teacher = ctx.token(ctx.teacher);
    const base = `/teacher/classes/${ctx.group.id}/gradebook`;
    const target = ctx.students[0].id;
    const firstSave = await ctx.call(teacher, `${base}/${target}`, {
      method: 'PUT', body: { n1: 80, n3: 90, n4: 75, final: 82 },
    });
    assert.equal(firstSave.status, 200, JSON.stringify(firstSave.body));
    const pending = await ctx.call(teacher, `${base}/${target}/publish`, { method: 'POST', body: {} });
    assert.equal(pending.status, 409, 'N2 缺项时不允许发布');
    assert.match(pending.body.error, /缺项/);

    assert.equal((await ctx.call(teacher, `${base}/${target}/reports`, {
      method: 'POST', body: { attemptId: 'attempt-1', score: 70 },
    })).status, 200);
    const repeated = await ctx.call(teacher, `${base}/${target}/reports`, {
      method: 'POST', body: { attemptId: 'attempt-1', score: 100 },
    });
    assert.equal(repeated.body.repeated, true, '同一次报告重交不加次数');
    assert.equal(repeated.body.score, 70);
    for (const [attemptId, score] of [['attempt-2', 80], ['attempt-3', 90], ['attempt-4', 100]]) {
      assert.equal((await ctx.call(teacher, `${base}/${target}/reports`, { method: 'POST', body: { attemptId, score } })).status, 200);
    }
    const record = await ctx.call(teacher, `${base}/${target}`);
    assert.equal(record.body.n2, 85, '四次 70/80/90/100 等权平均 85');
    assert.equal(record.body.n2Count, 4, '重交不增加次数');
    assert.equal(record.body.total.status, 'complete');
    assert.equal(record.body.total.total, 82.5, '示例总分 82.5');

    const unconfirmed = await ctx.call(teacher, `${base}/${target}/publish`, { method: 'POST', body: {} });
    assert.equal(unconfirmed.status, 409, '未确认不允许发布');
    assert.equal((await ctx.call(teacher, `${base}/${target}`, {
      method: 'PUT', body: { teacherConfirmed: true },
    })).status, 200);
    const published = await ctx.call(teacher, `${base}/${target}/publish`, { method: 'POST', body: { reason: '首次发布' } });
    assert.equal(published.status, 200);
    assert.equal(published.body.published, true);

    const studentView = await ctx.call(ctx.token(ctx.students[0]), '/student/gradebook');
    assert.equal(studentView.status, 200);
    assert.equal(studentView.body.records.length, 1, '学生只读本人已发布');
    assert.equal(studentView.body.records[0].total.total, 82.5);
    const otherView = await ctx.call(ctx.token(ctx.students[1]), '/student/gradebook');
    assert.equal(otherView.body.records.length, 0, '未发布不给其他学生看到');

    const withdrawn = await ctx.call(teacher, `${base}/${target}/withdraw`, { method: 'POST', body: { reason: '复核' } });
    assert.equal(withdrawn.status, 200);
    assert.equal(withdrawn.body.published, false);
    assert.equal((await ctx.call(ctx.token(ctx.students[0]), '/student/gradebook')).body.records.length, 0, '撤回后学生不再可见');

    const audit = await ctx.call(teacher, `${base}/audit`);
    assert.equal(audit.status, 200);
    assert.deepEqual([...new Set(audit.body.audit.map(row => row.action))].sort(), ['publish', 'report', 'save', 'withdraw']);
    assert.equal(audit.body.audit.filter(row => row.action === 'report').length, 4, '重交不写新审计（无新事实）');
  } finally { await ctx.close(); ctx.db.close(); }
});

test('跨班学生与只读协作者不能写成绩', async () => {
  const ctx = await bootstrap();
  try {
    const base = `/teacher/classes/${ctx.group.id}/gradebook`;
    const onlyReadonly = await ctx.call(ctx.token(ctx.readonly), `${base}/${ctx.students[0].id}`, {
      method: 'PUT', body: { n1: 60 },
    });
    assert.equal(onlyReadonly.status, 403, '只读协作者不能改分');
    assert.equal((await ctx.call(ctx.token(ctx.readonly), `${base}/${ctx.students[0].id}/publish`, { method: 'POST', body: {} })).status, 403);
    const foreign = await ctx.call(ctx.token(ctx.otherTeacher), `${base}/${ctx.students[0].id}`, { method: 'PUT', body: { n1: 60 } });
    assert.equal(foreign.status, 404);
    const notInClass = await ctx.call(ctx.token(ctx.teacher), `${base}/999999/reports`, {
      method: 'POST', body: { attemptId: 'x', score: 60 },
    });
    assert.equal(notInClass.status, 404, '非本班学生不得写入');
  } finally { await ctx.close(); ctx.db.close(); }
});