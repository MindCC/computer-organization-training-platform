import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../app.js';
import { openDatabase, migrate, createUser, createClass, addStudentToClass } from '../db.js';
import { hashPassword } from '../auth.js';
import { searchSources } from './retrieval.js';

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