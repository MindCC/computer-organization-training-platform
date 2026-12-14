/**
 * 考研真题 · 学生刷题服务（2026-10-15）
 *
 * 老师原话是「题库里单独做一个考研真题的部分，串联知识点」——这个功能的**使用者是学生**，
 * 所以本模块提供学生侧能力：按章节/知识点刷题、即时判分、看解析、回到对应课程资源。
 *
 * 三条硬约束：
 * 1. **脱敏返回**：列题时一律不返回正确答案与解析，答案只在提交后随判分结果返回，
 *    否则打开 DevTools 就能看到答案，"刷题"就没意义了。
 * 2. **只暴露共享题**：题库按 teacher_id 归属是教师私有语义，只有 is_shared=1 的题
 *    （考研真题）才对学生可见，绝不顺带泄露教师私有题库。
 * 3. **复用既有判分**：调用 src/assignmentQuestions.js 的 gradeQuestion，
 *    与章节练习/作业同一套口径，避免同一道题在不同入口判出不同结果。
 */
import { Router } from "express";
import { gradeQuestion } from "../src/assignmentQuestions.js";
import { COURSE_CHAPTERS } from "../src/courseChapters.js";
import { knowledgePointOf } from "../src/knowledgePoints.js";

const parse = (value, fallback = {}) => { try { return JSON.parse(value); } catch { return fallback; } };
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
const UPSERT_ANSWER_LIMIT = 2000;

/** 共享真题的基础可见条件（别名 q 指 question_bank）。 */
const SHARED_EXAM_WHERE = "q.is_shared = 1 AND q.exam_tag = '考研真题'";

/**
 * 共享真题查询：左连来源文档取卷子年份，供「溯源」展示。
 * 用 LEFT JOIN 是因为题目也可能来自题库专题（没有来源文档），不能因此丢题。
 */
const SHARED_EXAM_SELECT = `
  SELECT q.*, d.paper_year AS paper_year, d.title AS paper_title
  FROM question_bank q
  LEFT JOIN kb_documents d ON d.id = q.source_document_id
  WHERE ${SHARED_EXAM_WHERE}
`;

/** 题库行 → 学生可见的题面（**不含答案与解析**）。 */
function toStudentQuestion(row, answered) {
  const point = row.knowledge_point_id ? knowledgePointOf(row.knowledge_point_id) : null;
  return {
    id: row.id,
    number: row.id,
    chapterId: row.chapter_id,
    chapterTitle: COURSE_CHAPTERS.find((chapter) => chapter.id === row.chapter_id)?.title ?? row.chapter_id,
    type: row.type,
    stem: row.stem,
    options: parse(row.options_json, []),
    score: row.score,
    origin: row.origin ?? "",
    examTag: row.exam_tag ?? "",
    paperYear: Number.isInteger(row.paper_year) ? row.paper_year : null,
    paperTitle: row.paper_title ?? "",
    // 题目来自哪份卷子：套卷视图按它筛题，比按年份匹配可靠（同年可能有多套）
    sourceDocumentId: Number.isInteger(row.source_document_id) ? row.source_document_id : null,
    knowledgePointId: row.knowledge_point_id ?? "",
    knowledgePointTitle: point?.title ?? "",
    // 答过之后才回填结果，未答时为 null，避免「提前看到对错」
    result: answered ?? null,
  };
}

function clientIdOf(value) {
  if (value == null || value === "") return null;
  if (typeof value !== "string" || !/^[\w-]{8,100}$/.test(value)) fail("提交标识无效，请重新提交");
  return value;
}

/**
 * 把 SQLite 的 UTC 时间字符串换算成上海（UTC+8）日历日，格式 YYYY-MM-DD。
 * 接受 "YYYY-MM-DD HH:MM:SS" 与带 T/Z 的 ISO 形式；无法解析返回 null。
 */
export function shanghaiDayOf(value) {
  const text = String(value ?? "").trim();
  if (!text) return null;
  // SQLite 的 CURRENT_TIMESTAMP 不带时区标记，按 UTC 解析
  const normalized = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(text) && !/[zZ]|[+-]\d{2}:?\d{2}$/.test(text)
    ? `${text.replace(" ", "T")}Z`
    : text;
  const time = Date.parse(normalized);
  if (!Number.isFinite(time)) return null;
  const shanghai = new Date(time + 8 * 3600 * 1000);
  return shanghai.toISOString().slice(0, 10);
}

