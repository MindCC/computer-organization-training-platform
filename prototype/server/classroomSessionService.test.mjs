import test from "node:test";
import assert from "node:assert/strict";

import { getCircuitChallenge } from "../src/circuit/challengeCircuitModel.js";
import {
  addStudentToClass,
  createClass,
  createUser,
  getStudentProgress,
  migrate,
  openDatabase,
  recordStudentAttempt,
} from "./db.js";
import {
  ALLOWED_TRANSITIONS,
  calculateBadges,
  calculateRewards,
  computeActiveSeconds,
  createClassroomSessionService,
} from "./classroomSessionService.js";

const START_MS = Date.parse("2026-07-15T08:00:00.000Z");

function createFixture({ students = 1 } = {}) {
  const db = openDatabase(":memory:");
  migrate(db);
  let nowMs = START_MS;
  const teacher = createUserRecord(db, "teacher-main", "Main Teacher", "teacher");
  const otherTeacher = createUserRecord(db, "teacher-other", "Other Teacher", "teacher");
  const classRow = createClass(db, teacher.id, "Mission Class");
  const studentRows = [];
  for (let index = 0; index < students; index += 1) {
    const student = createUserRecord(db, `student-${index}`, `Student ${index}`, "student");
    addStudentToClass(db, classRow.id, student.id);
    studentRows.push(student);
  }
  const outsider = createUserRecord(db, "student-outsider", "Outsider", "student");
  const service = createClassroomSessionService({ db, now: () => nowMs });
  return {
    db,
    service,
    teacher,
    otherTeacher,
    classRow,
    students: studentRows,
    outsider,
    advance(milliseconds) {
      nowMs += milliseconds;
    },
  };
}

function createUserRecord(db, username, displayName, role) {
  return createUser(db, { username, displayName, role, passwordHash: "test-password-hash" });
}

function createDraft(fixture, overrides = {}) {
  return fixture.service.createDraft({
    teacherId: fixture.teacher.id,
    classId: fixture.classRow.id,
    config: {
      templateKey: "computer-data-flow",
      durationMinutes: 10,
      passScore: 80,
      allowMakeup: false,
      ...overrides,
    },
  });
}

function expectError(code, status, callback) {
  assert.throws(callback, (error) => {
    assert.equal(error.code, code);
    assert.equal(error.status, status);
    return true;
  });
}

function participationPayload() {
  return {
    challengeId: "computer-components",
    result: { completed: true, elapsedMinutes: 1 },
  };
}

function circuitPayload(challengeId, edges = getCircuitChallenge(challengeId).requiredEdges) {
  return {
    challengeId,
    result: { edges, score: 0, passed: false, errors: [], elapsedMinutes: 1 },
  };
}

test("the transition matrix allows only draft-live, live-paused, paused-live, and live-or-paused-ended", () => {
  assert.deepEqual(
    Object.fromEntries(Object.entries(ALLOWED_TRANSITIONS).map(([status, targets]) => [status, [...targets]])),
    {
      draft: ["live"],
      live: ["paused", "ended"],
      paused: ["live", "ended"],
      ended: [],
    },
  );

  for (const from of Object.keys(ALLOWED_TRANSITIONS)) {
    for (const to of Object.keys(ALLOWED_TRANSITIONS)) {
      const expected = (from === "draft" && to === "live")
        || (from === "live" && ["paused", "ended"].includes(to))
        || (from === "paused" && ["live", "ended"].includes(to));
      assert.equal(ALLOWED_TRANSITIONS[from].has(to), expected, `${from} -> ${to}`);
    }
  }
});

