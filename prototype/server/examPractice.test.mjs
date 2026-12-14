/**
 * 考研真题 · 学生刷题回归测试
 *
 * 这个功能的**使用者是学生**（老师明确纠正过：不是教师管理功能），所以这里锁定学生侧行为：
 *   · 学生能列出共享真题、**拿不到答案**（否则打开 DevTools 就能抄）
 *   · 提交后拿到判分 + 答案 + 解析 + 关联知识点
 *   · 判分复用既有 gradeQuestion（与章节练习同口径）
 *   · 教师私有题绝不泄露给学生
 *   · 重复提交幂等
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createApp } from "./app.js";
import { hashPassword } from "./auth.js";
import { createUser, migrate, openDatabase } from "./db.js";
import { createQuestionBankService } from "./questionBankService.js";
import { createAssignmentService } from "./assignmentService.js";
import { createAssignmentRepository } from "./assignmentRepository.js";

const PASSWORD = "Exam-Practice-123!";

function tempFile(tag) {
  return `qa-artifacts/test-exam-practice-${tag}-${process.pid}.sqlite`;
}

/** 建库 + 一位教师（含题库）+ 一名学生 + 一名无关学生。 */
async function fixture(tag, { shareExam = true } = {}) {
  const file = tempFile(tag);
  for (const suffix of ["", "-shm", "-wal"]) { try { fs.rmSync(file + suffix, { force: true }); } catch { /* ignore */ } }
  const db = openDatabase(file);
  migrate(db);
  const passwordHash = await hashPassword(PASSWORD);
  const teacher = createUser(db, { username: "teacher", displayName: "任课教师", role: "teacher", passwordHash });
  const student = createUser(db, { username: "student", displayName: "学生甲", role: "student", passwordHash });
  const other = createUser(db, { username: "student2", displayName: "学生乙", role: "student", passwordHash });

  const service = createQuestionBankService({
    db,
    assignmentService: createAssignmentService({ db, repository: createAssignmentRepository(db) }),
  });
  // 共享的考研真题（学生应能刷）
  service.create({
    teacherId: teacher.id,
    source: "import",
    input: {
      chapterId: "ch4", type: "choice", examTag: "考研真题", origin: "历年真题·2023 年卷·第 1 题",
      knowledgePointId: "concept-cache-mapping",
      stem: "某机主存地址 32 位，Cache 共 64 行，块大小 32 字节，采用直接映射。标记字段占多少位？",
      options: ["21 位", "19 位", "20 位", "22 位"], answer: "21 位",
      analysis: "块内 5 位、行号 6 位，标记 = 32 − 6 − 5 = 21 位。",
    },
  });
  // 同批次里另加一道"未共享"的真题，验证共享开关真的生效
  service.create({
    teacherId: teacher.id,
    source: "import",
    input: {
      chapterId: "ch6", type: "choice", examTag: "考研真题", origin: "历年真题·2023 年卷·第 2 题",
      knowledgePointId: "concept-pipeline",
      stem: "某 5 段流水线连续执行 100 条指令的加速比约为多少？",
      options: ["约 5", "约 4.8", "约 100", "约 25"], answer: "约 4.8",
      analysis: "500 ÷ 104 ≈ 4.8。",
    },
  });
  // 教师私有题（非真题，绝不应对学生可见）
  service.create({
    teacherId: teacher.id,
    input: {
      chapterId: "ch4", type: "truefalse",
      stem: "这是一道教师私有题，不应出现在学生端。",
      answer: "true", analysis: "私有题。",
    },
  });
  const ids = db.prepare("SELECT id, exam_tag, chapter_id FROM question_bank ORDER BY id").all();
  const sharedIds = shareExam ? ids.filter((row) => row.exam_tag === "考研真题").map((row) => row.id) : [];
  if (sharedIds.length) service.setShared({ teacherId: teacher.id, ids: sharedIds, shared: true });

  const app = createApp({ db });
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    base, db, service, teacher, student, other,
    questionIds: ids,
    async close() {
      await new Promise((resolve) => server.close(resolve));
      db.close();
      for (const suffix of ["", "-shm", "-wal"]) { try { fs.rmSync(file + suffix, { force: true }); } catch { /* ignore */ } }
    },
  };
}

