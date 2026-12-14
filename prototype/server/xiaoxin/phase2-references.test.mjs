import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../app.js';
import { openDatabase, migrate, createUser, createClass, addStudentToClass } from '../db.js';
import { hashPassword } from '../auth.js';
import { createClassroomSessionService } from '../classroomSessionService.js';
import { createClassroomSessionRepository } from '../classroomSessionRepository.js';
import { searchSources, syncPublications } from './retrieval.js';

const ANSWER = (quotes) => JSON.stringify({
  explanation: '全加器把 A、B、Cin 相加，和位取最低位，进位取高位。',
  steps: ['先算 A+B 得到半加和 P', '再用 P 与 Cin 求 S', '进位取 C1 或 C2'],
  check: '当 A=B=Cin=1 时 Cout 是多少？',
  ...(quotes ? { quotes } : {}),
});

async function setup({ requester } = {}) {
  const db = openDatabase(':memory:');
  migrate(db);
  const passwordHash = await hashPassword('RefTest123!');
  const users = {};
  for (const [username, role] of [['alice', 'student'], ['teacher', 'teacher']]) {
    users[username] = createUser(db, { username, role, displayName: username, passwordHash });
  }
  const classId = createClass(db, users.teacher.id, '引用链路班').id;
  addStudentToClass(db, classId, users.alice.id);
  const app = createApp({
    db, serveStatic: false, logger: () => {},
    studyAssistantOptions: {
      env: {
        ...process.env,
        XX_RETRIEVAL: 'true',
        STUDY_ASSISTANT_API_KEY: 'test-key',
        STUDY_ASSISTANT_BASE_URL: 'https://example.invalid/v1',
        STUDY_ASSISTANT_MODEL: 'test-model',
      },
      requester,
      scopeRequester: async () => '{"decision":"course"}',
    },
    xiaoxinOptions: { env: { XX_RETRIEVAL: 'true' } },
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  async function request(path, { cookie, ...opts } = {}) {
    const res = await fetch(base + path, { ...opts, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) } });
    const isJson = res.headers.get('content-type')?.includes('json');
    return { status: res.status, body: isJson ? await res.json() : await res.text() };
  }
  const cookies = {};
  for (const username of Object.keys(users)) {
    const login = await request('/api/auth/login', { method: 'POST', body: JSON.stringify({ username, password: 'RefTest123!' }) });
    cookies[username] = login.body?.token ? null : undefined;
    const res = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password: 'RefTest123!' }) });
    cookies[username] = res.headers.get('set-cookie')?.split(';')[0];
  }
  return { db, request, cookies, users, classId, close: async () => { await new Promise(r => { server.close(r); server.closeAllConnections(); }); db.close(); } };
}