test("session controls enforce transitions and accumulate only live time", () => {
  const fixture = createFixture();
  const session = createDraft(fixture);
  expectError("INVALID_SESSION_TRANSITION", 409, () => fixture.service.pause({
    teacherId: fixture.teacher.id,
    sessionId: session.id,
  }));
  expectError("INVALID_SESSION_TRANSITION", 409, () => fixture.service.resume({
    teacherId: fixture.teacher.id,
    sessionId: session.id,
  }));
  expectError("INVALID_SESSION_TRANSITION", 409, () => fixture.service.end({
    teacherId: fixture.teacher.id,
    sessionId: session.id,
  }));

  const live = fixture.service.start({ teacherId: fixture.teacher.id, sessionId: session.id });
  assert.equal(live.status, "live");
  assert.equal(computeActiveSeconds(live, START_MS + 12_900), 12);
  expectError("INVALID_SESSION_TRANSITION", 409, () => fixture.service.start({
    teacherId: fixture.teacher.id,
    sessionId: session.id,
  }));

  fixture.advance(12_900);
  const paused = fixture.service.pause({ teacherId: fixture.teacher.id, sessionId: session.id });
  assert.equal(paused.status, "paused");
  assert.equal(paused.accumulated_active_seconds, 12);
  fixture.advance(30_000);
  assert.equal(computeActiveSeconds(paused, START_MS + 42_900), 12);

  const resumed = fixture.service.resume({ teacherId: fixture.teacher.id, sessionId: session.id });
  assert.equal(resumed.status, "live");
  fixture.advance(7_500);
  const ended = fixture.service.end({ teacherId: fixture.teacher.id, sessionId: session.id });
  assert.equal(ended.session.status, "ended");
  assert.equal(ended.session.accumulated_active_seconds, 19);
  for (const action of ["start", "pause", "resume", "end"]) {
    expectError("INVALID_SESSION_TRANSITION", 409, () => fixture.service[action]({
      teacherId: fixture.teacher.id,
      sessionId: session.id,
    }));
  }
  fixture.db.close();
});

test("reads automatically expire a live session and freeze settlement once", () => {
  const fixture = createFixture();
  const session = createDraft(fixture);
  fixture.service.start({ teacherId: fixture.teacher.id, sessionId: session.id });
  fixture.advance(10 * 60 * 1000 + 1_000);

  const current = fixture.service.getStudentCurrent({ studentId: fixture.students[0].id });
  assert.equal(current.session.status, "ended");
  assert.equal(current.session.accumulated_active_seconds, 601);
  const firstReportJson = fixture.db.prepare("SELECT report_json FROM classroom_sessions WHERE id = ?").get(session.id).report_json;
  const overview = fixture.service.getTeacherOverview({ teacherId: fixture.teacher.id, sessionId: session.id });
  assert.equal(overview.session.status, "ended");
  assert.equal(fixture.db.prepare("SELECT report_json FROM classroom_sessions WHERE id = ?").get(session.id).report_json, firstReportJson);
  fixture.db.close();
});

test("every teacher operation checks class or session ownership and every student write checks membership", () => {
  const fixture = createFixture();
  expectError("CLASS_NOT_FOUND", 404, () => fixture.service.createDraft({
    teacherId: fixture.otherTeacher.id,
    classId: fixture.classRow.id,
    config: { templateKey: "computer-data-flow", durationMinutes: 10, passScore: 80 },
  }));
  const session = createDraft(fixture);
  for (const action of ["start", "pause", "resume", "end"]) {
    expectError("SESSION_NOT_FOUND", 404, () => fixture.service[action]({
      teacherId: fixture.otherTeacher.id,
      sessionId: session.id,
    }));
  }
  expectError("SESSION_NOT_FOUND", 404, () => fixture.service.getTeacherOverview({
    teacherId: fixture.otherTeacher.id,
    sessionId: session.id,
  }));
  expectError("SESSION_NOT_FOUND", 404, () => fixture.service.getReport({
    teacherId: fixture.otherTeacher.id,
    sessionId: session.id,
  }));

  fixture.service.start({ teacherId: fixture.teacher.id, sessionId: session.id });
  assert.equal(fixture.service.getStudentCurrent({ studentId: fixture.outsider.id }), null);
  expectError("SESSION_NOT_FOUND", 404, () => fixture.service.enterStudent({
    studentId: fixture.outsider.id,
    sessionId: session.id,
  }));
  expectError("SESSION_NOT_FOUND", 404, () => fixture.service.submitAttempt({
    studentId: fixture.outsider.id,
    sessionId: session.id,
    clientSubmissionId: "outsider-submission",
    payload: participationPayload(),
  }));
  fixture.db.close();
});