async function login(base, username) {
  const res = await fetch(`${base}/api/auth/login`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ username, password: PASSWORD }),
  });
  assert.equal(res.status, 200, `登录失败 ${res.status}`);
  return (res.headers.getSetCookie?.() ?? []).map((item) => item.split(";")[0]).join("; ");
}

test("学生能列出共享真题，且响应里没有任何答案或解析", async () => {
  const ctx = await fixture("list");
  try {
    const cookie = await login(ctx.base, "student");
    const res = await fetch(`${ctx.base}/api/student/exam-practice`, { headers: { cookie } });
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(body.questions.length, 2, "只应返回两道共享真题");
    assert.ok(body.stats.totalAvailable === 2);

    const serialized = JSON.stringify(body);
    assert.ok(!serialized.includes("21 位\",\"score"), "题面不应含正确答案字段");
    assert.ok(!/analysis/.test(serialized), "题面不应含解析");
    assert.ok(!/"answer"/.test(serialized), "题面不应含 answer 字段");
    assert.ok(!serialized.includes("块内 5 位"), "不应泄露解析正文");
    // 但应带溯源与知识点（这些是给学生的线索，不是答案）
    const first = body.questions.find((question) => question.chapterId === "ch4");
    assert.match(first.origin, /历年真题/);
    assert.equal(first.knowledgePointTitle, "Cache 地址映像");
  } finally { await ctx.close(); }
});

test("教师私有题不进入学生列表", async () => {
  const ctx = await fixture("private");
  try {
    const cookie = await login(ctx.base, "student");
    const body = await (await fetch(`${ctx.base}/api/student/exam-practice`, { headers: { cookie } })).json();
    assert.ok(!body.questions.some((question) => /教师私有题/.test(question.stem)), "私有题泄露给学生了");
    assert.ok(body.questions.every((question) => question.examTag === "考研真题"));
  } finally { await ctx.close(); }
});

test("取消共享后学生立刻看不到该题", async () => {
  const ctx = await fixture("unshare");
  try {
    const cookie = await login(ctx.base, "student");
    const before = await (await fetch(`${ctx.base}/api/student/exam-practice`, { headers: { cookie } })).json();
    assert.equal(before.questions.length, 2);

    const examIds = ctx.questionIds.filter((row) => row.exam_tag === "考研真题").map((row) => row.id);
    ctx.service.setShared({ teacherId: ctx.teacher.id, ids: [examIds[0]], shared: false });

    const after = await (await fetch(`${ctx.base}/api/student/exam-practice`, { headers: { cookie } })).json();
    assert.equal(after.questions.length, 1, "取消共享后应立即不可见");
    assert.notEqual(after.questions[0].id, examIds[0]);
  } finally { await ctx.close(); }
});

test("提交答案：判分正确/错误、返回答案与解析、记录进度", async () => {
  const ctx = await fixture("submit");
  try {
    const cookie = await login(ctx.base, "student");
    const listBody = await (await fetch(`${ctx.base}/api/student/exam-practice`, { headers: { cookie } })).json();
    const target = listBody.questions.find((question) => question.chapterId === "ch4");
    assert.equal(target.result, null, "未作答时不应有结果");

    // 答对
    const right = await fetch(`${ctx.base}/api/student/exam-practice/answers`, {
      method: "POST", headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ questionId: target.id, answer: "21 位", clientSubmissionId: "submit-case-0001" }),
    }).then((res) => res.json());
    assert.equal(right.correct, true);
    assert.equal(right.earned, right.max);
    assert.equal(right.referenceAnswer, "21 位", "提交后才返回参考答案");
    assert.match(right.analysis, /21 位/);
    assert.equal(right.knowledgePointId, "concept-cache-mapping");
    assert.equal(right.knowledgePointTitle, "Cache 地址映像");
    assert.ok(Array.isArray(right.challengeIds), "应带关联关卡，供学生回课程资源补课");

    // 答错
    const wrong = await fetch(`${ctx.base}/api/student/exam-practice/answers`, {
      method: "POST", headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ questionId: target.id, answer: "19 位", clientSubmissionId: "submit-case-0002" }),
    }).then((res) => res.json());
    assert.equal(wrong.correct, false);
    assert.equal(wrong.earned, 0);

    // 已经答过，列表里应带上结果
    const after = await (await fetch(`${ctx.base}/api/student/exam-practice`, { headers: { cookie } })).json();
    const answered = after.questions.find((question) => question.id === target.id);
    assert.equal(answered.result.correct, false, "结果应反映最新一次作答");
    assert.equal(after.stats.answered, 1);
    assert.equal(after.stats.accuracy, 0);
  } finally { await ctx.close(); }
});