export function createExamPracticeService({ db }) {
  const sharedQuestionsStmt = db.prepare(`${SHARED_EXAM_SELECT} ORDER BY q.chapter_id, q.id`);
  const questionByIdStmt = db.prepare(`${SHARED_EXAM_SELECT} AND q.id = ?`);
  const attemptsStmt = db.prepare("SELECT * FROM exam_practice_attempts WHERE student_id = ? ORDER BY id ASC");
  const insertAttemptStmt = db.prepare(`
    INSERT INTO exam_practice_attempts
      (student_id, question_id, chapter_id, knowledge_point_id, document_id, answer, correct, earned, max_score, client_submission_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const existingByClientStmt = db.prepare("SELECT * FROM exam_practice_attempts WHERE student_id = ? AND client_submission_id = ?");
  const favoritesStmt = db.prepare("SELECT question_id FROM exam_favorites WHERE student_id = ?");
  const addFavoriteStmt = db.prepare("INSERT OR IGNORE INTO exam_favorites (student_id, question_id) VALUES (?, ?)");
  const removeFavoriteStmt = db.prepare("DELETE FROM exam_favorites WHERE student_id = ? AND question_id = ?");

  /** 该学生已收藏的题目 ID 集合。 */
  function favoriteSetOf(studentId) {
    return new Set(favoritesStmt.all(studentId).map((row) => row.question_id));
  }

  /** 学生当前状态：每题的最新作答 + 统计（章节 / 知识点）。 */
  function stateOf(studentId) {
    const latest = new Map();
    for (const row of attemptsStmt.all(studentId)) latest.set(row.question_id, row);
    return latest;
  }

  function statOf(studentId) {
    const rows = attemptsStmt.all(studentId);
    const latest = new Map();
    for (const row of rows) latest.set(row.question_id, row);
    const byChapter = new Map();
    const byKnowledgePoint = new Map();
    const byPaper = new Map();
    const days = new Set();
    let correct = 0;
    let wrong = 0;
    for (const row of latest.values()) {
      if (row.correct) correct += 1; else wrong += 1;
      const chapter = byChapter.get(row.chapter_id) ?? { chapterId: row.chapter_id, answered: 0, correct: 0 };
      chapter.answered += 1;
      if (row.correct) chapter.correct += 1;
      byChapter.set(row.chapter_id, chapter);
      if (row.knowledge_point_id) {
        const point = byKnowledgePoint.get(row.knowledge_point_id) ?? { knowledgePointId: row.knowledge_point_id, answered: 0, correct: 0 };
        point.answered += 1;
        if (row.correct) point.correct += 1;
        byKnowledgePoint.set(row.knowledge_point_id, point);
      }
      // 卷子进度仍按每题最近一次
      const paperKey = row.document_id ?? 0;
      if (row.document_id) {
        const paper = byPaper.get(paperKey) ?? { documentId: row.document_id, answered: 0, correct: 0 };
        paper.answered += 1;
        if (row.correct) paper.correct += 1;
        byPaper.set(paperKey, paper);
      }
    }

    // 累计练习日：从「全部有效作答」去重，而不是每题最近一次。
    // SQLite 的 CURRENT_TIMESTAMP 存 UTC 字符串，必须显式按 UTC 解析再换算成
    // 上海日历日，不能依赖进程或浏览器时区（否则 23:59 与次日 00:01 会被并成一天）。
    for (const row of rows) {
      const day = shanghaiDayOf(row.created_at);
      if (day) days.add(day);
    }

    // 每份卷子的可练题数（题库里属于该卷的共享真题总数）
    const paperTotals = new Map();
    for (const row of sharedQuestionsStmt.all()) {
      if (!row.source_document_id) continue;
      paperTotals.set(row.source_document_id, (paperTotals.get(row.source_document_id) ?? 0) + 1);
    }
    const papers = [...paperTotals.entries()].map(([documentId, total]) => {
      const done = byPaper.get(documentId) ?? { answered: 0, correct: 0 };
      const meta = db.prepare("SELECT title, paper_year FROM kb_documents WHERE id = ?").get(documentId);
      return {
        documentId,
        title: meta?.title ?? `真题卷 #${documentId}`,
        paperYear: Number.isInteger(meta?.paper_year) ? meta.paper_year : null,
        total,
        answered: done.answered,
        correct: done.correct,
      };
    }).sort((a, b) => (b.paperYear ?? 0) - (a.paperYear ?? 0) || b.documentId - a.documentId);

    const total = sharedQuestionsStmt.all().length;
    return {
      totalAvailable: total,
      answered: latest.size,
      correct,
      wrong,
      accuracy: latest.size ? Number((correct / latest.size).toFixed(3)) : 0,
      // 累计练习天数（全部有效作答按上海日历日去重）。
      // streakDays 为过渡期兼容字段，与 practiceDayCount 同值；将来若要单列
      // 「连续天数」，需另定中断规则，不能复用这个值。
      practiceDayCount: days.size,
      streakDays: days.size,
      favorites: favoriteSetOf(studentId).size,
      byChapter: [...byChapter.values()],
      byKnowledgePoint: [...byKnowledgePoint.values()],
      papers,
    };
  }

  return {
    /** 列题：可选按章节/知识点/关键词/指定题目 ID 过滤；永远不含答案。 */
    list({ studentId, chapterId, knowledgePointId, keyword, ids } = {}) {
      const answered = stateOf(studentId);
      const favoriteIds = favoriteSetOf(studentId);
      const chapterIds = new Set(COURSE_CHAPTERS.map((chapter) => chapter.id));
      let rows = sharedQuestionsStmt.all();
      // 指定题目集合（收藏 / 错题强化）：上限 200，避免超长 IN 查询
      const idFilter = Array.isArray(ids)
        ? new Set(ids.map(Number).filter((value) => Number.isInteger(value) && value > 0).slice(0, 200))
        : null;
      if (idFilter) {
        if (idFilter.size === 0) return { questions: [], stats: statOf(studentId) };
        rows = rows.filter((row) => idFilter.has(row.id));
      }
      if (chapterId && chapterIds.has(chapterId)) rows = rows.filter((row) => row.chapter_id === chapterId);
      if (knowledgePointId) rows = rows.filter((row) => row.knowledge_point_id === knowledgePointId);
      if (keyword) {
        const needle = String(keyword).slice(0, 50);
        rows = rows.filter((row) => row.stem.includes(needle));
      }
      return {
        questions: rows.map((row) => {
          const attempt = answered.get(row.id);
          return {
            ...toStudentQuestion(row, attempt ? { correct: Boolean(attempt.correct), earned: attempt.earned, max: attempt.max_score } : null),
            favorited: favoriteIds.has(row.id),
          };
        }),
        stats: statOf(studentId),
      };
    },

    /**
     * 提交一题：判分 → 记录 → 返回答案与解析（答案只在这里出现）。
     * 幂等：同一 clientSubmissionId 重复提交返回首次结果，不重复计数。
     */
    submit({ studentId, questionId, answer, clientSubmissionId } = {}) {
      const id = Number(questionId);
      if (!Number.isInteger(id) || id <= 0) fail("题目 ID 无效");
      const row = questionByIdStmt.get(id);
      if (!row) fail("题目不存在或未公开", 404);
      if (typeof answer !== "string" || answer.length > UPSERT_ANSWER_LIMIT) fail("答案需为不超过 2000 字的文本");

      const clientId = clientIdOf(clientSubmissionId);
      if (clientId) {
        const existing = existingByClientStmt.get(studentId, clientId);
        if (existing) {
          // 同一次提交号只能对应同一题、同一答案。
          // 换题或改答复用旧 ID 说明是另一次作答（或客户端 bug），
          // 必须冲突而不是回放另一题的判分与解析。
          if (existing.question_id !== row.id || existing.answer !== answer) {
            fail("这次提交与上次内容不同，请检查题目后重新提交", 409);
          }
          // 重复提交：回放首次判分，不重复写记录
          return { ...buildResult(row, existing), repeated: true };
        }
      }

      const question = {
        id: row.id,
        type: row.type,
        answer: parse(row.answer_json, null),
        keywords: row.keywords_json ? parse(row.keywords_json, null) : null,
        score: row.score,
      };
      const graded = gradeQuestion(question, answer);

      insertAttemptStmt.run(
        studentId, row.id, row.chapter_id, row.knowledge_point_id ?? "",
        Number.isInteger(row.source_document_id) ? row.source_document_id : null,
        answer, graded.correct ? 1 : 0, graded.earned, graded.max, clientId,
      );
      const saved = clientId
        ? existingByClientStmt.get(studentId, clientId)
        : db.prepare("SELECT * FROM exam_practice_attempts WHERE student_id = ? ORDER BY id DESC LIMIT 1").get(studentId);
      return buildResult(row, saved);
    },

    /** 单题详情（含进度），仍不含答案。 */
    detail({ studentId, questionId } = {}) {
      const row = questionByIdStmt.get(Number(questionId));
      if (!row) return null;
      const attempt = stateOf(studentId).get(row.id);
      return toStudentQuestion(row, attempt ? { correct: Boolean(attempt.correct), earned: attempt.earned, max: attempt.max_score } : null);
    },

    stats({ studentId } = {}) {
      return statOf(studentId);
    },

    /**
     * 收藏 / 取消收藏。只允许收藏对当前学生可见的共享真题，
     * 否则知道 ID 就能把教师私有题"收藏"进来，等于绕过可见性。
     */
    toggleFavorite({ studentId, questionId, favorite } = {}) {
      const id = Number(questionId);
      if (!Number.isInteger(id) || id <= 0) fail("题目 ID 无效");
      if (!questionByIdStmt.get(id)) fail("题目不存在或未公开", 404);

      const currently = favoriteSetOf(studentId).has(id);
      const next = typeof favorite === "boolean" ? favorite : !currently;
      if (next) addFavoriteStmt.run(studentId, id);
      else removeFavoriteStmt.run(studentId, id);
      return { questionId: id, favorited: next, changed: next !== currently, total: favoriteSetOf(studentId).size };
    },

    /** 学生收藏的题（含题面，仍不含答案）。 */
    favorites({ studentId } = {}) {
      return this.list({ studentId, ids: [...favoriteSetOf(studentId)] });
    },
  };
}

