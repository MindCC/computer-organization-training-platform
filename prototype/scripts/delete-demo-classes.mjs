import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
const require = createRequire("E:/workspace/composition-principle-platform/prototype/package.json");
const Database = require("better-sqlite3");

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dbPath = process.env.CLASSROOM_DB_PATH || path.join(root, "data", "classroom.sqlite");
const db = new Database(dbPath);
const backupDir = path.join(root, "data", "backups");
fs.mkdirSync(backupDir, { recursive: true });
const backupPath = path.join(backupDir, `classroom-before-demo-class-delete-${Date.now()}.sqlite`);
await db.backup(backupPath);
console.log(`已备份数据库：${backupPath}`);

const demo = db.prepare("SELECT id FROM users WHERE username = 'demo-teacher'").get();
if (!demo) throw new Error("未找到 demo-teacher");
const keepNames = new Set(["计算机组成原理1班", "计算机组成原理2班"]);
const targets = db.prepare("SELECT id, name FROM classes WHERE teacher_id = ?").all(demo.id).filter(row => !keepNames.has(row.name));
if (!targets.length) {
  console.log("没有需要删除的班级");
  process.exit(0);
}
const ids = targets.map(row => row.id);
const placeholders = ids.map(() => "?").join(",");
const idList = (table, column = "class_id") => db.prepare(`SELECT id FROM ${table} WHERE ${column} IN (${placeholders})`).all(...ids).map(row => row.id);
const inList = (rows) => rows.length ? rows.map(() => "?").join(",") : "NULL";
const delIn = (table, column, rows) => {
  if (!rows.length) return 0;
  return db.prepare(`DELETE FROM ${table} WHERE ${column} IN (${inList(rows)})`).run(...rows).changes;
};

const assignmentIds = idList("assignments");
const sessionIds = idList("classroom_sessions");
const draftIds = idList("course_drafts");
const uploadIds = idList("courseware_uploads");
const coachTaskIds = idList("learning_coach_tasks");
const coachRunIds = idList("learning_coach_runs");
const projectIds = idList("team_projects");
const reportIds = idList("teacher_assistant_reports");
const questionIds = db.prepare(`SELECT id FROM assignment_questions WHERE assignment_id IN (${inList(assignmentIds)})`).all(...assignmentIds).map(row => row.id);
const submissionIds = db.prepare(`SELECT id FROM student_submissions WHERE assignment_id IN (${inList(assignmentIds)})`).all(...assignmentIds).map(row => row.id);

let deleted = 0;
db.pragma("foreign_keys = OFF");
db.transaction(() => {
  // 子表先删，避免留下悬空记录。
  deleted += delIn("assignment_questions", "assignment_id", assignmentIds);
  deleted += delIn("assignment_reviews", "question_id", questionIds);
  deleted += delIn("student_submissions", "assignment_id", assignmentIds);
  deleted += delIn("submission_answers", "submission_id", submissionIds);
  deleted += delIn("classroom_stage_events", "session_id", sessionIds);
  deleted += delIn("classroom_stage_ai_answers", "session_id", sessionIds);
  deleted += delIn("student_session_states", "session_id", sessionIds);
  deleted += delIn("course_versions", "course_draft_id", draftIds);
  deleted += delIn("courseware_page_notes", "courseware_id", uploadIds);
  deleted += delIn("learning_coach_events", "run_id", coachRunIds);
  deleted += delIn("task_assistant_decisions", "report_id", reportIds);
  deleted += delIn("project_milestone_submissions", "team_project_id", projectIds);
  deleted += delIn("project_team_members", "team_id", db.prepare(`SELECT id FROM project_teams WHERE team_project_id IN (${inList(projectIds)})`).all(...projectIds).map(row => row.id));
  deleted += delIn("project_teams", "team_project_id", projectIds);

  for (const table of [
    "assignments", "classroom_sessions", "course_drafts", "courseware_uploads",
    "learning_coach_runs", "learning_coach_sources", "learning_coach_tasks",
    "study_bonus_reviews", "study_engagement_policies", "task_library_publications",
    "teacher_assistant_reports", "team_projects", "class_members", "class_teacher_access",
  ]) {
    deleted += db.prepare(`DELETE FROM ${table} WHERE class_id IN (${placeholders})`).run(...ids).changes;
  }
  deleted += db.prepare(`DELETE FROM classes WHERE id IN (${placeholders})`).run(...ids).changes;
})();
db.pragma("foreign_keys = ON");
console.log(`已删除 ${targets.length} 个班级及其关联记录（共 ${deleted} 行）：`);
for (const row of targets) console.log(`- ${row.name} (#${row.id})`);
console.log("保留的演示班级：", db.prepare("SELECT id, name FROM classes WHERE teacher_id = ?").all(demo.id));
db.close();
