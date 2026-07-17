import test from "node:test";
import assert from "node:assert/strict";

import { hashPassword, verifyPassword } from "./auth.js";
import { getCircuitChallenge } from "../src/circuit/challengeCircuitModel.js";
import { createApp } from "./app.js";
import { createUser, migrate, openDatabase } from "./db.js";

async function makeServer(options = {}) {
  const db = openDatabase(":memory:");
  migrate(db);
  createUser(db, {
    username: "teacher",
    displayName: "任课教师",
    role: "teacher",
    passwordHash: await hashPassword("Teacher123!"),
  });
  const app = createApp({
    db,
    serveStatic: false,
    assistantOptions: { env: {} },
    ...options,
  });
  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  const port = server.address().port;
  return {
    db,
    server,
    baseUrl: `http://127.0.0.1:${port}`,
    classroomSessionService: app.locals.classroomSessionService,
  };
}

async function request(baseUrl, path, options = {}, jar = {}) {
  const headers = { ...(options.headers ?? {}) };
  if (jar.cookie) headers.cookie = jar.cookie;
  const response = await fetch(`${baseUrl}${path}`, { ...options, headers });
  const setCookie = response.headers.get("set-cookie");
  if (setCookie) jar.cookie = setCookie.split(";")[0];
  const contentType = response.headers.get("content-type") ?? "";
  const body = contentType.includes("application/json") ? await response.json() : await response.text();
  return { response, body };
}

test("password hashing verifies correct password and rejects wrong password", async () => {
  const hashed = await hashPassword("Secret123!");
  assert.equal(await verifyPassword("Secret123!", hashed), true);
  assert.equal(await verifyPassword("wrong", hashed), false);
});