test('答疑引用：服务端回读、逐字校验引句、历史不留正文、撤回后不可用', async () => {
  let quote = '';
  const s = await setup({
    requester: async () => ANSWER([{ alias: 'R1', quote: quote || '全加器处理 A、B 和输入进位 Cin 三个二进制位' }]),
  });
  try {
    const pub = await s.request(`/api/teacher/classes/${s.classId}/learning-coach/sources`, {
      cookie: s.cookies.teacher, method: 'POST',
      body: JSON.stringify({ challengeId: 'full-adder', sourceId: 'adder-meaning-v1', confirmed: true }),
    });
    assert.equal(pub.status, 200);

    const search = await s.request('/api/student/xiaoxin/search', {
      cookie: s.cookies.alice, method: 'POST',
      body: JSON.stringify({ query: '全加器的和位与进位', chapterId: 'ch3', challengeId: 'full-adder', classId: s.classId, scopes: ['course', 'class'] }),
    });
    assert.equal(search.status, 200);
    assert.ok(search.body.hits.length > 0);
    // 取一条「课程公开资料」命中：它的原文来自平台自编材料，与撤回无关，便于验证引句校验。
    const courseHits = searchSources({ db: s.db, ownerId: s.users.alice.id, query: '全加器的和位与进位', chapterId: 'ch3', challengeId: 'full-adder', scopes: ['course'] }).hits;
    assert.ok(courseHits.length > 0);
    const hit = courseHits[0];
    quote = '全加器处理 A、B 和输入进位 Cin 三个二进制位';

    const ask = await s.request('/api/student/study-assistant', {
      cookie: s.cookies.alice, method: 'POST',
      body: JSON.stringify({
        question: '全加器的进位是怎么产生的？', consent: 'deepseek-public-question',
        context: { chapterId: 'ch3' }, referenceConsent: 'selected-references',
        refs: [{ ref: hit.ref, version: hit.version, digest: hit.digest }],
      }),
    });
    assert.equal(ask.status, 200);
    assert.equal(ask.body.source, 'ai');
    assert.equal(ask.body.citations.length, 1);
    assert.equal(ask.body.citations[0].alias, 'R1');
    assert.equal(ask.body.grounding, 'grounded', '引句逐字可定位才算 grounded');
    assert.equal(ask.body.citations[0].verifiedQuote, true);
    // 模型侧只应看到别名与原文，不应看到 ref、个人标题或班级
    assert.ok(!JSON.stringify(ask.body.citations[0]).includes('/api'));

    // 历史里不能留正文，只留安全摘要与定位符
    const history = await s.request('/api/student/study-assistant/history', { cookie: s.cookies.alice });
    assert.equal(history.status, 200);
    const serialized = JSON.stringify(history.body);
    assert.ok(!serialized.includes('全加器处理 A、B 和输入进位 Cin'), '历史不得保存原文摘录');
    assert.ok(serialized.includes('本次引用资料作答，原回答仅在当次显示'));

    // 撤回后旧引用不可再提交：用班级发布快照验证（内置课程资料不受撤回影响）
    const classHits = searchSources({ db: s.db, ownerId: s.users.alice.id, query: '全加器的和位与进位', chapterId: 'ch3', challengeId: 'full-adder', classId: s.classId, scopes: ['class'] }).hits;
    assert.ok(classHits.length > 0, '教师发布后班级作用域应有命中');
    const classHit = classHits[0];
    const withdraw = await s.request(`/api/teacher/classes/${s.classId}/learning-coach/sources/withdraw`, {
      cookie: s.cookies.teacher, method: 'POST',
      body: JSON.stringify({ challengeId: 'full-adder', sourceId: 'adder-meaning-v1', version: classHit.version }),
    });
    assert.equal(withdraw.status, 200);
    const afterWithdraw = await s.request('/api/student/xiaoxin/read', {
      cookie: s.cookies.alice, method: 'POST',
      body: JSON.stringify({ ref: classHit.ref, version: classHit.version, digest: classHit.digest }),
    });
    assert.equal(afterWithdraw.status, 404, '撤回后原文不可再读');
    // 内置课程资料仍是课程作用域命中，不受撤回影响
    const stillCourse = searchSources({ db: s.db, ownerId: s.users.alice.id, query: '全加器的和位与进位', chapterId: 'ch3', challengeId: 'full-adder', classId: s.classId, scopes: ['class'] }).hits;
    assert.equal(stillCourse.length, 0, '已撤回的教师版本不可作为同名默认资料复活');
  } finally { await s.close(); }
});