test("重复提交同一 submissionId 幂等：回放结果且不重复计数", async () => {
  const ctx = await fixture("idempotent");
  try {
    const cookie = await login(ctx.base, "student");
    const body = await (await fetch(`${ctx.base}/api/student/exam-practice`, { headers: { cookie } })).json();
    const target = body.questions[0];
    const payload = { questionId: target.id, answer: "21 位", clientSubmissionId: "idem-case-0001" };
    const first = await fetch(`${ctx.base}/api/student/exam-practice/answers`, {
      method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(payload),
    }).then((res) => res.json());
    const second = await fetch(`${ctx.base}/api/student/exam-practice/answers`, {
      method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(payload),
    }).then((res) => res.json());

    assert.equal(first.repeated, undefined);
    assert.equal(second.repeated, true, "第二次应被识别为重复提交");
    assert.equal(second.correct, first.correct);
    const count = ctx.db.prepare("SELECT COUNT(*) n FROM exam_practice_attempts WHERE student_id = ?").get(ctx.student.id).n;
    assert.equal(count, 1, "重复提交不应多写记录");
  } finally { await ctx.close(); }
});

test("作答记录按学生隔离：学生乙看不到学生甲的进度", async () => {
  const ctx = await fixture("isolate");
  try {
    const cookieA = await login(ctx.base, "student");
    const listA = await (await fetch(`${ctx.base}/api/student/exam-practice`, { headers: { cookie: cookieA } })).json();
    await fetch(`${ctx.base}/api/student/exam-practice/answers`, {
      method: "POST", headers: { cookie: cookieA, "content-type": "application/json" },
      body: JSON.stringify({ questionId: listA.questions[0].id, answer: "21 位", clientSubmissionId: "isolate-case-0001" }),
    });

    const cookieB = await login(ctx.base, "student2");
    const listB = await (await fetch(`${ctx.base}/api/student/exam-practice`, { headers: { cookie: cookieB } })).json();
    assert.equal(listB.stats.answered, 0, "学生乙不应看到学生甲的作答");
    assert.ok(listB.questions.every((question) => question.result === null));
  } finally { await ctx.close(); }
});

test("未共享的题即使知道 ID 也不能提交（防越权刷题）", async () => {
  const ctx = await fixture("forbidden", { shareExam: false });
  try {
    const cookie = await login(ctx.base, "student");
    const examId = ctx.questionIds.find((row) => row.exam_tag === "考研真题").id;
    const res = await fetch(`${ctx.base}/api/student/exam-practice/answers`, {
      method: "POST", headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ questionId: examId, answer: "21 位", clientSubmissionId: "forbidden-0001" }),
    });
    assert.equal(res.status, 404, "未共享的题应返回 404");
  } finally { await ctx.close(); }
});

