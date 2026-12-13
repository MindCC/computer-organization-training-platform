/**
 * 小芯 V2 第二阶段 HTTP 契约测试。
 *
 * 全部用真实链路：内存 SQLite + migrate/migratePhase2 + createApp + fetch。
 * 覆盖：迁移幂等 / 三作用域检索与越权 / 发布→预览→重发→撤回 / read 409 /
 * 偏好乐观锁与幂等撤销 / 本人 3 条证据 / 主动提示 claim 并发与冷却 /
 * 开关关闭时的降级。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createApp } from '../app.js';
import { openDatabase, migrate, createUser, createClass, addStudentToClass } from '../db.js';
import { hashPassword } from '../auth.js';
import { createKnowledgeRepository } from '../knowledgeRepository.js';
import { migratePhase2 } from './migratePhase2.js';
import { createXiaoxinRouter } from './routes.js';
import { createPreferenceStore } from './preferences.js';
import { NUDGE_RULE, shouldOffer } from './nudges.js';
import { buildCitations, modelCitations, syncPublications, verifyQuotes } from './retrieval.js';
import { CHALLENGES } from '../../src/platformLogic.js';

const ENABLED = {
  XX_RETRIEVAL: 'true',
  XX_PREFERENCES: 'true',
  XX_NUDGES: 'true',
  XX_LAB_LINK: 'true',
};
const PASSWORD = 'XxTest123!';
const chapterOf = (challengeId) => CHALLENGES.find((challenge) => challenge.id === challengeId)?.chapterId ?? 'ch3';

/** 与 app.js 内部的 requireRole 等价（app.js 未导出它，测试里注入同语义中间件）。 */
function localRequireRole(role) {
  const roles = Array.isArray(role) ? role : [role];
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: '请先登录' });
    if (!roles.includes(req.user.role)) return res.status(403).json({ error: '权限不足' });
    next();
  };
}

async function setup({ env = ENABLED } = {}) {
  const db = openDatabase(':memory:');
  migrate(db);
  migratePhase2(db);
  const passwordHash = await hashPassword(PASSWORD);
  const users = {};
  for (const [username, role] of [['alice', 'student'], ['bob', 'student'], ['teacher', 'teacher'], ['other', 'teacher']]) {
    users[username] = createUser(db, { username, role, displayName: username, passwordHash });
  }
  const classId = createClass(db, users.teacher.id, '小芯二阶段班').id;
  addStudentToClass(db, classId, users.alice.id);
  addStudentToClass(db, classId, users.bob.id);
  const otherClassId = createClass(db, users.other.id, '另一个班').id;
  addStudentToClass(db, otherClassId, users.bob.id);
  const kb = createKnowledgeRepository(db);
  const servers = [];
  const cookies = {};

  async function start(override) {
    const appEnv = override ?? env;
    const app = createApp({ db, serveStatic: false, logger: () => {}, xiaoxinOptions: { env: appEnv } });
    // Lead 在 app.js 里挂载同一 router；这里补挂一次以便本文件独立运行（重复挂载时前者先命中，行为一致）。
    app.use('/api', createXiaoxinRouter({ db, requireRole: localRequireRole, options: { env: appEnv } }));
    const server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    servers.push(server);
    return `http://127.0.0.1:${server.address().port}`;
  }

  const url = await start();

  async function request(path, { cookie, base = url, ...opts } = {}) {
    const res = await fetch(base + path, {
      ...opts,
      signal: AbortSignal.timeout(15000),
      headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...opts.headers },
    });
    const isJson = res.headers.get('content-type')?.includes('json');
    return {
      status: res.status,
      body: isJson ? await res.json() : await res.text(),
      cacheControl: res.headers.get('cache-control'),
      cookie: res.headers.get('set-cookie')?.split(';')[0],
    };
  }

  async function login(base = url, who = Object.keys(users)) {
    for (const username of who) {
      cookies[username] = (await request('/api/auth/login', {
        base, method: 'POST', body: JSON.stringify({ username, password: PASSWORD }),
      })).cookie;
    }
  }
  await login();

  return {
    db, users, classId, otherClassId, kb, url, request, cookies, start, login,
    close: async () => {
      await Promise.all(servers.map((server) => new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      })));
      db.close();
    },
  };
}

/** 教师发布一条知识库段落作为本班来源（真实路由）。 */
async function publishChunk(s, { challengeId = 'or-gate', content, title = '或门实验备忘' } = {}) {
  const doc = s.kb.createDocument({
    studentId: s.users.teacher.id,
    title,
    originalName: `${challengeId}.txt`,
    fileType: 'txt',
    fileSize: 256,
    analysis: {},
    analysisSource: 'local',
    chunks: [{ index: 0, content }],
  });
  const chunkId = s.kb.getDocument(s.users.teacher.id, doc.id).chunks[0].id;
  const response = await s.request(`/api/teacher/classes/${s.classId}/learning-coach/sources`, {
    cookie: s.cookies.teacher,
    method: 'POST',
    body: JSON.stringify({ challengeId, documentId: doc.id, chunkId, confirmed: true }),
  });
  assert.equal(response.status, 200, '教师发布应成功');
  syncPublications({ db: s.db, classId: s.classId, challengeId });
  const row = s.db.prepare('SELECT source_id FROM learning_coach_sources WHERE class_id=? AND challenge_id=?').get(s.classId, challengeId);
  return { documentId: doc.id, chunkId, sourceId: row.source_id, docTitle: title };
}

function search(s, body, who = 'alice') {
  return s.request('/api/student/xiaoxin/search', {
    cookie: s.cookies[who], method: 'POST', body: JSON.stringify(body),
  });
}

/* ── 1. 迁移 ─────────────────────────────────────────────────────── */