test('伪造引句不构成 grounded，且无授权时不发送任何资料', async () => {
  const s = await setup({ requester: async () => ANSWER([{ alias: 'R1', quote: '这段原文根本不存在，由模型编造' }]) });
  try {
    await s.request(`/api/teacher/classes/${s.classId}/learning-coach/sources`, {
      cookie: s.cookies.teacher, method: 'POST',
      body: JSON.stringify({ challengeId: 'full-adder', sourceId: 'adder-meaning-v1', confirmed: true }),
    });
    const hits = searchSources({ db: s.db, ownerId: s.users.alice.id, query: '全加器 进位', chapterId: 'ch3', challengeId: 'full-adder', scopes: ['course'] }).hits;
    assert.ok(hits.length > 0);
    const forged = await s.request('/api/student/study-assistant', {
      cookie: s.cookies.alice, method: 'POST',
      body: JSON.stringify({
        question: '全加器的进位是怎么产生的？', consent: 'deepseek-public-question',
        context: { chapterId: 'ch3' }, referenceConsent: 'selected-references',
        refs: [{ ref: hits[0].ref, version: hits[0].version, digest: hits[0].digest }],
      }),
    });
    assert.equal(forged.status, 200);
    assert.notEqual(forged.body.grounding, 'grounded', '编造引句不得标为 grounded');

    // 未授权引用：refs 被忽略，不读取任何资料
    const unconsented = await s.request('/api/student/study-assistant', {
      cookie: s.cookies.alice, method: 'POST',
      body: JSON.stringify({
        question: '全加器的进位是怎么产生的？', consent: 'deepseek-public-question',
        context: { chapterId: 'ch3' }, refs: [{ ref: hits[0].ref, version: hits[0].version, digest: hits[0].digest }],
      }),
    });
    assert.equal(unconsented.status, 200);
    assert.deepEqual(unconsented.body.citations ?? [], []);
    assert.equal(unconsented.body.grounding, undefined);
  } finally { await s.close(); }
});

/* ── S06：资料撤回/权限变更等待期间的答复、历史与课堂记录 ────────── */

function makeGate() {
  let release;
  const waiting = new Promise((resolve) => { release = resolve; });
  let enteredResolve;
  const entered = new Promise((resolve) => { enteredResolve = resolve; });
  return {
    entered,
    release: () => release(),
    requester: async () => { enteredResolve(); await waiting; return null; },
  };
}

function classroomOf(s) {
  const service = createClassroomSessionService({ db: s.db, repository: createClassroomSessionRepository(s.db) });
  const session = service.createDraft({
    teacherId: s.users.teacher.id, classId: s.classId,
    config: { templateKey: 'task-chain', durationMinutes: 45, passScore: 80, taskChain: {
      title: '等待答疑', stages: [
        { id: 'first', type: 'ai', title: '第一问', chapterId: 'ch3' },
        { id: 'next', type: 'ai', title: '第二问', chapterId: 'ch3' },
      ],
    } },
  });
  service.start({ teacherId: s.users.teacher.id, sessionId: session.id });
  service.enterStudent({ studentId: s.users.alice.id, sessionId: session.id });
  return { session, service };
}

async function publishClassSource(s) {
  const pub = await s.request(`/api/teacher/classes/${s.classId}/learning-coach/sources`, {
    cookie: s.cookies.teacher, method: 'POST',
    body: JSON.stringify({ challengeId: 'full-adder', sourceId: 'adder-meaning-v1', confirmed: true }),
  });
  assert.equal(pub.status, 200);
  const classHit = searchSources({ db: s.db, ownerId: s.users.alice.id, query: '全加器的和位与进位', chapterId: 'ch3', challengeId: 'full-adder', classId: s.classId, scopes: ['class'] }).hits[0];
  assert.ok(classHit, '教师发布后班级作用域应有命中');
  const courseHit = searchSources({ db: s.db, ownerId: s.users.alice.id, query: '全加器的和位与进位', chapterId: 'ch3', challengeId: 'full-adder', scopes: ['course'] }).hits[0];
  assert.ok(courseHit, '课程作用域应有命中');
  return { classHit, courseHit };
}

const refOf = (hit) => ({ ref: hit.ref, version: hit.version, digest: hit.digest });