test("starting rejects students who already belong to an active session in another class", () => {
  const fixture = createFixture();
  const firstSession = createDraft(fixture);
  fixture.service.start({ teacherId: fixture.teacher.id, sessionId: firstSession.id });

  const secondClass = createClass(fixture.db, fixture.otherTeacher.id, "Conflicting Class");
  addStudentToClass(fixture.db, secondClass.id, fixture.students[0].id);
  const secondSession = fixture.service.createDraft({
    teacherId: fixture.otherTeacher.id,
    classId: secondClass.id,
    config: { templateKey: "computer-data-flow", durationMinutes: 10, passScore: 80 },
  });
  assert.throws(
    () => fixture.service.start({ teacherId: fixture.otherTeacher.id, sessionId: secondSession.id }),
    (error) => {
      assert.equal(error.code, "ACTIVE_SESSION_CONFLICT");
      assert.equal(error.status, 409);
      assert.deepEqual(error.conflicts.map(({ student_id, session_id }) => ({ student_id, session_id })), [{
        student_id: fixture.students[0].id,
        session_id: firstSession.id,
      }]);
      return true;
    },
  );
  fixture.db.close();
});

test("starting expires stale conflicting sessions before deciding whether the class is blocked", () => {
  const fixture = createFixture();
  const staleSession = createDraft(fixture);
  fixture.service.start({ teacherId: fixture.teacher.id, sessionId: staleSession.id });

  const secondClass = createClass(fixture.db, fixture.otherTeacher.id, "Next Class");
  addStudentToClass(fixture.db, secondClass.id, fixture.students[0].id);
  const nextSession = fixture.service.createDraft({
    teacherId: fixture.otherTeacher.id,
    classId: secondClass.id,
    config: { templateKey: "computer-data-flow", durationMinutes: 10, passScore: 80 },
  });
  fixture.advance(10 * 60 * 1000 + 1_000);

  const started = fixture.service.start({ teacherId: fixture.otherTeacher.id, sessionId: nextSession.id });
  assert.equal(started.status, "live");
  const expired = fixture.db.prepare("SELECT * FROM classroom_sessions WHERE id = ?").get(staleSession.id);
  assert.equal(expired.status, "ended");
  assert.notEqual(expired.report_json, null);
  fixture.db.close();
});

test("a same-class active-session index race returns a structured classroom conflict", () => {
  const fixture = createFixture();
  const firstSession = createDraft(fixture);
  const secondSession = createDraft(fixture);
  fixture.db.exec(`
    CREATE TRIGGER simulate_active_session_race
    BEFORE UPDATE OF status ON classroom_sessions
    WHEN NEW.id = ${Number(secondSession.id)} AND NEW.status = 'live'
    BEGIN
      UPDATE classroom_sessions SET status = 'live' WHERE id = ${Number(firstSession.id)};
    END;
  `);

  expectError("ACTIVE_SESSION_CONFLICT", 409, () => fixture.service.start({
    teacherId: fixture.teacher.id,
    sessionId: secondSession.id,
  }));
  fixture.db.close();
});


test("reward helpers cover first passes, streaks, star boundaries, and fixed badges", () => {
  assert.deepEqual(calculateRewards({
    stageScores: [100],
    firstAttemptPasses: [true],
    stageAttempts: [1],
    streak: 1,
    passScore: 80,
  }), { xp: 130, stars: 0, average: 100 });
  assert.equal(calculateRewards({ stageScores: [79, 79, 79, 79], firstAttemptPasses: [], stageAttempts: [1, 1, 1, 1], streak: 0, passScore: 80 }).stars, 0);
  assert.equal(calculateRewards({ stageScores: [80, 80, 80, 80], firstAttemptPasses: [], stageAttempts: [1, 1, 1, 1], streak: 0, passScore: 80 }).stars, 1);
  assert.equal(calculateRewards({ stageScores: [90, 90, 90, 90], firstAttemptPasses: [], stageAttempts: [1, 1, 1, 1], streak: 0, passScore: 80 }).stars, 2);
  assert.equal(calculateRewards({ stageScores: [95, 95, 95, 95], firstAttemptPasses: [], stageAttempts: [1, 2, 1, 2], streak: 0, passScore: 80 }).stars, 3);
  assert.equal(calculateRewards({ stageScores: [100, 100, 100, 100], firstAttemptPasses: [], stageAttempts: [1, 3, 1, 1], streak: 0, passScore: 80 }).stars, 2);
  assert.deepEqual(calculateBadges(["components"]), ["部件识别者"]);
  assert.deepEqual(calculateBadges(["components", "instruction-data", "data-flow"]), ["部件识别者", "数据流侦探"]);
});