test('迁移可重复执行：四张表、首迁只登记在用发布快照、撤回条目不被复活', () => {
  const db = openDatabase(':memory:');
  migrate(db);
  const teacher = createUser(db, { username: 'm1', role: 'teacher', displayName: 'm1', passwordHash: 'hash' });
  const classId = createClass(db, teacher.id, '迁移班').id;
  db.prepare(
    `INSERT INTO learning_coach_sources(class_id,source_id,teacher_id,title,content,origin,concept_id,challenge_id)
     VALUES(?,?,?,?,?,?,?,?)`,
  ).run(classId, 'src-1', teacher.id, '进位路径', '进位从低位向高位传播，Cout 交给下一位。', '芯游记自编 · 迁移', 'concept-x', 'full-adder');

  const first = migratePhase2(db);
  assert.equal(first.publicationsSeeded, 1);
  const row = db.prepare('SELECT * FROM xx_publications').get();
  assert.equal(row.version, 1);
  assert.equal(row.state, 'active');
  assert.equal(row.challenge_id, 'full-adder');
  const expected = createHash('sha256')
    .update(JSON.stringify(['进位路径', '进位从低位向高位传播，Cout 交给下一位。', '芯游记自编 · 迁移', 'full-adder']), 'utf8')
    .digest('hex');
  assert.equal(row.digest, expected, 'digest = sha256(JSON.stringify([标题,正文,出处,实验ID]))');

  const second = migratePhase2(db);
  assert.equal(second.publicationsSeeded, 0, '重复执行不新增行');
  assert.equal(db.prepare('SELECT count(*) AS n FROM xx_publications').get().n, 1);

  db.prepare("UPDATE xx_publications SET state='withdrawn'").run();
  assert.equal(migratePhase2(db).publicationsSeeded, 0);
  assert.equal(db.prepare('SELECT state FROM xx_publications').get().state, 'withdrawn', '撤回条目不得被迁移复活');

  const empty = openDatabase(':memory:');
  migrate(empty);
  const counts = migratePhase2(empty).counts;
  for (const key of ['preferences', 'publications', 'nudges', 'runSteps']) assert.equal(counts[key], 0);

  // CHECK 与外键必须真实生效
  assert.throws(() => db.prepare(
    'INSERT INTO xx_preferences(owner_id,scope,pref_key,value,version,source,confirmed_at) VALUES(?,?,?,?,?,?,?)',
  ).run(teacher.id, 'course', 'bogus', 'x', 1, 'settings', '2026-01-01T00:00:00.000Z'), /constraint/i);
  assert.throws(() => db.prepare(
    'INSERT INTO xx_preferences(owner_id,scope,pref_key,value,version,source,confirmed_at,revoked_at) VALUES(?,?,?,?,?,?,?,?)',
  ).run(teacher.id, 'course', 'style', 'example_first', 1, 'settings', '2026-01-01T00:00:00.000Z', '2026-01-02T00:00:00.000Z'), /constraint/i);
  assert.throws(() => db.prepare(
    'INSERT INTO xx_publications(class_id,challenge_id,source_id,teacher_id,version,digest,state,changed_at) VALUES(?,?,?,?,?,?,?,?)',
  ).run(99999, 'full-adder', 's', teacher.id, 1, 'a'.repeat(64), 'active', '2026-01-01T00:00:00.000Z'), /constraint/i);

  empty.close();
  db.close();
});

/* ── 2. 检索与越权 ───────────────────────────────────────────────── */

