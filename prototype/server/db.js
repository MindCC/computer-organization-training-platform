import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { LEARNING_ITEMS, buildInitialLearningProgress, recordAttempt, summarizeLearning } from "../src/platformLogic.js";
import { HARDWARE_GAME_CASES, summarizeHardwareGameAttempts } from "../src/hardwareGame.js";
import { reconcileDependencyLocks } from "../src/challengeDependencies.js";
import { sanitizeProfile } from "./security.js";
import { ensureShopServiceTables } from './shopServiceRoutes.js';
import { ensureMindMapTables } from './mindMapRepository.js';
import { ensurePhotoMistakeTables } from './photoMistakeRepository.js';
import { migrateLearningCoach } from './learningCoachRepository.js';
import { migrateStudyWorkspace } from './studyWorkspace.js';
import { migrateStudyRecommendations } from './studyRecommendationRepository.js';
import { migrateStudyEngagement } from './studyEngagementRepository.js';
import { ensureValueAddedEvaluationTables } from './valueAddedEvaluationRepository.js';
import { migratePhase2 } from './xiaoxin/migratePhase2.js';
import { migratePhase3 } from './xiaoxin/migratePhase3.js';

const DEFAULT_DATABASE_PATH = path.resolve("data/classroom.sqlite");

export function resolveDatabasePath(input = process.env.DATABASE_PATH) {
  if (!input || input === ":memory:") return input ?? DEFAULT_DATABASE_PATH;
  return path.resolve(input);
}

export function openDatabase(databasePath = process.env.DATABASE_PATH) {
  const resolvedPath = resolveDatabasePath(databasePath);
  if (resolvedPath && resolvedPath !== ":memory:") {
    fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
  }
  let db;
  try {
    db = new Database(resolvedPath ?? DEFAULT_DATABASE_PATH);
  } catch (error) {
    if (error?.code === "ERR_DLOPEN_FAILED" || /NODE_MODULE_VERSION/.test(error?.message ?? "")) {
      throw new Error(
        "better-sqlite3 原生模块与当前 Node 版本不匹配（NODE_MODULE_VERSION 不一致）。\n" +
          `当前运行时：Node ${process.version}（ABI ${process.versions.modules}）。\n` +
          "修复方式：切换到安装依赖时所用的 Node 版本（见 .nvmrc），然后重新安装：\n" +
          "  rm -rf node_modules/better-sqlite3/build && npm rebuild better-sqlite3\n" +
          "若无编译工具链，请改用与 node_modules 内预编译产物一致的 Node 版本运行。\n" +
          `原始错误：${error.message}`,
      );
    }
    throw error;
  }
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  return db;
}