test("submissions award first-pass XP, reset streaks, and complete four stages with badges and stars", () => {
  const fixture = createFixture();
  const studentId = fixture.students[0].id;
  const session = createDraft(fixture);
  fixture.service.start({ teacherId: fixture.teacher.id, sessionId: session.id });
  fixture.service.enterStudent({ studentId, sessionId: session.id });

  const first = fixture.service.submitAttempt({
    studentId,
    sessionId: session.id,
    clientSubmissionId: "stage-0-pass",
    payload: participationPayload(),
  });
  assert.equal(first.classroomSession.state.xp, 130);
  assert.equal(first.classroomSession.state.streak, 1);
  assert.equal(first.classroomSession.state.current_stage_index, 1);

  const failed = fixture.service.submitAttempt({
    studentId,
    sessionId: session.id,
    clientSubmissionId: "stage-1-fail",
    payload: circuitPayload("program-flow", []),
  });
  assert.equal(failed.result.passed, false);
  assert.equal(failed.classroomSession.state.streak, 0);
  assert.equal(failed.classroomSession.state.current_stage_index, 1);

  const second = fixture.service.submitAttempt({
    studentId,
    sessionId: session.id,
    clientSubmissionId: "stage-1-pass",
    payload: circuitPayload("program-flow"),
  });
  assert.equal(second.result.passed, true);
  assert.equal(second.classroomSession.state.streak, 1);
  for (const challengeId of ["instruction-data", "data-flow"]) {
    fixture.service.submitAttempt({
      studentId,
      sessionId: session.id,
      clientSubmissionId: `${challengeId}-pass`,
      payload: circuitPayload(challengeId),
    });
  }

  const state = fixture.db.prepare(`
    SELECT * FROM student_session_states WHERE session_id = ? AND student_id = ?
  `).get(session.id, studentId);
  const result = JSON.parse(state.result_json);
  assert.equal(state.status, "completed");
  assert.equal(state.current_stage_index, 4);
  assert.equal(state.streak, 3);
  assert.equal(state.stars, 3);
  assert.equal(state.xp, 530);
  assert.deepEqual(result.stageAttempts, [1, 2, 1, 1]);
  assert.deepEqual(result.badges, ["部件识别者", "数据流侦探"]);
  fixture.db.close();
});

test("failed partial scores count toward monotonic XP and later improvements add only the score delta", () => {
  const fixture = createFixture();
  const studentId = fixture.students[0].id;
  const session = createDraft(fixture);
  fixture.service.start({ teacherId: fixture.teacher.id, sessionId: session.id });
  fixture.service.enterStudent({ studentId, sessionId: session.id });
  const firstPass = fixture.service.submitAttempt({
    studentId,
    sessionId: session.id,
    clientSubmissionId: "partial-stage-0-pass",
    payload: participationPayload(),
  });
  assert.equal(firstPass.classroomSession.state.xp, 130);

  const requiredEdges = getCircuitChallenge("program-flow").requiredEdges;
  const firstFailure = fixture.service.submitAttempt({
    studentId,
    sessionId: session.id,
    clientSubmissionId: "partial-stage-1-50",
    payload: circuitPayload("program-flow", requiredEdges.slice(0, 2)),
  });
  assert.equal(firstFailure.result.score, 50);
  assert.equal(firstFailure.classroomSession.state.xp, 180);
  assert.equal(firstFailure.classroomSession.state.streak, 0);
  assert.deepEqual(firstFailure.classroomSession.state.result.stageScores, [100, 50, null, null]);

  const improvedFailure = fixture.service.submitAttempt({
    studentId,
    sessionId: session.id,
    clientSubmissionId: "partial-stage-1-75",
    payload: circuitPayload("program-flow", requiredEdges.slice(0, 3)),
  });
  assert.equal(improvedFailure.result.score, 75);
  assert.equal(improvedFailure.classroomSession.state.xp, firstFailure.classroomSession.state.xp + 25);
  assert.equal(improvedFailure.classroomSession.state.result.streakXpEarned, 10);
  fixture.db.close();
});


