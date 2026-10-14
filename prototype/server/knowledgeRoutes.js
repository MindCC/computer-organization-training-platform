/**
 * 知识库（LLMWiki）路由：上传解析 → 分块 → FTS5 索引 → 自动分析 → 检索/列表/详情/删除。
 * 上传机制复用课件上传的模式：express.raw 收二进制 + x-file-name 头传文件名，
 * 鉴权与现有学生端点一致（requireRole("student")）。
 *
 * 2026-10-15 追加「历年真题卷」：文档可声明 collection='exam-paper' 与 paper_year，
 * 于是卷子既可按卷归档/检索，也能反向提取题目写入题库（带出处，可溯源回原卷）。
 */
import express from "express";
import {
  MAX_KNOWLEDGE_FILE_BYTES,
  normalizeKnowledgeDocumentId,
  normalizeKnowledgeFileBody,
  normalizeKnowledgeSearchQuery,
  normalizeKnowledgeUploadName,
} from "./knowledgeValidation.js";
import { extractTextFromBuffer, chunkText, KnowledgeParseError } from "./knowledgeText.js";
import { analyzeKnowledgeDocument } from "./knowledgeAnalysis.js";
import { buildFtsMatchQuery, createKnowledgeRepository } from "./knowledgeRepository.js";
import { EXAM_TAG } from "./examQuestionBank.js";
import { extractPaperQuestions, originTextFor } from "./examPaperExtraction.js";

// 前端统一用 octet-stream 上传（服务端只认扩展名）；同时兼容直传真实 MIME 的调用方。
const UPLOAD_MIME_TYPES = [
  "application/octet-stream",
  "text/plain",
  "text/markdown",
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
];

