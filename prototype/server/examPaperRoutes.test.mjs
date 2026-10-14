/**
 * 历年真题卷 · 端到端路由测试
 *
 * 老师反馈的第三个功能要求：卷子放进知识库、能提取、能找到、能溯源。
 * 这里走真实 HTTP：上传卷子 → 归类为真题卷 → 全文检索找得到 → 提取候选题
 * → 教师复核入库 → 题目带出处与来源文档/页码（可回溯原卷）→ 重复入库幂等
 * → 客户端伪造的出处会被服务端覆盖。
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createApp } from "./app.js";
import { hashPassword } from "./auth.js";
import { migrate, openDatabase, createUser } from "./db.js";

const TEACHER_PASSWORD = "Paper-Test-123!";

const PAPER_TEXT = [
  "2023 年计算机学科专业基础综合 真题卷",
  "一、单项选择题（每小题 2 分）",
  "1. 某机主存地址 32 位，按字节编址，Cache 共 64 行，采用直接映射，块大小 32 字节。",
  "行号字段与标记字段各占多少位？",
  "A. 行号 6 位、标记 21 位",
  "B. 行号 6 位、标记 19 位",
  "C. 行号 5 位、标记 21 位",
  "D. 行号 8 位、标记 19 位",
  "答案：A",
  "解析：块内地址 log2(32) = 5 位；行号 log2(64) = 6 位；标记 = 32 − 6 − 5 = 21 位。",
  "",
  "2. 某机器指令字长 16 位，采用扩展操作码，三地址指令操作码 4 位且已定义 12 条。",
  "二地址指令的操作码最多可扩展为多少位？",
  "A. 4 位",
  "B. 6 位",
  "C. 8 位",
  "D. 12 位",
  "答案：C",
  "解析：剩余 4 个编码作扩展前缀，4 × 16 = 64 个编码，操作码长度 4 + 4 = 8 位。",
].join("\n");

function tempFile(tag) {
  return `qa-artifacts/test-paper-${tag}-${process.pid}.sqlite`;
}

async function withServer(tag, run) {
  const file = tempFile(tag);
  for (const suffix of ["", "-shm", "-wal"]) { try { fs.rmSync(file + suffix, { force: true }); } catch { /* ignore */ } }
  const db = openDatabase(file);
  migrate(db);
  // 必须有真实密码哈希，否则登录端点会拒绝——测试要走真实鉴权路径
  const passwordHash = await hashPassword(TEACHER_PASSWORD);
  createUser(db, { username: "teacher", displayName: "任课教师", role: "teacher", passwordHash });
  const app = createApp({ db });
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await run({ base, db });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    db.close();
    for (const suffix of ["", "-shm", "-wal"]) { try { fs.rmSync(file + suffix, { force: true }); } catch { /* ignore */ } }
  }
}

