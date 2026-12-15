import assert from "node:assert/strict";
import test from "node:test";
import { openDatabase } from "./db.js";
import { createUser, createClass, addStudentToClass, migrate } from "./db.js";
import {
  addReport, classSummary, ensureGradebookTables, getGradebook, listForStudent,
  publishGradebook, upsertGradebook, withdrawGradebook, listAudit,
} from "./gradebookRepository.js";

function seed() {
  const db = openDatabase(":memory:");
  migrate(db);
  ensureGradebookTables(db);
  const teacher = createUser(db, { username: "g-teacher", displayName: "成绩教师", role: "teacher", passwordHash: "x" });
  const student = createUser(db, { username: "2026901", displayName: "成绩学生", role: "student", passwordHash: "x" });
  const classroom = createClass(db, teacher.id, "成绩册验证班");
  addStudentToClass(db, classroom.id, student.id);
  return { db, teacher, student, classroom };
}

test("A22 成绩册落库：五项分值 + N2 四次报告 → 82.5，并可发布", () => {
  const { db, teacher, student, classroom } = seed();
  try {
    for (const [attemptId, score] of [["a1", 70], ["a2", 80], ["a3", 90], ["a4", 100]]) {
      addReport(db, { classId: classroom.id, studentId: student.id, attemptId, score });
    }
    const saved = upsertGradebook(db, {
      classId: classroom.id, studentId: student.id, n1: 80, n3: 90, n4: 75, finalScore: 82,
      teacherConfirmed: true, actorId: teacher.id,
    });
    assert.equal(saved.n2, 85);
    assert.equal(saved.n2Count, 4);
    assert.equal(saved.total.total, 82.5);
    assert.equal(saved.published, false);
    const published = publishGradebook(db, { classId: classroom.id, studentId: student.id, reason: "首次发布", actorId: teacher.id });
    assert.equal(published.published, true);
    assert.ok(published.publishedAt);
    assert.equal(listForStudent(db, student.id).length, 1);
  } finally { db.close(); }
});

test("A22 重交不增次数：同 attemptId 被忽略", () => {
  const { db, student, classroom } = seed();
  try {
    addReport(db, { classId: classroom.id, studentId: student.id, attemptId: "a1", score: 70 });
    const repeated = addReport(db, { classId: classroom.id, studentId: student.id, attemptId: "a1", score: 100 });
    assert.equal(repeated.repeated, true);
    const record = getGradebook(db, classroom.id, student.id) ?? { reports: [{ score: 70 }] };
    assert.equal(listAudit(db, classroom.id).filter(row => row.action === "report").length, 1);
    assert.equal(repeated.score, 70, "重交保留首次分");
  } finally { db.close(); }
});

test("A22 缺项不静默发布：409 且列出待处理", () => {
  const { db, teacher, student, classroom } = seed();
  try {
    upsertGradebook(db, { classId: classroom.id, studentId: student.id, n1: 80, n3: 90, n4: 75, finalScore: 82, teacherConfirmed: true, actorId: teacher.id });
    const record = getGradebook(db, classroom.id, student.id);
    assert.equal(record.total.status, "incomplete");
    assert.deepEqual(record.total.missing, ["n2"]);
    assert.throws(() => publishGradebook(db, { classId: classroom.id, studentId: student.id, actorId: teacher.id }), error => error.status === 409);
  } finally { db.close(); }
});

test("A22 未确认不能发布；撤回后学生看不到", () => {
  const { db, teacher, student, classroom } = seed();
  try {
    for (const [attemptId, score] of [["a1", 70], ["a2", 80], ["a3", 90], ["a4", 100]]) {
      addReport(db, { classId: classroom.id, studentId: student.id, attemptId, score });
    }
    upsertGradebook(db, { classId: classroom.id, studentId: student.id, n1: 80, n3: 90, n4: 75, finalScore: 82, teacherConfirmed: false, actorId: teacher.id });
    assert.throws(() => publishGradebook(db, { classId: classroom.id, studentId: student.id, actorId: teacher.id }), error => /教师未确认/.test(error.message));
    upsertGradebook(db, { classId: classroom.id, studentId: student.id, teacherConfirmed: true, actorId: teacher.id });
    publishGradebook(db, { classId: classroom.id, studentId: student.id, actorId: teacher.id });
    assert.equal(listForStudent(db, student.id).length, 1);
    withdrawGradebook(db, { classId: classroom.id, studentId: student.id, reason: "复查", actorId: teacher.id });
    assert.equal(listForStudent(db, student.id).length, 0, "撤回后学生不可见");
    assert.ok(listAudit(db, classroom.id).some(row => row.action === "withdraw"));
  } finally { db.close(); }
});

test("A22 班级汇总：缺项照实列出，不重算比重", () => {
  const { db, teacher, student, classroom } = seed();
  try {
    for (const [attemptId, score] of [["a1", 70], ["a2", 80], ["a3", 90], ["a4", 100]]) {
      addReport(db, { classId: classroom.id, studentId: student.id, attemptId, score });
    }
    upsertGradebook(db, { classId: classroom.id, studentId: student.id, n1: 80, n3: 90, n4: 75, finalScore: 82, teacherConfirmed: true, actorId: teacher.id });
    const summary = classSummary(db, classroom.id);
    assert.equal(summary.students, 1);
    assert.equal(summary.complete, 1);
    assert.equal(summary.incomplete, 0);
    assert.equal(summary.average, 82.5);
    assert.equal(summary.weights.final, 0.5);
  } finally { db.close(); }
});