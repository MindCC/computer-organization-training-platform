import test from "node:test";
import assert from "node:assert/strict";

import {
  addStudentToClass,
  createClass,
  createUser,
  migrate,
  openDatabase,
} from "./db.js";
import { createClassroomSessionRepository } from "./classroomSessionRepository.js";

const CLASSROOM_SESSION_COLUMNS = [
  "id",
  "class_id",
  "teacher_id",
  "template_key",
  "template_version",
  "title",
  "status",
  "duration_minutes",
  "pass_score",
  "allow_makeup",
  "config_json",
  "report_json",
  "started_at",
  "active_started_at",
  "accumulated_active_seconds",
  "paused_at",
  "ended_at",
  "created_at",
  "updated_at",
];

const STUDENT_SESSION_STATE_COLUMNS = [
  "session_id",
  "student_id",
  "status",
  "current_stage_index",
  "xp",
  "stars",
  "streak",
  "result_json",
  "entered_at",
  "last_activity_at",
  "completed_at",
  "updated_at",
];

function createUserRecord(db, username, displayName, role) {
  return createUser(db, {
    username,
    displayName,
    role,
    passwordHash: "test-password-hash",
  });
}

function createDraft(repository, classId, teacherId, overrides = {}) {
  return repository.createDraft({
    classId,
    teacherId,
    templateKey: "computer-data-flow",
    templateVersion: 1,
    title: "Computer Components and Data Flow",
    durationMinutes: 45,
    passScore: 80,
    allowMakeup: false,
    configJson: JSON.stringify({
      durationMinutes: 45,
      passScore: 80,
      allowMakeup: false,
    }),
    ...overrides,
  });
}