test('S06：等待中撤回班级资料，整次回答作废且不写历史、不联动课堂；重新选择后可成功问答', async () => {
  const marker = 'SYNTH-REVOKE-MARKER-7Q2';
  const gate = makeGate();
  let texts = [];
  const s = await setup({
    requester: async (config, messages) => { texts = messages; await gate.requester(); return JSON.stringify({
      explanation: `${marker} 全加器的进位由 A、B 与 Cin 相加产生。`, steps: ['先算 A+B', '再加 Cin'], check: 'Cout 何时为 1？',
    }); },
  });
  try {
    const { classHit, courseHit } = await publishClassSource(s);
    const { session } = classroomOf(s);
    const asked = s.request('/api/student/study-assistant', {
      cookie: s.cookies.alice, method: 'POST',
      body: JSON.stringify({
        question: '全加器的进位是怎么产生的？', consent: 'deepseek-public-question',
        context: { chapterId: 'ch3' }, referenceConsent: 'selected-references',
        refs: [refOf(classHit), refOf(courseHit)], classroom: { sessionId: session.id, stageId: 'first' },
      }),
    });
    await gate.entered;
    // 模型等待期间教师撤回班级资料
    const withdraw = await s.request(`/api/teacher/classes/${s.classId}/learning-coach/sources/withdraw`, {
      cookie: s.cookies.teacher, method: 'POST',
      body: JSON.stringify({ challengeId: 'full-adder', sourceId: 'adder-meaning-v1', version: classHit.version }),
    });
    assert.equal(withdraw.status, 200);
    gate.release();
    const response = await asked;
    assert.equal(response.status, 409);
    assert.equal(response.body.error.code, 'REFERENCES_CHANGED');
    assert.match(response.body.error.message, /课程资料已变更/);
    assert.ok(!JSON.stringify(response.body).includes(marker), '响应不得包含上一轮模型输出');
    assert.ok(!JSON.stringify(texts).includes(marker));
    // 历史与课堂记录均不留下这一轮
    const history = await s.request('/api/student/study-assistant/history', { cookie: s.cookies.alice });
    assert.equal(history.body.conversations.length, 0);
    assert.ok(!JSON.stringify(history.body).includes(marker));
    assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM classroom_stage_ai_answers').get().n, 0);
    assert.equal(s.db.prepare("SELECT current_stage_index AS i FROM student_session_states WHERE session_id=?").get(session.id).i, 0);

    // 重新选择仍有效的课程资料后可以正常问答，并恢复课堂联动
    const retry = await s.request('/api/student/study-assistant', {
      cookie: s.cookies.alice, method: 'POST',
      body: JSON.stringify({
        question: '全加器的进位是怎么产生的？', consent: 'deepseek-public-question',
        context: { chapterId: 'ch3' }, referenceConsent: 'selected-references',
        refs: [refOf(courseHit)], classroom: { sessionId: session.id, stageId: 'first' },
      }),
    });
    assert.equal(retry.status, 200);
    assert.ok(retry.body.citations.length >= 1, '重新选择有效资料后返回引用');
    assert.ok(retry.body.classroomAnswer?.conversationId, '有效请求恢复课堂联动');
    const historyAfter = await s.request('/api/student/study-assistant/history', { cookie: s.cookies.alice });
    assert.equal(historyAfter.body.conversations.length, 1);
    assert.ok(!JSON.stringify(historyAfter.body).includes(marker), '历史仍按既有规则脱敏');
    assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM classroom_stage_ai_answers').get().n, 1);
  } finally { await s.close(); }
});

test('S06：等待中退班，回答作废且不写历史与课堂', async () => {
  const marker = 'SYNTH-LEFT-CLASS-MARKER-3W8';
  const gate = makeGate();
  const s = await setup({ requester: async () => { await gate.requester(); return JSON.stringify({
    explanation: `${marker} 退班期间的合成回答。`, steps: ['步骤'], check: '自测',
  }); } });
  try {
    const { classHit } = await publishClassSource(s);
    const { session } = classroomOf(s);
    const asked = s.request('/api/student/study-assistant', {
      cookie: s.cookies.alice, method: 'POST',
      body: JSON.stringify({
        question: '全加器的进位是怎么产生的？', consent: 'deepseek-public-question',
        context: { chapterId: 'ch3' }, referenceConsent: 'selected-references',
        refs: [refOf(classHit)], classroom: { sessionId: session.id, stageId: 'first' },
      }),
    });
    await gate.entered;
    s.db.prepare('DELETE FROM class_members WHERE class_id=? AND student_id=?').run(s.classId, s.users.alice.id);
    gate.release();
    const response = await asked;
    assert.equal(response.status, 409);
    assert.equal(response.body.error.code, 'REFERENCES_CHANGED');
    assert.ok(!JSON.stringify(response.body).includes(marker));
    assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM ai_conversations').get().n, 0);
    assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM classroom_stage_ai_answers').get().n, 0);
  } finally { await s.close(); }
});