export function createKnowledgeRouter({ db, requireRole, role='student', questionBankService = null }) {
  const router = express.Router();
  const repository = createKnowledgeRepository(db);
  // Teacher materials are owned by their account ID using the same document store.
  const requireOwner = requireRole(role);

  router.post(
    `/${role}/knowledge/upload`,
    requireOwner,
    express.raw({ type: UPLOAD_MIME_TYPES, limit: MAX_KNOWLEDGE_FILE_BYTES }),
    async (req, res, next) => {
      try {
        const nameCheck = normalizeKnowledgeUploadName(req.get("x-file-name"));
        if (!nameCheck.ok) return res.status(nameCheck.status).json({ error: nameCheck.error });
        const bodyCheck = normalizeKnowledgeFileBody(req.body);
        if (!bodyCheck.ok) return res.status(bodyCheck.status).json({ error: bodyCheck.error });

        let extracted;
        try {
          extracted = await extractTextFromBuffer(bodyCheck.buffer, nameCheck.fileType);
        } catch (error) {
          if (error instanceof KnowledgeParseError) {
            return res.status(422).json({ error: `无法解析该文件：${error.message}` });
          }
          throw error;
        }
        const chunks = chunkText(extracted);
        if (chunks.length === 0) {
          return res.status(422).json({ error: "未能从文件中提取到有效文本" });
        }

        const analysis = await analyzeKnowledgeDocument({ title: nameCheck.title, text: extracted.text });
        // 历年真题卷：提交方用请求头声明归类与年份，非法值一律退回普通资料
        const collection = req.get("x-paper-collection") === "exam-paper" ? "exam-paper" : "general";
        const rawYear = Number(req.get("x-paper-year"));
        const paperYear = Number.isInteger(rawYear) && rawYear >= 1950 && rawYear <= 2100 ? rawYear : null;
        const document = repository.createDocument({
          studentId: req.user.id,
          title: nameCheck.title,
          originalName: nameCheck.originalName,
          fileType: nameCheck.fileType,
          fileSize: bodyCheck.buffer.length,
          analysis,
          analysisSource: analysis.source,
          chunks,
          collection,
          paperYear,
        });
        res.status(201).json({
          document,
          truncated: extracted.truncated === true,
        });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(`/${role}/knowledge/documents`, requireOwner, (req, res) => {
    const collection = req.query.collection === "exam-paper" ? "exam-paper" : undefined;
    res.json({ documents: repository.listDocuments(req.user.id, { collection }) });
  });

  router.get(`/${role}/knowledge/documents/:id`, requireOwner, (req, res) => {
    const idCheck = normalizeKnowledgeDocumentId(req.params.id);
    if (!idCheck.ok) return res.status(idCheck.status).json({ error: idCheck.error });
    const document = repository.getDocument(req.user.id, idCheck.id);
    if (!document) return res.status(404).json({ error: "文档不存在" });
    res.json({ document });
  });

  router.delete(`/${role}/knowledge/documents/:id`, requireOwner, (req, res) => {
    const idCheck = normalizeKnowledgeDocumentId(req.params.id);
    if (!idCheck.ok) return res.status(idCheck.status).json({ error: idCheck.error });
    if (!repository.deleteDocument(req.user.id, idCheck.id)) {
      return res.status(404).json({ error: "文档不存在" });
    }
    res.json({ ok: true });
  });

  router.get(`/${role}/knowledge/search`, requireOwner, (req, res) => {
    const queryCheck = normalizeKnowledgeSearchQuery(req.query.q);
    if (!queryCheck.ok) return res.status(queryCheck.status).json({ error: queryCheck.error });
    const matchQuery = buildFtsMatchQuery(queryCheck.query);
    const hits = repository.search(req.user.id, matchQuery);
    res.json({ query: queryCheck.query, hits });
  });

  /* ---------------- 历年真题卷（学生只读浏览，2026-10-15） ----------------
   * 真题卷是给学生刷题用的公共资料，因此学生也能看卷子原文（只读）。
   * 只暴露 exam-paper 集合，普通私有资料不在范围内。
   */
  router.get(`/${role}/knowledge/exam-papers`, requireOwner, (req, res) => {
    res.json({ papers: repository.listPublicPapers() });
  });

  router.get(`/${role}/knowledge/exam-papers/:id`, requireOwner, (req, res) => {
    const idCheck = normalizeKnowledgeDocumentId(req.params.id);
    if (!idCheck.ok) return res.status(idCheck.status).json({ error: idCheck.error });
    const papers = repository.listPublicPapers();
    const paper = papers.find((item) => item.id === idCheck.id);
    if (!paper) return res.status(404).json({ error: "真题卷不存在" });
    // getDocument 需要归属账号；公开卷子可能属于教师，因此这里直接按 ID 取正文
    const detail = repository.getPublicPaper(idCheck.id);
    if (!detail) return res.status(404).json({ error: "真题卷不存在" });
    res.json({ paper: detail });
  });

  /* ---------------- 历年真题卷：反向提取（2026-10-15） ----------------
   * 卷子存在知识库里（分块 + FTS5），这里把卷子里的题目反向提取成题库候选题。
   * 提取是确定性的本地解析（不调模型），结果是候选，教师复核后才入库。
   */

  /** 读取一份卷子并提取候选题；不写库。 */
  router.get(`/${role}/knowledge/documents/:id/questions`, requireOwner, (req, res) => {
    const idCheck = normalizeKnowledgeDocumentId(req.params.id);
    if (!idCheck.ok) return res.status(idCheck.status).json({ error: idCheck.error });
    const document = repository.getDocument(req.user.id, idCheck.id);
    if (!document) return res.status(404).json({ error: "文档不存在" });
    const candidates = extractPaperQuestions(document.chunks ?? [], {
      documentId: document.id,
      title: document.title,
      paperYear: document.paperYear,
    });
    res.json({
      document: {
        id: document.id, title: document.title, collection: document.collection,
        paperYear: document.paperYear, chunkCount: document.chunkCount,
      },
      candidates,
      summary: {
        total: candidates.length,
        ready: candidates.filter((candidate) => !candidate.needsReview && candidate.chapterId).length,
        needsReview: candidates.filter((candidate) => candidate.needsReview).length,
        unclassified: candidates.filter((candidate) => !candidate.chapterId).length,
      },
    });
  });

  /** 把教师勾选并复核过的候选题写入题库（幂等：同一卷同一题只入一次）。 */
  router.post(`/${role}/knowledge/documents/:id/questions`, requireOwner, (req, res, next) => {
    try {
      if (!questionBankService) return res.status(503).json({ error: "题库服务不可用" });
      const idCheck = normalizeKnowledgeDocumentId(req.params.id);
      if (!idCheck.ok) return res.status(idCheck.status).json({ error: idCheck.error });
      const document = repository.getDocument(req.user.id, idCheck.id);
      if (!document) return res.status(404).json({ error: "文档不存在" });

      const items = Array.isArray(req.body?.questions) ? req.body.questions : null;
      if (!items || items.length === 0) return res.status(400).json({ error: "请选择要入库的题目" });
      if (items.length > 100) return res.status(400).json({ error: "单次最多入库 100 题" });

      const questions = items.map((item, index) => ({
        ...item,
        // 出处与溯源由服务端统一生成：不信任客户端传来的文档归属，避免挂错卷子
        examTag: EXAM_TAG,
        origin: originTextFor({
          paperYear: document.paperYear,
          documentTitle: document.title,
          number: item.number,
          pageNo: item.pageNo,
        }),
        sourceDocumentId: document.id,
        sourcePageNo: Number.isInteger(item.pageNo) ? item.pageNo : null,
        clientKey: `paper-${document.id}-${String(item.number ?? index + 1).padStart(3, "0")}`,
      }));

      const result = questionBankService.importBatch({
        teacherId: req.user.id,
        batchId: `paper-${document.id}`,
        source: "import",
        questions,
        // 从卷子提取的真题直接共享给学生刷题；教师私有题不受影响
        share: true,
      });
      res.status(201).json({ result, documentId: document.id });
    } catch (error) { next(error); }
  });

  return router;
}