test("duplicate submission IDs return the first result without changing attempts or rewards", () => {
  const fixture = createFixture();
  const studentId = fixture.students[0].id;
  const session = createDraft(fixture);
  fixture.service.start({ teacherId: fixture.teacher.id, sessionId: session.id });
  fixture.service.enterStudent({ studentId, sessionId: session.id });
  const input = {
    studentId,
    sessionId: session.id,
    clientSubmissionId: "same-submission-id",
    payload: participationPayload(),
  };
  const first = fixture.service.submitAttempt(input);
  const duplicate = fixture.service.submitAttempt(input);
  assert.equal(duplicate.duplicate, true);
  assert.deepEqual(duplicate.result, first.result);
  assert.equal(duplicate.classroomSession.state.xp, first.classroomSession.state.xp);
  assert.equal(fixture.db.prepare(`
    SELECT COUNT(*) AS count FROM challenge_attempts WHERE student_id = ? AND client_submission_id = ?
  `).get(studentId, input.clientSubmissionId).count, 1);
  assert.equal(getStudentProgress(fixture.db, studentId)["computer-components"].attempts, 1);
  fixture.db.close();
});

test("duplicate retries without a session id return the original frozen session after it ends", () => {
  const fixture = createFixture();
  const studentId = fixture.students[0].id;
  const session = createDraft(fixture);
  fixture.service.start({ teacherId: fixture.teacher.id, sessionId: session.id });
  const first = fixture.service.submitAttempt({
    studentId,
    sessionId: session.id,
    clientSubmissionId: "retry-after-end",
    payload: participationPayload(),
  });
  fixture.service.end({ teacherId: fixture.teacher.id, sessionId: session.id });

  const duplicate = fixture.service.submitAttempt({
    studentId,
    clientSubmissionId: "retry-after-end",
    payload: participationPayload(),
  });
  assert.equal(duplicate.duplicate, true);
  assert.deepEqual(duplicate.result, first.result);
  assert.equal(duplicate.classroomSession.session.id, session.id);
  assert.equal(duplicate.classroomSession.session.status, "ended");
  assert.equal(duplicate.classroomSession.state.xp, first.classroomSession.state.xp);
  assert.equal(fixture.db.prepare(`
    SELECT COUNT(*) AS count FROM challenge_attempts WHERE student_id = ? AND client_submission_id = ?
  `).get(studentId, "retry-after-end").count, 1);
  fixture.db.close();
});


test("paused and mismatched-stage submissions are rejected without writes", () => {
  const fixture = createFixture();
  const studentId = fixture.students[0].id;
  const session = createDraft(fixture);
  fixture.service.start({ teacherId: fixture.teacher.id, sessionId: session.id });
  fixture.service.enterStudent({ studentId, sessionId: session.id });
  expectError("STAGE_MISMATCH", 409, () => fixture.service.submitAttempt({
    studentId,
    sessionId: session.id,
    clientSubmissionId: "wrong-stage",
    payload: circuitPayload("program-flow"),
  }));
  fixture.service.pause({ teacherId: fixture.teacher.id, sessionId: session.id });
  expectError("SESSION_PAUSED", 409, () => fixture.service.submitAttempt({
    studentId,
    sessionId: session.id,
    clientSubmissionId: "paused-stage",
    payload: participationPayload(),
  }));
  assert.equal(fixture.db.prepare("SELECT COUNT(*) AS count FROM challenge_attempts WHERE session_id = ?").get(session.id).count, 0);
  fixture.db.close();
});

