import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from './app.js';
import { addStudentToClass, createClass, createSession, createUser, migrate, openDatabase } from './db.js';
import { hashToken } from './auth.js';

/**
 * U09 作业提交闸门：截止前可交、截止后 409、草稿始终可存、未提交不泄标准答案。
 * 旧实现只存 due_at 却不判断，等于截止时间只是摆设。
 */
async function bootstrap({ dueOffsetMs = null } = {}) {
  const db = openDatabase(':memory:');
  migrate(db);
  const teacher = createUser(db, { username: 'asg-teacher', displayName: '作业教师', role: 'teacher', passwordHash: 'x' });
  const student = createUser(db, { username: 'asg-student', displayName: '作业学生', role: 'student', passwordHash: 'x' });
  const outsider = createUser(db, { username: 'asg-out', displayName: '别班学生', role: 'student', passwordHash: 'x' });
  [teacher, student, outsider].forEach((user, index) =>
    createSession(db, user.id, hashToken(`asg-token-${index}`), new Date(Date.now() + 600_000)));
  const group = createClass(db, teacher.id, '作业闸门班');
  addStudentToClass(db, group.id, student.id);
  const app = createApp({ db, serveStatic: false, logger: () => {} });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const tokenOf = user => ({ teacher: 0, student: 1, outsider: 2 })[user];
  const call = async (index, path, init = {}) => {
    const response = await fetch(`${base}/api${path}`, {
      ...init,
      body: init.body ? JSON.stringify(init.body) : undefined,
      headers: {
        origin: base,
        ...(index === null ? {} : { cookie: `zcyl_session=asg-token-${index}` }),
        ...(init.body ? { 'content-type': 'application/json' } : {}),
      },
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  };
  const dueAt = dueOffsetMs == null ? null : new Date(Date.now() + dueOffsetMs).toISOString();
  const created = await call(tokenOf('teacher'), `/teacher/classes/${group.id}/assignments`, {
    method: 'POST', body: { title: 'U09 截止闸门作业', description: '', dueAt },
  });
  const assignmentId = created.body.assignment.id;
  const question = await call(tokenOf('teacher'), `/teacher/assignments/${assignmentId}/questions`, {
    method: 'POST',
    body: { type: 'choice', stem: 'Cache 的替换策略属于哪一层？', options: ['硬件', '操作系统', '编译器'], answer: '硬件', score: 10, explanation: 'Cache 替换由硬件实现。' },
  });
  const questionId = question.body.question.id;
  await call(tokenOf('teacher'), `/teacher/assignments/${assignmentId}/publish`, { method: 'POST', body: {} });
  return {
    db, server, call, tokenOf, group, assignmentId, questionId, student,
    close: () => new Promise(resolve => server.close(resolve)),
  };
}

test('截止前可提交，提交后重复提交被拒，未提交时不泄标准答案', async () => {
  const ctx = await bootstrap({ dueOffsetMs: 3_600_000 });
  try {
    const before = await ctx.call(ctx.tokenOf('student'), `/student/assignments/${ctx.assignmentId}`);
    assert.equal(before.status, 200);
    const serialized = JSON.stringify(before.body);
    assert.equal(serialized.includes('Cache 替换由硬件实现'), false, '未提交不泄解析');
    assert.equal(/\"answer\"/.test(serialized), false, '未提交不泄标准答案字段');
    assert.ok(JSON.stringify(before.body).includes('due'), '截止时间要回给前端');

    const submit = await ctx.call(ctx.tokenOf('student'), `/student/assignments/${ctx.assignmentId}/submit`, {
      method: 'POST', body: { answers: [{ questionId: ctx.questionId, value: '硬件' }] },
    });
    assert.equal(submit.status, 200, `截止前应可提交：${JSON.stringify(submit.body)}`);
    const again = await ctx.call(ctx.tokenOf('student'), `/student/assignments/${ctx.assignmentId}/submit`, {
      method: 'POST', body: { answers: [{ questionId: ctx.questionId, value: '硬件' }] },
    });
    assert.equal(again.status, 400, '重复提交被拒');
    assert.match(JSON.stringify(again.body), /已提交/);
    // 提交后可以只读回看：答案与得分绑定在本人提交记录上（解析在错题本/教师端）
    const after = await ctx.call(ctx.tokenOf('student'), `/student/assignments/${ctx.assignmentId}`);
    assert.equal(after.status, 200);
    assert.equal(after.body.submission.status, 'graded');
    assert.equal(after.body.submission.total_score, 10);
    assert.deepEqual(after.body.submission.answers, [{ questionId: ctx.questionId, value: '硬件', score: 10, isCorrect: true }]);
    assert.equal(JSON.stringify(after.body.questions).includes('answer'), false, '题目列表依旧不含标准答案');
  } finally { await ctx.close(); ctx.db.close(); }
});

test('截止后提交返回 409 并带截止原因，草稿仍可保存', async () => {
  const ctx = await bootstrap({ dueOffsetMs: -60_000 });
  try {
    const draft = await ctx.call(ctx.tokenOf('student'), `/student/assignments/${ctx.assignmentId}/draft`, {
      method: 'POST', body: { answers: [{ questionId: ctx.questionId, value: '硬件' }] },
    });
    assert.equal(draft.status, 200, `逾期仍应能保存草稿：${JSON.stringify(draft.body)}`);

    const submit = await ctx.call(ctx.tokenOf('student'), `/student/assignments/${ctx.assignmentId}/submit`, {
      method: 'POST', body: { answers: [{ questionId: ctx.questionId, value: '硬件' }] },
    });
    assert.equal(submit.status, 409, '逾期提交必须拒绝');
    // 错误体统一形如 { error: { code, message } }
    assert.match(JSON.stringify(submit.body), /截止/);
    assert.match(JSON.stringify(submit.body), /ASSIGNMENT_CLOSED/);

    // 逾期状态是幂等的：再交一次仍然 409，不会因为第一次失败就放行
    const retry = await ctx.call(ctx.tokenOf('student'), `/student/assignments/${ctx.assignmentId}/submit`, {
      method: 'POST', body: { answers: [{ questionId: ctx.questionId, value: '硬件' }] },
    });
    assert.equal(retry.status, 409);
  } finally { await ctx.close(); ctx.db.close(); }
});

test('没有截止时间的作业不受影响；他班学生拿不到该作业', async () => {
  const ctx = await bootstrap({ dueOffsetMs: null });
  try {
    const submit = await ctx.call(ctx.tokenOf('student'), `/student/assignments/${ctx.assignmentId}/submit`, {
      method: 'POST', body: { answers: [{ questionId: ctx.questionId, value: '硬件' }] },
    });
    assert.equal(submit.status, 200, '无截止时间的作业正常提交');
    const foreign = await ctx.call(ctx.tokenOf('outsider'), `/student/assignments/${ctx.assignmentId}`);
    assert.equal(foreign.status, 404, '他班学生看不到该作业');
  } finally { await ctx.close(); ctx.db.close(); }
});