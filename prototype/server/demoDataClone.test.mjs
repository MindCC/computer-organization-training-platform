import test from 'node:test';
import assert from 'node:assert/strict';
import { createClass, createUser, getUserByUsername, migrate, openDatabase } from './db.js';
import { cloneTeacherWorkspaceToDemo } from './demoDataClone.js';
import { ensureDemoAccounts, isDemoAccount, isReadOnlyUser } from './demoAccounts.js';
import { createTaskLibrary } from './taskLibrary.js';

function seedTeacherWorkspace(db) {
  createTaskLibrary({ db, sessionService: {} });
  const source = createUser(db, { username: 'teacher', displayName: '主教师', role: 'teacher', passwordHash: 'x', profile: {} });
  const demo = createUser(db, { username: 'demo-teacher', displayName: '演示教师', role: 'teacher', passwordHash: 'x', profile: { demoAccount: true, readOnly: true } });
  const student = createUser(db, { username: 'student-1', displayName: '学生一', role: 'student', passwordHash: 'x', profile: {} });
  const classroom = createClass(db, source.id, '计组一班');
  db.prepare('INSERT INTO class_members (class_id, student_id, joined_at) VALUES (?, ?, ?)').run(classroom.id, student.id, '2026-01-01');
  const document = db.prepare(`INSERT INTO kb_documents (student_id, title, original_name, file_type, file_size, char_count, chunk_count, analysis_json, analysis_source)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(source.id, '补码讲义', 'twos.md', 'md', 100, 80, 1, '{"summary":"补码"}', 'local');
  const documentId = Number(document.lastInsertRowid);
  db.prepare('INSERT INTO kb_chunks (document_id, student_id, chunk_index, page_no, content) VALUES (?, ?, ?, ?, ?)')
    .run(documentId, source.id, 0, 1, '补码定义与运算');
  db.prepare('INSERT INTO kb_index (content, chunk_id, document_id, student_id) VALUES (?, ?, ?, ?)')
    .run('补码定义与运算', 1, documentId, source.id);
  const session = db.prepare(`INSERT INTO classroom_sessions (class_id, teacher_id, template_key, template_version, title, status, duration_minutes, pass_score, allow_makeup, config_json, report_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(classroom.id, source.id, 'basic', 1, '课堂一', 'live', 45, 60, 1, '{}', '{}');
  const sessionId = Number(session.lastInsertRowid);
  const library = db.prepare(`INSERT INTO teacher_task_library (teacher_id, title, config_json, revision, imported_session_id)
    VALUES (?, ?, ?, ?, ?)`).run(source.id, '任务一', '{"stages":[]}', 1, sessionId);
  const libraryId = Number(library.lastInsertRowid);
  db.prepare(`INSERT INTO task_library_publications (task_id, teacher_id, revision, class_id, session_id, client_submission_id)
    VALUES (?, ?, ?, ?, ?, ?)`).run(libraryId, source.id, 1, classroom.id, sessionId, 'pub-1');
  db.prepare(`INSERT INTO question_bank (teacher_id, chapter_id, type, stem, options_json, answer_json, keywords_json, analysis, score, source, import_batch, client_key, source_document_id, source_page_no, is_shared)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(source.id, 'ch2', 'choice', '补码 -1 怎么写？', '["1011","1001"]', '[0]', '[]', '补码定义', 10, 'manual', 'b1', 'q-1', documentId, 1, 1);
  const assignment = db.prepare(`INSERT INTO assignments (class_id, teacher_id, title, description, question_count, total_score, status)
    VALUES (?, ?, ?, ?, ?, ?, ?)`).run(classroom.id, source.id, '作业一', '补码练习', 1, 10, 'published');
  const assignmentId = Number(assignment.lastInsertRowid);
  db.prepare(`INSERT INTO assignment_questions (assignment_id, sort_order, type, stem, options_json, answer_json, score, explanation)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(assignmentId, 1, 'choice', '补码 -1 怎么写？', '["1011","1001"]', '[0]', 10, '定义');
  const draft = db.prepare(`INSERT INTO course_drafts (teacher_id, class_id, title, summary, learning_objectives_json, guide_challenge_id, guide_script_json, assignment_outline_json, project_outline_json, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(source.id, classroom.id, '课程草稿', '摘要', '[]', '', '[]', '[]', '[]', 'draft');
  const draftId = Number(draft.lastInsertRowid);
  db.prepare(`INSERT INTO course_versions (course_draft_id, course_key, revision, schema_version, course_spec_json, content_hash)
    VALUES (?, ?, ?, ?, ?, ?)`).run(draftId, 'course-1', 1, 1, '{}', 'hash');
  const upload = db.prepare(`INSERT INTO courseware_uploads (owner_user_id, class_id, visibility, original_name, storage_key, html_entry, slide_count, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(source.id, classroom.id, 'class', '课件.pptx', 'k/1.pptx', 'index.html', 10, 'ready');
  const uploadId = Number(upload.lastInsertRowid);
  db.prepare(`INSERT INTO courseware_page_notes (courseware_id, page_number, author_user_id, visibility, content)
    VALUES (?, ?, ?, ?, ?)`).run(uploadId, 1, source.id, 'private', '页笔记');
  db.prepare('INSERT INTO notes (student_id, title, content, tag) VALUES (?, ?, ?, ?)').run(source.id, '笔记', '内容', 'tag');
  db.prepare('INSERT INTO mind_maps (user_id, title, graph_json, version) VALUES (?, ?, ?, ?)').run(source.id, '画板', '{}', 1);
  return { source, demo, student, classroom, documentId, sessionId, libraryId, assignmentId, draftId, uploadId };
}

test('主教师工作区复制为演示教师可写副本，源数据不变且重复执行幂等', () => {
  const db = openDatabase(':memory:'); migrate(db);
  const { source, demo, student, classroom, documentId, sessionId } = seedTeacherWorkspace(db);
  const first = cloneTeacherWorkspaceToDemo(db, demo.id);
  assert.equal(first.classes, 1);
  assert.equal(first.documents, 1);
  assert.equal(first.sessions, 1);
  assert.equal(first.libraries, 1);
  assert.equal(first.questions, 1);
  assert.equal(first.assignments, 1);

  const clonedClass = db.prepare('SELECT * FROM classes WHERE teacher_id = ? AND name LIKE ?').get(demo.id, '%演示副本%');
  assert.ok(clonedClass);
  assert.equal(clonedClass.name, '计组一班（演示副本）');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM class_members WHERE class_id = ?').get(clonedClass.id).n, 1);
  assert.equal(db.prepare('SELECT student_id FROM class_members WHERE class_id = ?').get(clonedClass.id).student_id, student.id);

  const clonedQuestion = db.prepare('SELECT * FROM question_bank WHERE teacher_id = ?').get(demo.id);
  assert.equal(clonedQuestion.client_key, 'demo:q-1');
  assert.notEqual(clonedQuestion.source_document_id, documentId);
  assert.equal(clonedQuestion.source_page_no, 1);
  const clonedSession = db.prepare('SELECT * FROM classroom_sessions WHERE teacher_id = ?').get(demo.id);
  assert.equal(clonedSession.status, 'draft');
  assert.notEqual(clonedSession.id, sessionId);

  const countsBefore = ['classes','kb_documents','classroom_sessions','teacher_task_library','question_bank','assignments','course_drafts','courseware_uploads','notes','mind_maps']
    .map((table) => [table, db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n]);
  cloneTeacherWorkspaceToDemo(db, demo.id);
  for (const [table, before] of countsBefore) {
    assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n, before, `${table} 重复复制后出现重复行`);
  }
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM classes WHERE id = ?').get(classroom.id).n, 1, '源班级被修改');
});

test('ensureDemoAccounts 将历史只读演示教师自愈为可写身份', async () => {
  const db = openDatabase(':memory:'); migrate(db);
  createUser(db, { username: 'teacher', displayName: '主教师', role: 'teacher', passwordHash: 'x', profile: {} });
  createUser(db, { username: 'demo-teacher', displayName: '演示教师', role: 'teacher', passwordHash: 'x', profile: { demoAccount: true, readOnly: true } });
  const { teacher } = await ensureDemoAccounts(db);
  assert.equal(isReadOnlyUser(teacher), false);
  assert.equal(isDemoAccount(teacher), false);
  const demo = getUserByUsername(db, 'demo-teacher');
  assert.equal(isReadOnlyUser(demo), false);
  assert.equal(isDemoAccount(demo), false);
  assert.ok(db.prepare('SELECT COUNT(*) AS n FROM classes WHERE teacher_id = ?').get(demo.id).n >= 1);
});