/** 判分结果 + 答案 + 解析 + 该题挂的知识点（用于回跳课程资源）。 */
function buildResult(row, attempt) {
  const point = row.knowledge_point_id ? knowledgePointOf(row.knowledge_point_id) : null;
  return {
    questionId: row.id,
    correct: Boolean(attempt?.correct),
    earned: attempt?.earned ?? 0,
    max: attempt?.max_score ?? row.score,
    referenceAnswer: (() => {
      const raw = parse(row.answer_json, null);
      if (row.type === "truefalse") return String(raw).toLowerCase() === "true" ? "正确" : "错误";
      if (row.type === "fill" && row.keywords_json) {
        const groups = parse(row.keywords_json, []);
        if (Array.isArray(groups) && groups.length) return groups.map((group) => (Array.isArray(group) ? group[0] : group)).join("、");
      }
      return typeof raw === "string" ? raw : String(raw ?? "");
    })(),
    analysis: row.analysis ?? "",
    origin: row.origin ?? "",
    chapterId: row.chapter_id,
    knowledgePointId: row.knowledge_point_id ?? "",
    knowledgePointTitle: point?.title ?? "",
    // 回到课程资源：该知识点关联的实验/演示，供学生"做错了就回去补"
    challengeIds: Array.isArray(point?.challengeIds) ? point.challengeIds : [],
  };
}