test("a grading exception rolls back attempt, long-term progress, and session rewards", () => {
  const fixture = createFixture();
  const studentId = fixture.students[0].id;
  const session = createDraft(fixture);
  fixture.service.start({ teacherId: fixture.teacher.id, sessionId: session.id });
  const beforeState = fixture.service.enterStudent({ studentId, sessionId: session.id }).state;
  const beforeProgress = getStudentProgress(fixture.db, studentId)["computer-components"];

  expectError("SUBMISSION_TOO_LARGE", 413, () => fixture.service.submitAttempt({
    studentId,
    sessionId: session.id,
    clientSubmissionId: "oversized-evidence",
    payload: {
      challengeId: "computer-components",
      result: { completed: true, trace: "x".repeat(64 * 1024) },
    },
  }));

  const afterState = fixture.db.prepare(`
    SELECT * FROM student_session_states WHERE session_id = ? AND student_id = ?
  `).get(session.id, studentId);
  const afterProgress = getStudentProgress(fixture.db, studentId)["computer-components"];
  assert.equal(fixture.db.prepare("SELECT COUNT(*) AS count FROM challenge_attempts WHERE session_id = ?").get(session.id).count, 0);
  assert.equal(afterState.current_stage_index, beforeState.current_stage_index);
  assert.equal(afterState.xp, beforeState.xp);
  assert.equal(afterState.result_json, beforeState.result_json);
  assert.equal(afterProgress.attempts, beforeProgress.attempts);
  fixture.db.close();
});

test("end freezes every student result and returns stable ownership-protected report reads", () => {
  const fixture = createFixture({ students: 2 });
  const session = createDraft(fixture);
  fixture.service.start({ teacherId: fixture.teacher.id, sessionId: session.id });
  fixture.service.enterStudent({ studentId: fixture.students[0].id, sessionId: session.id });
  fixture.service.submitAttempt({
    studentId: fixture.students[0].id,
    sessionId: session.id,
    clientSubmissionId: "report-stage",
    payload: participationPayload(),
  });
  expectError("SESSION_NOT_ENDED", 409, () => fixture.service.getReport({
    teacherId: fixture.teacher.id,
    sessionId: session.id,
  }));

  const ended = fixture.service.end({ teacherId: fixture.teacher.id, sessionId: session.id });
  assert.equal(ended.report.studentCount, 2);
  const frozenRows = fixture.db.prepare("SELECT result_json FROM student_session_states WHERE session_id = ?").all(session.id);
  assert.equal(frozenRows.every((row) => row.result_json != null), true);
  const studentSettlement = fixture.service.getStudentCurrent({ studentId: fixture.students[0].id });
  assert.equal(studentSettlement.session.status, "ended");
  assert.equal(studentSettlement.state.result.status, "in_progress");
  const first = fixture.service.getReport({ teacherId: fixture.teacher.id, sessionId: session.id });
  fixture.db.prepare("UPDATE student_session_states SET xp = 9999 WHERE session_id = ?").run(session.id);
  const second = fixture.service.getReport({ teacherId: fixture.teacher.id, sessionId: session.id });
  assert.deepEqual(second, first);
  assert.deepEqual(second, ended.report);
  fixture.db.close();
});

test("recordStudentAttempt keeps legacy calls compatible and joins an existing transaction when requested", () => {
  const fixture = createFixture();
  const studentId = fixture.students[0].id;
  recordStudentAttempt(fixture.db, studentId, "computer-components", {
    score: 100,
    passed: true,
    errors: [],
    elapsedMinutes: 2,
  });
  assert.equal(getStudentProgress(fixture.db, studentId)["computer-components"].attempts, 1);

  assert.throws(() => fixture.db.transaction(() => {
    recordStudentAttempt(fixture.db, studentId, "program-flow", {
      score: 40,
      passed: false,
      errors: [{ type: "forced" }],
      elapsedMinutes: 1,
    }, {
      inTransaction: true,
      sessionId: null,
      clientSubmissionId: "rolled-back-attempt",
    });
    throw new Error("rollback outer transaction");
  })(), /rollback outer transaction/);
  assert.equal(getStudentProgress(fixture.db, studentId)["program-flow"].attempts, 0);
  assert.equal(fixture.db.prepare("SELECT COUNT(*) AS count FROM challenge_attempts WHERE client_submission_id = ?").get("rolled-back-attempt").count, 0);
  fixture.db.close();
});