test('三作用域检索：课程目录命中、班级发布可见、本人笔记隔离，越权一律 404', async () => {
  const s = await setup();
  try {
    const caps = await s.request('/api/student/xiaoxin/capabilities', { cookie: s.cookies.alice });
    assert.deepEqual(caps.body, { retrieval: true, preferences: true, nudges: true, labLink: true });
    assert.equal(caps.cacheControl, 'no-store');

    const published = await publishChunk(s, { content: '或门实验先写出真值表，再核对输入端与输出端的对应关系，最后记录未知信号。' });
    const challengeId = 'or-gate', chapterId = chapterOf(challengeId);

    // 课程作用域（内置公开材料 + 知识点目录）
    const course = await search(s, { query: '进位', chapterId: 'ch3', scopes: ['course'] });
    assert.equal(course.status, 200);
    assert.ok(course.body.hits.length >= 1 && course.body.hits.length <= 5);
    for (const hit of course.body.hits) {
      assert.equal(hit.kind, 'course');
      assert.match(hit.ref, /^c\//);
      assert.ok(Array.from(hit.excerpt).length <= 240);
      assert.match(hit.digest, /^[0-9a-f]{64}$/);
      assert.ok(hit.locator.length > 0);
    }
    assert.equal(new Set(course.body.hits.map((hit) => hit.digest)).size, course.body.hits.length, '跨来源按摘要去重');

    // 班级作用域
    const classSearch = await search(s, { query: '真值表', chapterId, challengeId, classId: s.classId, scopes: ['class'] });
    assert.equal(classSearch.status, 200);
    assert.equal(classSearch.body.hits.length, 1);
    const classHit = classSearch.body.hits[0];
    assert.equal(classHit.kind, 'class');
    assert.equal(classHit.ref, `b/${s.classId}/${challengeId}/${published.sourceId}`);
    assert.equal(classHit.version, 1);
    const read = await s.request('/api/student/xiaoxin/read', {
      cookie: s.cookies.alice, method: 'POST',
      body: JSON.stringify({ ref: classHit.ref, version: classHit.version, digest: classHit.digest }),
    });
    assert.equal(read.status, 200);
    assert.equal(read.body.title, published.docTitle);
    assert.match(read.body.excerpt, /真值表/);
    assert.ok(Array.from(read.body.excerpt).length <= 600);
    assert.equal(read.body.kind, 'class');

    // 跨班：不是该班成员 → 404（不区分「不存在」与「无权」）
    const crossClass = await search(s, { query: '真值表', chapterId, challengeId, classId: s.otherClassId, scopes: ['class'] });
    assert.equal(crossClass.status, 404);

    // 我的笔记作用域
    const aliceDoc = s.kb.createDocument({
      studentId: s.users.alice.id, title: '补码笔记', originalName: 'alice.txt', fileType: 'txt', fileSize: 64,
      analysis: {}, analysisSource: 'local', chunks: [{ index: 0, content: '全加器的进位链需要逐级传播，前一位的 Cout 接到后一位的 Cin。' }],
    });
    const bobDoc = s.kb.createDocument({
      studentId: s.users.bob.id, title: 'bob 的草稿', originalName: 'bob.txt', fileType: 'txt', fileSize: 64,
      analysis: {}, analysisSource: 'local', chunks: [{ index: 0, content: '这是 bob 的进位链草稿，别人不应该检索到。' }],
    });
    const aliceChunk = s.kb.getDocument(s.users.alice.id, aliceDoc.id).chunks[0];
    const bobChunk = s.kb.getDocument(s.users.bob.id, bobDoc.id).chunks[0];

    const mine = await search(s, { query: '进位链', chapterId: 'ch3', scopes: ['mine'] });
    assert.equal(mine.status, 200);
    assert.equal(mine.body.hits.length, 1, '他人段落不得出现在我的检索结果里');
    assert.equal(mine.body.hits[0].ref, `m/${aliceDoc.id}/${aliceChunk.id}`);
    assert.equal(mine.body.hits[0].locator, '第1段');

    const readOwn = await s.request('/api/student/xiaoxin/read', {
      cookie: s.cookies.alice, method: 'POST',
      body: JSON.stringify({ ref: mine.body.hits[0].ref, version: 1, digest: mine.body.hits[0].digest }),
    });
    assert.equal(readOwn.status, 200);
    assert.match(readOwn.body.excerpt, /进位链/);

    // 他人段落：直接构造 ref 也读不到
    const readForeign = await s.request('/api/student/xiaoxin/read', {
      cookie: s.cookies.alice, method: 'POST',
      body: JSON.stringify({ ref: `m/${bobDoc.id}/${bobChunk.id}`, version: 1, digest: 'f'.repeat(64) }),
    });
    assert.equal(readForeign.status, 404);
    // 跨班班级 ref（连班级成员关系都没有）
    const readCrossClass = await s.request('/api/student/xiaoxin/read', {
      cookie: s.cookies.alice, method: 'POST',
      body: JSON.stringify({ ref: classHit.ref.replace(`/${s.classId}/`, `/${s.otherClassId}/`), version: 1, digest: classHit.digest }),
    });
    assert.equal(readCrossClass.status, 404);

    // 试卷集合（collection='exam-paper'）不进入个人笔记检索
    const paper = s.kb.createDocument({
      studentId: s.users.alice.id, title: '某年真题卷', originalName: 'paper.txt', fileType: 'txt', fileSize: 64,
      analysis: {}, analysisSource: 'local', collection: 'exam-paper',
      chunks: [{ index: 0, content: '试卷专属词汇：先行进位旁路。' }],
    });
    const paperChunk = s.kb.getDocument(s.users.alice.id, paper.id).chunks[0];
    const paperSearch = await search(s, { query: '先行进位旁路', chapterId: 'ch3', scopes: ['mine'] });
    assert.equal(paperSearch.body.hits.length, 0);
    const paperRead = await s.request('/api/student/xiaoxin/read', {
      cookie: s.cookies.alice, method: 'POST',
      body: JSON.stringify({ ref: `m/${paper.id}/${paperChunk.id}`, version: 1, digest: 'e'.repeat(64) }),
    });
    assert.equal(paperRead.status, 404);

    // 参数校验
    assert.equal((await search(s, { query: '   ', chapterId: 'ch3' })).status, 400);
    assert.equal((await search(s, { query: '进'.repeat(161), chapterId: 'ch3' })).status, 400);
    assert.equal((await search(s, { query: '进位', chapterId: 'ch9' })).status, 400);
    assert.equal((await search(s, { query: '进位', chapterId: 'ch3', scopes: ['bogus'] })).status, 400);
    assert.equal((await search(s, { query: '进位', chapterId: 'ch3', scopes: ['class'] })).status, 400, '班级作用域缺少上下文');
    // 未登录 / 非学生
    assert.equal((await s.request('/api/student/xiaoxin/search', { method: 'POST', body: JSON.stringify({ query: '进位', chapterId: 'ch3' }) })).status, 401);
    assert.equal((await search(s, { query: '进位', chapterId: 'ch3' }, 'teacher')).status, 403);
  } finally {
    await s.close();
  }
});

/* ── 3. 发布版本、read 409、撤回 ─────────────────────────────────── */

test('发布→预览→重发版本递增→撤回→旧引用不可读，跨班撤回 404', async () => {
  const s = await setup();
  try {
    const challengeId = 'or-gate', chapterId = chapterOf(challengeId);
    const published = await publishChunk(s, { content: '或门实验先写出真值表，再核对输入端与输出端的对应关系。' });
    const ref = `b/${s.classId}/${challengeId}/${published.sourceId}`;

    const first = await search(s, { query: '真值表', chapterId, challengeId, classId: s.classId, scopes: ['class'] });
    assert.equal(first.body.hits[0].version, 1);
    const v1 = first.body.hits[0];

    // 同内容重复发布：不复制条目、不升版本
    const repost = await s.request(`/api/teacher/classes/${s.classId}/learning-coach/sources`, {
      cookie: s.cookies.teacher, method: 'POST',
      body: JSON.stringify({ challengeId, documentId: published.documentId, chunkId: published.chunkId, confirmed: true }),
    });
    assert.equal(repost.status, 200);
    const sameSync = syncPublications({ db: s.db, classId: s.classId, challengeId });
    assert.equal(sameSync.created, 0);
    assert.equal(sameSync.updated, 0);
    assert.equal(sameSync.unchanged, 1);
    assert.equal(s.db.prepare('SELECT version FROM xx_publications WHERE source_id=?').get(published.sourceId).version, 1);

    // 内容变化（教师改写后重发）→ 版本单调递增
    s.db.prepare('UPDATE learning_coach_sources SET content=? WHERE class_id=? AND challenge_id=? AND source_id=?')
      .run('或门实验先写出真值表，再核对输入端与输出端的对应关系，并说明未知信号的处理。', s.classId, challengeId, published.sourceId);
    const bumped = syncPublications({ db: s.db, classId: s.classId, challengeId });
    assert.equal(bumped.updated, 1);
    const afterBump = await search(s, { query: '真值表', chapterId, challengeId, classId: s.classId, scopes: ['class'] });
    assert.equal(afterBump.body.hits[0].version, 2);
    assert.notEqual(afterBump.body.hits[0].digest, v1.digest);
    const v2 = afterBump.body.hits[0];

    // 旧版本 / 旧摘要：仍有权但内容已变 → 409
    const staleVersion = await s.request('/api/student/xiaoxin/read', {
      cookie: s.cookies.alice, method: 'POST', body: JSON.stringify({ ref, version: 1, digest: v1.digest }),
    });
    assert.equal(staleVersion.status, 409);
    const staleDigest = await s.request('/api/student/xiaoxin/read', {
      cookie: s.cookies.alice, method: 'POST', body: JSON.stringify({ ref, version: 2, digest: v1.digest }),
    });
    assert.equal(staleDigest.status, 409);
    const fresh = await s.request('/api/student/xiaoxin/read', {
      cookie: s.cookies.alice, method: 'POST', body: JSON.stringify({ ref, version: v2.version, digest: v2.digest }),
    });
    assert.equal(fresh.status, 200);

    // 内容被改写但已登记的摘要没更新：同样 409（不允许拿旧摘要读新正文）
    s.db.prepare('UPDATE learning_coach_sources SET content=? WHERE class_id=? AND challenge_id=? AND source_id=?')
      .run('又改了一次内容但没有重发。', s.classId, challengeId, published.sourceId);
    const withoutSync = await s.request('/api/student/xiaoxin/read', {
      cookie: s.cookies.alice, method: 'POST', body: JSON.stringify({ ref, version: v2.version, digest: v2.digest }),
    });
    assert.equal(withoutSync.status, 409);
    syncPublications({ db: s.db, classId: s.classId, challengeId });

    // 跨班撤回 → 404（角色 + teacherOwnsClass 双重校验）
    const crossWithdraw = await s.request(`/api/teacher/classes/${s.otherClassId}/learning-coach/sources/withdraw`, {
      cookie: s.cookies.teacher, method: 'POST',
      body: JSON.stringify({ challengeId, sourceId: published.sourceId, version: 3 }),
    });
    assert.equal(crossWithdraw.status, 404);
    // 版本不符 → 409
    const wrongVersion = await s.request(`/api/teacher/classes/${s.classId}/learning-coach/sources/withdraw`, {
      cookie: s.cookies.teacher, method: 'POST',
      body: JSON.stringify({ challengeId, sourceId: published.sourceId, version: 1 }),
    });
    assert.equal(wrongVersion.status, 409);

    // 撤回
    const withdrawn = await s.request(`/api/teacher/classes/${s.classId}/learning-coach/sources/withdraw`, {
      cookie: s.cookies.teacher, method: 'POST',
      body: JSON.stringify({ challengeId, sourceId: published.sourceId, version: 3 }),
    });
    assert.equal(withdrawn.status, 200);
    assert.deepEqual(withdrawn.body, { state: 'withdrawn', version: 3 });
    // 学生侧：检索不到、旧引用不可读
    const afterWithdraw = await search(s, { query: '真值表', chapterId, challengeId, classId: s.classId, scopes: ['class'] });
    assert.equal(afterWithdraw.status, 200);
    assert.equal(afterWithdraw.body.hits.length, 0, '撤回后不得再出现在班级检索结果里');
    const readWithdrawn = await s.request('/api/student/xiaoxin/read', {
      cookie: s.cookies.alice, method: 'POST', body: JSON.stringify({ ref, version: 3, digest: 'a'.repeat(64) }),
    });
    assert.equal(readWithdrawn.status, 404);
    assert.equal(s.db.prepare('SELECT count(*) AS n FROM learning_coach_sources WHERE source_id=?').get(published.sourceId).n, 0);

    // 幂等：同一版本重复撤回仍 200
    const again = await s.request(`/api/teacher/classes/${s.classId}/learning-coach/sources/withdraw`, {
      cookie: s.cookies.teacher, method: 'POST',
      body: JSON.stringify({ challengeId, sourceId: published.sourceId, version: 3 }),
    });
    assert.equal(again.status, 200);
    assert.equal(again.body.state, 'withdrawn');

    // 撤回后重新发布：版本继续递增（3 → 4），不会回到旧版本
    const republished = await s.request(`/api/teacher/classes/${s.classId}/learning-coach/sources`, {
      cookie: s.cookies.teacher, method: 'POST',
      body: JSON.stringify({ challengeId, documentId: published.documentId, chunkId: published.chunkId, confirmed: true }),
    });
    assert.equal(republished.status, 200);
    // 发布路由自己同步快照；再同步一次必须是不产生变化的幂等操作
    const resync = syncPublications({ db: s.db, classId: s.classId, challengeId });
    assert.equal(resync.created, 0);
    assert.equal(resync.updated, 0, '发布路由已同步，重复同步不得再升版本');
    assert.equal(resync.unchanged, 1);
    const restored = await search(s, { query: '真值表', chapterId, challengeId, classId: s.classId, scopes: ['class'] });
    assert.equal(restored.body.hits.length, 1);
    assert.equal(restored.body.hits[0].version, 4);
  } finally {
    await s.close();
  }
});

/* ── 4. 偏好 ─────────────────────────────────────────────────────── */

test('偏好：0 写入→跨会话读取→改口 409→乐观更新→撤销幂等→实验覆盖课程', async () => {
  const s = await setup();
  try {
    const put = (key, body) => s.request(`/api/student/xiaoxin/preferences/${key}`, {
      cookie: s.cookies.alice, method: 'PUT', body: JSON.stringify(body),
    });
    const revoke = (key, body) => s.request(`/api/student/xiaoxin/preferences/${key}/revoke`, {
      cookie: s.cookies.alice, method: 'POST', body: JSON.stringify(body),
    });

    const empty = await s.request('/api/student/xiaoxin/preferences', { cookie: s.cookies.alice });
    assert.deepEqual(empty.body.items, []);
    assert.equal(empty.cacheControl, 'no-store');

    const created = await put('style', { scope: 'course', value: 'example_first', expectedVersion: 0, confirmed: true, source: 'settings' });
    assert.equal(created.status, 201);
    assert.equal(created.body.item.version, 1);
    assert.equal(created.body.item.value, 'example_first');
    assert.equal(created.body.item.revokedAt, null);

    // 同一 scope 再用 0 创建 → 409
    assert.equal((await put('style', { scope: 'course', value: 'question_first', expectedVersion: 0, confirmed: true })).status, 409);

    // 跨会话：重新登录后读到同一份偏好
    await s.login(s.url, ['alice']);
    const reopen = await s.request('/api/student/xiaoxin/preferences?scope=course', { cookie: s.cookies.alice });
    assert.equal(reopen.body.items.length, 1);
    assert.equal(reopen.body.items[0].value, 'example_first');

    // 改口：旧标签页拿着 version 1 再写一次 → 409
    const changed = await put('style', { scope: 'course', value: 'diagram_first', expectedVersion: 1, confirmed: true });
    assert.equal(changed.status, 200);
    assert.equal(changed.body.item.version, 2);
    const staleTab = await put('style', { scope: 'course', value: 'question_first', expectedVersion: 1, confirmed: true });
    assert.equal(staleTab.status, 409);

    // 撤销：清值 + 版本 +1，重复请求幂等
    const revoked = await revoke('style', { scope: 'course', expectedVersion: 2 });
    assert.equal(revoked.status, 200);
    assert.equal(revoked.body.item.value, null);
    assert.equal(revoked.body.item.version, 3);
    assert.ok(revoked.body.item.revokedAt);
    assert.equal((await revoke('style', { scope: 'course', expectedVersion: 2 })).status, 200, '同一请求重放幂等');
    assert.equal((await revoke('style', { scope: 'course', expectedVersion: 3 })).status, 200, '已撤销状态可重复确认');
    const revokedList = await s.request('/api/student/xiaoxin/preferences?scope=course', { cookie: s.cookies.alice });
    assert.equal(revokedList.body.items[0].value, null);
    assert.equal(revokedList.body.items[0].version, 3);

    // 撤销后可再次确认
    const reconfirmed = await put('style', { scope: 'course', value: 'question_first', expectedVersion: 3, confirmed: true, source: 'confirmed_in_chat' });
    assert.equal(reconfirmed.status, 200);
    assert.equal(reconfirmed.body.item.version, 4);
    assert.equal(reconfirmed.body.item.revokedAt, null);
    assert.equal(reconfirmed.body.item.source, 'confirmed_in_chat');

    // 实验覆盖课程默认；撤销实验项后回落课程值
    const courseNudge = await put('nudge', { scope: 'course', value: 'off', expectedVersion: 0, confirmed: true });
    assert.equal(courseNudge.status, 201);
    const experimentNudge = await put('nudge', { scope: 'or-gate', value: 'on', expectedVersion: 0, confirmed: true });
    assert.equal(experimentNudge.status, 201);
    const store = createPreferenceStore({ db: s.db });
    const effective = store.effective({ ownerId: s.users.alice.id, challengeId: 'or-gate' });
    assert.equal(effective.style, 'question_first');
    assert.equal(effective.nudge, 'on');
    assert.equal(effective.scopes.nudge, 'experiment');
    const fallback = store.effective({ ownerId: s.users.alice.id, challengeId: 'not-gate' });
    assert.equal(fallback.nudge, 'off', '其他实验回落课程默认');
    assert.equal(fallback.scopes.nudge, 'course');
    await revoke('nudge', { scope: 'or-gate', expectedVersion: experimentNudge.body.item.version });
    assert.equal(store.effective({ ownerId: s.users.alice.id, challengeId: 'or-gate' }).nudge, 'off');

    // 白名单与校验
    assert.equal((await put('nickname', { scope: 'course', value: 'x', expectedVersion: 0, confirmed: true })).status, 400);
    assert.equal((await put('style', { scope: 'course', value: 'free_text', expectedVersion: 4, confirmed: true })).status, 400);
    assert.equal((await put('hint', { scope: 'not-a-lab', value: 'brief', expectedVersion: 0, confirmed: true })).status, 400);
    assert.equal((await put('hint', { scope: 'course', value: 'brief', expectedVersion: 0, confirmed: false })).status, 400);
    assert.equal((await put('hint', { scope: 'course', value: 'brief', expectedVersion: '1', confirmed: true })).status, 400);
    assert.equal((await revoke('hint', { scope: 'course', expectedVersion: 0 })).status, 400);
    // ownerId 不接收请求值：body 里塞 owner 也不改变归属
    assert.equal((await put('hint', { ownerId: s.users.bob.id, owner_id: s.users.bob.id, scope: 'ch3', value: 'brief', expectedVersion: 0, confirmed: true })).status, 400, 'scope 只允许 course 或合法实验 ID');
    assert.equal(s.db.prepare('SELECT count(*) AS n FROM xx_preferences WHERE owner_id=?').get(s.users.bob.id).n, 0);
  } finally {
    await s.close();
  }
});

/* ── 5. 本人学习证据 ─────────────────────────────────────────────── */

test('学习证据只返回本人最近 3 条观察事实，不含答案与他人记录', async () => {
  const s = await setup();
  try {
    const insert = s.db.prepare(
      `INSERT INTO learning_coach_runs(owner_id,class_id,task_id,initial_passed,diagnosis_json,initial_json,plan_json,
        hint_level,repaired,retest_json,status,revision,challenge_id,updated_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    );
    const retest = (kind) => JSON.stringify({ attempt: 1, questions: [{ id: 'q1', expected: 'SECRET' }], coverage: { kind } });
    for (let index = 0; index < 5; index += 1) {
      insert.run(s.users.alice.id, null, null, 0, '{"focus":"carry"}', '{}', '{}', index, 0,
        index === 4 ? retest('adder_transfer') : null, index === 4 ? 'retest_passed' : 'diagnosed', 1, 'or-gate',
        `2026-03-0${index + 1}T10:00:00.000Z`);
    }
    insert.run(s.users.bob.id, null, null, 0, '{}', '{}', '{}', 3, 0, null, 'bob-only-status', 1, 'or-gate', '2026-03-09T10:00:00.000Z');

    const evidence = await s.request('/api/student/xiaoxin/evidence?challengeId=or-gate', { cookie: s.cookies.alice });
    assert.equal(evidence.status, 200);
    assert.equal(evidence.body.items.length, 3);
    assert.deepEqual(evidence.body.items.map((item) => item.at), [
      '2026-03-05T10:00:00.000Z', '2026-03-04T10:00:00.000Z', '2026-03-03T10:00:00.000Z',
    ]);
    assert.equal(evidence.body.items[0].status, 'retest_passed');
    assert.equal(evidence.body.items[0].coverage, 'adder_transfer');
    assert.equal(evidence.body.items[0].hintLevel, 4);
    for (const item of evidence.body.items) {
      assert.deepEqual(Object.keys(item).sort(), ['at', 'coverage', 'hintLevel', 'status']);
      assert.ok(!JSON.stringify(item).includes('SECRET'), '证据不得带出复测答案');
    }
    assert.ok(!evidence.body.items.some((item) => item.status === 'bob-only-status'));

    assert.equal((await s.request('/api/student/xiaoxin/evidence?challengeId=bogus', { cookie: s.cookies.alice })).status, 400);
    assert.equal((await s.request('/api/student/xiaoxin/evidence?challengeId=or-gate', { cookie: s.cookies.bob })).body.items.length, 1);
  } finally {
    await s.close();
  }
});

/* ── 6. 主动提示 ─────────────────────────────────────────────────── */

function addRun(s, { ownerId, revision = 1, challengeId = 'or-gate', retest = null, status = 'diagnosed', classId = null }) {
  const info = s.db.prepare(
    `INSERT INTO learning_coach_runs(owner_id,class_id,task_id,initial_passed,diagnosis_json,initial_json,plan_json,
      hint_level,repaired,retest_json,status,revision,challenge_id)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(ownerId, classId, null, 0, '{"focus":"carry"}', '{}', '{}', 0, 0, retest, status, revision, challengeId);
  return Number(info.lastInsertRowid);
}

function addSteps(s, runId, { signal = 'carry', drafts = ['draft-a', 'draft-b', 'draft-c'] } = {}) {
  const stmt = s.db.prepare(
    `INSERT INTO xx_run_steps(run_id,revision,kind,signal,draft_digest,skill,skill_version,created_at)
     VALUES(?,?,?,?,?,?,?,?)`,
  );
  drafts.forEach((draft, index) => {
    stmt.run(runId, index + 1, index % 2 ? 'verified' : 'diagnosed', signal, draft, 'clarify', 1,
      new Date(Date.now() - 60000 + index * 1000).toISOString());
  });
}

test('主动提示：规则、申领幂等与并发、冷却、偏好关闭、决策状态机', async () => {
  const s = await setup();
  try {
    // 纯函数规则先对齐 reference/next-phases.mjs
    const steps = [{ draft: 'a', signal: 'carry' }, { draft: 'b', signal: 'carry' }, { draft: 'c', signal: 'carry' }];
    assert.equal(shouldOffer({ steps, enabled: true, now: 1_000_000 }), true);
    assert.equal(shouldOffer({ steps, enabled: true, now: 1_000_000, seen: true }), false);
    assert.equal(shouldOffer({ steps, enabled: false, now: 1_000_000 }), false);
    assert.equal(shouldOffer({ steps, enabled: true, restricted: true, now: 1_000_000 }), false);
    assert.equal(shouldOffer({ steps, enabled: true, now: 1_000_000, last: 1_000_000 - 60_000 }), false, '10 分钟冷却');
    assert.equal(shouldOffer({ steps, enabled: true, now: 1_000_000, last: 1_000_000 - 600_001 }), true);
    assert.equal(shouldOffer({ steps: [{ draft: 'a', signal: 'carry' }, { draft: 'a', signal: 'carry' }, { draft: 'c', signal: 'carry' }], enabled: true, now: 1_000_000 }), false, '草稿摘要必须互不相同');
    assert.equal(shouldOffer({ steps: [{ draft: 'a', signal: 'carry' }, { draft: 'b', signal: 'sum' }, { draft: 'c', signal: 'carry' }], enabled: true, now: 1_000_000 }), false);
    assert.equal(shouldOffer({ steps: [{ draft: 'a', signal: 'pass' }, { draft: 'b', signal: 'pass' }, { draft: 'c', signal: 'pass' }], enabled: true, now: 1_000_000 }), false);

    // 偏好：or-gate 打开主动提示
    const pref = await s.request('/api/student/xiaoxin/preferences/nudge', {
      cookie: s.cookies.alice, method: 'PUT',
      body: JSON.stringify({ scope: 'or-gate', value: 'on', expectedVersion: 0, confirmed: true }),
    });
    assert.equal(pref.status, 201);

    const claim = (runId, revision = 1) => s.request('/api/student/xiaoxin/nudges/claim', {
      cookie: s.cookies.alice, method: 'POST', body: JSON.stringify({ runId, revision }),
    });
    const decide = (runId, decision, rule = NUDGE_RULE) => s.request('/api/student/xiaoxin/nudges/decision', {
      cookie: s.cookies.alice, method: 'POST', body: JSON.stringify({ runId, rule, decision }),
    });

    // hooks 在真实诊断事务里写 xx_run_steps：claim 读的就是这条链路的数据
    const diagnosed = await s.request('/api/student/learning-coach/diagnose', {
      cookie: s.cookies.alice, method: 'POST',
      body: JSON.stringify({ challengeId: 'or-gate', classId: s.classId, evidence: { circuitEdges: [] } }),
    });
    assert.equal(diagnosed.status, 201);
    const hookedSteps = s.db.prepare('SELECT revision,kind,signal,draft_digest FROM xx_run_steps WHERE run_id=?')
      .all(diagnosed.body.run.id);
    assert.equal(hookedSteps.length, 1);
    assert.equal(hookedSteps[0].kind, 'diagnosed');
    assert.match(hookedSteps[0].draft_digest, /^[0-9a-f]{64}$/, 'xx_run_steps 只存归一化草稿摘要');

    const run1 = addRun(s, { ownerId: s.users.alice.id });
    addSteps(s, run1);
    const first = await claim(run1);
    assert.equal(first.status, 201);
    assert.equal(first.body.offered, true);
    assert.equal(first.body.rule, NUDGE_RULE);
    assert.equal(first.body.scope, `run/${run1}`);
    assert.equal(first.cacheControl, 'no-store');

    // 同 scope 只有一次
    const second = await claim(run1);
    assert.equal(second.status, 200);
    assert.deepEqual(second.body, { offered: false, reason: 'seen' });

    // 冷却：新 run 也不行
    const run2 = addRun(s, { ownerId: s.users.alice.id });
    addSteps(s, run2);
    assert.deepEqual((await claim(run2)).body, { offered: false, reason: 'cooldown' });

    // 把上一次提示时间挪到 11 分钟前（等价于时间流逝）
    const backdate = () => s.db.prepare('UPDATE xx_nudges SET shown_at=? WHERE owner_id=?')
      .run(new Date(Date.now() - 11 * 60 * 1000).toISOString(), s.users.alice.id);
    backdate();
    assert.equal((await claim(run2)).status, 201);

    // 并发申领：唯一键只放行一个
    const run3 = addRun(s, { ownerId: s.users.alice.id });
    addSteps(s, run3);
    backdate();
    const parallel = await Promise.all([claim(run3), claim(run3)]);
    assert.deepEqual(parallel.map((item) => item.status).sort(), [200, 201]);
    assert.equal(parallel.filter((item) => item.body.offered === true).length, 1);

    // 步骤不满足：草稿重复 / 条数不足 / 信号不可识别
    const run4 = addRun(s, { ownerId: s.users.alice.id });
    addSteps(s, run4, { drafts: ['same', 'same', 'same'] });
    backdate();
    assert.deepEqual((await claim(run4)).body, { offered: false, reason: 'steps' });
    const run5 = addRun(s, { ownerId: s.users.alice.id });
    addSteps(s, run5, { drafts: ['x1', 'x2'] });
    assert.deepEqual((await claim(run5)).body, { offered: false, reason: 'steps' });
    const run6 = addRun(s, { ownerId: s.users.alice.id });
    addSteps(s, run6, { signal: 'pass' });
    assert.deepEqual((await claim(run6)).body, { offered: false, reason: 'steps' });

    // revision 不匹配 → stale；别人的 run → 404
    assert.deepEqual((await claim(run5, 2)).body, { offered: false, reason: 'stale' });
    assert.equal((await s.request('/api/student/xiaoxin/nudges/claim', {
      cookie: s.cookies.bob, method: 'POST', body: JSON.stringify({ runId: run5, revision: 1 }),
    })).status, 404);

    // 进行中的复测不弹提示
    const run7 = addRun(s, { ownerId: s.users.alice.id, retest: JSON.stringify({ attempt: 1, questions: [] }), status: 'retesting' });
    addSteps(s, run7);
    backdate();
    assert.deepEqual((await claim(run7)).body, { offered: false, reason: 'retest' });

    // 决策状态机：offered → accepted 幂等；改口 409；未知规则 400；无记录 404
    const accepted = await decide(run1, 'accepted');
    assert.equal(accepted.status, 200);
    assert.equal(accepted.body.decision, 'accepted');
    assert.equal(accepted.body.changed, true);
    assert.equal((await decide(run1, 'accepted')).body.changed, false);
    assert.equal((await decide(run1, 'dismissed')).status, 409);
    assert.equal((await decide(run1, 'maybe')).status, 400);
    assert.equal((await decide(run1, 'accepted', 'other-rule')).status, 400);
    assert.equal((await decide(run5, 'accepted')).status, 404);

    // 偏好关闭：不再触发
    const offPref = await s.request('/api/student/xiaoxin/preferences/nudge', {
      cookie: s.cookies.alice, method: 'PUT',
      body: JSON.stringify({ scope: 'or-gate', value: 'off', expectedVersion: pref.body.item.version, confirmed: true }),
    });
    assert.equal(offPref.status, 200);
    const run8 = addRun(s, { ownerId: s.users.alice.id });
    addSteps(s, run8);
    backdate();
    assert.deepEqual((await claim(run8)).body, { offered: false, reason: 'disabled' });

    // 重新打开偏好后，班级成员资格被移除 → 归属复查拦住提示
    const onPref = await s.request('/api/student/xiaoxin/preferences/nudge', {
      cookie: s.cookies.alice, method: 'PUT',
      body: JSON.stringify({ scope: 'or-gate', value: 'on', expectedVersion: offPref.body.item.version, confirmed: true }),
    });
    assert.equal(onPref.status, 200);
    s.db.prepare('DELETE FROM class_members WHERE class_id=? AND student_id=?').run(s.classId, s.users.alice.id);
    const run9 = addRun(s, { ownerId: s.users.alice.id, classId: s.classId });
    addSteps(s, run9);
    backdate();
    assert.deepEqual((await claim(run9)).body, { offered: false, reason: 'scope' });
  } finally {
    await s.close();
  }
});

/* ── 7. 答疑引用 ─────────────────────────────────────────────────── */

test('答疑引用：服务端回读原文、≤3 条去重、总长 ≤1800、grounding 四态、引句需可定位', async () => {
  const s = await setup();
  try {
    const challengeId = 'or-gate', chapterId = chapterOf(challengeId);
    const published = await publishChunk(s, { content: '或门实验先写出真值表，再核对输入端与输出端的对应关系。' });
    const aliceDoc = s.kb.createDocument({
      studentId: s.users.alice.id, title: '补码笔记', originalName: 'alice.txt', fileType: 'txt', fileSize: 64,
      analysis: {}, analysisSource: 'local', chunks: [{ index: 0, content: '全加器的进位链需要逐级传播，前一位的 Cout 接到后一位的 Cin。' }],
    });
    const aliceChunk = s.kb.getDocument(s.users.alice.id, aliceDoc.id).chunks[0];
    const ownerId = s.users.alice.id;
    const ref = (entry) => ({ ref: entry.ref, version: entry.version, digest: entry.digest });
    const courseHit = (await search(s, { query: '进位', chapterId: 'ch3', scopes: ['course'] })).body.hits[0];
    const classHit = (await search(s, { query: '真值表', chapterId, challengeId, classId: s.classId, scopes: ['class'] })).body.hits[0];
    const mineHit = (await search(s, { query: '进位链', chapterId: 'ch3', scopes: ['mine'] })).body.hits[0];

    assert.deepEqual(buildCitations({ db: s.db, ownerId, refs: [] }), { citations: [], grounding: 'none', dropped: [] });

    const three = buildCitations({ db: s.db, ownerId, refs: [ref(courseHit), ref(classHit), ref(mineHit)] });
    assert.equal(three.grounding, 'grounded');
    assert.deepEqual(three.citations.map((citation) => citation.alias), ['R1', 'R2', 'R3']);
    assert.equal(new Set(three.citations.map((citation) => citation.digest)).size, 3, '同一内容只引用一次');
    for (const citation of three.citations) assert.ok(Array.from(citation.excerpt).length <= 600);
    assert.ok(three.citations.reduce((total, citation) => total + citation.excerpt.length, 0) <= 1800);
    assert.equal(three.citations[1].kind, 'class');
    assert.equal(three.citations[2].kind, 'mine');

    // 重复 ref 去重（同一来源只引用一次）
    const duplicated = buildCitations({ db: s.db, ownerId, refs: [ref(courseHit), ref(classHit), ref(classHit)] });
    assert.equal(duplicated.citations.length, 2);
    assert.ok(duplicated.dropped.some((item) => item.reason === 'duplicate'));

    // 送进模型的材料只有别名与原文，不含 ref / 标题 / 路径
    const material = modelCitations(three.citations);
    assert.deepEqual(Object.keys(material[0]).sort(), ['alias', 'text']);
    assert.ok(!JSON.stringify(material).includes('b/'), '不得把可拼回的定位符交给模型');

    // 引句定位：真实引句 → grounded；伪造引句 → insufficient
    const realQuote = three.citations[0].excerpt.slice(0, 12);
    assert.equal(verifyQuotes(three.citations, [{ alias: 'R1', quote: realQuote }]).length, 1);
    assert.equal(verifyQuotes(three.citations, [{ alias: 'R1', quote: '完全不存在的句子' }]).length, 0);
    const grounded = buildCitations({ db: s.db, ownerId, refs: [ref(courseHit)], quotes: [{ alias: 'R1', quote: realQuote }] });
    assert.equal(grounded.grounding, 'grounded');
    assert.equal(grounded.citations[0].verifiedQuote, true);
    const forged = buildCitations({ db: s.db, ownerId, refs: [ref(courseHit)], quotes: [{ alias: 'R1', quote: '伪造的原文' }] });
    assert.equal(forged.grounding, 'insufficient');

    // 全部不可读 → unavailable；版本过期 → dropped/stale
    const bogus = buildCitations({ db: s.db, ownerId, refs: [{ ref: 'm/999/999', version: 1, digest: 'a'.repeat(64) }] });
    assert.deepEqual(bogus.citations, []);
    assert.equal(bogus.grounding, 'unavailable');
    assert.equal(bogus.dropped[0].reason, 'unavailable');
    const stale = buildCitations({ db: s.db, ownerId, refs: [{ ...ref(classHit), version: classHit.version + 5 }] });
    assert.equal(stale.grounding, 'unavailable');
    assert.equal(stale.dropped[0].reason, 'stale');
    const nothing = buildCitations({ db: s.db, ownerId, refs: [{ ref: 'c/not-a-source', version: 1, digest: 'a'.repeat(64) }] });
    assert.equal(nothing.grounding, 'unavailable');

    // 撤回后旧引用不再可读
    await s.request(`/api/teacher/classes/${s.classId}/learning-coach/sources/withdraw`, {
      cookie: s.cookies.teacher, method: 'POST',
      body: JSON.stringify({ challengeId, sourceId: published.sourceId, version: classHit.version }),
    });
    const afterWithdraw = buildCitations({ db: s.db, ownerId, refs: [ref(classHit), ref(mineHit)] });
    assert.equal(afterWithdraw.citations.length, 1);
    assert.equal(afterWithdraw.citations[0].kind, 'mine');
    assert.equal(afterWithdraw.grounding, 'grounded');
    assert.ok(afterWithdraw.dropped.some((item) => item.reason === 'unavailable'));
  } finally {
    await s.close();
  }
});

/* ── 8. 开关关闭降级 ─────────────────────────────────────────────── */
test('开关关闭：拒绝新检索/偏好写入/提示与证据，保留偏好查看与撤销，撤回仍生效', async () => {
  const s = await setup();
  try {
    // 先在开启状态下写入一条偏好与一条发布
    const created = await s.request('/api/student/xiaoxin/preferences/hint', {
      cookie: s.cookies.alice, method: 'PUT',
      body: JSON.stringify({ scope: 'course', value: 'standard', expectedVersion: 0, confirmed: true }),
    });
    assert.equal(created.status, 201);
    const published = await publishChunk(s, { content: '或门实验的真值表写法说明。' });

    const offUrl = await s.start({});
    await s.login(offUrl, ['alice', 'teacher']);
    const off = (path, who, body, method = 'POST') => s.request(path, {
      cookie: s.cookies[who], base: offUrl, method, body: body ? JSON.stringify(body) : undefined,
    });

    const caps = await off('/api/student/xiaoxin/capabilities', 'alice', null, 'GET');
    assert.deepEqual(caps.body, { retrieval: false, preferences: false, nudges: false, labLink: false });

    const denied = [
      await off('/api/student/xiaoxin/search', 'alice', { query: '真值表', chapterId: 'ch3' }),
      await off('/api/student/xiaoxin/read', 'alice', { ref: 'c/concept-full-adder', version: 1, digest: 'a'.repeat(64) }),
      await off('/api/student/xiaoxin/preferences/style', 'alice',
        { scope: 'course', value: 'example_first', expectedVersion: 0, confirmed: true }, 'PUT'),
      await off('/api/student/xiaoxin/evidence?challengeId=or-gate', 'alice', null, 'GET'),
      await off('/api/student/xiaoxin/nudges/claim', 'alice', { runId: 1, revision: 1 }),
      await off('/api/student/xiaoxin/nudges/decision', 'alice', { runId: 1, rule: NUDGE_RULE, decision: 'accepted' }),
    ];
    for (const response of denied) {
      assert.equal(response.status, 403, JSON.stringify(response.body));
      assert.equal(response.body.code, 'DISABLED');
    }

    // 关闭开关仍可查看与撤销已有偏好
    const view = await off('/api/student/xiaoxin/preferences?scope=course', 'alice', null, 'GET');
    assert.equal(view.status, 200);
    assert.equal(view.body.items.length, 1);
    assert.equal(view.body.items[0].value, 'standard');
    const revoke = await off('/api/student/xiaoxin/preferences/hint/revoke', 'alice',
      { scope: 'course', expectedVersion: view.body.items[0].version });
    assert.equal(revoke.status, 200);
    assert.equal(revoke.body.item.value, null);

    // 撤回不受开关影响（回退时仍能收回已发布内容）
    const withdrawn = await off(`/api/teacher/classes/${s.classId}/learning-coach/sources/withdraw`, 'teacher',
      { challengeId: 'or-gate', sourceId: published.sourceId, version: 1 });
    assert.equal(withdrawn.status, 200);
    assert.deepEqual(withdrawn.body, { state: 'withdrawn', version: 1 });
  } finally {
    await s.close();
  }
});
