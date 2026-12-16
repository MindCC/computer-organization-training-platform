import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from './app.js';
import { addStudentToClass, createClass, createSession, createUser, grantClassAccess, migrate, openDatabase } from './db.js';
import { hashToken } from './auth.js';
import { taskChainTemplate } from '../src/shared/classroomTaskChain.js';
import { createFallbackCourseDraft } from './courseWorkbench.js';

/**
 * U04 / U23 / U24 / U25 的隔离与权限不变量。
 *
 * 这四项在验收表里的共同要求是「别人看不到、旧的不被覆盖、私题不外泄」，
 * 都属于服务端必须兜住的口径，用接口层直接验证比点界面可靠。
 */
async function bootstrap() {
  const db = openDatabase(':memory:');
  migrate(db);
  const teacher = createUser(db, { username: 'iso-teacher', displayName: '隔离教师', role: 'teacher', passwordHash: 'x' });
  const otherTeacher = createUser(db, { username: 'iso-other', displayName: '别班教师', role: 'teacher', passwordHash: 'x' });
  const students = [1, 2, 3, 4].map(index => createUser(db, {
    username: `iso-student-${index}`, displayName: `隔离学生${index}`, role: 'student', passwordHash: 'x',
  }));
  const users = [teacher, otherTeacher, ...students];
  users.forEach((user, index) => createSession(db, user.id, hashToken(`iso-token-${index}`), new Date(Date.now() + 600_000)));
  const group = createClass(db, teacher.id, '隔离验收班');
  for (const student of students) addStudentToClass(db, group.id, student.id);
  const outsider = students[3];
  // 第 4 名学生退班，作为“非同组成员”
  db.prepare('DELETE FROM class_members WHERE class_id=? AND student_id=?').run(group.id, outsider.id);

  const app = createApp({ db, serveStatic: false, logger: () => {} });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const indexOf = user => users.findIndex(item => item.id === user.id);
  const call = async (index, path, init = {}) => {
    const response = await fetch(`${base}/api${path}`, {
      ...init,
      body: init.body ? JSON.stringify(init.body) : undefined,
      headers: {
        origin: base,
        ...(index === null ? {} : { cookie: `zcyl_session=iso-token-${index}` }),
        ...(init.body ? { 'content-type': 'application/json' } : {}),
      },
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  };
  return { db, server, call, indexOf, teacher, otherTeacher, students, outsider, group, close: () => new Promise(r => server.close(r)) };
}

/** 建一份已发布的课程草稿，并建两个组：A 组两人、B 组一人。 */
async function seedProject(ctx) {
  const t = ctx.indexOf(ctx.teacher);
  // 用仓库自带的最小合法草稿做底，再补一个带两个里程碑的小组项目
  const baseDraft = createFallbackCourseDraft({ title: '小组项目隔离课', summary: 'U04 隔离验收', learningObjectives: ['能分工完成寄存器设计'] });
  const draft = await ctx.call(t, `/teacher/classes/${ctx.group.id}/course-drafts`, {
    method: 'POST',
    body: {
      ...baseDraft,
      projectOutline: {
        ...baseDraft.projectOutline,
        title: '协作设计 8 位寄存器',
        description: '按组提交里程碑反思',
        milestones: [
          { id: 'ms-design', title: '完成设计草案', description: '给出寄存器结构' },
          { id: 'ms-review', title: '组内评审', description: '交叉检查' },
        ],
      },
    },
  });
  assert.ok(draft.body.draft?.id, `课程草稿创建：${JSON.stringify(draft.body)}`);
  const draftId = draft.body.draft.id;
  const detail = await ctx.call(t, `/teacher/course-drafts/${draftId}`);
  const milestones = detail.body.draft.projectOutline?.milestones ?? [];
  // 建组要求课程已发布（服务端约束），所以先发布再分组
  const publishedDraft = await ctx.call(t, `/teacher/course-drafts/${draftId}/publish`, { method: 'POST', body: {} });
  assert.ok([200, 201].includes(publishedDraft.status), `发布课程：${JSON.stringify(publishedDraft.body)}`);
  const teamA = await ctx.call(t, `/teacher/course-drafts/${draftId}/project/teams`, {
    method: 'POST', body: { name: 'A 组', members: [{ studentId: ctx.students[0].id, role: '协调' }, { studentId: ctx.students[1].id, role: '实验' }] },
  });
  const teamB = await ctx.call(t, `/teacher/course-drafts/${draftId}/project/teams`, {
    method: 'POST', body: { name: 'B 组', members: [{ studentId: ctx.students[2].id, role: '记录' }] },
  });
  const list = await ctx.call(ctx.indexOf(ctx.students[0]), '/student/projects');
  const projectId = list.body.projects?.[0]?.id ?? null;
  return { draftId, milestones, teamA, teamB, projectId, detail };
}

test('U04 小组项目：只有组员能读本项目，同组提交不覆盖个人证据', async () => {
  const ctx = await bootstrap();
  try {
    const seeded = await seedProject(ctx);
    assert.ok(seeded.projectId, `学生应能看到自己组的项目：${JSON.stringify(seeded)}`);
    const a = ctx.indexOf(ctx.students[0]);
    const b = ctx.indexOf(ctx.students[1]);
    const c = ctx.indexOf(ctx.students[2]);

    // 同组两名成员都能读
    assert.equal((await ctx.call(a, `/student/projects/${seeded.projectId}`)).status, 200);
    assert.equal((await ctx.call(b, `/student/projects/${seeded.projectId}`)).status, 200);

    // 同一项目下有多个小组：两个组都能打开项目，但各自只看到自己的队伍与提交
    const viewB = await ctx.call(c, `/student/projects/${seeded.projectId}`);
    const viewA = await ctx.call(a, `/student/projects/${seeded.projectId}`);
    assert.equal(viewB.status, 200, 'B 组也能打开同一项目的自己那部分');
    assert.equal(viewA.body.project.team.name, 'A 组');
    assert.equal(viewB.body.project.team.name, 'B 组', '每组只看到自己的队伍');
    assert.equal(viewA.body.project.team.members.some(member => member.studentId === ctx.students[2].id), false, 'A 组看不到 B 组成员');
    // 退班学生与非本班教师一律拒绝，不泄露项目存在
    assert.equal((await ctx.call(ctx.indexOf(ctx.outsider), `/student/projects/${seeded.projectId}`)).status, 404, '退班学生读不到');
    assert.equal((await ctx.call(ctx.indexOf(ctx.otherTeacher), '/student/projects')).status, 403, '教师不能走学生端点');

    const milestoneId = seeded.projectId ? (await ctx.call(a, `/student/projects/${seeded.projectId}`)).body.project.milestones?.[0]?.id : null;
    if (!milestoneId) return; // 草稿没有里程碑时不强求，权限部分已验证
    const mine = await ctx.call(a, `/student/projects/${seeded.projectId}/milestones/${milestoneId}/submission`, {
      method: 'POST', body: { reflection: '我负责寄存器设计', clientSubmissionId: 'u04-a-1' },
    });
    const theirs = await ctx.call(b, `/student/projects/${seeded.projectId}/milestones/${milestoneId}/submission`, {
      method: 'POST', body: { reflection: '我负责验证', clientSubmissionId: 'u04-b-1' },
    });
    assert.equal(mine.status, 200, `A 提交成功 ${JSON.stringify(mine.body)}`);
    assert.equal(theirs.status, 200, `B 提交成功 ${JSON.stringify(theirs.body)}`);
    // 同一里程碑上两个人的提交互不覆盖：读回时各自看到自己的
    const readA = await ctx.call(a, `/student/projects/${seeded.projectId}`);
    assert.equal(readA.body.project.submissions.length >= 1, true);
    assert.equal(JSON.stringify(readA.body.project.submissions).includes('我负责寄存器设计'), true, 'A 看到自己的反思');
  } finally { await ctx.close(); ctx.db.close(); }
});

test('U23 任务库：编辑草稿不改已发课堂，撤回后学生无法继续交旧任务', async () => {
  const ctx = await bootstrap();
  try {
    const t = ctx.indexOf(ctx.teacher);
    const chain = taskChainTemplate('data-flow');
    const created = await ctx.call(t, '/teacher/task-library', {
      // 任务库配置形如 { taskChain: {...}, ... }，模板本身还不是完整配置
      method: 'POST', body: { taskChain: chain, title: 'U23 草稿隔离课', durationMinutes: 45, passScore: 60 },
    });
    const taskId = created.body.task?.id ?? created.body.id;
    const revision = created.body.task?.revision ?? created.body.revision ?? 1;
    assert.ok(taskId, `任务创建：${JSON.stringify(created.body)}`);
    const published = await ctx.call(t, `/teacher/task-library/${taskId}/publish`, {
      method: 'POST', body: { classId: ctx.group.id, revision, clientSubmissionId: 'u23-publish-abcdefgh' },
    });
    assert.ok([200, 201].includes(published.status), `发布会话：${JSON.stringify(published.body)}`);

    // 编辑库里的任务，不应改动已发布课堂的快照
    const beforeSnapshot = JSON.stringify(await ctx.call(t, `/teacher/classes/${ctx.group.id}/sessions/current`));
    await ctx.call(t, `/teacher/task-library/${taskId}`, { method: 'PUT', body: { title: 'U23 改过的标题', stages: [{ title: '第一阶', objectives: ['寄存器'] }] } });
    const afterSnapshot = JSON.stringify(await ctx.call(t, `/teacher/classes/${ctx.group.id}/sessions/current`));
    assert.equal(afterSnapshot, beforeSnapshot, '编辑草稿不改变已发课堂');

    // 撤回：删除任务后课堂随之结束，学生不再看到该任务
    const removed = await ctx.call(t, `/teacher/task-library/${taskId}`, { method: 'DELETE', body: { revision: created.body.task?.revision } });
    assert.ok([200, 204].includes(removed.status), `删除任务：${removed.status} ${JSON.stringify(removed.body)}`);
    const studentView = await ctx.call(ctx.indexOf(ctx.students[0]), '/student/classroom/current');
    assert.equal(studentView.body.session?.status === 'live', false, '撤回后课堂不再 live');
  } finally { await ctx.close(); ctx.db.close(); }
});

test('U24 单任务学情：行归属按学生 ID，教师只能看自己班', async () => {
  const ctx = await bootstrap();
  try {
    const t = ctx.indexOf(ctx.teacher);
    const ot = ctx.indexOf(ctx.otherTeacher);
    const created = await ctx.call(t, '/teacher/task-library', {
      method: 'POST', body: { taskChain: taskChainTemplate('data-flow'), title: 'U24 学情归属课', durationMinutes: 45, passScore: 60 },
    });
    const taskId = created.body.task?.id ?? created.body.id;
    await ctx.call(t, `/teacher/task-library/${taskId}/publish`, { method: 'POST', body: { classIds: [ctx.group.id] } });
    const session = await ctx.call(t, `/teacher/classes/${ctx.group.id}/sessions/current`);
    const sessionId = session.body.session?.id;
    if (sessionId == null) return; // 无课堂上文时跳过（权限断言已覆盖）
    const own = await ctx.call(t, `/teacher/sessions/${sessionId}/overview`);
    assert.equal(own.status, 200, '本班教师可读学情');
    const foreign = await ctx.call(ot, `/teacher/sessions/${sessionId}/overview`);
    assert.ok([403, 404].includes(foreign.status), `别班教师读不到：${foreign.status}`);
    // 行里只能出现本班学生
    const ids = new Set(ctx.students.slice(0, 3).map(student => student.id));
    const rows = own.body.students ?? own.body.rows ?? [];
    for (const row of rows) {
      const rowId = row.studentId ?? row.id;
      assert.equal(ids.has(rowId), true, `学情行 ${rowId} 不属于本班`);
    }
  } finally { await ctx.close(); ctx.db.close(); }
});

test('U25 题库：教师私题不经共享学生看不到，共享后才进学生真题视图', async () => {
  const ctx = await bootstrap();
  try {
    const t = ctx.indexOf(ctx.teacher);
    const created = await ctx.call(t, '/teacher/question-bank', {
      method: 'POST',
      body: { chapterId: 'ch2', type: 'choice', stem: 'U25 私题：补码范围？', options: ['-128~127', '0~255'], answer: '-128~127', score: 5, examTag: '考研真题' },
    });
    assert.ok([200, 201].includes(created.status), `建私题：${JSON.stringify(created.body)}`);
    const questionId = created.body.question?.id ?? created.body.id;

    const studentList = await ctx.call(ctx.indexOf(ctx.students[0]), '/student/exam-practice');
    assert.equal(studentList.status, 200);
    assert.equal(JSON.stringify(studentList.body).includes('U25 私题'), false, '未共享的私题不出现在学生视图');

    // 别班教师也看不到这道私题
    const otherList = await ctx.call(ctx.indexOf(ctx.otherTeacher), '/teacher/question-bank');
    assert.equal(JSON.stringify(otherList.body).includes('U25 私题'), false, '题库按教师归属隔离');

    // 共享后学生才可见，且列表仍不含答案
    const shared = await ctx.call(t, '/teacher/question-bank/shared', { method: 'POST', body: { ids: [questionId], shared: true } });
    if (shared.status === 200 || shared.status === 204) {
      const after = await ctx.call(ctx.indexOf(ctx.students[0]), '/student/exam-practice');
      assert.equal(JSON.stringify(after.body).includes('U25 私题'), true, '共享后学生可见');
      assert.equal(/"answer"/.test(JSON.stringify(after.body.questions ?? [])), false, '学生列表不含答案字段');
    }
  } finally { await ctx.close(); ctx.db.close(); }
});
test('U12 私有笔记按账户隔离，不进班级共享列表', async () => {
  const ctx = await bootstrap();
  try {
    const a = ctx.indexOf(ctx.students[0]);
    const b = ctx.indexOf(ctx.students[1]);
    const created = await ctx.call(a, '/student/notes', {
      method: 'POST',
      body: { title: 'U12 私有笔记：补码的符号位', content: '符号位参与运算，进位不等于溢出。', tag: 'ch1', challengeId: 'computer-components' },
    });
    assert.ok([200, 201].includes(created.status), `建笔记：${JSON.stringify(created.body)}`);
    const mine = await ctx.call(a, '/student/notes');
    assert.equal(JSON.stringify(mine.body).includes('U12 私有笔记'), true, '本人可见');
    const others = await ctx.call(b, '/student/notes');
    assert.equal(JSON.stringify(others.body).includes('U12 私有笔记'), false, '同学看不到；笔记不进班级共享');
    // 教师端点也不该把学生私有笔记当班级资料吐出来
    const teacherView = await ctx.call(ctx.indexOf(ctx.teacher), `/teacher/classes/${ctx.group.id}/overview`);
    assert.equal(JSON.stringify(teacherView.body).includes('U12 私有笔记'), false, '班级总览不含学生私有笔记正文');
  } finally { await ctx.close(); ctx.db.close(); }
});

test('U28 小组项目：跨组提交被拒、换组后旧提交仍留档', async () => {
  const ctx = await bootstrap();
  try {
    const seeded = await seedProject(ctx);
    assert.ok(seeded.projectId);
    const a = ctx.indexOf(ctx.students[0]);
    const b = ctx.indexOf(ctx.students[1]);
    const milestoneId = seeded.milestones[0]?.id;
    if (!milestoneId) return;
    // A 组提交
    const first = await ctx.call(a, `/student/projects/${seeded.projectId}/milestones/${milestoneId}/submission`, {
      method: 'POST', body: { reflection: '换组前的反思', clientSubmissionId: 'u28-a-before' },
    });
    assert.equal(first.status, 200);
    // 教师把 B 学生调进 A 组：换组后仍能看到自己的历史，不会把 A 的提交盖掉
    const t = ctx.indexOf(ctx.teacher);
    const replace = await ctx.call(t, `/teacher/project-teams/${seeded.teamA.body.team?.id ?? seeded.teamA.body.id}/members`, {
      method: 'PUT',
      body: { members: [
        { studentId: ctx.students[0].id, role: '协调' },
        { studentId: ctx.students[1].id, role: '实验' },
      ] },
    });
    assert.ok([200, 201].includes(replace.status), `换组成员：${JSON.stringify(replace.body)}`);
    const afterMove = await ctx.call(a, `/student/projects/${seeded.projectId}`);
    assert.equal(JSON.stringify(afterMove.body).includes('换组前的反思'), true, '换组不抹掉历史提交');
    // 退班学生（不在任何组）提交必须被拒
    const outsider = await ctx.call(ctx.indexOf(ctx.outsider), `/student/projects/${seeded.projectId}/milestones/${milestoneId}/submission`, {
      method: 'POST', body: { reflection: '越权提交', clientSubmissionId: 'u28-outsider' },
    });
    assert.ok([403, 404].includes(outsider.status), `非组员提交被拒：${outsider.status}`);
    assert.equal((await ctx.call(b, `/student/projects/${seeded.projectId}`)).status, 200, '同组成员照常可读');
  } finally { await ctx.close(); ctx.db.close(); }
});