test('S06：等待中资料换版本，回答作废；多条已用资料仅一条失效也整次作废', async () => {
  const marker = 'SYNTH-VERSION-MARKER-5K1';
  const gate = makeGate();
  const s = await setup({ requester: async () => { await gate.requester(); return JSON.stringify({
    explanation: `${marker} 换版本期间的合成回答。`, steps: ['步骤'], check: '自测',
  }); } });
  try {
    const { classHit, courseHit } = await publishClassSource(s);
    const asked = s.request('/api/student/study-assistant', {
      cookie: s.cookies.alice, method: 'POST',
      body: JSON.stringify({
        question: '全加器的进位是怎么产生的？', consent: 'deepseek-public-question',
        context: { chapterId: 'ch3' }, referenceConsent: 'selected-references',
        refs: [refOf(classHit), refOf(courseHit)],
      }),
    });
    await gate.entered;
    // 模拟资料内容更新后的重新发布：版本 +1、摘要变化
    s.db.prepare("UPDATE learning_coach_sources SET content=? WHERE class_id=? AND challenge_id='full-adder' AND source_id='adder-meaning-v1'")
      .run('全加器进位的新版说明（已更新）。', s.classId);
    const synced = syncPublications({ db: s.db, classId: s.classId, challengeId: 'full-adder' });
    assert.equal(synced.updated, 1, '重新发布应推进版本');
    gate.release();
    const response = await asked;
    assert.equal(response.status, 409);
    assert.equal(response.body.error.code, 'REFERENCES_CHANGED');
    assert.ok(!JSON.stringify(response.body).includes(marker), '仅一条资料换版本也不得返回整段回答');
    assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM ai_conversations').get().n, 0);
    const history = await s.request('/api/student/study-assistant/history', { cookie: s.cookies.alice });
    assert.equal(history.body.conversations.length, 0);
  } finally { await s.close(); }
});

test('S06：调用前资料已失效直接提示重新选择，不调用模型', async () => {
  let called = 0;
  const s = await setup({ requester: async () => { called += 1; return ANSWER(); } });
  try {
    const { classHit } = await publishClassSource(s);
    const withdraw = await s.request(`/api/teacher/classes/${s.classId}/learning-coach/sources/withdraw`, {
      cookie: s.cookies.teacher, method: 'POST',
      body: JSON.stringify({ challengeId: 'full-adder', sourceId: 'adder-meaning-v1', version: classHit.version }),
    });
    assert.equal(withdraw.status, 200);
    const response = await s.request('/api/student/study-assistant', {
      cookie: s.cookies.alice, method: 'POST',
      body: JSON.stringify({
        question: '全加器的进位是怎么产生的？', consent: 'deepseek-public-question',
        context: { chapterId: 'ch3' }, referenceConsent: 'selected-references',
        refs: [refOf(classHit)],
      }),
    });
    assert.equal(response.status, 409);
    assert.equal(response.body.error.code, 'REFERENCES_CHANGED');
    assert.equal(called, 0, '资料全部失效时不调用模型');
    assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM ai_conversations').get().n, 0);
  } finally { await s.close(); }
});

