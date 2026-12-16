import { teacherOwnsClass } from "./db.js";
import { gradeObjectiveAnswer } from "./objectiveGrading.js";
import { questionOf } from '../src/assignmentQuestions.js';
import { normalizeQuestion } from './questionBankService.js';

export function createAssignmentService({ db, repository }) {
  return {
    createAssignment,
    addQuestion,
    addBankQuestions,
    publishAssignment,
    getTeacherAssignments,
    getTeacherAssignmentDetail,
    listTeacherSubmissions,
    getStudentAssignments,
    getStudentAssignmentDetail,
    saveDraft,
    submitStudentAnswers,
    gradeSubmission,
    getStudentSubmissions,
    getClassAnalytics,
    getStudentAnalytics,
  };

  function assignmentNotFound() {
    return Object.assign(new Error("作业不存在"), { status: 404 });
  }

  function getExistingAssignment(assignmentId) {
    const assignment = repository.getById(assignmentId);
    if (!assignment) throw assignmentNotFound();
    return assignment;
  }

  function assertTeacherOwns(assignment, teacherId) {
    if (!teacherOwnsClass(db, teacherId, assignment.class_id)) {
      throw assignmentNotFound();
    }
  }

  function assertStudentCanAccess(assignment, studentId) {
    const member = db.prepare(`
      SELECT 1 FROM class_members
      WHERE class_id = ? AND student_id = ?
    `).get(assignment.class_id, studentId);
    if (!member || assignment.status !== "published") {
      throw assignmentNotFound();
    }
  }

  /** due_at 允许 ISO 字符串或 SQLite CURRENT_TIMESTAMP 两种写法；无法解析时当作没有截止。 */
  function parseDueAt(value) {
    if (!value) return null;
    const text = String(value).trim();
    if (!text) return null;
    const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(text) ? `${text.replace(" ", "T")}Z` : text;
    const date = new Date(normalized);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  function formatDue(date) {
    // 学生看到的是本地日期时间，不是 ISO 串
    return date.toLocaleString("zh-CN", { hour12: false });
  }

  function createAssignment({ teacherId, classId, title, description, dueAt }) {
    if (!teacherOwnsClass(db, teacherId, classId)) throw Object.assign(new Error("班级不存在"), { status: 404 });
    return repository.createAssignment({ classId, teacherId, title, description, dueAt });
  }

  function addQuestion({ teacherId, assignmentId, ...q }) {
    const a = getExistingAssignment(assignmentId);
    assertTeacherOwns(a, teacherId);
    if (a.status !== "draft") throw Object.assign(new Error("已发布的作业不能修改题目"), { status: 400 });
    return repository.addQuestion({ assignmentId, ...q });
  }

  function addBankQuestions({ teacherId, assignmentId, questions }) {
    return db.transaction(() => {
      const assignment = getExistingAssignment(assignmentId);
      assertTeacherOwns(assignment, teacherId);
      if (assignment.status !== 'draft') throw Object.assign(new Error('已发布的作业不能修改题目'), { status: 400 });
      if (!Array.isArray(questions) || questions.length < 1 || questions.length > 1000) {
        throw Object.assign(new Error('请一次选择 1～1000 道题目'), { status: 400 });
      }
      // 只接收题目引用，题干、选项、答案和解析由服务器题库提供。
      const canonical = questions.map((ref, index) => {
        let input;
        if (ref?.source === 'builtin') {
          const original = questionOf(ref.id);
          if (original) input = { ...original, answer: original.type === 'fill' ? original.keywords.map(group => group[0]).join('；') : original.answer };
        } else if (ref?.source === 'bank' && Number.isSafeInteger(ref.id)) {
          const row = db.prepare('SELECT * FROM question_bank WHERE id=? AND teacher_id=?').get(ref.id, teacherId);
          if (row) input = { chapterId: row.chapter_id, type: row.type, stem: row.stem, options: safeJson(row.options_json), answer: safeJson(row.answer_json), analysis: row.analysis, score: row.score };
        }
        if (!input) throw Object.assign(new Error(`第 ${index + 1} 道题目不存在或不属于当前教师，请重新选择`), { status: 400 });
        if (ref.score !== undefined) {
          if (!Number.isInteger(ref.score) || ref.score < 1 || ref.score > 100) throw Object.assign(new Error(`第 ${index + 1} 道题目的分值须为 1～100 的整数`), { status: 400 });
          input.score = ref.score;
        }
        return normalizeQuestion(input);
      });
      const existing = repository.getQuestions(assignmentId);
      const fingerprint = q => JSON.stringify([q.type, q.stem, q.options ?? [], q.answer]);
      const seen = new Set(existing.map(q => fingerprint({ ...q, options: safeJson(q.options_json), answer: safeJson(q.answer_json) })));
      let addedCount = 0, skippedCount = 0;
      let sortOrder = Math.max(0, ...existing.map(q => q.sort_order));
      for (const q of canonical) {
        const key = fingerprint(q);
        if (seen.has(key)) { skippedCount++; continue; }
        repository.addQuestion({ assignmentId, type: q.type, stem: q.stem, options: q.options, answer: q.answer, score: q.score, explanation: q.analysis, sortOrder: ++sortOrder });
        seen.add(key); addedCount++;
      }
      return { assignment: repository.getById(assignmentId), addedCount, skippedCount };
    })();
  }

  function publishAssignment({ teacherId, assignmentId }) {
    const a = getExistingAssignment(assignmentId);
    assertTeacherOwns(a, teacherId);
    const questions = repository.getQuestions(assignmentId);
    if (questions.length === 0) throw Object.assign(new Error("作业至少需要一道题目"), { status: 400 });
    return repository.updateStatus(assignmentId, "published");
  }

  function getTeacherAssignments({ teacherId, classId }) {
    if (!teacherOwnsClass(db, teacherId, classId)) throw Object.assign(new Error("班级不存在"), { status: 404 });
    return repository.listByClass(classId);
  }

  function getTeacherAssignmentDetail({ teacherId, assignmentId }) {
    const assignment = getExistingAssignment(assignmentId);
    assertTeacherOwns(assignment, teacherId);
    return { ...assignment, questions: repository.getQuestions(assignmentId) };
  }

  function listTeacherSubmissions({ teacherId, assignmentId }) {
    const assignment = getExistingAssignment(assignmentId);
    assertTeacherOwns(assignment, teacherId);
    return repository.listSubmissions(assignmentId);
  }

  function getStudentAssignments({ studentId }) {
    return db.prepare(`
      SELECT a.* FROM assignments a
      JOIN class_members cm ON cm.class_id = a.class_id
      WHERE cm.student_id = ? AND a.status = 'published'
      ORDER BY a.id DESC
    `).all(studentId);
  }

  function getStudentAssignmentDetail({ studentId, assignmentId }) {
    const assignment = getExistingAssignment(assignmentId);
    assertStudentCanAccess(assignment, studentId);
    const questions = repository.getQuestions(assignmentId).map((question) => ({
      id: question.id,
      type: question.type,
      stem: question.stem,
      options: safeJson(question.options_json) ?? [],
      score: question.score,
    }));
    const submission = repository.getSubmission(assignmentId, studentId);
    return { ...assignment, questions, submission };
  }

  function saveDraft({ studentId, assignmentId, answers }) {
    const a = getExistingAssignment(assignmentId);
    assertStudentCanAccess(a, studentId);
    const existing = repository.getSubmission(assignmentId, studentId);
    if (existing && existing.status !== "draft") throw Object.assign(new Error("作业已提交，不能再修改草稿"), { status: 400 });
    return repository.upsertSubmission({ assignmentId, studentId, answers });
  }

  function submitStudentAnswers({ studentId, assignmentId, answers }) {
    const a = getExistingAssignment(assignmentId);
    assertStudentCanAccess(a, studentId);
    const existing = repository.getSubmission(assignmentId, studentId);
    if (existing && existing.status !== "draft") throw Object.assign(new Error("作业已提交，不能重复提交"), { status: 400 });
    /**
     * 截止时间（U09）：过了 due_at 一律拒收，并把截止时间回给学生。
     * 旧实现存了 due_at 却从不判断，等于“截止时间”只是摆设——学生交完才发现本不该收。
     * 草稿仍然可以保存，逾期只是不能提交，避免学生连已写内容都保不住。
     */
    const due = parseDueAt(a.due_at);
    if (due && Date.now() > due.getTime()) {
      throw Object.assign(new Error(`作业已于 ${formatDue(due)} 截止，不能再提交。已写内容会保留为草稿。`), {
        status: 409, code: "ASSIGNMENT_CLOSED", dueAt: due.toISOString(),
      });
    }
    const questions = repository.getQuestions(assignmentId);
    const qMap = new Map(questions.map((q) => [q.id, q]));

    // Auto-grade objective questions (choice, truefalse, fill)
    let totalScore = 0;
    const graded = [];
    for (const ans of (answers ?? [])) {
      const q = qMap.get(ans.questionId);
      if (!q) continue;
      const correctAnswer = safeJson(q.answer_json);
      const isCorrect = gradeObjectiveAnswer(q.type, ans.value, correctAnswer);
      // short_answer: manual grading only
      const score = isCorrect ? q.score : 0;
      if (q.type !== "short_answer") {
        totalScore += score;
        graded.push({ questionId: q.id, score, isCorrect });
      } else {
        graded.push({ questionId: q.id, score: null, isCorrect: null });
      }
    }

    // Save answers and persist objective-question scores before deciding whether teacher grading is required.
    const sub = repository.upsertSubmission({ assignmentId, studentId, answers });
    const requiresManualGrade = questions.some((question) => question.type === "short_answer");
    repository.markSubmitted(sub.id, {
      totalScore,
      questionScores: graded,
    });
    if (!requiresManualGrade) {
      repository.gradeSubmission(sub.id, { totalScore, questionScores: graded, feedback: "" });
    }
    return { submission: repository.getSubmission(assignmentId, studentId), autoScore: totalScore };
  }

  function gradeSubmission({ teacherId, submissionId, questionScores, feedback }) {
    const sub = db.prepare("SELECT * FROM student_submissions WHERE id = ?").get(submissionId);
    if (!sub) throw Object.assign(new Error("提交不存在"), { status: 404 });
    if (sub.status !== "submitted") throw Object.assign(new Error("仅已提交作业可以批改"), { status: 400 });
    const a = repository.getById(sub.assignment_id);
    assertTeacherOwns(a, teacherId);

    const questions = repository.getQuestions(a.id);
    const validQuestionIds = new Set(questions.map((question) => question.id));
    const receivedQuestionIds = new Set((questionScores ?? []).map((score) => Number(score?.questionId)));
    if (
      !Array.isArray(questionScores)
      || receivedQuestionIds.size !== questions.length
      || questionScores.some((score) => {
        const question = questions.find((item) => item.id === Number(score?.questionId));
        const value = Number(score?.score);
        return !validQuestionIds.has(Number(score?.questionId)) || !Number.isFinite(value) || value < 0 || value > question.score;
      })
    ) {
      throw Object.assign(new Error("评分包含无效题目或分数"), { status: 400 });
    }
    let total = 0;
    for (const qs of (questionScores ?? [])) {
      total += Number(qs.score);
    }
    return repository.gradeSubmission(submissionId, { totalScore: total, feedback, questionScores });
  }

  function getStudentSubmissions({ studentId }) {
    const rows = db.prepare(`
      SELECT ss.*, a.title AS assignment_title, a.total_score AS assignment_total
      FROM student_submissions ss JOIN assignments a ON a.id = ss.assignment_id
      WHERE ss.student_id = ? ORDER BY ss.id DESC
    `).all(studentId);
    return rows;
  }

  function getClassAnalytics({ teacherId, classId }) {
    if (!teacherOwnsClass(db, teacherId, classId)) throw Object.assign(new Error("班级不存在"), { status: 404 });
    return repository.getClassAnalytics(classId);
  }

  function getStudentAnalytics({ teacherId, studentId, classId }) {
    const membership = db.prepare(`
      SELECT 1 FROM class_members cm JOIN classes c ON c.id = cm.class_id
      WHERE cm.student_id = ? AND c.teacher_id = ? AND (? IS NULL OR c.id = ?)
    `).get(studentId, teacherId, classId, classId);
    if (!membership) throw Object.assign(new Error("学生不存在"), { status: 404 });

    const subs = db.prepare(`
      SELECT ss.*, a.title, a.total_score AS assignment_total_score
      FROM student_submissions ss
      JOIN assignments a ON a.id = ss.assignment_id
      JOIN classes c ON c.id = a.class_id
      WHERE ss.student_id = ?
        AND c.teacher_id = ?
        AND (? IS NULL OR a.class_id = ?)
      ORDER BY ss.submitted_at DESC
    `).all(studentId, teacherId, classId, classId);

    const graded = subs.filter((s) => s.status === "graded" && s.total_score != null);
    return {
      studentId,
      totalAssignments: subs.length,
      gradedCount: graded.length,
      averageScore: graded.length ? Math.round(graded.reduce((x, s) => x + s.total_score, 0) / graded.length) : null,
      submissions: subs.map((s) => ({
        assignmentId: s.assignment_id, title: s.title,
        status: s.status, score: s.total_score, totalScore: s.assignment_total_score,
        submittedAt: s.submitted_at, gradedAt: s.graded_at,
      })),
    };
  }
}

function safeJson(v) { try { return JSON.parse(v); } catch { return v; } }
