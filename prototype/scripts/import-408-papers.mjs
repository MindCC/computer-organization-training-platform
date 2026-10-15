#!/usr/bin/env node
/**
 * 408 历年真题卷（组成原理部分）导入脚本。
 *
 * 把 server/seedData/exam408/<年份>.md 走与界面上传完全相同的管线：
 * 解析分块 → 知识库 exam-paper 文档 → 确定性题目提取（章节+知识点归类）→
 * 「可直接入库」的候选题写入题库（考研真题专题，共享给学生刷题），
 * 「需教师确认」的候选留在复核界面，不猜答案、不猜归类。
 *
 * 幂等：同一年份同一归属的卷子已存在则跳过；题库按 paper-<docId>-<题号> 去重。
 *
 * 用法：DATABASE_PATH=... node scripts/import-408-papers.mjs
 * 归属账号：TEACHER_USERNAME（默认取第一个非演示教师）。
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openDatabase, migrate } from "../server/db.js";
import { extractTextFromBuffer, chunkText } from "../server/knowledgeText.js";
import { analyzeKnowledgeDocument } from "../server/knowledgeAnalysis.js";
import { createKnowledgeRepository } from "../server/knowledgeRepository.js";
import { createQuestionBankService } from "../server/questionBankService.js";
import { extractPaperQuestions, originTextFor } from "../server/examPaperExtraction.js";
import { EXAM_TAG } from "../server/examQuestionBank.js";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.join(scriptDir, "..", "server", "seedData", "exam408");
const db = openDatabase(process.env.DATABASE_PATH);
migrate(db);

const owner = process.env.TEACHER_USERNAME
  ? db.prepare("SELECT * FROM users WHERE username = ? AND role = 'teacher'").get(process.env.TEACHER_USERNAME)
  : db.prepare("SELECT * FROM users WHERE role = 'teacher' AND (json_extract(profile_json, '$.demoAccount') IS NULL OR json_extract(profile_json, '$.demoAccount') = 0) ORDER BY id LIMIT 1").get();
if (!owner) throw new Error("找不到教师账号，请先 seed:teacher 或用 TEACHER_USERNAME 指定");
console.log(`导入归属：${owner.display_name ?? owner.displayName ?? owner.username}（${owner.username}）`);

const repository = createKnowledgeRepository(db);
const bank = createQuestionBankService({ db, env: process.env });
const summary = [];

for (const file of readdirSync(dataDir).filter((name) => /^\d{4}\.md$/.test(name)).sort()) {
  const paperYear = Number(file.slice(0, 4));
  const title = `${paperYear} 年全国硕士研究生入学统一考试 · 计算机学科专业基础综合（组成原理部分）`;
  const existing = db.prepare("SELECT id FROM kb_documents WHERE student_id = ? AND collection = 'exam-paper' AND paper_year = ? AND title = ?")
    .get(owner.id, paperYear, title);
  if (existing) {
    summary.push({ file, paperYear, status: "已存在，跳过", documentId: existing.id });
    continue;
  }

  const buffer = readFileSync(path.join(dataDir, file));
  const extracted = await extractTextFromBuffer(buffer, "md");
  const chunks = chunkText(extracted);
  const analysis = await analyzeKnowledgeDocument({ title, text: extracted.text });
  const document = repository.createDocument({
    studentId: owner.id,
    title,
    originalName: file,
    fileType: "md",
    fileSize: buffer.length,
    analysis,
    analysisSource: analysis.source,
    chunks,
    collection: "exam-paper",
    paperYear,
  });

  const detail = repository.getDocument(owner.id, document.id);
  const candidates = extractPaperQuestions(detail.chunks ?? [], {
    documentId: document.id,
    title: document.title,
    paperYear: document.paperYear,
  });
  const ready = candidates.filter((candidate) => !candidate.needsReview && candidate.chapterId);
  const needsReview = candidates.filter((candidate) => candidate.needsReview || !candidate.chapterId);
  const result = ready.length
    ? bank.importBatch({
        teacherId: owner.id,
        batchId: `paper-${document.id}`,
        source: "import",
        share: true,
        questions: ready.map((candidate) => ({
          chapterId: candidate.chapterId,
          knowledgePointId: candidate.knowledgePointId || undefined,
          type: candidate.options.length >= 2 ? "choice" : "short_answer",
          stem: candidate.stem,
          options: candidate.options,
          answer: candidate.answer,
          analysis: candidate.analysis,
          examTag: EXAM_TAG,
          origin: originTextFor({ paperYear: document.paperYear, documentTitle: document.title, number: candidate.number, pageNo: candidate.pageNo }),
          sourceDocumentId: document.id,
          sourcePageNo: Number.isInteger(candidate.pageNo) ? candidate.pageNo : null,
          clientKey: `paper-${document.id}-${String(candidate.number).padStart(3, "0")}`,
        })),
      })
    : { imported: 0, skipped: 0, errors: [] };
  summary.push({
    file, paperYear, documentId: document.id,
    total: candidates.length, ready: ready.length, needsReview: needsReview.length,
    imported: result.imported, skipped: result.skipped, errors: result.errors,
    linkedKnowledgePoints: ready.filter((candidate) => candidate.knowledgePointId).length,
  });
}

for (const item of summary) {
  if (item.status) { console.log(`${item.file}：${item.status}（文档 ${item.documentId}）`); continue; }
  console.log(`${item.file}：文档 ${item.documentId} · 提取 ${item.total} 题 · 入库 ${item.imported}（其中 ${item.linkedKnowledgePoints} 题已关联知识点）· 复核 ${item.needsReview} 题待教师在界面确认`);
  if (item.errors?.length) console.log(`  入库失败 ${item.errors.length} 题：${item.errors.map((error) => error.message).join("；")}`);
}
const counts = db.prepare("SELECT exam_tag AS tag, COUNT(*) AS count FROM question_bank WHERE teacher_id = ? AND exam_tag <> '' GROUP BY exam_tag").all(owner.id);
console.log("题库专题统计：", JSON.stringify(counts));
db.close();