test("assistant route uses injected generator instead of host AI configuration", async () => {
  const calls = [];
  const { db, server, baseUrl } = await makeServer({
    assistantOptions: { env: { DEEPSEEK_API_KEY: "must-not-be-read" } },
    generateTeacherAssistantReport: async (_db, teacherId, classId, options) => {
      calls.push({ teacherId, classId, options });
      return {
        source: "fallback",
        generatedAt: "2026-07-15T00:00:00.000Z",
        fallbackReason: "测试注入",
        report: {
          lessonFocus: "测试重点",
          riskStudents: [],
          groupingPlan: [],
          commonMisconceptions: [],
          nextClassPlan: [],
          teacherScript: "测试讲解",
        },
      };
    },
  });
  const jar = {};
  try {
    await request(baseUrl, "/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "teacher", password: "Teacher123!" }),
    }, jar);
    const created = await request(baseUrl, "/api/classes", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "依赖注入班" }),
    }, jar);
    const result = await request(
      baseUrl,
      `/api/teacher/classes/${created.body.class.id}/assistant-report`,
      { method: "POST" },
      jar,
    );

    assert.equal(result.response.status, 200);
    assert.equal(result.body.fallbackReason, "测试注入");
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].options.env, { DEEPSEEK_API_KEY: "must-not-be-read" });
    const forbidden = await request(
      baseUrl,
      "/api/teacher/classes/999999/assistant-report",
      { method: "POST" },
      jar,
    );
    assert.equal(forbidden.response.status, 404);
    assert.equal(calls.length, 1);

  } finally {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  }
});
test("teacher imports students, student submits progress, teacher exports csv", async () => {
  const { db, server, baseUrl } = await makeServer();
  const teacherJar = {};
  const studentJar = {};
  try {
    let result = await request(baseUrl, "/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "teacher", password: "Teacher123!" }),
    }, teacherJar);
    assert.equal(result.response.status, 200);
    assert.equal(result.body.user.role, "teacher");

    result = await request(baseUrl, "/api/classes", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "计组一班" }),
    }, teacherJar);
    assert.equal(result.response.status, 201);
    const classId = result.body.class.id;

    result = await request(baseUrl, `/api/teacher/classes/${classId}/import-students`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ csv: "username,displayName,password\n2026001,李同学,Student123!\n2026001,李同学,Student123!\n,缺学号," }),
    }, teacherJar);
    assert.equal(result.response.status, 200);
    assert.equal(result.body.imported, 1);
    assert.equal(result.body.updated, 1);
    assert.equal(result.body.skipped, 1);

    result = await request(baseUrl, "/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "2026001", password: "Student123!" }),
    }, studentJar);
    assert.equal(result.response.status, 200);
    assert.equal(result.body.user.role, "student");

    result = await request(baseUrl, "/api/student/attempts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        challengeId: "computer-components",
        result: { passed: true, score: 100, errors: [], elapsedMinutes: 8 },
      }),
    }, studentJar);
    assert.equal(result.response.status, 201);
    assert.equal(result.body.progress["computer-components"].status, "completed");
    assert.equal(result.body.progress["program-flow"].status, "in-progress");

    result = await request(baseUrl, "/api/student/attempts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        challengeId: "game-office-pc",
        result: {
          passed: true,
          score: 100,
          errors: [],
          elapsedMinutes: 6,
          selection: { cpu: "cpu-i3", memory: "mem-8", storage: "ssd-512", gpu: "gpu-integrated" },
        },
      }),
    }, studentJar);
    assert.equal(result.response.status, 201);
    assert.equal(result.body.progress["game-office-pc"].status, "completed");
    result = await request(baseUrl, "/api/student/notes", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "复盘", content: "我理解了进位。", tag: "课堂", challengeId: "data-flow" }),
    }, studentJar);
    assert.equal(result.response.status, 201);
    const noteId = result.body.note.id;
    assert.equal(result.body.note.challengeId, "data-flow");

    result = await request(baseUrl, "/api/student/notes?query=进位&challengeId=data-flow", {}, studentJar);
    assert.equal(result.response.status, 200);
    assert.equal(result.body.notes.length, 1);

    result = await request(baseUrl, `/api/student/notes/${noteId}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "数据流复盘", content: "我理解了 CPU 到内存的数据流动。", tag: "数据流", challengeId: "data-flow" }),
    }, studentJar);
    assert.equal(result.response.status, 200);
    assert.equal(result.body.note.title, "数据流复盘");

    result = await request(baseUrl, "/api/student/notes", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "临时笔记", content: "下课前清理。", tag: "临时", challengeId: "and-gate" }),
    }, studentJar);
    const deletedNoteId = result.body.note.id;
    result = await request(baseUrl, `/api/student/notes/${deletedNoteId}`, { method: "DELETE" }, studentJar);
    assert.equal(result.response.status, 200);
    assert.equal(result.body.ok, true);

    result = await request(baseUrl, "/api/student/report.md", {}, studentJar);
    assert.equal(result.response.status, 200);
    assert.match(result.response.headers.get("content-type"), /text\/markdown/);
    assert.match(result.body, /# 计算机组成原理实验报告/);
    assert.match(result.body, /学号：2026001/);
    assert.match(result.body, /数据流/);
    assert.match(result.body, /硬件配置/);
    assert.match(result.body, /数据流复盘/);
    assert.match(result.body, /CPU 到内存的数据流动/);

    result = await request(baseUrl, `/api/teacher/classes/${classId}/overview`, {}, teacherJar);
    assert.equal(result.response.status, 200);
    assert.equal(result.body.students.length, 1);
    assert.equal(result.body.students[0].summary.totalAttempts, 2);
    assert.equal(result.body.hardwareGameSummary.completedCases, 1);
    assert.equal(result.body.hardwareGameSummary.typicalBuilds[0].caseId, "game-office-pc");
    const studentId = result.body.students[0].id;

    result = await request(baseUrl, `/api/teacher/classes/${classId}/assistant-report`, {
      method: "POST",
    }, teacherJar);
    assert.equal(result.response.status, 200);
    assert.equal(result.body.source, "fallback");
    assert.equal(result.body.fallbackReason, "DEEPSEEK_API_KEY 未配置");
    assert.equal(typeof result.body.report.lessonFocus, "string");

    result = await request(baseUrl, `/api/teacher/classes/${classId + 9999}/assistant-report`, {
      method: "POST",
    }, teacherJar);
    assert.equal(result.response.status, 404);
    assert.equal(result.body.error, "班级不存在");

    createUser(db, {
      username: "other-teacher",
      displayName: "其他教师",
      role: "teacher",
      passwordHash: await hashPassword("OtherTeacher123!"),
    });
    const otherTeacherJar = {};
    result = await request(baseUrl, "/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "other-teacher", password: "OtherTeacher123!" }),
    }, otherTeacherJar);
    assert.equal(result.response.status, 200);
    result = await request(baseUrl, `/api/teacher/classes/${classId}/assistant-report`, {
      method: "POST",
    }, otherTeacherJar);
    assert.equal(result.response.status, 404);
    assert.equal(result.body.error, "班级不存在");

    result = await request(baseUrl, `/api/teacher/classes/${classId}/students/${studentId}`, {}, teacherJar);
    assert.equal(result.response.status, 200);
    assert.equal(result.body.student.username, "2026001");
    assert.equal(result.body.student.attempts.length, 2);
    assert.equal(result.body.student.notes.length, 1);
    assert.equal(result.body.student.progress["computer-components"].bestScore, 100);
    assert.equal(result.body.student.progress["game-office-pc"].bestScore, 100);
    assert.equal(result.body.student.timeDistribution[0].challengeId, "computer-components");
    assert.equal(result.body.student.timeDistribution[0].timeSpentMinutes, 8);
    assert.ok(result.body.student.scoreTrends.some((item) => item.challengeId === "computer-components" && item.best === 100));
    assert.equal(result.body.student.hardwareSummary.completedCases, 1);
    assert.equal(result.body.student.hardwareSummary.bestCaseId, "game-office-pc");

    result = await request(baseUrl, "/api/classes", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "计组二班" }),
    }, teacherJar);
    assert.equal(result.response.status, 201);
    const secondClassId = result.body.class.id;

    result = await request(baseUrl, `/api/teacher/classes/${secondClassId}/import-students`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ csv: "学号,姓名,初始密码\n2026001,李同学,Student123!\n" }),
    }, teacherJar);
    assert.equal(result.response.status, 200);

    result = await request(baseUrl, `/api/teacher/classes/${secondClassId}/students/${studentId}`, {}, teacherJar);
    assert.equal(result.response.status, 200);
    assert.equal(result.body.student.classId, secondClassId);

    result = await request(baseUrl, `/api/teacher/classes/${classId}/export.csv`, {}, teacherJar);
    assert.equal(result.response.status, 200);
    assert.match(result.body, /2026001/);
    assert.match(result.body, /李同学/);
    assert.match(result.body, /数据流/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("unauthenticated and cross-role access is rejected", async () => {
  const { server, baseUrl } = await makeServer();
  const teacherJar = {};
  const studentJar = {};
  try {
    let result = await request(baseUrl, "/api/student/progress");
    assert.equal(result.response.status, 401);

    result = await request(baseUrl, "/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "teacher", password: "Teacher123!" }),
    }, teacherJar);
    assert.equal(result.response.status, 200);
    result = await request(baseUrl, "/api/classes", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "一班" }),
    }, teacherJar);
    const classId = result.body.class.id;
    await request(baseUrl, `/api/teacher/classes/${classId}/import-students`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ csv: "2026002,王同学,Student123!" }),
    }, teacherJar);
    result = await request(baseUrl, "/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "2026002", password: "Student123!" }),
    }, studentJar);
    assert.equal(result.response.status, 200);
    result = await request(baseUrl, "/api/teacher/classes", {}, studentJar);
    assert.equal(result.response.status, 403);
    result = await request(baseUrl, `/api/teacher/classes/${classId}/assistant-report`, {
      method: "POST",
    }, studentJar);
    assert.equal(result.response.status, 403);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});





test("teacher and student complete a classroom mission through the HTTP API", async () => {
  let now = Date.parse("2026-07-15T01:00:00.000Z");
  const { db, server, baseUrl } = await makeServer({ now: () => now });
  const teacherJar = {};
  const otherTeacherJar = {};
  const studentJar = {};
  const outsiderJar = {};
  const jsonHeaders = { "content-type": "application/json" };
  const jsonRequest = (path, body, jar, method = "POST") => request(baseUrl, path, {
    method,
    headers: jsonHeaders,
    body: JSON.stringify(body),
  }, jar);
  const login = (jar, username, password) => jsonRequest(
    "/api/auth/login",
    { username, password },
    jar,
  );
  const validConfig = {
    templateKey: "computer-data-flow",
    durationMinutes: 10,
    passScore: 80,
    allowMakeup: false,
  };

  try {
    createUser(db, {
      username: "other-classroom-teacher",
      displayName: "其他课堂教师",
      role: "teacher",
      passwordHash: await hashPassword("OtherTeacher123!"),
    });
    createUser(db, {
      username: "classroom-outsider",
      displayName: "班外学生",
      role: "student",
      passwordHash: await hashPassword("Outsider123!"),
    });
    assert.equal((await login(teacherJar, "teacher", "Teacher123!")).response.status, 200);
    assert.equal((await login(otherTeacherJar, "other-classroom-teacher", "OtherTeacher123!")).response.status, 200);
    assert.equal((await login(outsiderJar, "classroom-outsider", "Outsider123!")).response.status, 200);

    let result = await jsonRequest("/api/classes", { name: "课堂任务班" }, teacherJar);
    assert.equal(result.response.status, 201);
    const classId = result.body.class.id;
    result = await jsonRequest(
      `/api/teacher/classes/${classId}/import-students`,
      { csv: "username,displayName,password\nmission-student,任务学生,Student123!\nmission-peer,同班学生,Peer123!" },
      teacherJar,
    );
    assert.equal(result.response.status, 200);
    assert.equal(result.body.imported, 2);
    assert.equal((await login(studentJar, "mission-student", "Student123!")).response.status, 200);

    result = await jsonRequest(`/api/teacher/classes/${classId}/sessions`, validConfig, teacherJar);
    assert.equal(result.response.status, 201);
    const sessionId = result.body.session.id;
    assert.equal(result.body.session.status, "draft");
    result = await request(baseUrl, `/api/teacher/classes/${classId}/classroom/current`, {}, teacherJar);
    assert.equal(result.response.status, 200);
    assert.equal(result.body.session.id, sessionId);
    assert.equal(result.body.session.status, "draft");
    result = await request(baseUrl, `/api/teacher/classes/${classId}/classroom/current`, {}, otherTeacherJar);
    assert.equal(result.response.status, 404);

    result = await request(baseUrl, `/api/teacher/sessions/${sessionId}/report`, {}, teacherJar);
    assert.equal(result.response.status, 409);
    assert.deepEqual(result.body.error, {
      code: "SESSION_NOT_ENDED",
      message: "课堂尚未结束",
      retryable: false,
    });

    result = await request(baseUrl, `/api/teacher/sessions/${sessionId}/start`, { method: "POST" }, teacherJar);
    assert.equal(result.response.status, 200);
    assert.equal(result.body.session.status, "live");
    result = await request(baseUrl, `/api/teacher/sessions/${sessionId}/start`, { method: "POST" }, teacherJar);
    assert.equal(result.response.status, 409);
    assert.equal(result.body.error.code, "INVALID_SESSION_TRANSITION");

    result = await request(baseUrl, "/api/student/classroom/current", {}, studentJar);
    assert.equal(result.response.status, 200);
    assert.equal(result.body.session.id, sessionId);
    assert.equal(result.body.session.status, "live");
    assert.deepEqual(Object.keys(result.body).sort(), ["mission", "session", "studentState"]);
    assert.equal(result.body.session.remaining_seconds, 600);
    assert.equal(Object.hasOwn(result.body, "state"), false);
    assert.equal(result.body.studentState.status, "not_started");
    for (const internalField of ["report_json", "config_json", "teacher_id"]) {
      assert.equal(Object.hasOwn(result.body.session, internalField), false);
    }
    assert.equal(Object.hasOwn(result.body.studentState, "result_json"), false);
    now += 75_000;
    result = await request(baseUrl, `/api/student/classroom/${sessionId}/enter`, { method: "POST" }, studentJar);
    assert.equal(result.response.status, 200);
    assert.deepEqual(Object.keys(result.body).sort(), ["mission", "session", "studentState"]);
    assert.equal(result.body.session.remaining_seconds, 525);
    assert.equal(Object.hasOwn(result.body, "state"), false);
    assert.equal(result.body.studentState.status, "in_progress");
    result = await request(baseUrl, `/api/teacher/sessions/${sessionId}/overview`, {}, teacherJar);
    assert.equal(result.response.status, 200);
    assert.equal(result.body.students.length, 2);
    assert.equal(result.body.students[0].status, "in_progress");

    const firstSubmission = {
      clientSubmissionId: "http-stage-one",
      challengeId: "computer-components",
      result: { completed: true, elapsedMinutes: 1 },
      sessionId: sessionId + 999,
      stage: "data-flow",
      xp: 99999,
      stars: 3,
      badge: "伪造徽章",
    };
    result = await jsonRequest("/api/student/attempts", firstSubmission, studentJar);
    assert.equal(result.response.status, 201);
    assert.equal(result.body.classroomSession.session.id, sessionId);
    assert.deepEqual(Object.keys(result.body.classroomSession).sort(), ["mission", "session", "studentState"]);
    assert.equal(Object.hasOwn(result.body.classroomSession, "state"), false);
    assert.equal(result.body.classroomSession.studentState.current_stage_index, 1);
    assert.equal(result.body.classroomSession.studentState.xp, 130);
    assert.equal(result.body.classroomSession.studentState.stars, 0);
    assert.deepEqual(result.body.classroomSession.studentState.result.badges, ["部件识别者"]);
    assert.equal(Object.hasOwn(result.body, "result"), false);
    const firstXp = result.body.classroomSession.studentState.xp;

    result = await jsonRequest("/api/student/attempts", {
      ...firstSubmission,
      challengeId: "forged-wrong-stage",
      result: { completed: false },
      xp: 1_000_000,
    }, studentJar);
    assert.equal(result.response.status, 201);
    assert.equal(result.body.classroomSession.studentState.xp, firstXp);
    assert.equal(result.body.progress["computer-components"].attempts, 1);

    result = await request(baseUrl, `/api/teacher/sessions/${sessionId}/pause`, { method: "POST" }, teacherJar);
    assert.equal(result.response.status, 200);
    assert.equal(result.body.session.status, "paused");
    result = await jsonRequest("/api/student/attempts", {
      clientSubmissionId: "http-paused-stage",
      challengeId: "program-flow",
      result: { edges: getCircuitChallenge("program-flow").requiredEdges, elapsedMinutes: 1 },
    }, studentJar);
    assert.equal(result.response.status, 409);
    assert.deepEqual(result.body.error, {
      code: "SESSION_PAUSED",
      message: "教师已暂停课堂",
      retryable: true,
    });

    result = await request(baseUrl, `/api/teacher/sessions/${sessionId}/resume`, { method: "POST" }, teacherJar);
    assert.equal(result.response.status, 200);
    for (const challengeId of ["program-flow", "instruction-data", "data-flow"]) {
      result = await jsonRequest("/api/student/attempts", {
        clientSubmissionId: `http-${challengeId}`,
        challengeId,
        result: { edges: getCircuitChallenge(challengeId).requiredEdges, elapsedMinutes: 1 },
      }, studentJar);
      assert.equal(result.response.status, 201);
    }
    assert.equal(result.body.classroomSession.studentState.status, "completed");
    assert.equal(result.body.classroomSession.studentState.current_stage_index, 4);

    result = await request(baseUrl, `/api/teacher/sessions/${sessionId}/end`, { method: "POST" }, teacherJar);
    assert.equal(result.response.status, 200);
    assert.equal(result.body.session.status, "ended");
    assert.equal(result.body.report.completedStudents, 1);
    const frozenReport = result.body.report;
    result = await request(baseUrl, `/api/teacher/sessions/${sessionId}/report`, {}, teacherJar);
    assert.equal(result.response.status, 200);
    assert.deepEqual(result.body.report, frozenReport);
    result = await request(baseUrl, `/api/teacher/classes/${classId}/classroom/current`, {}, teacherJar);
    assert.equal(result.response.status, 200);
    assert.deepEqual(result.body, { session: null });
    result = await request(baseUrl, "/api/student/classroom/current", {}, studentJar);
    assert.equal(result.response.status, 200);
    assert.equal(result.body.session.status, "ended");
    assert.deepEqual(Object.keys(result.body).sort(), ["mission", "session", "studentState"]);
    assert.equal(Object.hasOwn(result.body, "state"), false);
    assert.equal(result.body.studentState.result.status, "completed");
    const studentSettlementJson = JSON.stringify(result.body);
    assert.doesNotMatch(studentSettlementJson, /mission-peer|同班学生/);
    for (const internalField of ["report_json", "config_json", "teacher_id"]) {
      assert.equal(Object.hasOwn(result.body.session, internalField), false);
    }
    assert.equal(Object.hasOwn(result.body.studentState, "result_json"), false);

    result = await jsonRequest("/api/student/attempts", {
      challengeId: "game-office-pc",
      clientSubmissionId: "must-remain-ordinary-practice",
      sessionId,
      stage: "data-flow",
      xp: 99999,
      result: {
        passed: true,
        score: 100,
        errors: [],
        elapsedMinutes: 1,
        selection: { cpu: "cpu-i3", memory: "mem-8", storage: "ssd-512", gpu: "gpu-integrated" },
      },
    }, studentJar);
    assert.equal(result.response.status, 201);
    assert.equal(Object.hasOwn(result.body, "classroomSession"), false);
    assert.equal(result.body.progress["game-office-pc"].status, "completed");

    for (const path of ["start", "pause", "resume", "end"]) {
      result = await request(baseUrl, `/api/teacher/sessions/${sessionId}/${path}`, { method: "POST" }, otherTeacherJar);
      assert.equal(result.response.status, 404);
      assert.equal(result.body.error.code, "SESSION_NOT_FOUND");
    }
    for (const suffix of ["overview", "report"]) {
      result = await request(baseUrl, `/api/teacher/sessions/${sessionId}/${suffix}`, {}, otherTeacherJar);
      assert.equal(result.response.status, 404);
      assert.equal(result.body.error.code, "SESSION_NOT_FOUND");
    }
    result = await jsonRequest(`/api/teacher/classes/${classId}/sessions`, validConfig, otherTeacherJar);
    assert.equal(result.response.status, 404);
    assert.equal(result.body.error.code, "CLASS_NOT_FOUND");
    result = await request(baseUrl, `/api/student/classroom/${sessionId}/enter`, { method: "POST" }, outsiderJar);
    assert.equal(result.response.status, 404);
    assert.equal(result.body.error.code, "SESSION_NOT_FOUND");
    result = await request(baseUrl, "/api/student/classroom/current", {}, outsiderJar);
    assert.equal(result.response.status, 200);
    assert.deepEqual(result.body, { session: null });

    result = await jsonRequest(`/api/teacher/classes/${classId}/sessions`, validConfig, studentJar);
    assert.equal(result.response.status, 403);
    assert.equal((await request(baseUrl, "/api/student/classroom/current", {}, teacherJar)).response.status, 403);
    assert.equal((await request(baseUrl, `/api/student/classroom/${sessionId}/enter`, { method: "POST" }, teacherJar)).response.status, 403);
    result = await request(baseUrl, `/api/teacher/sessions/${sessionId}/end`, { method: "POST" }, teacherJar);
    assert.equal(result.response.status, 409);
    assert.equal(result.body.error.code, "INVALID_SESSION_TRANSITION");

    for (const invalidId of ["abc", "0", "-1", "1.5"]) {
      result = await jsonRequest(`/api/teacher/classes/${invalidId}/sessions`, validConfig, teacherJar);
      assert.equal(result.response.status, 400);
      assert.equal(result.body.error.code, "INVALID_PATH_PARAMETER");
    }
    for (const [path, method] of [
      ["/api/teacher/sessions/not-a-number/start", "POST"],
      ["/api/teacher/sessions/0/pause", "POST"],
      ["/api/teacher/sessions/-1/resume", "POST"],
      ["/api/teacher/sessions/1.5/end", "POST"],
      ["/api/teacher/sessions/not-a-number/overview", "GET"],
      ["/api/teacher/sessions/0/report", "GET"],
    ]) {
      result = await request(baseUrl, path, { method }, teacherJar);
      assert.equal(result.response.status, 400);
      assert.equal(result.body.error.code, "INVALID_PATH_PARAMETER");
    }
    result = await request(baseUrl, "/api/student/classroom/not-a-number/enter", { method: "POST" }, studentJar);
    assert.equal(result.response.status, 400);
    assert.equal(result.body.error.code, "INVALID_PATH_PARAMETER");
    result = await jsonRequest(`/api/teacher/classes/${classId}/sessions`, null, teacherJar);
    assert.equal(result.response.status, 400);
    assert.equal(result.body.error.code, "INVALID_REQUEST_BODY");

    result = await request(baseUrl, "/api/student/classroom/current");
    assert.equal(result.response.status, 401);
    result = await jsonRequest(`/api/teacher/classes/${classId}/sessions`, validConfig, {});
    assert.equal(result.response.status, 401);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  }
});

test("active classroom attempts require an object body and client submission id", async () => {
  const { db, server, baseUrl } = await makeServer();
  const teacherJar = {};
  const studentJar = {};
  const jsonHeaders = { "content-type": "application/json" };
  const send = (path, body, jar) => request(baseUrl, path, {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify(body),
  }, jar);
  try {
    await send("/api/auth/login", { username: "teacher", password: "Teacher123!" }, teacherJar);
    let result = await send("/api/classes", { name: "提交边界班" }, teacherJar);
    const classId = result.body.class.id;
    await send(`/api/teacher/classes/${classId}/import-students`, { csv: "boundary-student,边界学生,Student123!" }, teacherJar);
    await send("/api/auth/login", { username: "boundary-student", password: "Student123!" }, studentJar);
    result = await send(`/api/teacher/classes/${classId}/sessions`, {
      templateKey: "computer-data-flow",
      durationMinutes: 10,
      passScore: 80,
    }, teacherJar);
    assert.equal(result.response.status, 201);
    const sessionId = result.body.session.id;
    await request(baseUrl, `/api/teacher/sessions/${sessionId}/start`, { method: "POST" }, teacherJar);

    result = await send("/api/student/attempts", {
      challengeId: "computer-components",
      result: { completed: true },
    }, studentJar);
    assert.equal(result.response.status, 400);
    assert.equal(result.body.error.code, "CLIENT_SUBMISSION_ID_REQUIRED");

    for (const clientSubmissionId of [123, {}, [], "   ", "x".repeat(257)]) {
      result = await send("/api/student/attempts", {
        clientSubmissionId,
        challengeId: "computer-components",
        result: { completed: true },
      }, studentJar);
      assert.equal(result.response.status, 400);
      assert.equal(result.body.error.code, "INVALID_CLIENT_SUBMISSION_ID");
    }

    result = await send("/api/student/attempts", null, studentJar);
    assert.equal(result.response.status, 400);
    assert.equal(result.body.error.code, "INVALID_REQUEST_BODY");

    result = await request(baseUrl, `/api/teacher/classes/${classId}/sessions`, {
      method: "POST",
      headers: jsonHeaders,
      body: "{",
    }, teacherJar);
    assert.equal(result.response.status, 400);
    assert.deepEqual(result.body.error, {
      code: "INVALID_JSON",
      message: "请求体必须是有效的 JSON",
      retryable: false,
    });

    result = await request(baseUrl, "/api/student/attempts", {
      method: "POST",
      headers: jsonHeaders,
      body: "{",
    }, studentJar);
    assert.equal(result.response.status, 400);
    assert.deepEqual(result.body.error, {
      code: "INVALID_JSON",
      message: "请求体必须是有效的 JSON",
      retryable: false,
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  }
});
