import { teacherOwnsClass } from "./db.js";
import { normalizeLabEventBatch } from "../src/shared/labRunState.js";
import { COURSE_LAB_CHALLENGES } from "../src/courseLabChallenges.js";

export function createLabRunService({ db, repository }) {
  return { createRun, getRun, appendEvents, listTeacherRuns, listCourseLabSubmissions };

  function notFound() { return Object.assign(new Error("实验记录不存在"), { status: 404 }); }
  function createRun({ studentId, courseVersionId, stepId }) {
    const version = findStudentVersion(studentId, courseVersionId);
    const step = version.courseSpec?.steps?.find((item) => item.id === String(stepId));
    if (!step) throw Object.assign(new Error("课程步骤不存在"), { status: 400 });
    return repository.createOrGetRun({ studentId, courseVersionId: version.id, stepId: step.id });
  }
  function getRun({ studentId, runId }) {
    const run = repository.getRun(runId);
    if (!run || run.studentId !== studentId) throw notFound();
    return run;
  }
  function appendEvents({ studentId, runId, payload }) {
    getRun({ studentId, runId });
    const saved = repository.appendEvents(runId, normalizeLabEventBatch(payload));
    if (!saved) throw notFound();
    return saved;
  }
  function listTeacherRuns({ teacherId, classId }) {
    if (!teacherOwnsClass(db, teacherId, classId)) throw notFound();
    return repository.listClassRuns(classId);
  }
  /**
   * 教师查看班级里四项讲义实验的最新提交。
   * 每条带上学生提交时冻结的 snapshot，教师看到的与学生在报告里下载的是同一份数据。
   */
  function listCourseLabSubmissions({ teacherId, classId }) {
    if (!teacherOwnsClass(db, teacherId, classId)) throw notFound();
    const ids = COURSE_LAB_CHALLENGES.map((item) => item.id);
    const rows = db.prepare(`SELECT ca.id, ca.challenge_id AS challengeId, ca.score, ca.passed,
        ca.result_json AS resultJson, ca.elapsed_minutes AS elapsedMinutes, ca.created_at AS createdAt,
        u.id AS studentId, u.display_name AS studentName, u.username
      FROM challenge_attempts ca
      JOIN users u ON u.id = ca.student_id
      LEFT JOIN course_lab_reports r ON r.attempt_id = ca.id
      WHERE (r.class_id = ? OR (r.id IS NULL AND EXISTS (
        SELECT 1 FROM class_members cm WHERE cm.student_id = ca.student_id AND cm.class_id = ?
      ))) AND ca.challenge_id IN (${ids.map(() => "?").join(",")})
      ORDER BY ca.id DESC`).all(classId, classId, ...ids);
    const latest = new Map();
    for (const row of rows) {
      const key = `${row.studentId}:${row.challengeId}`;
      if (latest.has(key)) continue;
      let parsed = null;
      try { parsed = JSON.parse(row.resultJson); } catch { parsed = null; }
      latest.set(key, {
        id: row.id,
        studentId: row.studentId,
        studentName: row.studentName ?? row.username,
        challengeId: row.challengeId,
        reportId: COURSE_LAB_CHALLENGES.find((item) => item.id === row.challengeId)?.reportId ?? null,
        reportTitle: COURSE_LAB_CHALLENGES.find((item) => item.id === row.challengeId)?.reportTitle ?? row.challengeId,
        score: row.score,
        passed: Boolean(row.passed),
        elapsedMinutes: row.elapsedMinutes,
        createdAt: row.createdAt,
        snapshot: parsed?.snapshot ?? null,
        answers: parsed?.answers ?? null,
        errors: parsed?.errors ?? [],
      });
    }
    return [...latest.values()];
  }

  function findStudentVersion(studentId, courseVersionId) {
    const row = db.prepare(`SELECT cv.* FROM course_versions cv
      JOIN course_drafts cd ON cd.id=cv.course_draft_id
      JOIN class_members cm ON cm.class_id=cd.class_id
      WHERE cv.id=? AND cm.student_id=?`).get(courseVersionId, studentId);
    if (!row) throw notFound();
    try { return { ...row, courseSpec: JSON.parse(row.course_spec_json) }; } catch { throw notFound(); }
  }
}
