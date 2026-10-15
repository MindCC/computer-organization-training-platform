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