test('S06 对照：有效引用与课堂答疑正常返回、历史脱敏、课堂联动成功', async () => {
  const marker = 'SYNTH-VALID-MARKER-9B4';
  const gate = makeGate();
  const s = await setup({
    requester: async () => { await gate.requester(); const quote = '全加器处理 A、B 和输入进位 Cin 三个二进制位'; return JSON.stringify({
      explanation: `${marker} 全加器把三个输入相加。`, steps: ['先算和位', '再算进位'], check: 'Cout 何时为 1？',
      quotes: [{ alias: 'R1', quote }],
    }); },
  });
  try {
    const { courseHit } = await publishClassSource(s);
    const { session } = classroomOf(s);
    const asked = s.request('/api/student/study-assistant', {
      cookie: s.cookies.alice, method: 'POST',
      body: JSON.stringify({
        question: '全加器的进位是怎么产生的？', consent: 'deepseek-public-question',
        context: { chapterId: 'ch3' }, referenceConsent: 'selected-references',
        refs: [refOf(courseHit)], classroom: { sessionId: session.id, stageId: 'first' },
      }),
    });
    await gate.entered;
    gate.release();
    const response = await asked;
    assert.equal(response.status, 200);
    assert.ok(response.body.explanation.includes(marker));
    assert.equal(response.body.grounding, 'grounded');
    assert.equal(response.body.citations[0].verifiedQuote, true);
    assert.ok(response.body.classroomAnswer?.conversationId, '有效请求应联动课堂');
    assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM classroom_stage_ai_answers').get().n, 1);
    const history = await s.request('/api/student/study-assistant/history', { cookie: s.cookies.alice });
    assert.equal(history.body.conversations.length, 1);
    assert.ok(!JSON.stringify(history.body).includes(marker), '历史只保留安全摘要，不写模型输出');
    assert.ok(JSON.stringify(history.body).includes('本次引用资料作答，原回答仅在当次显示'));
  } finally { await s.close(); }
});

test('S06 对照：等待中课堂切换（阶段过期）时回答不写历史与课堂记录', async () => {
  const marker = 'SYNTH-STAGE-MARKER-2D9';
  const gate = makeGate();
  const s = await setup({ requester: async () => { await gate.requester(); return JSON.stringify({
    explanation: `${marker} 阶段切换期间的合成回答。`, steps: ['步骤'], check: '自测',
  }); } });
  try {
    const { session } = classroomOf(s);
    const asked = s.request('/api/student/study-assistant', {
      cookie: s.cookies.alice, method: 'POST',
      body: JSON.stringify({
        question: '半加器与全加器有什么区别？', consent: 'deepseek-public-question',
        context: { chapterId: 'ch3' }, classroom: { sessionId: session.id, stageId: 'first' },
      }),
    });
    await gate.entered;
    // 模型等待期间课堂推进到下一环节，原课堂答疑阶段过期
    s.db.prepare('UPDATE student_session_states SET current_stage_index=1 WHERE session_id=?').run(session.id);
    gate.release();
    const response = await asked;
    assert.equal(response.status, 409);
    assert.ok(!JSON.stringify(response.body).includes(marker), '阶段过期的响应不得带模型输出');
    assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM ai_conversations').get().n, 0);
    assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM classroom_stage_ai_answers').get().n, 0);
    const history = await s.request('/api/student/study-assistant/history', { cookie: s.cookies.alice });
    assert.equal(history.body.conversations.length, 0);
  } finally { await s.close(); }
});

test('S06 对照：无引用的普通公开问答保持原有保存行为', async () => {
  const marker = 'SYNTH-PUBLIC-MARKER-6C3';
  const s = await setup({ requester: async () => JSON.stringify({
    explanation: `${marker} 公开课程问答。`, steps: ['步骤一', '步骤二'], check: '自测问题',
  }) });
  try {
    const response = await s.request('/api/student/study-assistant', {
      cookie: s.cookies.alice, method: 'POST',
      body: JSON.stringify({ question: '半加器与全加器有什么区别？', consent: 'deepseek-public-question', context: { chapterId: 'ch3' } }),
    });
    assert.equal(response.status, 200);
    assert.equal(response.body.source, 'ai');
    assert.ok(response.body.conversationId);
    const history = await s.request('/api/student/study-assistant/history', { cookie: s.cookies.alice });
    assert.equal(history.body.conversations.length, 1);
    assert.ok(JSON.stringify(history.body).includes(marker), '普通公开问答沿用原有保存口径');
  } finally { await s.close(); }
});