export function migrate(db) {
  migrateAdministratorRole(db);
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('teacher', 'student', 'admin')),
      password_hash TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
      profile_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS classes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      teacher_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
      archived_at TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS class_members (
      class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      joined_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (class_id, student_id)
    );

    CREATE TABLE IF NOT EXISTS student_progress (
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      challenge_id TEXT NOT NULL,
      status TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      errors_json TEXT NOT NULL DEFAULT '[]',
      completed_at TEXT,
      best_score INTEGER NOT NULL DEFAULT 0,
      time_spent_minutes INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (student_id, challenge_id)
    );

    CREATE TABLE IF NOT EXISTS challenge_attempts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      challenge_id TEXT NOT NULL,
      score INTEGER NOT NULL DEFAULT 0,
      passed INTEGER NOT NULL DEFAULT 0,
      errors_json TEXT NOT NULL DEFAULT '[]',
      result_json TEXT NOT NULL DEFAULT '{}',
      elapsed_minutes INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS course_lab_reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      class_id INTEGER,
      lab_id TEXT NOT NULL,
      filename TEXT NOT NULL,
      size INTEGER NOT NULL DEFAULT 0,
      score INTEGER NOT NULL DEFAULT 0,
      passed INTEGER NOT NULL DEFAULT 0,
      content BLOB NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS course_lab_progress (
      class_id INTEGER NOT NULL,
      student_id INTEGER NOT NULL,
      lab_id TEXT NOT NULL,
      stage TEXT NOT NULL,
      wired INTEGER NOT NULL,
      wire_total INTEGER NOT NULL,
      filled INTEGER NOT NULL,
      field_total INTEGER NOT NULL,
      PRIMARY KEY (class_id, student_id, lab_id),
      FOREIGN KEY (class_id, student_id) REFERENCES class_members(class_id, student_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS notes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      tag TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS courseware_uploads (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      owner_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      class_id INTEGER REFERENCES classes(id) ON DELETE CASCADE,
      visibility TEXT NOT NULL CHECK (visibility IN ('class', 'private')),
      original_name TEXT NOT NULL,
      storage_key TEXT NOT NULL UNIQUE,
      html_entry TEXT,
      slide_count INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL CHECK (status IN ('processing', 'ready', 'failed')),
      error_message TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_courseware_uploads_class ON courseware_uploads(class_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_courseware_uploads_owner ON courseware_uploads(owner_user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS courseware_page_notes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      courseware_id INTEGER NOT NULL REFERENCES courseware_uploads(id) ON DELETE CASCADE,
      page_number INTEGER NOT NULL CHECK (page_number > 0),
      author_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      visibility TEXT NOT NULL CHECK (visibility IN ('class', 'private')),
      content TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_courseware_page_notes ON courseware_page_notes(courseware_id, page_number);

    CREATE TABLE IF NOT EXISTS sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      ip_address TEXT,
      user_agent TEXT,
      last_active_at TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
    CREATE INDEX IF NOT EXISTS idx_class_members_student_id ON class_members(student_id);
    CREATE INDEX IF NOT EXISTS idx_attempts_student_id ON challenge_attempts(student_id);

    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_user_id INTEGER,
      actor_role TEXT,
      action TEXT NOT NULL,
      target_type TEXT,
      target_id TEXT,
      metadata_json TEXT,
      ip_address TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_audit_logs_actor ON audit_logs(actor_user_id);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs(action);

    CREATE TABLE IF NOT EXISTS classroom_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
      teacher_id INTEGER NOT NULL REFERENCES users(id),
      template_key TEXT NOT NULL,
      template_version INTEGER NOT NULL,
      title TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('draft', 'live', 'paused', 'ended')),
      duration_minutes INTEGER NOT NULL,
      pass_score INTEGER NOT NULL,
      allow_makeup INTEGER NOT NULL DEFAULT 0,
      config_json TEXT NOT NULL,
      report_json TEXT,
      started_at TEXT,
      active_started_at TEXT,
      accumulated_active_seconds INTEGER NOT NULL DEFAULT 0,
      paused_at TEXT,
      ended_at TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS student_session_states (
      session_id INTEGER NOT NULL REFERENCES classroom_sessions(id) ON DELETE CASCADE,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      status TEXT NOT NULL CHECK (status IN ('not_started', 'in_progress', 'completed')),
      current_stage_index INTEGER NOT NULL DEFAULT 0,
      xp INTEGER NOT NULL DEFAULT 0,
      stars INTEGER NOT NULL DEFAULT 0,
      streak INTEGER NOT NULL DEFAULT 0,
      result_json TEXT,
      entered_at TEXT,
      last_activity_at TEXT,
      completed_at TEXT,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (session_id, student_id)
    );

    CREATE TABLE IF NOT EXISTS assignments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
      teacher_id INTEGER NOT NULL REFERENCES users(id),
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      question_count INTEGER NOT NULL DEFAULT 0,
      total_score INTEGER NOT NULL DEFAULT 100,
      due_at TEXT,
      status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'closed')),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS assignment_questions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      assignment_id INTEGER NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
      sort_order INTEGER NOT NULL DEFAULT 0,
      type TEXT NOT NULL CHECK (type IN ('choice', 'truefalse', 'fill', 'short_answer')),
      stem TEXT NOT NULL,
      options_json TEXT NOT NULL DEFAULT '[]',
      answer_json TEXT NOT NULL,
      score INTEGER NOT NULL DEFAULT 10,
      explanation TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS student_submissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      assignment_id INTEGER NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'graded')),
      total_score INTEGER,
      feedback TEXT,
      submitted_at TEXT,
      graded_at TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(assignment_id, student_id)
    );

    CREATE TABLE IF NOT EXISTS submission_answers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      submission_id INTEGER NOT NULL REFERENCES student_submissions(id) ON DELETE CASCADE,
      question_id INTEGER NOT NULL REFERENCES assignment_questions(id) ON DELETE CASCADE,
      answer_json TEXT NOT NULL,
      score INTEGER,
      is_correct INTEGER,
      UNIQUE(submission_id, question_id)
    );

    CREATE INDEX IF NOT EXISTS idx_assignments_class ON assignments(class_id);
    CREATE INDEX IF NOT EXISTS idx_submissions_student ON student_submissions(student_id);
    CREATE INDEX IF NOT EXISTS idx_submissions_assignment ON student_submissions(assignment_id);

    -- 教师题库：手工录入 / 批量导入 / 内置题库 / 知识库 AI 出题均可入库；
    -- client_key 是幂等键（导入批次号:序号 或内置题 id），重复导入自动跳过。
    CREATE TABLE IF NOT EXISTS question_bank (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      teacher_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      chapter_id TEXT NOT NULL,
      type TEXT NOT NULL CHECK (type IN ('choice', 'truefalse', 'fill', 'short_answer')),
      stem TEXT NOT NULL,
      options_json TEXT NOT NULL DEFAULT '[]',
      answer_json TEXT NOT NULL,
      keywords_json TEXT,
      analysis TEXT NOT NULL DEFAULT '',
      score INTEGER NOT NULL DEFAULT 10,
      source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'import', 'ai', 'builtin')),
      import_batch TEXT,
      client_key TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(teacher_id, client_key)
    );

    CREATE INDEX IF NOT EXISTS idx_question_bank_teacher ON question_bank(teacher_id, chapter_id, type);

    CREATE TABLE IF NOT EXISTS course_drafts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      teacher_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      summary TEXT NOT NULL DEFAULT '',
      learning_objectives_json TEXT NOT NULL,
      guide_challenge_id TEXT NOT NULL DEFAULT 'computer-components',
      guide_script_json TEXT NOT NULL,
      assignment_outline_json TEXT NOT NULL DEFAULT '{}',
      project_outline_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      published_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_course_drafts_class ON course_drafts(class_id, id DESC);

    CREATE TABLE IF NOT EXISTS course_versions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      course_draft_id INTEGER NOT NULL REFERENCES course_drafts(id) ON DELETE RESTRICT,
      course_key TEXT NOT NULL,
      revision INTEGER NOT NULL,
      schema_version INTEGER NOT NULL,
      course_spec_json TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(course_key, revision),
      UNIQUE(course_draft_id, revision)
    );
    CREATE INDEX IF NOT EXISTS idx_course_versions_draft ON course_versions(course_draft_id, revision DESC);

    CREATE TABLE IF NOT EXISTS lab_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      course_version_id INTEGER NOT NULL REFERENCES course_versions(id) ON DELETE RESTRICT,
      step_id TEXT NOT NULL,
      state_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(student_id, course_version_id, step_id)
    );
    CREATE INDEX IF NOT EXISTS idx_lab_runs_student ON lab_runs(student_id, id DESC);

    CREATE TABLE IF NOT EXISTS lab_run_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lab_run_id INTEGER NOT NULL REFERENCES lab_runs(id) ON DELETE CASCADE,
      sequence INTEGER NOT NULL,
      event_id TEXT NOT NULL,
      type TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(lab_run_id, sequence),
      UNIQUE(lab_run_id, event_id)
    );
    CREATE INDEX IF NOT EXISTS idx_lab_run_events_run ON lab_run_events(lab_run_id, sequence);

    CREATE TABLE IF NOT EXISTS assembly_practice_documents (
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      case_id TEXT NOT NULL,
      revision INTEGER NOT NULL,
      document_json TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (student_id, case_id)
    );
    CREATE TABLE IF NOT EXISTS assembly_practice_operations (
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      case_id TEXT NOT NULL,
      operation_id TEXT NOT NULL,
      request_hash TEXT NOT NULL,
      revision INTEGER NOT NULL,
      PRIMARY KEY (student_id, case_id, operation_id)
    );

    CREATE TABLE IF NOT EXISTS cpu_practice_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      state_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS cpu_practice_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      cpu_practice_run_id INTEGER NOT NULL REFERENCES cpu_practice_runs(id) ON DELETE CASCADE,
      sequence INTEGER NOT NULL,
      event_id TEXT NOT NULL,
      type TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(cpu_practice_run_id, sequence),
      UNIQUE(cpu_practice_run_id, event_id)
    );
    CREATE INDEX IF NOT EXISTS idx_cpu_practice_events_run ON cpu_practice_events(cpu_practice_run_id, sequence);

    CREATE TABLE IF NOT EXISTS team_projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      course_draft_id INTEGER NOT NULL UNIQUE REFERENCES course_drafts(id) ON DELETE CASCADE,
      class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      milestones_json TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_team_projects_class ON team_projects(class_id, id DESC);

    CREATE TABLE IF NOT EXISTS project_teams (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      team_project_id INTEGER NOT NULL REFERENCES team_projects(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(team_project_id, name)
    );
    CREATE INDEX IF NOT EXISTS idx_project_teams_project ON project_teams(team_project_id);

    CREATE TABLE IF NOT EXISTS project_team_members (
      team_id INTEGER NOT NULL REFERENCES project_teams(id) ON DELETE CASCADE,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL,
      joined_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY(team_id, student_id)
    );
    CREATE INDEX IF NOT EXISTS idx_project_team_members_student ON project_team_members(student_id);

    CREATE TABLE IF NOT EXISTS project_milestone_submissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      team_project_id INTEGER NOT NULL REFERENCES team_projects(id) ON DELETE CASCADE,
      milestone_id TEXT NOT NULL,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      reflection TEXT NOT NULL DEFAULT '',
      evidence_url TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'reviewed')),
      client_submission_id TEXT,
      teacher_feedback TEXT NOT NULL DEFAULT '',
      submitted_at TEXT,
      reviewed_at TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(team_project_id, milestone_id, student_id)
    );
    CREATE INDEX IF NOT EXISTS idx_project_submissions_project ON project_milestone_submissions(team_project_id, status);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_project_submission_client
      ON project_milestone_submissions(student_id, client_submission_id)
      WHERE client_submission_id IS NOT NULL;
  `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS demo_attempts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      demo_id TEXT NOT NULL,
      score INTEGER NOT NULL DEFAULT 0,
      total INTEGER NOT NULL DEFAULT 0,
      correct INTEGER NOT NULL DEFAULT 0,
      errors_json TEXT NOT NULL DEFAULT '[]',
      elapsed_minutes INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_demo_attempts_student ON demo_attempts(student_id, demo_id, created_at DESC);
  `);
  ensureColumn(db, 'demo_attempts', 'questions_json', "TEXT NOT NULL DEFAULT '[]'");
  ensureColumn(db, 'demo_attempts', 'client_submission_id', 'TEXT');
  // 考研真题 / 知识点串联（2026-10-15）：
  //   exam_tag   题目归类标签，如「考研真题」；空串表示普通题目
  //   origin     出处（年份·卷别·题号，或「自编·考点对标」），用于溯源
  //   knowledge_point_id  关联 8 章 91 个知识点，使真题与课程资源能互相跳转
  // 刻意不改 source：它带 CHECK 约束（改它要重建整张表），标签字段表达力更强。
  ensureColumn(db, 'question_bank', 'exam_tag', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'question_bank', 'origin', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'question_bank', 'knowledge_point_id', "TEXT NOT NULL DEFAULT ''");
  // 历年真题卷（2026-10-15，老师反馈的第三个功能）的文档侧元数据在迁移末尾再补
  // （kb_documents 表在本次 migrate 中较晚创建，此处只补题库侧的溯源列）。
  // 溯源用：题目记录它出自哪份文档的哪一页/哪一块，于是"从卷子提取出来的题"
  // 能反向点回原卷；卷子被删时置空而不是连带删题（题目本身仍可独立存在）。
  ensureColumn(db, 'question_bank', 'source_document_id', "INTEGER");
  ensureColumn(db, 'question_bank', 'source_page_no', "INTEGER");
  // 学生刷题（2026-10-15）：题库按 teacher_id 归属是"教师私有"语义，但考研真题
  // 是要给全体学生练的公共资源。用共享标记区分，而不是把题目复制到另一张表——
  // 同一行只有一份答案，不存在两处不一致的风险。共享题在服务端一律脱敏返回（去掉答案）。
  ensureColumn(db, 'question_bank', 'is_shared', "INTEGER NOT NULL DEFAULT 0");
  ensureColumn(db, 'question_bank', 'published_at', "TEXT");
  db.exec("CREATE INDEX IF NOT EXISTS idx_question_bank_shared ON question_bank(is_shared, exam_tag, chapter_id)");
  // 学生真题练习记录（每题一行，幂等按键 student_id + question_id + client_submission_id）
  db.exec(`
    CREATE TABLE IF NOT EXISTS exam_practice_attempts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL,
      question_id INTEGER NOT NULL,
      chapter_id TEXT NOT NULL,
      knowledge_point_id TEXT NOT NULL DEFAULT '',
      answer TEXT NOT NULL DEFAULT '',
      correct INTEGER NOT NULL DEFAULT 0,
      earned INTEGER NOT NULL DEFAULT 0,
      max_score INTEGER NOT NULL DEFAULT 0,
      client_submission_id TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_exam_practice_student ON exam_practice_attempts(student_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_exam_practice_question ON exam_practice_attempts(student_id, question_id);
  `);
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_exam_practice_client ON exam_practice_attempts(student_id, client_submission_id) WHERE client_submission_id IS NOT NULL");
  // 记录题目来自哪份卷子，用于「真题套卷」按卷显示进度
  ensureColumn(db, 'exam_practice_attempts', 'document_id', "INTEGER");
  // 试题收藏（2026-10-15，按刷题软件的高频功能补）：学生自己收藏要反复看的题。
  // 只存引用，答案仍来自 question_bank 那一行，不存在副本漂移。
  db.exec(`
    CREATE TABLE IF NOT EXISTS exam_favorites (
      student_id INTEGER NOT NULL,
      question_id INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (student_id, question_id)
    );
    CREATE INDEX IF NOT EXISTS idx_exam_favorites_student ON exam_favorites(student_id, created_at DESC);
  `);
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_demo_submission_client ON demo_attempts(student_id, client_submission_id) WHERE client_submission_id IS NOT NULL');
  db.exec(`
    CREATE TABLE IF NOT EXISTS chapter_practice_attempts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      chapter_id TEXT NOT NULL,
      client_submission_id TEXT NOT NULL,
      answers_json TEXT NOT NULL,
      results_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(student_id, client_submission_id)
    );
    CREATE INDEX IF NOT EXISTS idx_chapter_practice_student ON chapter_practice_attempts(student_id, id);
    CREATE TABLE IF NOT EXISTS assignment_reviews (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      question_id INTEGER NOT NULL REFERENCES assignment_questions(id) ON DELETE CASCADE,
      client_submission_id TEXT NOT NULL,
      answer_json TEXT NOT NULL,
      is_correct INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(student_id, client_submission_id)
    );
    CREATE INDEX IF NOT EXISTS idx_assignment_reviews_student ON assignment_reviews(student_id, question_id, id);
  `);
  ensureShopServiceTables(db);
  ensureMindMapTables(db);
  ensurePhotoMistakeTables(db);
  ensureValueAddedEvaluationTables(db);
  // LLMWiki 式知识库：文档 → 分块 → FTS5 全文索引。
  // kb_documents.analysis_json 存自动分析结果（摘要/要点/关键词），
  // kb_index 是独立的 FTS5 虚表（不挂外部内容表），删除时按 document_id 级联清理。
  db.exec(`
    CREATE TABLE IF NOT EXISTS kb_documents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      original_name TEXT NOT NULL,
      file_type TEXT NOT NULL CHECK (file_type IN ('txt', 'md', 'docx', 'pdf', 'pptx')),
      file_size INTEGER NOT NULL DEFAULT 0,
      char_count INTEGER NOT NULL DEFAULT 0,
      chunk_count INTEGER NOT NULL DEFAULT 0,
      analysis_json TEXT NOT NULL DEFAULT '{}',
      analysis_source TEXT NOT NULL DEFAULT 'local' CHECK (analysis_source IN ('ai', 'local')),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_kb_documents_student ON kb_documents(student_id, id DESC);

    CREATE TABLE IF NOT EXISTS kb_chunks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      document_id INTEGER NOT NULL REFERENCES kb_documents(id) ON DELETE CASCADE,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      chunk_index INTEGER NOT NULL,
      page_no INTEGER,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_kb_chunks_document ON kb_chunks(document_id, chunk_index);
  `);
  // 中文分词方案：入库前把正文切成「CJK 单字 / 拉丁整词」空格分隔序列，
  // 用内置 unicode61 即可；检索时把查询同样切分后组短语查询，获得子串匹配语义。
  db.exec(`
    CREATE VIRTUAL TABLE IF NOT EXISTS kb_index USING fts5(
      content,
      chunk_id UNINDEXED,
      document_id UNINDEXED,
      student_id UNINDEXED,
      tokenize = 'unicode61'
    );
  `);
  ensureColumn(db, "notes", "challenge_id", "TEXT");
  ensureColumn(db, "notes", "updated_at", "TEXT");
  ensureColumn(db, "classes", "status", "TEXT NOT NULL DEFAULT 'active'");
  ensureColumn(db, "classes", "archived_at", "TEXT");
  ensureColumn(db, "classes", "allow_skip_locked", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn(db, "challenge_attempts", "session_id", "INTEGER REFERENCES classroom_sessions(id)");
  ensureColumn(db, "challenge_attempts", "client_submission_id", "TEXT");
  ensureColumn(db, "course_lab_reports", "attempt_id", "INTEGER REFERENCES challenge_attempts(id) ON DELETE CASCADE");
  ensureColumn(db, "course_lab_reports", "request_id", "TEXT");
  ensureColumn(db, "course_lab_reports", "request_hash", "TEXT");
  // 讲义报告自己保存分项明细，教师端不必再靠 challenge_attempts 反查
  ensureColumn(db, "course_lab_reports", "score_details", "TEXT");
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_course_lab_report_request ON course_lab_reports(student_id, request_id) WHERE request_id IS NOT NULL");
  ensureColumn(db, "sessions", "ip_address", "TEXT");
  ensureColumn(db, "sessions", "user_agent", "TEXT");
  ensureColumn(db, "sessions", "last_active_at", "TEXT");
  db.exec(`
    DROP INDEX IF EXISTS idx_active_session_per_class;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_active_whole_class_session
    ON classroom_sessions(class_id)
    WHERE status IN ('live', 'paused') AND json_type(config_json,'$.targetStudentIds') IS NULL;

    CREATE UNIQUE INDEX IF NOT EXISTS idx_attempts_student_submission
    ON challenge_attempts(student_id, client_submission_id)
    WHERE client_submission_id IS NOT NULL;

    CREATE INDEX IF NOT EXISTS idx_student_session_student
    ON student_session_states(student_id, session_id);
  `);
  sanitizeStoredUserProfiles(db);
  migrateLearningCoach(db);
  migrateStudyWorkspace(db);
  db.exec(`
    CREATE TABLE IF NOT EXISTS ai_conversations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN ('question','lab_hint')),
      question TEXT NOT NULL,
      answer_json TEXT NOT NULL,
      answer_source TEXT NOT NULL,
      chapter_id TEXT,
      topic TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_ai_conversations_student ON ai_conversations(student_id,id DESC);
  `);
  migrateStudyRecommendations(db);
  migrateStudyEngagement(db);
  // 只读演示教师看正式教师的同一份班级数据：不复制班级，只登记“可访问”。
  // 属主仍是正式教师，任何写操作都由服务端只读闸门拦下。
  db.exec(`
    CREATE TABLE IF NOT EXISTS class_teacher_access (
      class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
      teacher_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      granted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (class_id, teacher_id)
    );
    CREATE INDEX IF NOT EXISTS idx_class_teacher_access_teacher
    ON class_teacher_access(teacher_id, class_id);
  `);
  // 历年真题卷的元数据必须在 kb_documents 建表之后补列（表在本次 migrate 中较晚创建，
  // 放在前面会因 "no such table" 直接失败）。
  ensureColumn(db, 'kb_documents', 'collection', "TEXT NOT NULL DEFAULT 'general'");
  ensureColumn(db, 'kb_documents', 'paper_year', "INTEGER");
  // 小芯 V2 第二、三阶段增量表：只增不删、可重复执行；在知识库与诊断表就绪之后挂载，
  // 因为它们分别依赖 kb_* 与 learning_coach_runs。
  migratePhase2(db);
  migratePhase3(db);
  reassignRosterClassFromDemoTeacher(db);
}