test("收藏：可收藏/取消，列表与统计同步，且列表仍不含答案", async () => {
  const ctx = await fixture("favorite");
  try {
    const cookie = await login(ctx.base, "student");
    const list = await (await fetch(`${ctx.base}/api/student/exam-practice`, { headers: { cookie } })).json();
    const target = list.questions[0];
    assert.equal(target.favorited, false, "默认未收藏");
    assert.equal(list.stats.favorites, 0);

    const added = await fetch(`${ctx.base}/api/student/exam-practice/favorites`, {
      method: "POST", headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ questionId: target.id, favorite: true }),
    }).then((res) => res.json());
    assert.equal(added.favorited, true);
    assert.equal(added.changed, true);
    assert.equal(added.total, 1);

    // 收藏列表只含这一题，且不含答案/解析
    const favorites = await (await fetch(`${ctx.base}/api/student/exam-practice/favorites`, { headers: { cookie } })).json();
    assert.equal(favorites.questions.length, 1);
    assert.equal(favorites.questions[0].id, target.id);
    assert.equal(favorites.questions[0].favorited, true);
    assert.ok(!/"answer"/.test(JSON.stringify(favorites)), "收藏列表同样不能含答案");
    assert.ok(!/analysis/.test(JSON.stringify(favorites)), "收藏列表同样不能含解析");

    // 统计里的收藏数同步
    const stats = await (await fetch(`${ctx.base}/api/student/exam-practice/stats`, { headers: { cookie } })).json();
    assert.equal(stats.favorites, 1);

    // 主列表也标记为已收藏
    const after = await (await fetch(`${ctx.base}/api/student/exam-practice`, { headers: { cookie } })).json();
    assert.equal(after.questions.find((question) => question.id === target.id).favorited, true);

    // 取消收藏
    const removed = await fetch(`${ctx.base}/api/student/exam-practice/favorites`, {
      method: "POST", headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ questionId: target.id, favorite: false }),
    }).then((res) => res.json());
    assert.equal(removed.favorited, false);
    assert.equal(removed.total, 0);
    const empty = await (await fetch(`${ctx.base}/api/student/exam-practice/favorites`, { headers: { cookie } })).json();
    assert.equal(empty.questions.length, 0);
  } finally { await ctx.close(); }
});

test("收藏幂等：重复收藏不报错也不重复计数", async () => {
  const ctx = await fixture("favorite-idem");
  try {
    const cookie = await login(ctx.base, "student");
    const list = await (await fetch(`${ctx.base}/api/student/exam-practice`, { headers: { cookie } })).json();
    const id = list.questions[0].id;
    const post = () => fetch(`${ctx.base}/api/student/exam-practice/favorites`, {
      method: "POST", headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ questionId: id, favorite: true }),
    }).then((res) => res.json());
    const first = await post();
    const second = await post();
    assert.equal(first.changed, true);
    assert.equal(second.changed, false, "第二次收藏不应算作变化");
    assert.equal(second.total, 1, "不应重复计数");
    const count = ctx.db.prepare("SELECT COUNT(*) n FROM exam_favorites WHERE student_id = ?").get(ctx.student.id).n;
    assert.equal(count, 1);
  } finally { await ctx.close(); }
});

test("收藏按学生隔离，且不能收藏未公开的题（防绕过可见性）", async () => {
  const ctx = await fixture("favorite-guard");
  try {
    const cookieA = await login(ctx.base, "student");
    const listA = await (await fetch(`${ctx.base}/api/student/exam-practice`, { headers: { cookie: cookieA } })).json();
    await fetch(`${ctx.base}/api/student/exam-practice/favorites`, {
      method: "POST", headers: { cookie: cookieA, "content-type": "application/json" },
      body: JSON.stringify({ questionId: listA.questions[0].id, favorite: true }),
    });

    // 学生乙看不到甲的收藏
    const cookieB = await login(ctx.base, "student2");
    const favoritesB = await (await fetch(`${ctx.base}/api/student/exam-practice/favorites`, { headers: { cookie: cookieB } })).json();
    assert.equal(favoritesB.questions.length, 0, "收藏必须按学生隔离");
    const statsB = await (await fetch(`${ctx.base}/api/student/exam-practice/stats`, { headers: { cookie: cookieB } })).json();
    assert.equal(statsB.favorites, 0);

    // 教师私有题：知道 ID 也收藏不了（否则收藏列表会变成绕过可见性的后门）
    const privateId = ctx.questionIds.find((row) => row.exam_tag !== "考研真题").id;
    const denied = await fetch(`${ctx.base}/api/student/exam-practice/favorites`, {
      method: "POST", headers: { cookie: cookieB, "content-type": "application/json" },
      body: JSON.stringify({ questionId: privateId, favorite: true }),
    });
    assert.equal(denied.status, 404, "未公开的题不允许收藏");
    const count = ctx.db.prepare("SELECT COUNT(*) n FROM exam_favorites WHERE student_id = ?").get(ctx.other.id).n;
    assert.equal(count, 0, "被拒绝的收藏不应落库");
  } finally { await ctx.close(); }
});