test("migration upgrades an old database idempotently and configures SQLite contention handling", () => {
  const db = openDatabase(":memory:");
  db.exec(`
    CREATE TABLE challenge_attempts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL,
      challenge_id TEXT NOT NULL,
      score INTEGER NOT NULL DEFAULT 0,
      passed INTEGER NOT NULL DEFAULT 0,
      errors_json TEXT NOT NULL DEFAULT '[]',
      result_json TEXT NOT NULL DEFAULT '{}',
      elapsed_minutes INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  migrate(db);
  const firstMigration = db.prepare(`
    SELECT version, name, applied_at
    FROM schema_migrations
    WHERE version = 2026071501
  `).get();
  assert.ok(firstMigration, "classroom migration should record its stable version");
  migrate(db);

  assert.equal(db.pragma("busy_timeout", { simple: true }), 5000);
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name);
  assert.ok(tables.includes("classroom_sessions"));
  assert.ok(tables.includes("student_session_states"));
  assert.deepEqual(
    db.prepare("PRAGMA table_info(classroom_sessions)").all().map((row) => row.name),
    CLASSROOM_SESSION_COLUMNS,
  );
  assert.deepEqual(
    db.prepare("PRAGMA table_info(student_session_states)").all().map((row) => row.name),
    STUDENT_SESSION_STATE_COLUMNS,
  );
  const attemptColumns = db.prepare("PRAGMA table_info(challenge_attempts)").all().map((row) => row.name);
  assert.ok(attemptColumns.includes("session_id"));
  assert.ok(attemptColumns.includes("client_submission_id"));
  const attemptIndexes = db.prepare("PRAGMA index_list(challenge_attempts)").all().map((row) => row.name);
  assert.ok(attemptIndexes.includes("idx_attempts_student_submission"));
  const sessionIndexes = db.prepare("PRAGMA index_list(classroom_sessions)").all().map((row) => row.name);
  assert.ok(sessionIndexes.includes("idx_active_session_per_class"));
  assert.deepEqual(
    db.prepare(`
      SELECT version, name, applied_at
      FROM schema_migrations
      WHERE version = 2026071501
    `).all(),
    [{ version: 2026071501, name: "classroom_mission_loop", applied_at: firstMigration.applied_at }],
  );
  db.close();
});

test("classroom migration rolls back every schema change when version recording fails", () => {
  const db = openDatabase(":memory:");
  db.exec(`
    CREATE TABLE schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TRIGGER reject_classroom_migration
    BEFORE INSERT ON schema_migrations
    WHEN NEW.version = 2026071501
    BEGIN
      SELECT RAISE(ABORT, 'forced classroom migration failure');
    END;
  `);
  assert.throws(() => migrate(db), /forced classroom migration failure/);
  const names = db.prepare("SELECT name FROM sqlite_master WHERE type IN ('table', 'index')").all().map((row) => row.name);
  for (const name of [
    "classroom_sessions",
    "student_session_states",
    "idx_active_session_per_class",
    "idx_attempts_student_submission",
    "idx_student_session_student",
  ]) assert.ok(!names.includes(name));
  const columns = db.prepare("PRAGMA table_info(challenge_attempts)").all().map((row) => row.name);
  assert.ok(!columns.includes("session_id"));
  assert.ok(!columns.includes("client_submission_id"));
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM schema_migrations WHERE version = 2026071501").get().count, 0);
  db.close();
});

test("classroom partial indexes enforce active-session and submission idempotency semantics", () => {
  const db = openDatabase(":memory:");
  migrate(db);
  const teacher = createUserRecord(db, "teacher-index", "Index Teacher", "teacher");
  const firstStudent = createUserRecord(db, "student-index-a", "First Index Student", "student");
  const secondStudent = createUserRecord(db, "student-index-b", "Second Index Student", "student");
  const firstClass = createClass(db, teacher.id, "Indexed Class");
  const secondClass = createClass(db, teacher.id, "Other Indexed Class");

  const insertAttempt = db.prepare(`
    INSERT INTO challenge_attempts (student_id, challenge_id, client_submission_id)
    VALUES (?, 'computer-components', ?)
  `);
  insertAttempt.run(firstStudent.id, "submission-unique");
  assert.throws(
    () => insertAttempt.run(firstStudent.id, "submission-unique"),
    /UNIQUE constraint failed: challenge_attempts.student_id, challenge_attempts.client_submission_id/,
  );
  insertAttempt.run(secondStudent.id, "submission-unique");
  insertAttempt.run(firstStudent.id, null);
  insertAttempt.run(firstStudent.id, null);

  const insertDraft = db.prepare(`
    INSERT INTO classroom_sessions
      (class_id, teacher_id, template_key, template_version, title, status,
       duration_minutes, pass_score, allow_makeup, config_json)
    VALUES (?, ?, 'computer-data-flow', 1, ?, 'draft', 45, 80, 0, '{}')
  `);
  const firstSessionId = Number(insertDraft.run(firstClass.id, teacher.id, "First Draft").lastInsertRowid);
  const secondSessionId = Number(insertDraft.run(firstClass.id, teacher.id, "Second Draft").lastInsertRowid);
  const otherSessionId = Number(insertDraft.run(secondClass.id, teacher.id, "Other Draft").lastInsertRowid);
  db.prepare("UPDATE classroom_sessions SET status = 'live' WHERE id = ?").run(firstSessionId);
  assert.throws(
    () => db.prepare("UPDATE classroom_sessions SET status = 'paused' WHERE id = ?").run(secondSessionId),
    /UNIQUE constraint failed: classroom_sessions.class_id/,
  );
  db.prepare("UPDATE classroom_sessions SET status = 'live' WHERE id = ?").run(otherSessionId);
  db.close();
});

test("draft creation snapshots every current class member and exposes the exact repository surface", () => {
  const db = openDatabase(":memory:");
  migrate(db);
  const teacher = createUserRecord(db, "teacher-repo", "Repository Teacher", "teacher");
  const firstStudent = createUserRecord(db, "student-repo-a", "Alpha Student", "student");
  const secondStudent = createUserRecord(db, "student-repo-b", "Beta Student", "student");
  const classRow = createClass(db, teacher.id, "Repository Test Class");
  addStudentToClass(db, classRow.id, firstStudent.id);
  addStudentToClass(db, classRow.id, secondStudent.id);
  const repository = createClassroomSessionRepository(db);

  assert.deepEqual(Object.keys(repository).sort(), [
    "createDraft",
    "enterStudent",
    "findActiveConflictsForClass",
    "findCurrentForTeacherClass",
    "findCurrentForStudent",
    "findDuplicateAttempt",
    "freezeReport",
    "getById",
    "getOverview",
    "getStudentState",
    "transition",
    "updateStudentAfterAttempt",
  ].sort());

  const session = createDraft(repository, classRow.id, teacher.id);

  assert.equal(session.status, "draft");
  assert.equal(session.allow_makeup, 0);
  assert.deepEqual(repository.getById(session.id), session);
  assert.equal(repository.getStudentState(session.id, firstStudent.id).status, "not_started");
  assert.equal(repository.getStudentState(session.id, secondStudent.id).status, "not_started");
  assert.equal(repository.getStudentState(session.id, teacher.id), null);
  db.close();
});

test("teacher recovery prefers an active session over a newer draft and falls back after it ends", () => {
  const db = openDatabase(":memory:");
  migrate(db);
  const teacher = createUserRecord(db, "teacher-recovery", "Recovery Teacher", "teacher");
  const classRow = createClass(db, teacher.id, "Recovery Class");
  const repository = createClassroomSessionRepository(db);
  const activeDraft = createDraft(repository, classRow.id, teacher.id, { title: "Active Session" });
  const liveSession = repository.transition(activeDraft.id, "draft", "live", {
    activeStartedAt: "2026-07-17T08:00:00.000Z",
  });
  const newerDraft = createDraft(repository, classRow.id, teacher.id, { title: "Next Session" });

  assert.equal(repository.findCurrentForTeacherClass(teacher.id, classRow.id)?.id, liveSession.id);

  repository.transition(liveSession.id, "live", "ended", {
    endedAt: "2026-07-17T08:30:00.000Z",
  });
  assert.equal(repository.findCurrentForTeacherClass(teacher.id, classRow.id)?.id, newerDraft.id);
  db.close();
});

test("late members are snapshotted independently by discovery and direct entry", () => {
  const db = openDatabase(":memory:");
  migrate(db);
  const teacher = createUserRecord(db, "teacher-late-member", "Late Member Teacher", "teacher");
  const discoveredStudent = createUserRecord(db, "student-late-discovery", "Late Discovery Student", "student");
  const enteringStudent = createUserRecord(db, "student-late-entry", "Late Entry Student", "student");
  const classRow = createClass(db, teacher.id, "Late Member Class");
  const repository = createClassroomSessionRepository(db);
  const session = createDraft(repository, classRow.id, teacher.id);

  assert.equal(repository.getStudentState(session.id, discoveredStudent.id), null);
  assert.equal(repository.getStudentState(session.id, enteringStudent.id), null);
  addStudentToClass(db, classRow.id, discoveredStudent.id);
  addStudentToClass(db, classRow.id, enteringStudent.id);
  repository.transition(session.id, "draft", "live");

  assert.equal(repository.findCurrentForStudent(discoveredStudent.id).id, session.id);
  assert.equal(repository.getStudentState(session.id, discoveredStudent.id)?.status, "not_started");
  assert.equal(repository.getStudentState(session.id, enteringStudent.id), null);
  assert.equal(repository.enterStudent(session.id, enteringStudent.id)?.status, "in_progress");
  db.close();
});

test("student discovery, entry, conflict lookup, and compare-and-set transitions persist session state", () => {
  const db = openDatabase(":memory:");
  migrate(db);
  const teacher = createUserRecord(db, "teacher-flow", "Flow Teacher", "teacher");
  const student = createUserRecord(db, "student-flow", "Flow Student", "student");
  const firstClass = createClass(db, teacher.id, "First Class");
  const secondClass = createClass(db, teacher.id, "Second Class");
  addStudentToClass(db, firstClass.id, student.id);
  addStudentToClass(db, secondClass.id, student.id);
  const repository = createClassroomSessionRepository(db);
  const firstSession = createDraft(repository, firstClass.id, teacher.id, { title: "Live Session" });

  assert.equal(repository.findCurrentForStudent(student.id), null);
  assert.equal(repository.transition(firstSession.id, "paused", "live"), null);

  const liveSession = repository.transition(firstSession.id, "draft", "live", {
    activeStartedAt: "2026-07-15T08:00:00.000Z",
    accumulatedActiveSeconds: 12,
  });
  assert.equal(liveSession.status, "live");
  assert.equal(liveSession.active_started_at, "2026-07-15T08:00:00.000Z");
  assert.equal(liveSession.accumulated_active_seconds, 12);
  assert.equal(repository.findCurrentForStudent(student.id).id, firstSession.id);

  const enteredState = repository.enterStudent(firstSession.id, student.id);
  assert.equal(enteredState.status, "in_progress");
  assert.ok(enteredState.entered_at);
  assert.ok(enteredState.last_activity_at);

  assert.deepEqual(repository.findActiveConflictsForClass(secondClass.id), [{
    student_id: student.id,
    display_name: "Flow Student",
    session_id: firstSession.id,
    title: "Live Session",
  }]);
  assert.deepEqual(repository.findActiveConflictsForClass(firstClass.id, firstSession.id), []);
  db.close();
});

test("attempt lookup, student rewards, report freezing, and overview reads remain deterministic", () => {
  const db = openDatabase(":memory:");
  migrate(db);
  const teacher = createUserRecord(db, "teacher-results", "Results Teacher", "teacher");
  const secondStudent = createUserRecord(db, "student-results-z", "Zulu Student", "student");
  const firstStudent = createUserRecord(db, "student-results-a", "Alpha Student", "student");
  const classRow = createClass(db, teacher.id, "Results Class");
  addStudentToClass(db, classRow.id, secondStudent.id);
  addStudentToClass(db, classRow.id, firstStudent.id);
  const repository = createClassroomSessionRepository(db);
  const session = createDraft(repository, classRow.id, teacher.id);

  const attemptResult = db.prepare(`
    INSERT INTO challenge_attempts
      (student_id, challenge_id, score, passed, session_id, client_submission_id)
    VALUES (?, 'computer-components', 92, 1, ?, 'submission-001')
  `).run(firstStudent.id, session.id);
  const duplicate = repository.findDuplicateAttempt(firstStudent.id, "submission-001");
  assert.equal(duplicate.id, Number(attemptResult.lastInsertRowid));
  assert.equal(repository.findDuplicateAttempt(firstStudent.id, "missing-submission"), null);

  const completedAt = "2026-07-15T08:30:00.000Z";
  const result = { score: 92, badges: ["component-explorer"] };
  const updatedState = repository.updateStudentAfterAttempt({
    sessionId: session.id,
    studentId: firstStudent.id,
    status: "completed",
    currentStageIndex: 4,
    xp: 130,
    stars: 2,
    streak: 3,
    result,
    completedAt,
  });
  assert.equal(updatedState.status, "completed");
  assert.equal(updatedState.current_stage_index, 4);
  assert.equal(updatedState.xp, 130);
  assert.equal(updatedState.stars, 2);
  assert.equal(updatedState.streak, 3);
  assert.deepEqual(JSON.parse(updatedState.result_json), result);
  assert.equal(updatedState.completed_at, completedAt);

  const firstReport = { averageScore: 92, completedStudents: 1 };
  const frozen = repository.freezeReport(session.id, firstReport);
  assert.deepEqual(JSON.parse(frozen.report_json), firstReport);
  repository.freezeReport(session.id, { averageScore: 0 });
  assert.deepEqual(JSON.parse(repository.getById(session.id).report_json), firstReport);

  const overview = repository.getOverview(session.id);
  assert.equal(overview.session.id, session.id);
  assert.deepEqual(overview.students.map((row) => row.display_name), ["Alpha Student", "Zulu Student"]);
  assert.deepEqual(overview.students.map((row) => row.username), ["student-results-a", "student-results-z"]);
  db.close();
});