/**
 * 一次性数据迁移（幂等）：花名册导入的真实班级由演示教师划归正式教师，
 * 40 名真实学生的正式教学数据归正式账号管理；演示账号转为只读浏览身份。
 * 演示班（计算机组成原理1班 / 芯游记演示班）不在此列，仍归演示账号保持师生同班。
 */
function reassignRosterClassFromDemoTeacher(db) {
  const demo = db.prepare("SELECT id FROM users WHERE username = 'demo-teacher'").get();
  const formal = db.prepare("SELECT id FROM users WHERE username = 'teacher'").get();
  if (!demo || !formal) return;
  const moved = db.prepare("UPDATE classes SET teacher_id = ? WHERE teacher_id = ? AND name = ?")
    .run(formal.id, demo.id, '26计算机科学与技术(专升本)9');
  if (moved.changes > 0) {
    console.info(`[MIGRATE] 真实班级 26计算机科学与技术(专升本)9 已由演示教师划归正式教师（${moved.changes} 个班级）`);
  }
  reassignTaskLibraryWithClass(db, demo.id, formal.id, '26计算机科学与技术(专升本)9');
}

/**
 * 任务库是教师个人私有数据（teacher_task_library.teacher_id），不随班级归属变化。
 * 班级划归正式教师后，若不一起迁移，正式账号在「课堂任务与学生反馈」和任务库里
 * 就看不到此前发布过的任务链（它们仍挂在演示账号名下）。
 *
 * 只迁移与该班级的发布记录直接相关的条目，双条件限定（班级名 + 发布者），
 * 因此只会移动确实属于这次划转的数据，且可重复执行。
 */
