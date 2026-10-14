/**
 * 把「考研真题」专题导入题库（幂等）。
 *
 * 老师反馈的第二个功能：题库里单独做一个「考研真题」区域，并能串联知识点。
 * 本脚本把 server/examQuestionBank.js 中的题目写入正式教师（teacher）的题库，
 * 每题带 exam_tag / origin / knowledge_point_id。
 *
 * 幂等做法沿用题库既有的 client_key 约定：同一题重复导入自动跳过，
 * 因此可以安全地反复执行（例如部署后补题）。
 *
 * 运行：npm run seed:exam
 */
import { createQuestionBankService, normalizeQuestion, EXAM_TAGS } from "./questionBankService.js";
import { EXAM_TAG, EXAM_QUESTIONS } from "./examQuestionBank.js";
import { createClassroomSessionRepository } from "./classroomSessionRepository.js";
import { createClassroomSessionService } from "./classroomSessionService.js";
import { createAssignmentService } from "./assignmentService.js";
import { createAssignmentRepository } from "./assignmentRepository.js";
import { getUserByUsername, migrate, openDatabase, resolveDatabasePath } from "./db.js";

const DEFAULT_TEACHER_USERNAME = "teacher";

export function seedExamQuestions({ databasePath, teacherUsername = DEFAULT_TEACHER_USERNAME } = {}) {
  const resolved = resolveDatabasePath(databasePath);
  const db = openDatabase(resolved);
  migrate(db);

  const teacher = getUserByUsername(db, teacherUsername);
  if (!teacher) {
    db.close();
    throw new Error(`找不到教师账号 ${teacherUsername}，请先执行 npm run seed:teacher`);
  }

  const service = createQuestionBankService({
    db,
    assignmentService: createAssignmentService({ db, repository: createAssignmentRepository(db) }),
  });

  // 逐题校验 + 入库；normalizeQuestion 会拒绝不存在的知识点或章节不匹配的知识点
  const prepared = EXAM_QUESTIONS.map((input, index) => {
    const question = normalizeQuestion({ ...input, examTag: EXAM_TAG }, { indexLabel: `考研真题第 ${index + 1} 题` });
    return { question, clientKey: `exam-408-${String(index + 1).padStart(3, "0")}` };
  });

  const imported = service.importBatch({
    teacherId: teacher.id,
    batchId: "exam-408-v1",
    source: "import",
    questions: prepared.map(({ question, clientKey }) => ({
      ...question,
      clientKey,
      keywords: question.keywords ?? undefined,
    })),
  });

  // 考研真题是给学生练的公共资源，导入后统一置为共享（学生端只暴露 is_shared=1 的题）
  const shared = db.prepare("UPDATE question_bank SET is_shared = 1, published_at = COALESCE(published_at, ?) WHERE teacher_id = ? AND exam_tag = ?")
    .run(new Date().toISOString(), teacher.id, EXAM_TAG);

  // 复核：统计库里真实的专题题数与知识点覆盖
  const total = db.prepare("SELECT COUNT(*) n FROM question_bank WHERE teacher_id = ? AND exam_tag = ?").get(teacher.id, EXAM_TAG).n;
  const coverage = db.prepare("SELECT chapter_id AS chapterId, COUNT(*) n FROM question_bank WHERE teacher_id = ? AND exam_tag = ? GROUP BY chapter_id ORDER BY chapter_id").all(teacher.id, EXAM_TAG);
  const withKnowledgePoint = db.prepare("SELECT COUNT(*) n FROM question_bank WHERE teacher_id = ? AND exam_tag = ? AND knowledge_point_id <> ''").get(teacher.id, EXAM_TAG).n;
  const sharedCount = db.prepare("SELECT COUNT(*) n FROM question_bank WHERE teacher_id = ? AND exam_tag = ? AND is_shared = 1").get(teacher.id, EXAM_TAG).n;
  const tags = db.prepare("SELECT DISTINCT exam_tag AS tag FROM question_bank WHERE teacher_id = ? AND exam_tag <> ''").all(teacher.id).map((row) => row.tag);

  db.close();
  return {
    teacherUsername,
    examTag: EXAM_TAG,
    knownExamTags: EXAM_TAGS,
    submitted: prepared.length,
    imported: imported.imported ?? 0,
    skipped: imported.skipped ?? 0,
    total,
    shared: sharedCount,
    withKnowledgePoint,
    coverage,
    tags,
  };
}

if (process.argv[1] && import.meta.url.replace(/\/+$/, "").endsWith(process.argv[1].replace(/\\/g, "/").replace(/\/+$/, ""))) {
  const databasePath = process.env.DATABASE_PATH ?? "data/classroom.sqlite";
  const teacherUsername = process.env.TEACHER_USERNAME ?? DEFAULT_TEACHER_USERNAME;
  const result = seedExamQuestions({ databasePath, teacherUsername });
  console.log("考研真题导入完成：", JSON.stringify(result, null, 1));
}