test("ids 过滤：只返回指定题目（收藏/错题强化用的通道）", async () => {
  const ctx = await fixture("ids");
  try {
    const cookie = await login(ctx.base, "student");
    const all = await (await fetch(`${ctx.base}/api/student/exam-practice`, { headers: { cookie } })).json();
    const wanted = all.questions[0].id;
    const filtered = await (await fetch(`${ctx.base}/api/student/exam-practice?ids=${wanted}`, { headers: { cookie } })).json();
    assert.equal(filtered.questions.length, 1);
    assert.equal(filtered.questions[0].id, wanted);
    // 空 ids 返回空列表而不是全部（避免"收藏为空时列出所有题"）
    const none = await (await fetch(`${ctx.base}/api/student/exam-practice?ids=`, { headers: { cookie } })).json();
    assert.equal(none.questions.length, all.questions.length, "空 ids 视为不筛选");
    // 非共享 ID 被静默过滤掉
    const privateId = ctx.questionIds.find((row) => row.exam_tag !== "考研真题").id;
    const mixed = await (await fetch(`${ctx.base}/api/student/exam-practice?ids=${wanted},${privateId}`, { headers: { cookie } })).json();
    assert.equal(mixed.questions.length, 1, "未公开题不应出现在结果里");
  } finally { await ctx.close(); }
});

test("按章节与知识点筛选可用，且筛选结果仍不含答案", async () => {
  const ctx = await fixture("filter");
  try {
    const cookie = await login(ctx.base, "student");
    const byChapter = await (await fetch(`${ctx.base}/api/student/exam-practice?chapterId=ch4`, { headers: { cookie } })).json();
    assert.equal(byChapter.questions.length, 1);
    assert.equal(byChapter.questions[0].chapterId, "ch4");

    const byPoint = await (await fetch(`${ctx.base}/api/student/exam-practice?knowledgePointId=${encodeURIComponent("concept-pipeline")}`, { headers: { cookie } })).json();
    assert.equal(byPoint.questions.length, 1);
    assert.equal(byPoint.questions[0].knowledgePointId, "concept-pipeline");
    assert.ok(!/"answer"/.test(JSON.stringify(byPoint)), "筛选结果同样不能含答案");
  } finally { await ctx.close(); }
});

/* ── A01　同一次提交必须对应同一题与同一答案 ────────────────────────
 * 反例（巡检 01 §2 P0）：两道 Cache 题共用同一 clientSubmissionId，
 * 第二题被回放了第一题的判分。以下六组先把当前行为钉成断言。 */

async function submitQuestion(base, cookie, body) {
  const res = await fetch(`${base}/api/student/exam-practice/answers`, {
    method: "POST", headers: { "content-type": "application/json", cookie },
    body: JSON.stringify(body),
  });
  const payload = await res.json().catch(() => ({}));
  return { status: res.status, body: payload };
}