export function createExamPracticeRouter({ db, requireRole, role = "student" }) {
  const router = Router();
  const service = createExamPracticeService({ db });
  const guard = requireRole(role);
  const send = (handler) => (req, res, next) => { try { handler(req, res); } catch (error) { next(error); } };

  router.get(`/${role}/exam-practice`, guard, send((req, res) => {
    // ids 支持逗号分隔（收藏/错题强化用它只取指定题目）
    const rawIds = typeof req.query.ids === "string" && req.query.ids
      ? req.query.ids.split(",").map((value) => Number(value.trim())).filter((value) => Number.isInteger(value) && value > 0)
      : null;
    res.json(service.list({
      studentId: req.user.id,
      chapterId: req.query.chapterId,
      knowledgePointId: req.query.knowledgePointId,
      keyword: req.query.keyword,
      ids: rawIds,
    }));
  }));

  router.post(`/${role}/exam-practice/answers`, guard, send((req, res) => {
    const { questionId, answer, clientSubmissionId } = req.body ?? {};
    res.json(service.submit({ studentId: req.user.id, questionId, answer, clientSubmissionId }));
  }));

  router.get(`/${role}/exam-practice/stats`, guard, send((req, res) => {
    res.json(service.stats({ studentId: req.user.id }));
  }));

  /** 收藏列表 */
  router.get(`/${role}/exam-practice/favorites`, guard, send((req, res) => {
    res.json(service.favorites({ studentId: req.user.id }));
  }));

  /** 收藏 / 取消收藏 */
  router.post(`/${role}/exam-practice/favorites`, guard, send((req, res) => {
    const { questionId, favorite } = req.body ?? {};
    res.json(service.toggleFavorite({ studentId: req.user.id, questionId, favorite }));
  }));

  return router;
}