async function login(base, username, password) {
  const res = await fetch(`${base}/api/auth/login`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
  assert.equal(res.status, 200, `登录失败：${res.status}`);
  const cookie = (res.headers.getSetCookie?.() ?? []).map((item) => item.split(";")[0]).join("; ");
  assert.ok(cookie, "未取得会话 cookie");
  return cookie;
}

async function uploadPaper(base, cookie, { text = PAPER_TEXT, year = 2023, name = "2023-408-真题卷.txt" } = {}) {
  const res = await fetch(`${base}/api/teacher/knowledge/upload`, {
    method: "POST",
    headers: {
      cookie,
      "content-type": "application/octet-stream",
      "x-file-name": encodeURIComponent(name),
      "x-paper-collection": "exam-paper",
      "x-paper-year": String(year),
    },
    body: Buffer.from(text, "utf8"),
  });
  const body = await res.json();
  assert.equal(res.status, 201, `上传失败：${res.status} ${JSON.stringify(body)}`);
  return body.document;
}

test("教师卷子上传 → 归类为真题卷并带年份 → 全文检索可查到", async () => {
  await withServer("upload", async ({ base }) => {
    const cookie = await login(base, "teacher", TEACHER_PASSWORD);
    const document = await uploadPaper(base, cookie);
    assert.equal(document.collection, "exam-paper", "应归类为历年真题卷");
    assert.equal(document.paperYear, 2023);
    assert.ok(document.chunkCount > 0);

    const listRes = await fetch(`${base}/api/teacher/knowledge/documents?collection=exam-paper`, { headers: { cookie } });
    const list = await listRes.json();
    assert.ok(list.documents.some((item) => item.id === document.id), "应能按真题卷集合筛出");

    // 全文检索：卷子里的术语能被搜到（这是「能找到」）
    const searchRes = await fetch(`${base}/api/teacher/knowledge/search?q=${encodeURIComponent("直接映射")}`, { headers: { cookie } });
    const search = await searchRes.json();
    assert.ok(search.hits.length > 0, "全文检索应命中卷子内容");
    assert.ok(search.hits.some((hit) => hit.documentId === document.id), "命中应指向该卷子");
  });
});

test("反向提取：卷子 → 候选题（带章节、知识点、页码、出处）", async () => {
  await withServer("extract", async ({ base }) => {
    const cookie = await login(base, "teacher", TEACHER_PASSWORD);
    const document = await uploadPaper(base, cookie);

    const res = await fetch(`${base}/api/teacher/knowledge/documents/${document.id}/questions`, { headers: { cookie } });
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.ok(body.candidates.length >= 2, `应提取出至少 2 题，实际 ${body.candidates.length}`);

    const cacheQuestion = body.candidates.find((candidate) => /Cache 共 64 行/.test(candidate.stem));
    assert.ok(cacheQuestion, "应提取到 Cache 那道题");
    assert.equal(cacheQuestion.chapterId, "ch4", "章节猜测应为第四章");
    assert.equal(cacheQuestion.knowledgePointId, "concept-cache-mapping");
    assert.equal(cacheQuestion.answer, "行号 6 位、标记 21 位", "答案应落成选项文本");
    assert.equal(cacheQuestion.options.length, 4);
    assert.equal(cacheQuestion.documentId, document.id, "候选必须带来源文档");
    assert.match(cacheQuestion.origin, /历年真题/);
    assert.ok(body.summary.total >= 2);
  });
});

test("复核入库：候选题写入题库，带出处与来源文档/页码，可溯源回原卷", async () => {
  await withServer("commit", async ({ base, db }) => {
    const cookie = await login(base, "teacher", TEACHER_PASSWORD);
    const document = await uploadPaper(base, cookie);

    const extractRes = await fetch(`${base}/api/teacher/knowledge/documents/${document.id}/questions`, { headers: { cookie } });
    const { candidates } = await extractRes.json();
    const chosen = candidates.find((candidate) => /Cache 共 64 行/.test(candidate.stem));

    const commitRes = await fetch(`${base}/api/teacher/knowledge/documents/${document.id}/questions`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({
        questions: [{
          chapterId: chosen.chapterId, type: "choice", stem: chosen.stem, options: chosen.options,
          answer: chosen.answer, analysis: chosen.analysis, number: chosen.number,
          pageNo: chosen.pageNo, knowledgePointId: chosen.knowledgePointId,
        }],
      }),
    });
    const commitBody = await commitRes.json();
    assert.equal(commitRes.status, 201, JSON.stringify(commitBody));
    assert.equal(commitBody.result.imported, 1);

    const row = db.prepare("SELECT * FROM question_bank WHERE exam_tag = '考研真题' ORDER BY id DESC LIMIT 1").get();
    assert.ok(row, "题库应有该真题");
    assert.equal(row.knowledge_point_id, "concept-cache-mapping");
    assert.equal(row.source_document_id, document.id, "必须记录来源文档，供溯源");
    assert.match(row.origin, /历年真题/);

    // 重复提交同一题不应重复入库（clientKey 幂等）
    const again = await fetch(`${base}/api/teacher/knowledge/documents/${document.id}/questions`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({
        questions: [{
          chapterId: chosen.chapterId, type: "choice", stem: chosen.stem, options: chosen.options,
          answer: chosen.answer, analysis: chosen.analysis, number: chosen.number, pageNo: chosen.pageNo,
        }],
      }),
    });
    const againBody = await again.json();
    assert.equal(againBody.result.imported, 0, "重复入库应被跳过");
    assert.equal(againBody.result.skipped, 1);
    const count = db.prepare("SELECT COUNT(*) n FROM question_bank WHERE exam_tag = '考研真题'").get().n;
    assert.equal(count, 1, "不应产生重复题目");
  });
});

test("出处由服务端生成：客户端无法把题目挂到别的卷子上", async () => {
  await withServer("origin", async ({ base, db }) => {
    const cookie = await login(base, "teacher", TEACHER_PASSWORD);
    const document = await uploadPaper(base, cookie, { year: 2019, name: "2019-408-真题卷.txt" });

    const res = await fetch(`${base}/api/teacher/knowledge/documents/${document.id}/questions`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({
        questions: [{
          chapterId: "ch4", type: "choice", stem: "伪造出处的题目，用于验证服务端覆盖。",
          options: ["甲", "乙", "丙", "丁"], answer: "甲", analysis: "验证用。",
          number: 1, pageNo: 1,
          // 客户端试图伪造的字段
          origin: "某不存在的卷子·第 99 题", examTag: "别的标签", sourceDocumentId: 99999,
        }],
      }),
    });
    assert.equal(res.status, 201);

    const row = db.prepare("SELECT * FROM question_bank ORDER BY id DESC LIMIT 1").get();
    assert.equal(row.exam_tag, "考研真题", "专题标签由服务端决定");
    assert.ok(!row.origin.includes("不存在"), `出处不得沿用客户端传值：${row.origin}`);
    assert.ok(row.origin.includes("2019"), `出处应来自真实卷子年份：${row.origin}`);
    assert.equal(row.source_document_id, document.id, "来源文档必须是真实卷子");
  });
});