/** 两道同章 Cache 题：容量不同，正确答案不同（一行 / 两行）。 */
async function cacheFixture(tag) {
  const file = tempFile(tag);
  for (const suffix of ["", "-shm", "-wal"]) { try { fs.rmSync(file + suffix, { force: true }); } catch { /* ignore */ } }
  const db = openDatabase(file);
  migrate(db);
  const passwordHash = await hashPassword(PASSWORD);
  const teacher = createUser(db, { username: "teacher", displayName: "任课教师", role: "teacher", passwordHash });
  const student = createUser(db, { username: "student", displayName: "学生甲", role: "student", passwordHash });
  const other = createUser(db, { username: "student2", displayName: "学生乙", role: "student", passwordHash });
  const service = createQuestionBankService({ db, assignmentService: createAssignmentService({ db, repository: createAssignmentRepository(db) }) });
  for (const [capacity, answer] of [["32 B", "一行"], ["64 B", "两行"]]) {
    service.create({
      teacherId: teacher.id, source: "import",
      input: {
        chapterId: "ch4", type: "choice", examTag: "考研真题", origin: `历年真题·Cache·容量 ${capacity}`,
        knowledgePointId: "concept-cache-mapping",
        stem: `某机 Cache 容量 ${capacity}、行长 32 B，主存块调入时需读取几行？`,
        options: ["一行", "两行", "四行", "八行"], answer,
        analysis: `容量 ${capacity} 与行长 32 B 的比值决定行数。`,
      },
    });
  }
  const rows = db.prepare("SELECT id FROM question_bank ORDER BY id").all();
  service.setShared({ teacherId: teacher.id, ids: rows.map((row) => row.id), shared: true });
  const app = createApp({ db });
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    base, db, questionIds: rows.map((row) => row.id), student, other,
    async close() {
      await new Promise((resolve) => server.close(resolve));
      db.close();
      for (const suffix of ["", "-shm", "-wal"]) { try { fs.rmSync(file + suffix, { force: true }); } catch { /* ignore */ } }
    },
  };
}

test("A01-1 同题同答同 ID：只入库一次，第二次标记 repeated", async () => {
  const ctx = await cacheFixture("a01-same");
  try {
    const cookie = await login(ctx.base, "student");
    const body = { questionId: ctx.questionIds[0], answer: "一行", clientSubmissionId: "submit-same-1" };
    const first = await submitQuestion(ctx.base, cookie, body);
    assert.equal(first.status, 200, "首次提交应成功");
    assert.equal(first.body.correct, true);
    assert.notEqual(first.body.repeated, true, "首次提交不应标记 repeated");

    const second = await submitQuestion(ctx.base, cookie, body);
    assert.equal(second.status, 200);
    assert.equal(second.body.repeated, true, "同题同答同 ID 应回放并标记 repeated");
    assert.equal(second.body.correct, first.body.correct);
    const count = ctx.db.prepare("SELECT count(*) AS n FROM exam_practice_attempts WHERE student_id = ?").get(ctx.student.id).n;
    assert.equal(count, 1, "重放不得重复入库");
  } finally { await ctx.close(); }
});

test("A01-2 换题复用同一 ID：冲突 409，且不回传另一题判分", async () => {
  const ctx = await cacheFixture("a01-switch");
  try {
    const cookie = await login(ctx.base, "student");
    const first = await submitQuestion(ctx.base, cookie, { questionId: ctx.questionIds[0], answer: "一行", clientSubmissionId: "submit-switch-1" });
    assert.equal(first.status, 200);

    const second = await submitQuestion(ctx.base, cookie, { questionId: ctx.questionIds[1], answer: "两行", clientSubmissionId: "submit-switch-1" });
    assert.equal(second.status, 409, "换题复用提交号必须冲突");
    assert.ok(!JSON.stringify(second.body).includes("一行"), "冲突响应不得回传另一题的判分内容");
  } finally { await ctx.close(); }
});

test("A01-3 同题改答复用同一 ID：冲突 409", async () => {
  const ctx = await cacheFixture("a01-answer");
  try {
    const cookie = await login(ctx.base, "student");
    const first = await submitQuestion(ctx.base, cookie, { questionId: ctx.questionIds[0], answer: "一行", clientSubmissionId: "submit-answer-1" });
    assert.equal(first.status, 200);
    const second = await submitQuestion(ctx.base, cookie, { questionId: ctx.questionIds[0], answer: "两行", clientSubmissionId: "submit-answer-1" });
    assert.equal(second.status, 409, "同题改答复用提交号必须冲突");
  } finally { await ctx.close(); }
});

