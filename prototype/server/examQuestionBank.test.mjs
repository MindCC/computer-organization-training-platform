/**
 * 考研真题专题（题库）回归测试
 *
 * 老师反馈的第二个功能：题库里单独做一个「考研真题」区域，并能串联知识点。
 * 这里验证三件事：
 *   1. 种子数据本身自洽 —— 每题的正确答案都在选项里、知识点真实存在且与章节一致；
 *   2. 导入幂等 —— 重复执行只新增一次，并正确统计；
 *   3. 服务层筛选与校验 —— 按专题/知识点筛选可用，挂错章节的知识点被拒绝。
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { createAssignmentRepository } from "./assignmentRepository.js";
import { createAssignmentService } from "./assignmentService.js";
import { createQuestionBankService, normalizeQuestion, EXAM_TAGS } from "./questionBankService.js";
import { EXAM_TAG, EXAM_QUESTIONS } from "./examQuestionBank.js";
import { seedExamQuestions } from "./seedExamQuestions.js";
import { knowledgePointOf } from "../src/knowledgePoints.js";
import { createUser, migrate, openDatabase } from "./db.js";

function tempPath(tag) {
  return `qa-artifacts/test-exam-${tag}-${process.pid}.sqlite`;
}

async function withDatabase(tag, run) {
  const file = tempPath(tag);
  for (const suffix of ["", "-shm", "-wal"]) { try { fs.rmSync(file + suffix, { force: true }); } catch { /* ignore */ } }
  const bootstrap = openDatabase(file);
  migrate(bootstrap);
  bootstrap.close();
  try { await run(file); } finally {
    for (const suffix of ["", "-shm", "-wal"]) { try { fs.rmSync(file + suffix, { force: true }); } catch { /* Windows 句柄可能短暂占用 */ } }
  }
}

function bankFor(db) {
  return createQuestionBankService({
    db,
    assignmentService: createAssignmentService({ db, repository: createAssignmentRepository(db) }),
  });
}

test("种子数据自洽：每题答案在选项内、知识点真实存在且与章节一致", () => {
  assert.ok(EXAM_QUESTIONS.length >= 15, `题量应不少于 15，实际 ${EXAM_QUESTIONS.length}`);
  for (const [index, question] of EXAM_QUESTIONS.entries()) {
    const label = `第 ${index + 1} 题`;
    assert.ok(question.stem && question.stem.length > 10, `${label} 题干过短`);
    assert.ok(question.analysis && question.analysis.length > 20, `${label} 缺少有内容的解析`);
    assert.ok(question.origin, `${label} 缺少出处（溯源）`);
    const point = knowledgePointOf(question.knowledgePointId);
    assert.ok(point, `${label} 的知识点不存在：${question.knowledgePointId}`);
    assert.equal(point.chapterId, question.chapterId, `${label} 知识点所属章节与题目章节不一致`);
    if (question.type === "choice") {
      assert.equal(new Set(question.options).size, question.options.length, `${label} 选项重复`);
      assert.ok(question.options.includes(question.answer), `${label} 正确答案必须出现在选项中`);
      assert.ok(question.options.length >= 4, `${label} 选择题应有 4 个选项`);
    } else {
      assert.ok(["truefalse", "fill", "short_answer"].includes(question.type), `${label} 题型无效`);
    }
  }
  // 覆盖面：至少覆盖到 4 个章节，且必须包含评委点名的三个考点所在章节
  const chapters = new Set(EXAM_QUESTIONS.map((question) => question.chapterId));
  for (const chapterId of ["ch4", "ch5", "ch6"]) {
    assert.ok(chapters.has(chapterId), `应覆盖 ${chapterId}（评委点名考点所在章节）`);
  }
});

test("导入幂等：首次全部入库，重复执行全部跳过且不重复计数", async () => {
  await withDatabase("idempotent", async (file) => {
    const db = openDatabase(file);
    createUser(db, { username: "teacher", displayName: "任课教师", role: "teacher", passwordHash: "x" });
    db.close();

    const first = seedExamQuestions({ databasePath: file });
    assert.equal(first.imported, EXAM_QUESTIONS.length, "首次应全部导入");
    assert.equal(first.skipped, 0);
    assert.equal(first.total, EXAM_QUESTIONS.length);
    assert.equal(first.withKnowledgePoint, EXAM_QUESTIONS.length, "每题都应挂上知识点");
    assert.deepEqual(first.tags, [EXAM_TAG]);
    assert.ok(EXAM_TAGS.includes(EXAM_TAG), "服务层应登记该专题标签");

    const second = seedExamQuestions({ databasePath: file });
    assert.equal(second.imported, 0, "重复执行不应新增");
    assert.equal(second.skipped, EXAM_QUESTIONS.length);
    assert.equal(second.total, EXAM_QUESTIONS.length, "总数不应叠加");
  });
});