function reassignTaskLibraryWithClass(db, fromTeacherId, toTeacherId, className) {
  const hasLibrary = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'teacher_task_library'").get();
  const hasPublications = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'task_library_publications'").get();
  if (!hasLibrary || !hasPublications) return;
  const taskIds = db.prepare(`SELECT DISTINCT p.task_id AS taskId FROM task_library_publications p
    JOIN classes c ON c.id = p.class_id
    WHERE p.teacher_id = ? AND c.name = ?`).all(fromTeacherId, className).map((row) => row.taskId);
  if (!taskIds.length) return;
  const placeholders = taskIds.map(() => '?').join(',');
  const movedTasks = db.prepare(`UPDATE teacher_task_library SET teacher_id = ?, updated_at = CURRENT_TIMESTAMP
    WHERE teacher_id = ? AND id IN (${placeholders})`).run(toTeacherId, fromTeacherId, ...taskIds).changes;
  db.prepare(`UPDATE task_library_publications SET teacher_id = ?
    WHERE teacher_id = ? AND task_id IN (${placeholders})`).run(toTeacherId, fromTeacherId, ...taskIds);
  const hasDecisions = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'task_assistant_decisions'").get();
  if (hasDecisions) {
    db.prepare(`UPDATE task_assistant_decisions SET teacher_id = ?
      WHERE teacher_id = ? AND task_id IN (${placeholders})`).run(toTeacherId, fromTeacherId, ...taskIds);
  }
  console.info(`[MIGRATE] 任务库条目随班级 ${className} 一并划归正式教师（${movedTasks} 个任务）`);
}