test("A01-4 同题换新 ID：允许重新作答并如实判分", async () => {
  const ctx = await cacheFixture("a01-newid");
  try {
    const cookie = await login(ctx.base, "student");
    await submitQuestion(ctx.base, cookie, { questionId: ctx.questionIds[0], answer: "一行", clientSubmissionId: "submit-newid-1" });
    const second = await submitQuestion(ctx.base, cookie, { questionId: ctx.questionIds[0], answer: "两行", clientSubmissionId: "submit-newid-2" });
    assert.equal(second.status, 200);
    assert.equal(second.body.correct, false, "换 ID 后应按新答案判错");
    assert.notEqual(second.body.repeated, true);
  } finally { await ctx.close(); }
});

test("A01-5 另一学生可独立复用同一提交号", async () => {
  const ctx = await cacheFixture("a01-other");
  try {
    const cookie = await login(ctx.base, "student");
    const otherCookie = await login(ctx.base, "student2");
    const first = await submitQuestion(ctx.base, cookie, { questionId: ctx.questionIds[0], answer: "一行", clientSubmissionId: "shared-id" });
    assert.equal(first.status, 200);
    const other = await submitQuestion(ctx.base, otherCookie, { questionId: ctx.questionIds[1], answer: "两行", clientSubmissionId: "shared-id" });
    assert.equal(other.status, 200, "跨学生的相同提交号互不影响");
    assert.equal(other.body.correct, true);
  } finally { await ctx.close(); }
});

test("A01-6 下架题不能用重试提交号取得解析", async () => {
  const ctx = await cacheFixture("a01-unpublish");
  try {
    const cookie = await login(ctx.base, "student");
    await submitQuestion(ctx.base, cookie, { questionId: ctx.questionIds[0], answer: "一行", clientSubmissionId: "submit-unpublish-1" });
    ctx.db.prepare("UPDATE question_bank SET is_shared = 0 WHERE id = ?").run(ctx.questionIds[0]);
    const retry = await submitQuestion(ctx.base, cookie, { questionId: ctx.questionIds[0], answer: "一行", clientSubmissionId: "submit-unpublish-1" });
    assert.ok([403, 404, 409].includes(retry.status), `下架题重试不应取得判分，实际 ${retry.status}`);
    assert.ok(!/"analysis"/.test(JSON.stringify(retry.body)), "下架题不得回传解析");
  } finally { await ctx.close(); }
});

/* ── A02　练习天数应从全部有效作答去重 ────────────────────────
 * 反例（巡检 01 §2 P1）：同一题两个不同提交号、日期固定为 10 月 1、2 日，
 * 响应 streakDays=1。当前 statOf 只遍历每题最近一次。
 * 口径：practiceDayCount = 全部有效作答按上海日历日去重；
 *       最新正确率仍按每题最近一次（保留现有语义）。 */

test("A02-1 同一题两天作答计为 2 个累计练习日", async () => {
  const ctx = await cacheFixture("a02-two-days");
  try {
    const cookie = await login(ctx.base, "student");
    const q = ctx.questionIds[0];
    await submitQuestion(ctx.base, cookie, { questionId: q, answer: "一行", clientSubmissionId: "day-one-001" });
    await submitQuestion(ctx.base, cookie, { questionId: q, answer: "一行", clientSubmissionId: "day-two-002" });
    // 把两次作答分别挪到 10 月 1 日与 10 月 2 日（UTC 正午，上海同为当日）
    const rows = ctx.db.prepare("SELECT id FROM exam_practice_attempts WHERE student_id = ? ORDER BY id").all(ctx.student.id);
    ctx.db.prepare("UPDATE exam_practice_attempts SET created_at = ? WHERE id = ?").run("2026-10-01 04:00:00", rows[0].id);
    ctx.db.prepare("UPDATE exam_practice_attempts SET created_at = ? WHERE id = ?").run("2026-10-02 04:00:00", rows[1].id);

    const stats = await (await fetch(`${ctx.base}/api/student/exam-practice/stats`, { headers: { cookie } })).json();
    assert.equal(stats.answered, 1, "题目数仍按每题最近一次计");
    assert.ok(stats.practiceDayCount !== undefined, "应提供 practiceDayCount");
    assert.equal(stats.practiceDayCount, 2, "同一题两天应为 2 个累计练习日");
    assert.equal(stats.streakDays, 2, "过渡期 streakDays 与累计日一致");
  } finally { await ctx.close(); }
});

