import { getUserByUsername } from './db.js';

/**
 * 把正式教师（username=teacher）的班级与教学内容复制为演示教师的可写副本。
 * 复制只新增、不改源数据；按 (entity_type, source_id, demo_teacher_id) 记录映射，重复启动不会重复复制。
 */
const CLONE_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS demo_data_clones (
  entity_type TEXT NOT NULL,
  source_id INTEGER NOT NULL,
  clone_id INTEGER NOT NULL,
  demo_teacher_id INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (entity_type, source_id, demo_teacher_id)
)`;

export function cloneTeacherWorkspaceToDemo(db, demoTeacherId) {
  // 主账号默认是 username=teacher；测试/多教师环境取第一位非演示教师，保证复制来源明确且不回退到演示账号。
  const source = getUserByUsername(db, 'teacher') ?? db.prepare(
    "SELECT * FROM users WHERE role = 'teacher' AND username NOT IN ('demo-teacher', 'demo-student') ORDER BY id LIMIT 1",
  ).get();
  if (!source) return { classes: 0, documents: 0, libraries: 0, questions: 0, assignments: 0 };
  db.exec(CLONE_TABLE_SQL);
  // 任务库表由 taskLibrary 模块按需创建；这里自建，保证复制在独立测试/启动迁移中也成立。
  db.exec(`CREATE TABLE IF NOT EXISTS teacher_task_library (
    id INTEGER PRIMARY KEY AUTOINCREMENT, teacher_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL, config_json TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1,
    imported_session_id INTEGER UNIQUE REFERENCES classroom_sessions(id) ON DELETE SET NULL,
    deleted_at TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS task_library_publications (
    id INTEGER PRIMARY KEY AUTOINCREMENT, task_id INTEGER NOT NULL REFERENCES teacher_task_library(id),
    teacher_id INTEGER NOT NULL REFERENCES users(id), revision INTEGER NOT NULL, class_id INTEGER NOT NULL REFERENCES classes(id),
    session_id INTEGER NOT NULL UNIQUE REFERENCES classroom_sessions(id), client_submission_id TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(teacher_id,client_submission_id)
  );`);

  return db.transaction(() => {
    const hasClone = (type, sourceId) => db.prepare(
      'SELECT clone_id FROM demo_data_clones WHERE entity_type = ? AND source_id = ? AND demo_teacher_id = ?',
    ).get(type, sourceId, demoTeacherId)?.clone_id;
    const recordClone = (type, sourceId, cloneId) => db.prepare(
      'INSERT INTO demo_data_clones (entity_type, source_id, clone_id, demo_teacher_id) VALUES (?, ?, ?, ?)',
    ).run(type, sourceId, cloneId, demoTeacherId);
    const insertRow = (table, row, overrides = {}) => {
      const entries = Object.entries(row).filter(([key]) => key !== 'id');
      const columns = entries.map(([key]) => key);
      const values = entries.map(([key, value]) => (overrides[key] === undefined ? value : overrides[key]));
      const placeholders = columns.map(() => '?').join(',');
      const result = db.prepare(`INSERT INTO ${table} (${columns.join(',')}) VALUES (${placeholders})`).run(...values);
      return Number(result.lastInsertRowid);
    };
    const cloneOne = (table, type, row, overrides = {}) => {
      const existing = hasClone(type, row.id);
      if (existing) return existing;
      const cloneId = insertRow(table, row, overrides);
      recordClone(type, row.id, cloneId);
      return cloneId;
    };

    // 1. 班级与花名册
    const classMap = new Map();
    const sourceClasses = db.prepare('SELECT * FROM classes WHERE teacher_id = ?').all(source.id);
    for (const classroom of sourceClasses) {
      const existingClass = hasClone('class', classroom.id);
      const newClassId = cloneOne('classes', 'class', classroom, {
        teacher_id: demoTeacherId,
        name: `${classroom.name}（演示副本）`,
      });
      classMap.set(classroom.id, newClassId);
      if (existingClass) continue;
      const members = db.prepare('SELECT * FROM class_members WHERE class_id = ?').all(classroom.id);
      for (const member of members) {
        db.prepare('INSERT INTO class_members (class_id, student_id, joined_at) VALUES (?, ?, ?)')
          .run(newClassId, member.student_id, member.joined_at);
      }
    }

    // 2. 知识库文档、分块与全文索引（问题溯源需要 document 映射）
    const documentMap = new Map();
    const documents = db.prepare('SELECT * FROM kb_documents WHERE student_id = ?').all(source.id);
    for (const document of documents) {
      const existingDocument = hasClone('kb_document', document.id);
      const newDocumentId = cloneOne('kb_documents', 'kb_document', document, { student_id: demoTeacherId });
      documentMap.set(document.id, newDocumentId);
      if (existingDocument) continue;
      const chunks = db.prepare('SELECT * FROM kb_chunks WHERE document_id = ?').all(document.id);
      for (const chunk of chunks) insertRow('kb_chunks', chunk, { document_id: newDocumentId, student_id: demoTeacherId });
      const indexRows = db.prepare('SELECT * FROM kb_index WHERE document_id = ?').all(document.id);
      for (const indexRow of indexRows) insertRow('kb_index', indexRow, { document_id: newDocumentId, student_id: demoTeacherId });
    }

    // 3. 课堂配置复制为草稿，避免演示副本与原课堂同时 live 冲突
    const sessionMap = new Map();
    const sessions = db.prepare('SELECT * FROM classroom_sessions WHERE teacher_id = ?').all(source.id);
    for (const session of sessions) {
      const newSessionId = cloneOne('classroom_sessions', 'session', session, {
        teacher_id: demoTeacherId,
        class_id: classMap.get(session.class_id) ?? session.class_id,
        status: 'draft',
        started_at: null,
        active_started_at: null,
        paused_at: null,
        ended_at: null,
      });
      sessionMap.set(session.id, newSessionId);
    }

    // 4. 任务库与发布关系
    const libraryMap = new Map();
    const libraries = db.prepare('SELECT * FROM teacher_task_library WHERE teacher_id = ?').all(source.id);
    for (const library of libraries) {
      const newLibraryId = cloneOne('teacher_task_library', 'library', library, {
        teacher_id: demoTeacherId,
        imported_session_id: library.imported_session_id ? (sessionMap.get(library.imported_session_id) ?? null) : null,
      });
      libraryMap.set(library.id, newLibraryId);
    }
    const publications = db.prepare('SELECT * FROM task_library_publications WHERE teacher_id = ?').all(source.id);
    for (const publication of publications) {
      cloneOne('task_library_publications', 'publication', publication, {
        teacher_id: demoTeacherId,
        task_id: libraryMap.get(publication.task_id) ?? publication.task_id,
        class_id: classMap.get(publication.class_id) ?? publication.class_id,
        session_id: sessionMap.get(publication.session_id) ?? null,
        client_submission_id: `demo:${publication.client_submission_id}`,
      });
    }

    // 5. 题库（client_key 加 demo 前缀避免与原题冲突）
    const questions = db.prepare('SELECT * FROM question_bank WHERE teacher_id = ?').all(source.id);
    for (const question of questions) {
      cloneOne('question_bank', 'question', question, {
        teacher_id: demoTeacherId,
        client_key: question.client_key ? `demo:${question.client_key}` : question.client_key,
        source_document_id: question.source_document_id ? (documentMap.get(question.source_document_id) ?? null) : null,
      });
    }

    // 6. 作业与作业题目
    const assignmentMap = new Map();
    const assignments = db.prepare('SELECT * FROM assignments WHERE teacher_id = ?').all(source.id);
    for (const assignment of assignments) {
      const existingAssignment = hasClone('assignment', assignment.id);
      const newAssignmentId = cloneOne('assignments', 'assignment', assignment, {
        teacher_id: demoTeacherId,
        class_id: classMap.get(assignment.class_id) ?? assignment.class_id,
      });
      assignmentMap.set(assignment.id, newAssignmentId);
      if (existingAssignment) continue;
      const assignmentQuestions = db.prepare('SELECT * FROM assignment_questions WHERE assignment_id = ?').all(assignment.id);
      for (const question of assignmentQuestions) insertRow('assignment_questions', question, { assignment_id: newAssignmentId });
    }

    // 7. 课程草稿与版本
    const draftMap = new Map();
    const drafts = db.prepare('SELECT * FROM course_drafts WHERE teacher_id = ?').all(source.id);
    for (const draft of drafts) {
      const existingDraft = hasClone('course_draft', draft.id);
      const newDraftId = cloneOne('course_drafts', 'course_draft', draft, {
        teacher_id: demoTeacherId,
        class_id: classMap.get(draft.class_id) ?? draft.class_id,
      });
      draftMap.set(draft.id, newDraftId);
      if (existingDraft) continue;
      const versions = db.prepare('SELECT * FROM course_versions WHERE course_draft_id = ?').all(draft.id);
      for (const version of versions) insertRow('course_versions', version, { course_draft_id: newDraftId, course_key: `demo:${version.course_key}` });
    }

    // 8. 课件与页笔记
    const uploadMap = new Map();
    const uploads = db.prepare('SELECT * FROM courseware_uploads WHERE owner_user_id = ?').all(source.id);
    for (const upload of uploads) {
      const existingUpload = hasClone('courseware', upload.id);
      const newUploadId = cloneOne('courseware_uploads', 'courseware', upload, {
        owner_user_id: demoTeacherId,
        class_id: classMap.get(upload.class_id) ?? upload.class_id,
        storage_key: `demo:${upload.storage_key}`,
      });
      uploadMap.set(upload.id, newUploadId);
      if (existingUpload) continue;
      const pageNotes = db.prepare('SELECT * FROM courseware_page_notes WHERE courseware_id = ?').all(upload.id);
      for (const note of pageNotes) insertRow('courseware_page_notes', note, { courseware_id: newUploadId, author_user_id: demoTeacherId });
    }

    // 9. 笔记与思维画板
    const notes = db.prepare('SELECT * FROM notes WHERE student_id = ?').all(source.id);
    for (const note of notes) cloneOne('notes', 'note', note, { student_id: demoTeacherId });
    const mindMaps = db.prepare('SELECT * FROM mind_maps WHERE user_id = ?').all(source.id);
    for (const mindMap of mindMaps) cloneOne('mind_maps', 'mind_map', mindMap, { user_id: demoTeacherId });

    return {
      classes: classMap.size,
      documents: documentMap.size,
      sessions: sessionMap.size,
      libraries: libraryMap.size,
      questions: questions.length,
      assignments: assignmentMap.size,
      drafts: draftMap.size,
      uploads: uploadMap.size,
      notes: notes.length,
      mindMaps: mindMaps.length,
    };
  })();
}