// SQLite cannot alter a CHECK constraint. Rebuild only the user table, retaining
// its columns, IDs, indexes and triggers, while all existing foreign keys keep
// referencing the final users table. Foreign key enforcement is restored even
// if the transaction fails.
function migrateAdministratorRole(db) {
  const schema = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'").get()?.sql;
  if (!schema || schema.includes("'admin'")) return;
  const expanded = schema.replace(/CHECK\s*\(role IN \('teacher', 'student'\)\)/i, "CHECK (role IN ('teacher', 'student', 'admin'))");
  if (expanded === schema) throw new Error('无法扩展现有账号角色约束');
  const create = expanded.replace(/^CREATE TABLE\s+(?:IF NOT EXISTS\s+)?["`]?users["`]?/i, 'CREATE TABLE users_with_admin');
  const dependencies = db.prepare("SELECT sql FROM sqlite_master WHERE tbl_name = 'users' AND type IN ('index', 'trigger') AND sql IS NOT NULL").all();
  const sequence = db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'users'").get()?.seq;
  const foreignKeys = db.pragma('foreign_keys', { simple: true });
  db.pragma('foreign_keys = OFF');
  try {
    db.transaction(() => {
      db.exec(create);
      db.exec('INSERT INTO users_with_admin SELECT * FROM users');
      db.exec('DROP TABLE users; ALTER TABLE users_with_admin RENAME TO users');
      if (sequence !== undefined) db.prepare("UPDATE sqlite_sequence SET seq = MAX(seq, ?) WHERE name = 'users'").run(sequence);
      for (const dependency of dependencies) db.exec(dependency.sql);
    })();
  } finally { db.pragma(`foreign_keys = ${foreignKeys ? 'ON' : 'OFF'}`); }
}

function sanitizeStoredUserProfiles(db) {
  const rows = db.prepare(`
    SELECT id, profile_json FROM users
    WHERE instr(profile_json, '"initialPassword"') > 0
  `).all();
  if (rows.length === 0) return;
  const update = db.prepare(`
    UPDATE users SET profile_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?
  `);
  db.transaction(() => {
    for (const row of rows) {
      update.run(JSON.stringify(sanitizeProfile(safeJson(row.profile_json, {}))), row.id);
    }
  })();
}

export function sanitizeUser(row) {
  if (!row) return null;
  const profile = sanitizeProfile(safeJson(row.profile_json, {}));
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    role: row.role,
    status: row.status,
    profile,
  };
}

export function getUserByUsername(db, username) {
  return db.prepare("SELECT * FROM users WHERE username = ?").get(String(username).trim());
}

export function getUserById(db, id) {
  return db.prepare("SELECT * FROM users WHERE id = ?").get(id);
}

export function createUser(db, { username, displayName, role, passwordHash, profile = {} }) {
  const result = db.prepare(`
    INSERT INTO users (username, display_name, role, password_hash, profile_json)
    VALUES (?, ?, ?, ?, ?)
  `).run(String(username).trim(), displayName, role, passwordHash, JSON.stringify(sanitizeProfile(profile)));
  return getUserById(db, result.lastInsertRowid);
}

export function updateUserProfile(db, userId, { displayName, profile }) {
  const current = getUserById(db, userId);
  const nextProfile = sanitizeProfile({ ...safeJson(current.profile_json, {}), ...(profile ?? {}) });
  db.prepare(`
    UPDATE users SET display_name = COALESCE(?, display_name), profile_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?
  `).run(displayName ?? null, JSON.stringify(nextProfile), userId);
  return getUserById(db, userId);
}

export function updateUserPassword(db, userId, passwordHash) {
  db.prepare("UPDATE users SET password_hash = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(passwordHash, userId);
}

/**
 * 教师重置学生口令。授权判定与写入收在同一个函数里：目标必须是该教师名下班级里的学生。
 * 不能用 updateUserPassword 代替——那条路径同时服务本人改密，无法区分调用者身份。
 */
export function resetStudentPassword(db, teacherId, studentId, passwordHash) {
  const owned = db.prepare(`
    SELECT u.id FROM users u
    JOIN class_members cm ON cm.student_id = u.id
    JOIN classes c ON c.id = cm.class_id
    WHERE u.id = ? AND u.role = 'student' AND c.teacher_id = ?
  `).get(studentId, teacherId);
  if (!owned) return false;
  const result = db.prepare("UPDATE users SET password_hash = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND role = 'student'").run(passwordHash, studentId);
  return result.changes === 1;
}

export function createClass(db, teacherId, name) {
  const result = db.prepare("INSERT INTO classes (name, teacher_id) VALUES (?, ?)").run(name.trim(), teacherId);
  return db.prepare("SELECT * FROM classes WHERE id = ?").get(result.lastInsertRowid);
}

export function setClassAllowSkipLocked(db, classId, allow) {
  db.prepare("UPDATE classes SET allow_skip_locked = ? WHERE id = ?").run(allow ? 1 : 0, classId);
  return db.prepare("SELECT allow_skip_locked AS allowSkipLocked FROM classes WHERE id = ?").get(classId);
}

/** 班级可访问性 = 属主，或被登记为只读协作者（只读演示教师）。 */
export function teacherOwnsClass(db, teacherId, classId) {
  const row = db.prepare(`
    SELECT c.id FROM classes c
    LEFT JOIN class_teacher_access a ON a.class_id = c.id AND a.teacher_id = ?
    WHERE c.id = ? AND (c.teacher_id = ? OR a.teacher_id IS NOT NULL)
  `).get(teacherId, classId, teacherId);
  return Boolean(row);
}

/** 明确“这是我自己名下的班”，与“被授权只读查看”区分开，用于禁止只读协作者写入。 */
export function teacherOwnsClassDirectly(db, teacherId, classId) {
  const row = db.prepare("SELECT id FROM classes WHERE id = ? AND teacher_id = ?").get(classId, teacherId);
  return Boolean(row);
}

export function grantClassAccess(db, classId, teacherId) {
  db.prepare("INSERT OR IGNORE INTO class_teacher_access (class_id, teacher_id) VALUES (?, ?)").run(classId, teacherId);
}

export function revokeClassAccess(db, classId, teacherId) {
  db.prepare("DELETE FROM class_teacher_access WHERE class_id = ? AND teacher_id = ?").run(classId, teacherId);
}

export function listTeacherClasses(db, teacherId, includeArchived = false) {
  const statusFilter = includeArchived ? "" : "AND c.status = 'active'";
  return db.prepare(`
    SELECT c.id, c.name, c.status, c.archived_at AS archivedAt, c.created_at AS createdAt,
           c.allow_skip_locked AS allowSkipLocked, COUNT(cm.student_id) AS studentCount,
           CASE WHEN c.teacher_id = ? THEN 1 ELSE 0 END AS isOwner
    FROM classes c
    LEFT JOIN class_teacher_access a ON a.class_id = c.id AND a.teacher_id = ?
    LEFT JOIN class_members cm ON cm.class_id = c.id
    WHERE (c.teacher_id = ? OR a.teacher_id IS NOT NULL) ${statusFilter}
    GROUP BY c.id
    ORDER BY isOwner DESC, c.id DESC
  `).all(teacherId, teacherId, teacherId);
}

export function addStudentToClass(db, classId, studentId) {
  db.prepare("INSERT OR IGNORE INTO class_members (class_id, student_id) VALUES (?, ?)").run(classId, studentId);
  ensureStudentProgress(db, studentId);
}

export function listClassStudents(db, classId) {
  return db.prepare(`
    SELECT u.id, u.username, u.display_name AS displayName, u.status
    FROM class_members cm
    JOIN users u ON u.id = cm.student_id
    WHERE cm.class_id = ?
    ORDER BY u.username ASC
  `).all(classId);
}

export function ensureStudentProgress(db, studentId) {
  const initial = buildInitialLearningProgress();
  const insert = db.prepare(`
    INSERT OR IGNORE INTO student_progress
      (student_id, challenge_id, status, attempts, errors_json, completed_at, best_score, time_spent_minutes)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const tx = db.transaction(() => {
    for (const [challengeId, record] of Object.entries(initial)) {
      insert.run(
        studentId,
        challengeId,
        record.status,
        record.attempts,
        JSON.stringify(record.errors ?? []),
        record.completedAt,
        record.bestScore,
        record.timeSpentMinutes ?? 0,
      );
    }
  });
  tx();
}

export function getStudentProgress(db, studentId) {
  ensureStudentProgress(db, studentId);
  const rows = db.prepare("SELECT * FROM student_progress WHERE student_id = ?").all(studentId);
  const progress = buildInitialLearningProgress();
  for (const row of rows) {
    progress[row.challenge_id] = {
      status: row.status,
      attempts: row.attempts,
      errors: safeJson(row.errors_json, []),
      completedAt: row.completed_at,
      bestScore: row.best_score,
      timeSpentMinutes: row.time_spent_minutes,
    };
  }
  // 依赖解锁口径改为依赖驱动后，历史学情里「依赖已完成却仍 locked」的关卡就地归一（不写库）
  return reconcileDependencyLocks(progress);
}

export function saveStudentProgress(db, studentId, progress) {
  const upsert = db.prepare(`
    INSERT INTO student_progress
      (student_id, challenge_id, status, attempts, errors_json, completed_at, best_score, time_spent_minutes, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(student_id, challenge_id) DO UPDATE SET
      status = excluded.status,
      attempts = excluded.attempts,
      errors_json = excluded.errors_json,
      completed_at = excluded.completed_at,
      best_score = excluded.best_score,
      time_spent_minutes = excluded.time_spent_minutes,
      updated_at = CURRENT_TIMESTAMP
  `);
  const tx = db.transaction(() => {
    for (const [challengeId, record] of Object.entries(progress)) {
      upsert.run(
        studentId,
        challengeId,
        record.status,
        record.attempts,
        JSON.stringify(record.errors ?? []),
        record.completedAt,
        record.bestScore,
        record.timeSpentMinutes ?? 0,
      );
    }
  });
  tx();
}

/**
 * 清空某个学生的关卡尝试与进度。
 * 供演示数据播种使用：播种必须可重复且结果干净，否则重复播种只会在旧学情上叠加，
 * 演示账号的解锁状态会一直是乱的。
 */
export function resetStudentProgress(db, studentId) {
  const run = () => {
    db.prepare("DELETE FROM challenge_attempts WHERE student_id = ?").run(studentId);
    db.prepare("DELETE FROM student_progress WHERE student_id = ?").run(studentId);
  };
  return db.transaction(run)();
}

export function recordStudentAttempt(db, studentId, challengeId, result, options = {}) {  const run = () => {
    const before = getStudentProgress(db, studentId);
    const next = recordAttempt(before, challengeId, result);
    const errors = (result.errors ?? []).map((error) => error.type ?? String(error));
    db.prepare(`
      INSERT INTO challenge_attempts
        (student_id, challenge_id, score, passed, errors_json, result_json,
         elapsed_minutes, session_id, client_submission_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      studentId,
      challengeId,
      Number(result.score ?? 0),
      result.passed ? 1 : 0,
      JSON.stringify(errors),
      JSON.stringify(result),
      Number(result.elapsedMinutes ?? 0),
      options.sessionId ?? null,
      options.clientSubmissionId ?? null,
    );
    saveStudentProgress(db, studentId, next);
    return next;
  };
  return options.inTransaction ? run() : db.transaction(run)();
}

export function recordDemoAttempt(db, studentId, demoId, result, clientSubmissionId = null) {
  const errors = (result.errors ?? []).map((error) => (typeof error === "string" ? error : (error?.message ?? error?.type ?? String(error))));
  const questions = JSON.stringify(result.questions ?? []);
  const previous = clientSubmissionId && db.prepare('SELECT * FROM demo_attempts WHERE student_id=? AND client_submission_id=?').get(studentId, clientSubmissionId);
  if (previous) {
    if (previous.demo_id !== demoId || previous.score !== result.score || previous.total !== result.total || previous.correct !== result.correct || previous.elapsed_minutes !== result.elapsedMinutes || previous.questions_json !== questions || previous.errors_json !== JSON.stringify(errors)) throw Object.assign(new Error('同一次演示提交不能更改'), {status:409});
    return false;
  }
  db.prepare(`
    INSERT INTO demo_attempts (student_id, demo_id, score, total, correct, errors_json, elapsed_minutes, questions_json, client_submission_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    studentId,
    String(demoId),
    Number(result.score ?? 0),
    Number(result.total ?? 0),
    Number(result.correct ?? 0),
    JSON.stringify(errors),
    Number(result.elapsedMinutes ?? 0),
    questions,
    clientSubmissionId,
  );
  return true;
}

export function listDemoAttempts(db, studentId, demoId = null) {
  const where = ["student_id = ?"];
  const params = [studentId];
  if (demoId) {
    where.push("demo_id = ?");
    params.push(String(demoId));
  }
  return db.prepare(`
    SELECT id, demo_id AS demoId, score, total, correct, errors_json AS errorsJson, elapsed_minutes AS elapsedMinutes, created_at AS createdAt
    FROM demo_attempts
    WHERE ${where.join(" AND ")}
    ORDER BY id DESC
    LIMIT 200
  `).all(...params);
}

/** 按演示页聚合：批次、题数、答对、正确率、最近成绩、最近时间。 */
export function summarizeDemoAttempts(db, studentId) {
  const rows = db.prepare(`
    SELECT demo_id AS demoId,
      SUM(CASE WHEN total > 0 THEN 1 ELSE 0 END) AS batches,
      SUM(total) AS totalQuestions,
      SUM(correct) AS totalCorrect,
      MAX(CASE WHEN total > 0 THEN score END) AS bestScore,
      SUM(elapsed_minutes) AS elapsedMinutes
    FROM demo_attempts
    WHERE student_id = ?
    GROUP BY demo_id
  `).all(studentId);
  const latestRows = db.prepare(`
    SELECT demo_id AS demoId, score, total, correct, created_at AS createdAt
    FROM demo_attempts
    WHERE student_id = ?
    ORDER BY id DESC
  `).all(studentId);
  const latestByDemo = new Map();
  for (const row of latestRows) {
    if (row.total > 0 && !latestByDemo.has(row.demoId)) latestByDemo.set(row.demoId, row);
  }
  return rows.map((row) => {
    const latest = latestByDemo.get(row.demoId);
    return {
      demoId: row.demoId,
      batches: row.batches,
      totalQuestions: row.totalQuestions ?? 0,
      totalCorrect: row.totalCorrect ?? 0,
      elapsedMinutes: row.elapsedMinutes ?? 0,
      accuracy: row.totalQuestions > 0 ? Math.round((row.totalCorrect / row.totalQuestions) * 100) : 0,
      bestScore: row.bestScore ?? 0,
      latestScore: latest?.score ?? 0,
      latestAt: latest?.createdAt ?? null,
    };
  });
}

export function listNotes(db, studentId, filters = {}) {
  const where = ["student_id = ?"];
  const params = [studentId];
  if (filters.query) {
    where.push("(title LIKE ? OR content LIKE ? OR tag LIKE ?)");
    const query = `%${String(filters.query).trim()}%`;
    params.push(query, query, query);
  }
  if (filters.tag) {
    where.push("tag = ?");
    params.push(String(filters.tag).trim());
  }
  if (filters.challengeId) {
    where.push("challenge_id = ?");
    params.push(String(filters.challengeId).trim());
  }
  return db.prepare(`
    SELECT id, title, content, tag, challenge_id AS challengeId, created_at AS createdAt, COALESCE(updated_at, created_at) AS updatedAt
    FROM notes
    WHERE ${where.join(" AND ")}
    ORDER BY id DESC
  `).all(...params);
}

export function createNote(db, studentId, { title, content, tag, challengeId = null }) {
  const result = db.prepare(`
    INSERT INTO notes (student_id, title, content, tag, challenge_id, updated_at)
    VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
  `).run(studentId, title, content, tag, normalizeNullableText(challengeId));
  return getOwnedNote(db, studentId, result.lastInsertRowid);
}

export function updateNote(db, studentId, noteId, fields = {}) {
  const current = getOwnedNote(db, studentId, noteId);
  if (!current) return null;
  const next = {
    title: fields.title === undefined ? current.title : String(fields.title).trim(),
    content: fields.content === undefined ? current.content : String(fields.content).trim(),
    tag: fields.tag === undefined ? current.tag : String(fields.tag).trim(),
    challengeId: fields.challengeId === undefined ? current.challengeId : normalizeNullableText(fields.challengeId),
  };
  db.prepare(`
    UPDATE notes
    SET title = ?, content = ?, tag = ?, challenge_id = ?, updated_at = CURRENT_TIMESTAMP
    WHERE id = ? AND student_id = ?
  `).run(next.title || "实验复盘", next.content, next.tag || "课堂笔记", next.challengeId, noteId, studentId);
  return getOwnedNote(db, studentId, noteId);
}

export function deleteNote(db, studentId, noteId) {
  const result = db.prepare("DELETE FROM notes WHERE id = ? AND student_id = ?").run(noteId, studentId);
  return result.changes > 0;
}

function getOwnedNote(db, studentId, noteId) {
  return db.prepare(`
    SELECT id, title, content, tag, challenge_id AS challengeId, created_at AS createdAt, COALESCE(updated_at, created_at) AS updatedAt
    FROM notes WHERE id = ? AND student_id = ?
  `).get(noteId, studentId) ?? null;
}

export function getClassOverview(db, classId) {
  const students = listClassStudents(db, classId).map((student) => {
    const progress = getStudentProgress(db, student.id);
    const summary = summarizeLearning(LEARNING_ITEMS, progress);
    const demos = summarizeDemoAttempts(db, student.id);
    return { ...student, progress, summary, demos };
  });
  const classSummary = summarizeClass(students);
  const gameAttempts = db.prepare(`
    SELECT ca.challenge_id AS challengeId, ca.score, ca.result_json AS resultJson
    FROM challenge_attempts ca
    JOIN class_members cm ON cm.student_id = ca.student_id
    WHERE cm.class_id = ? AND ca.challenge_id LIKE 'game-%'
    ORDER BY ca.id DESC
  `).all(classId).map((row) => ({
    challengeId: row.challengeId,
    score: row.score,
    result: safeJson(row.resultJson, {}),
  }));
  return { students, summary: classSummary, hardwareGameSummary: summarizeHardwareGameAttempts(gameAttempts) };
}

/**
 * 读取班级内某个学生的详情。
 *
 * `allowSharedAccess` 只给**只读浏览**用（GET 详情）：只读演示教师是通过
 * class_teacher_access 看正式教师的真实班级的，班级列表和概览都放行，学生详情
 * 也必须放行，否则点“详情”会误报“学生不存在”。写入路径（禁用/启用）保持属主限定。
 */
export function getTeacherStudentDetail(db, teacherId, studentId, classId = null, { allowSharedAccess = false } = {}) {
  const membership = db.prepare(`
    SELECT u.id, u.username, u.display_name AS displayName, c.id AS classId, c.name AS className
    FROM class_members cm
    JOIN classes c ON c.id = cm.class_id
    JOIN users u ON u.id = cm.student_id
    LEFT JOIN class_teacher_access a ON a.class_id = c.id AND a.teacher_id = ?
    WHERE cm.student_id = ? AND u.role = 'student'
      AND (c.teacher_id = ? OR (? = 1 AND a.teacher_id IS NOT NULL))
      AND (? IS NULL OR c.id = ?)
    LIMIT 1
  `).get(teacherId, studentId, teacherId, allowSharedAccess ? 1 : 0, classId, classId);
  if (!membership) return null;
  const progress = getStudentProgress(db, studentId);
  const attempts = db.prepare(`
    SELECT id, challenge_id AS challengeId, score, passed, errors_json AS errorsJson, result_json AS resultJson, created_at AS createdAt
    FROM challenge_attempts WHERE student_id = ? ORDER BY id DESC LIMIT 100
  `).all(studentId).map((row) => ({ ...row, passed: Boolean(row.passed), errors: safeJson(row.errorsJson, []), result: safeJson(row.resultJson, {}) }));
  const notes = listNotes(db, studentId);
  return {
    ...membership,
    progress,
    notes,
    attempts,
    timeDistribution: buildTimeDistribution(progress),
    scoreTrends: buildScoreTrends(db, studentId),
    hardwareSummary: buildStudentHardwareSummary(db, studentId),
    errorProfile: buildErrorProfile(db, studentId),
    noteLinks: buildNoteLinks(notes),
    learningOverview: buildLearningOverview(progress),
  };
}

export function createSession(db, userId, tokenHash, expiresAt, metadata = {}) {
  db.prepare("INSERT INTO sessions (user_id, token_hash, expires_at, ip_address, user_agent, last_active_at) VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)")
    .run(userId, tokenHash, expiresAt.toISOString(), metadata.ipAddress ?? null, metadata.userAgent ?? null);
}

export function getSessionUser(db, tokenHash) {
  // expires_at 以 ISO8601（带 T/Z）存储，直接与 CURRENT_TIMESTAMP（空格分隔）做字符串比较
  // 会在到期当天恒为真，等于把会话延长最多一天。统一用 datetime() 归一化后再比较。
  const row = db.prepare(`
    SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND datetime(s.expires_at) > CURRENT_TIMESTAMP AND u.status = 'active'
  `).get(tokenHash);
  if (row) {
    db.prepare("UPDATE sessions SET last_active_at = CURRENT_TIMESTAMP WHERE token_hash = ?").run(tokenHash);
  }
  return row ?? null;
}

/** 列出用户的活跃 session（不含 token_hash，避免泄露凭据）。 */
export function listUserSessions(db, userId) {
  return db.prepare(`
    SELECT id, ip_address AS ipAddress, user_agent AS userAgent,
           last_active_at AS lastActiveAt, created_at AS createdAt, expires_at AS expiresAt
    FROM sessions
    WHERE user_id = ? AND datetime(expires_at) > CURRENT_TIMESTAMP
    ORDER BY last_active_at DESC
  `).all(userId);
}

/** 删除指定用户的一条 session（用于一键下线）。 */
export function deleteUserSession(db, userId, sessionId) {
  const result = db.prepare("DELETE FROM sessions WHERE id = ? AND user_id = ?").run(sessionId, userId);
  return result.changes > 0;
}

export function deleteSession(db, tokenHash) {
  db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash);
}

export function deleteExpiredSessions(db) {
  db.prepare("DELETE FROM sessions WHERE datetime(expires_at) <= CURRENT_TIMESTAMP").run();
}

/**
 * 吊销该用户除当前会话以外的所有会话，返回吊销数量。
 * 用于改密后让其他设备立即失效：口令泄露后的补救必须能踢掉旧会话。
 */
export function revokeOtherSessions(db, userId, keepTokenHash = null) {
  const result = db.prepare("DELETE FROM sessions WHERE user_id = ? AND (? IS NULL OR token_hash <> ?)")
    .run(userId, keepTokenHash, keepTokenHash);
  return result.changes;
}

/**
 * 写入一条审计日志（P2-A）。metadata 自动序列化为 JSON。
 */
export function writeAuditLog(db, { actorUserId = null, actorRole = null, action, targetType = null, targetId = null, metadata = {}, ipAddress = null }) {
  const insert = db.prepare(`
    INSERT INTO audit_logs (actor_user_id, actor_role, action, target_type, target_id, metadata_json, ip_address)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  insert.run(
    actorUserId,
    actorRole,
    action,
    targetType,
    targetId != null ? String(targetId) : null,
    JSON.stringify(metadata ?? {}),
    ipAddress,
  );
}

/**
 * 查询审计日志（P2-A），支持按 action 和时间过滤 + 分页。
 * 仅返回非敏感字段（无密码、session、cookie）。
 */
export function listAuditLogs(db, { action = null, from = null, to = null, page = 1, pageSize = 20 } = {}) {
  const where = [];
  const params = [];
  if (action) { where.push("action = ?"); params.push(String(action)); }
  if (from) { where.push("created_at >= ?"); params.push(String(from)); }
  if (to) { where.push("created_at <= ?"); params.push(String(to)); }
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const limit = Math.min(Math.max(Number(pageSize) || 20, 1), 100);
  const offset = (Math.max(Number(page) || 1, 1) - 1) * limit;
  const rows = db.prepare(`
    SELECT id, actor_user_id AS actorUserId, actor_role AS actorRole, action,
           target_type AS targetType, target_id AS targetId, metadata_json AS metadataJson,
           ip_address AS ipAddress, created_at AS createdAt
    FROM audit_logs
    ${whereSql}
    ORDER BY id DESC
    LIMIT ? OFFSET ?
  `).all(...params, limit, offset);
  const total = db.prepare(`SELECT COUNT(*) AS count FROM audit_logs ${whereSql}`).get(...params).count;
  return {
    items: rows.map((row) => ({
      ...row,
      metadata: safeJson(row.metadataJson, {}),
    })),
    total,
    page: Math.max(Number(page) || 1, 1),
    pageSize: limit,
  };
}

export function summarizeClass(students) {
  const count = students.length;
  if (count === 0) return { studentCount: 0, completionRate: 0, averageScore: 0, totalAttempts: 0, weakSpot: "暂无数据" };
  const completionRate = Math.round(students.reduce((sum, student) => sum + student.summary.completionRate, 0) / count);
  const averageScore = Math.round(students.reduce((sum, student) => sum + student.summary.averageScore, 0) / count);
  const totalAttempts = students.reduce((sum, student) => sum + student.summary.totalAttempts, 0);
  const weakCounts = students.reduce((counts, student) => {
    const weak = student.summary.weakSpot;
    if (weak && weak !== "暂无高频错误") counts[weak] = (counts[weak] ?? 0) + 1;
    return counts;
  }, {});
  const weakSpot = Object.entries(weakCounts).sort((a, b) => b[1] - a[1])[0]?.[0] ?? "暂无数据";
  return { studentCount: count, completionRate, averageScore, totalAttempts, weakSpot };
}

function ensureColumn(db, tableName, columnName, definition) {
  const columns = db.prepare(`PRAGMA table_info(${tableName})`).all();
  if (!columns.some((column) => column.name === columnName)) {
    db.prepare(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${definition}`).run();
  }
}

function normalizeNullableText(value) {
  const text = String(value ?? "").trim();
  return text || null;
}

function safeJson(value, fallback) {
  try { return value ? JSON.parse(value) : fallback; }
  catch { return fallback; }
}

function buildTimeDistribution(progress) {
  return Object.entries(progress ?? {})
    .filter(([, record]) => (record.timeSpentMinutes ?? 0) > 0)
    .map(([challengeId, record]) => ({ challengeId, timeSpentMinutes: record.timeSpentMinutes ?? 0, attempts: record.attempts ?? 0, bestScore: record.bestScore ?? 0 }))
    .sort((a, b) => b.timeSpentMinutes - a.timeSpentMinutes || b.attempts - a.attempts);
}

function buildScoreTrends(db, studentId) {
  const rows = db.prepare(`
    SELECT challenge_id AS challengeId, score, passed, created_at AS createdAt
    FROM challenge_attempts WHERE student_id = ? ORDER BY id DESC LIMIT 60
  `).all(studentId);
  const byChallenge = new Map();
  for (const row of rows) {
    if (!byChallenge.has(row.challengeId)) byChallenge.set(row.challengeId, []);
    byChallenge.get(row.challengeId).unshift({ score: row.score, passed: Boolean(row.passed), at: row.createdAt });
  }
  return [...byChallenge.entries()]
    .map(([challengeId, scores]) => ({ challengeId, scores: scores.slice(-8), attempts: scores.length, best: Math.max(...scores.map((s) => s.score)) }))
    .sort((a, b) => b.attempts - a.attempts);
}

const HARDWARE_CASE_IDS = new Set(HARDWARE_GAME_CASES.map((gameCase) => gameCase.id));

function buildStudentHardwareSummary(db, studentId) {
  const rows = db.prepare(`
    SELECT challenge_id AS challengeId, score, result_json AS resultJson
    FROM challenge_attempts WHERE student_id = ? AND challenge_id IN (${[...HARDWARE_CASE_IDS].map(() => "?").join(",")})
    ORDER BY id DESC
  `).all(studentId, ...HARDWARE_CASE_IDS);
  if (rows.length === 0) return null;
  let totalProfit = 0, totalSatisfaction = 0, bestScore = 0;
  let bestCaseId = "";
  for (const row of rows) {
    const result = safeJson(row.resultJson, {});
    totalProfit += result.profit ?? 0;
    totalSatisfaction += result.satisfaction ?? 0;
    if (row.score > bestScore) { bestScore = row.score; bestCaseId = row.challengeId; }
  }
  return {
    totalProfit: Math.round(totalProfit),
    avgSatisfaction: Math.round(totalSatisfaction / rows.length),
    bestScore,
    bestCaseId,
    completedCases: rows.length,
  };
}

const CHALLENGE_TITLES = new Map(LEARNING_ITEMS.map((item) => [item.id, item.title]));

/**
 * 学习概览聚合卡:完成率、平均分、累计耗时、总尝试、完成 x/y。
 * 平均分与 summarizeLearning 用同一口径：只统计已完成且计分的关卡，
 * 参与型探索关卡（服务端只记 score: 0）与未开始的关卡都不进分母。
 */
export function buildLearningOverview(progress) {
  const summary = summarizeLearning(LEARNING_ITEMS, progress);
  return {
    completedCount: summary.completed,
    totalCount: summary.totalChallenges,
    completionRate: summary.completionRate,
    averageScore: summary.averageScore,
    totalAttempts: summary.totalAttempts,
    totalTimeMinutes: summary.totalStudyMinutes,
  };
}

/** 笔记按关卡分组:输出 { challengeId, challengeTitle, notes }。未关联关卡的笔记归入"未关联关卡"。 */
export function buildNoteLinks(notes) {
  const groups = new Map();
  for (const note of notes) {
    const key = note.challengeId ?? "__unlinked__";
    if (!groups.has(key)) {
      groups.set(key, {
        challengeId: note.challengeId ?? null,
        challengeTitle: note.challengeId ? (CHALLENGE_TITLES.get(note.challengeId) ?? "未知关卡") : "未关联关卡",
        notes: [],
      });
    }
    groups.get(key).notes.push({
      id: note.id,
      title: note.title,
      content: note.content,
      tag: note.tag,
      createdAt: note.createdAt,
      updatedAt: note.updatedAt,
    });
  }
  return [...groups.values()].sort((a, b) => {
    if (a.challengeId === null) return 1;
    if (b.challengeId === null) return -1;
    return String(a.challengeId).localeCompare(String(b.challengeId), "zh");
  });
}

/** 高频错误画像:按 errors_json 聚合错误类型频次,识别"连续重复错误"(最新提交起连续 ≥2 次出现)。 */
export function buildErrorProfile(db, studentId) {
  const rows = db.prepare(`
    SELECT challenge_id AS challengeId, errors_json AS errorsJson, created_at AS createdAt
    FROM challenge_attempts WHERE student_id = ? ORDER BY id DESC LIMIT 100
  `).all(studentId);

  const entries = new Map();
  for (const row of rows) {
    const errors = safeJson(row.errorsJson, []);
    for (const raw of errors) {
      const errorType = String(raw);
      if (!entries.has(errorType)) {
        entries.set(errorType, { errorType, count: 0, lastSeen: null, relatedChallengeIds: new Set() });
      }
      const entry = entries.get(errorType);
      entry.count += 1;
      entry.relatedChallengeIds.add(row.challengeId);
      if (entry.lastSeen === null || row.createdAt > entry.lastSeen) entry.lastSeen = row.createdAt;
    }
  }

  const streaks = new Map();
  for (const row of rows) {
    const errorSet = new Set(safeJson(row.errorsJson, []).map(String));
    for (const [errorType, entry] of entries) {
      const streak = errorSet.has(errorType) ? (streaks.get(errorType) ?? 0) + 1 : 0;
      streaks.set(errorType, streak);
      if (streak >= 2) entry.repeated = true;
    }
  }

  return [...entries.values()]
    .map((entry) => ({
      errorType: entry.errorType,
      count: entry.count,
      lastSeen: entry.lastSeen,
      relatedChallengeIds: [...entry.relatedChallengeIds],
      repeated: entry.repeated === true,
    }))
    .sort((a, b) => b.count - a.count || String(a.errorType).localeCompare(String(b.errorType), "zh"));
}

export function archiveClass(db, classId) {
  db.prepare("UPDATE classes SET status = 'archived', archived_at = CURRENT_TIMESTAMP WHERE id = ?").run(classId);
}

export function unarchiveClass(db, classId) {
  db.prepare("UPDATE classes SET status = 'active', archived_at = NULL WHERE id = ?").run(classId);
}

export function disableStudent(db, studentId) {
  db.prepare("UPDATE users SET status = 'disabled', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND role = 'student'").run(studentId);
}

export function enableStudent(db, studentId) {
  db.prepare("UPDATE users SET status = 'active', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND role = 'student'").run(studentId);
}

export function transferStudent(db, studentId, fromClassId, toClassId) {
  // 目标必须是学生，且必须确实在源班级里。缺少这两个前置校验时，教师可以把
  // 任意用户（包括其他教师）拉进自己的花名册，从而通过随后的重置密码接口接管账号。
  const student = db.prepare("SELECT id FROM users WHERE id = ? AND role = 'student'").get(studentId);
  if (!student) return false;
  const inSourceClass = db.prepare("SELECT 1 FROM class_members WHERE class_id = ? AND student_id = ?").get(fromClassId, studentId);
  if (!inSourceClass) return false;
  const tx = db.transaction(() => {
    db.prepare("DELETE FROM class_members WHERE class_id = ? AND student_id = ?").run(fromClassId, studentId);
    addStudentToClass(db, toClassId, studentId);
  });
  tx();
  return true;
}