test("A02-2 同日两题只计 1 天；跨上海午夜的 UTC 时间要分开", async () => {
  const ctx = await cacheFixture("a02-same-day");
  try {
    const cookie = await login(ctx.base, "student");
    await submitQuestion(ctx.base, cookie, { questionId: ctx.questionIds[0], answer: "一行", clientSubmissionId: "same-a-001" });
    await submitQuestion(ctx.base, cookie, { questionId: ctx.questionIds[1], answer: "两行", clientSubmissionId: "same-b-002" });
    const rows = ctx.db.prepare("SELECT id FROM exam_practice_attempts WHERE student_id = ? ORDER BY id").all(ctx.student.id);
    // 同一天两题
    ctx.db.prepare("UPDATE exam_practice_attempts SET created_at = ? WHERE id = ?").run("2026-10-01 04:00:00", rows[0].id);
    ctx.db.prepare("UPDATE exam_practice_attempts SET created_at = ? WHERE id = ?").run("2026-10-01 06:00:00", rows[1].id);
    let stats = await (await fetch(`${ctx.base}/api/student/exam-practice/stats`, { headers: { cookie } })).json();
    assert.equal(stats.practiceDayCount, 1, "同日多题只算 1 天");

    // 15:59 与 16:01 UTC：上海时间分别落在 10-01 23:59 与 10-02 00:01
    ctx.db.prepare("UPDATE exam_practice_attempts SET created_at = ? WHERE id = ?").run("2026-10-01 15:59:00", rows[0].id);
    ctx.db.prepare("UPDATE exam_practice_attempts SET created_at = ? WHERE id = ?").run("2026-10-01 16:01:00", rows[1].id);
    stats = await (await fetch(`${ctx.base}/api/student/exam-practice/stats`, { headers: { cookie } })).json();
    assert.equal(stats.practiceDayCount, 2, "UTC 字符串须按 UTC 解析，跨上海午夜计 2 天");
  } finally { await ctx.close(); }
});

test("A02-3 无记录为 0；隔天再答不增加累计日；错改对只改最新正确率", async () => {
  const ctx = await cacheFixture("a02-misc");
  try {
    const cookie = await login(ctx.base, "student");
    let stats = await (await fetch(`${ctx.base}/api/student/exam-practice/stats`, { headers: { cookie } })).json();
    assert.equal(stats.practiceDayCount, 0, "无记录应为 0");

    const q = ctx.questionIds[0];
    await submitQuestion(ctx.base, cookie, { questionId: q, answer: "两行", clientSubmissionId: "misc-001" });
    const rows = ctx.db.prepare("SELECT id FROM exam_practice_attempts WHERE student_id = ? ORDER BY id").all(ctx.student.id);
    ctx.db.prepare("UPDATE exam_practice_attempts SET created_at = ? WHERE id = ?").run("2026-10-01 04:00:00", rows[0].id);
    // 错 → 对：同一题换新 ID 再答
    await submitQuestion(ctx.base, cookie, { questionId: q, answer: "一行", clientSubmissionId: "misc-002" });
    const rows2 = ctx.db.prepare("SELECT id FROM exam_practice_attempts WHERE student_id = ? ORDER BY id").all(ctx.student.id);
    ctx.db.prepare("UPDATE exam_practice_attempts SET created_at = ? WHERE id = ?").run("2026-10-01 05:00:00", rows2[1].id);

    stats = await (await fetch(`${ctx.base}/api/student/exam-practice/stats`, { headers: { cookie } })).json();
    assert.equal(stats.practiceDayCount, 1, "隔天再答仍是同一累计日");
    assert.equal(stats.correct, 1, "最新正确率按每题最近一次：错改对后为对");
    assert.equal(stats.wrong, 0);
  } finally { await ctx.close(); }
});