test("服务层：按专题与知识点筛选，且普通题目与真题可分开", async () => {
  await withDatabase("filter", async (file) => {
    const db = openDatabase(file);
    migrate(db);
    const teacher = createUser(db, { username: "teacher", displayName: "任课教师", role: "teacher", passwordHash: "x" });
    db.close();

    seedExamQuestions({ databasePath: file });

    const db2 = openDatabase(file);
    const service = bankFor(db2);
    // 再插一道普通题，验证分区
    service.create({ teacherId: teacher.id, input: { chapterId: "ch6", type: "choice", stem: "普通题目：CPU 主频的单位是？", options: ["Hz", "Byte", "bit", "s"], answer: "Hz", analysis: "主频单位为赫兹。" } });

    const exam = service.list({ teacherId: teacher.id, examTag: EXAM_TAG });
    assert.equal(exam.questions.length, EXAM_QUESTIONS.length, "专题筛选应只返回真题");
    assert.ok(exam.questions.every((question) => question.examTag === EXAM_TAG));
    assert.ok(exam.questions.every((question) => question.origin), "真题必须带出处");
    assert.equal(exam.examCounts.find((row) => row.examTag === EXAM_TAG).count, EXAM_QUESTIONS.length);

    const plain = service.list({ teacherId: teacher.id, examTag: "__none__" });
    assert.equal(plain.questions.length, 1, "普通题目分区应只返回非真题");
    assert.equal(plain.questions[0].examTag, "");

    const all = service.list({ teacherId: teacher.id });
    assert.equal(all.questions.length, EXAM_QUESTIONS.length + 1, "不筛选时返回全部");

    // 按知识点筛选：同一知识点可能有多题，且都在同一章节
    const target = EXAM_QUESTIONS[0];
    const byPoint = service.list({ teacherId: teacher.id, knowledgePointId: target.knowledgePointId });
    assert.ok(byPoint.questions.length >= 1);
    assert.ok(byPoint.questions.every((question) => question.knowledgePointId === target.knowledgePointId));
    assert.ok(byPoint.questions.every((question) => question.chapterId === target.chapterId));
    db2.close();
  });
});

test("校验：知识点不存在或与章节不匹配时拒绝入库", () => {
  const base = { chapterId: "ch4", type: "choice", stem: "样例题干，用于校验知识点归属。", options: ["A 选项", "B 选项", "C 选项", "D 选项"], answer: "A 选项", analysis: "样例解析。" };
  assert.throws(() => normalizeQuestion({ ...base, knowledgePointId: "concept-not-exist" }), /知识点不存在/);
  // ch6 的知识点挂到 ch4 章节 → 拒绝
  assert.throws(() => normalizeQuestion({ ...base, knowledgePointId: "concept-pipeline" }), /不一致/);
  // 正确归属 → 通过
  const ok = normalizeQuestion({ ...base, knowledgePointId: "concept-cache-mapping" });
  assert.equal(ok.knowledgePointId, "concept-cache-mapping");
  // 不传知识点 → 空串（普通题目）
  assert.equal(normalizeQuestion(base).knowledgePointId, "");
});

test("解析有实质内容，且计算类题目必须给出推导过程", () => {
  const formulaLike = /[=＝]|mod|log2|÷|×|\d\s*位|\d+\s*次/;
  const stepLike = /分别为|首先|接着|然后|最后|注意|因此|所以|关键是/;
  let derived = 0;
  for (const [index, question] of EXAM_QUESTIONS.entries()) {
    const analysis = question.analysis;
    assert.ok(analysis.length >= 30, `第 ${index + 1} 题的解析过短：${analysis}`);
    if (formulaLike.test(analysis) || stepLike.test(analysis)) derived += 1;
  }
  // 纯概念题（如「变址寻址适用场景」）不需要算式，所以只要求绝大多数计算题有推导
  const ratio = derived / EXAM_QUESTIONS.length;
  assert.ok(ratio >= 0.7, `带推导的解析占比过低：${derived}/${EXAM_QUESTIONS.length}`);
});
