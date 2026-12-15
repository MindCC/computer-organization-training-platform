import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { hashPassword, verifyPassword } from "./auth.js";
import { createApp, parseStudentCsv } from "./app.js";
import { addStudentToClass, createClass, createUser, migrate, openDatabase } from "./db.js";

async function makeServer(options = {}) {
  const db = openDatabase(options.databasePath ?? ":memory:");
  const { databasePath: _databasePath, ...appOptions } = options;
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
    ...appOptions,
  });
  // The OS may allocate an ephemeral port forbidden by Node's Fetch implementation.
  // Retry only that allocation failure; all actual HTTP/network failures still fail the test.
  for(let attempt=0;attempt<5;attempt++) {
    const server=app.listen(0);
    await new Promise(resolve=>server.once('listening',resolve));
    const baseUrl=`http://127.0.0.1:${server.address().port}`;
    try {const health=await fetch(baseUrl+'/api/health');await health.arrayBuffer();return {db,server,baseUrl};}
    catch(error) {
      await new Promise(resolve=>{server.close(resolve);server.closeAllConnections();});
      if(error.cause?.message!=='bad port'||attempt===4){db.close();throw error;}
    }
  }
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

async function completeFirstLogin(baseUrl, jar, currentPassword, nextPassword = "FirstLogin123!") {
  const result = await request(baseUrl, "/api/auth/change-password", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ currentPassword, nextPassword }),
  }, jar);
  assert.equal(result.response.status, 200, `first login password change failed: ${JSON.stringify(result.body)}`);
  return result;
}

test("cross-origin classroom POST is rejected before route handling", async () => {
  const { db, server, baseUrl } = await makeServer({ publicBaseUrl: "http://127.0.0.1" });
  const teacherJar = {};
  try {
    let result = await request(baseUrl, "/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "teacher", password: "Teacher123!" }),
    }, teacherJar);
    assert.equal(result.response.status, 200);

    result = await request(baseUrl, "/api/classes", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "CSRF regression" }),
    }, teacherJar);
    assert.equal(result.response.status, 201);

    result = await request(baseUrl, `/api/teacher/classes/${result.body.class.id}/sessions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "https://attacker.example",
      },
      body: JSON.stringify({
        templateKey: "computer-data-flow",
        durationMinutes: 45,
        passScore: 80,
        allowMakeup: false,
      }),
    }, teacherJar);
    assert.equal(result.response.status, 403);
    assert.equal(result.body.error, "跨站请求被拒绝");
  } finally {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  }
});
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
    assert.ok(Number.isInteger(result.body.reportId));
    const snapshot=await request(baseUrl,`/api/teacher/assistant-reports/${result.body.reportId}`,{},jar);
    assert.equal(snapshot.response.status,200);
    assert.equal(snapshot.response.headers.get('cache-control'),'no-store');
    assert.equal(snapshot.body.report.lessonFocus,'测试重点');
    assert.equal((await request(baseUrl,`/api/teacher/assistant-reports/${result.body.reportId}`)).response.status,401);
    assert.equal((await request(baseUrl,'/api/teacher/assistant-reports/999999',{},jar)).response.status,404);
    for(const role of ['student','teacher']) {
      const username=`report-reader-${role}`,readerJar={};
      createUser(db,{username,displayName:'权限检查账号',role,passwordHash:await hashPassword('Reader123!')});
      await request(baseUrl,'/api/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username,password:'Reader123!'})},readerJar);
      const denied=await request(baseUrl,`/api/teacher/assistant-reports/${result.body.reportId}`,{},readerJar);
      assert.equal(denied.response.status,role==='student'?403:404);
    }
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
    await completeFirstLogin(baseUrl, studentJar, "Student123!");

    result = await request(baseUrl, "/api/student/attempts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        challengeId: "computer-components",
        result: { passed: true, score: 100, errors: [], elapsedMinutes: 8, overviewCompletion: "guided-assembly" },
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
    assert.equal(result.body.student.progress["computer-components"].bestScore, 0);
    assert.equal(result.body.student.progress["game-office-pc"].bestScore, 100);
    assert.equal(result.body.student.timeDistribution[0].challengeId, "computer-components");
    assert.equal(result.body.student.timeDistribution[0].timeSpentMinutes, 8);
    assert.ok(result.body.student.scoreTrends.some((item) => item.challengeId === "computer-components" && item.best === 0));
    assert.equal(result.body.student.hardwareSummary.completedCases, 1);
    assert.equal(result.body.student.hardwareSummary.bestCaseId, "game-office-pc");
    assert.equal(result.body.student.learningOverview.completedCount, 2);
    assert.equal(result.body.student.learningOverview.totalAttempts, 2);
    assert.ok(result.body.student.learningOverview.totalCount > 0);
    assert.deepEqual(result.body.student.errorProfile, []);
    assert.equal(result.body.student.noteLinks.length, 1);
    assert.equal(result.body.student.noteLinks[0].challengeId, "data-flow");
    assert.equal(result.body.student.noteLinks[0].challengeTitle, "认识数据流");
    assert.equal(result.body.student.noteLinks[0].notes[0].content, "我理解了 CPU 到内存的数据流动。");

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

test("classroom mission full flow: teacher creates/starts, student discovers/enters/submits, duplicate idempotent, pause/reject, end/report", async () => {
  const { db, server, baseUrl } = await makeServer();
  const teacherJar = {};
  const studentJar = {};
  try {
    // Login
    let result = await request(baseUrl, "/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "teacher", password: "Teacher123!" }),
    }, teacherJar);
    assert.equal(result.response.status, 200);

    // Create class
    result = await request(baseUrl, "/api/classes", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "课堂测试班" }),
    }, teacherJar);
    assert.equal(result.response.status, 201);
    const classId = result.body.class.id;

    // Import student
    result = await request(baseUrl, `/api/teacher/classes/${classId}/import-students`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ csv: "cs101,张同学,Student123!" }),
    }, teacherJar);
    assert.equal(result.response.status, 200);
    assert.equal(result.body.imported, 1);

    // Student login
    result = await request(baseUrl, "/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "cs101", password: "Student123!" }),
    }, studentJar);
    assert.equal(result.response.status, 200);
    await completeFirstLogin(baseUrl, studentJar, "Student123!");

    // Student: no current session
    result = await request(baseUrl, "/api/student/classroom/current", {}, studentJar);
    assert.equal(result.response.status, 200);
    assert.equal(result.body.session, null);

    // Teacher: create draft
    result = await request(baseUrl, `/api/teacher/classes/${classId}/sessions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ templateKey: "computer-data-flow", durationMinutes: 45, passScore: 80, allowMakeup: false }),
    }, teacherJar);
    assert.equal(result.response.status, 201);
    assert.equal(result.body.session.status, "draft");
    const sessionId = result.body.session.id;

    // Teacher: start
    result = await request(baseUrl, `/api/teacher/sessions/${sessionId}/start`, {
      method: "POST",
    }, teacherJar);
    assert.equal(result.response.status, 200);
    assert.equal(result.body.session.status, "live");

    // Student: discover current
    result = await request(baseUrl, "/api/student/classroom/current", {}, studentJar);
    assert.equal(result.response.status, 200);
    assert.ok(result.body.session);
    assert.equal(result.body.session.id, sessionId);

    // Student: enter
    result = await request(baseUrl, `/api/student/classroom/${sessionId}/enter`, {
      method: "POST",
    }, studentJar);
    assert.equal(result.response.status, 200);
    assert.equal(result.body.studentState.status, "in_progress");

    // Student: submit stage 1 (completed=true for participation)
    const clientId = crypto.randomUUID();
    result = await request(baseUrl, "/api/student/attempts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        clientSubmissionId: clientId,
        challengeId: "computer-components",
        result: { completed: true, elapsedMinutes: 3 },
      }),
    }, studentJar);
    assert.equal(result.response.status, 201);
    assert.ok(result.body.summary?.xp >= 100);

    // Duplicate submission: idempotent
    result = await request(baseUrl, "/api/student/attempts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        clientSubmissionId: clientId,
        challengeId: "computer-components",
        result: { completed: true, elapsedMinutes: 3 },
      }),
    }, studentJar);
    assert.equal(result.response.status, 200);
    assert.ok(result.body.duplicateResult?.passed);

    // Teacher: pause
    result = await request(baseUrl, `/api/teacher/sessions/${sessionId}/pause`, {
      method: "POST",
    }, teacherJar);
    assert.equal(result.response.status, 200);
    assert.equal(result.body.session.status, "paused");

    // Student: submit during pause → rejected
    result = await request(baseUrl, "/api/student/attempts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        clientSubmissionId: crypto.randomUUID(),
        challengeId: "computer-components",
        result: { completed: true, elapsedMinutes: 1 },
      }),
    }, studentJar);
    assert.equal(result.response.status, 409);
    assert.equal(result.body.error.code, "SESSION_PAUSED");
    assert.equal(result.body.error.retryable, true);

    // Teacher: resume
    result = await request(baseUrl, `/api/teacher/sessions/${sessionId}/resume`, {
      method: "POST",
    }, teacherJar);
    assert.equal(result.response.status, 200);
    assert.equal(result.body.session.status, "live");

    // Teacher: overview
    result = await request(baseUrl, `/api/teacher/sessions/${sessionId}/overview`, {}, teacherJar);
    assert.equal(result.response.status, 200);
    assert.ok(result.body.students);
    assert.ok(result.body.students.some((s) => s.studentId));
    const replayStudentId = result.body.students[0].studentId;

    // Teacher: report before end → 409
    result = await request(baseUrl, `/api/teacher/sessions/${sessionId}/report`, {}, teacherJar);
    assert.equal(result.response.status, 409);
    assert.equal(result.body.error.code, "SESSION_NOT_ENDED");

    // Teacher: end
    result = await request(baseUrl, `/api/teacher/sessions/${sessionId}/end`, {
      method: "POST",
    }, teacherJar);
    assert.equal(result.response.status, 200);
    assert.equal(result.body.session.status, "ended");
    assert.ok(result.body.report);

    // Teacher: report after end
    result = await request(baseUrl, `/api/teacher/sessions/${sessionId}/report`, {}, teacherJar);
    assert.equal(result.response.status, 200);
    assert.ok(result.body.report.frozenAt);
    assert.ok(result.body.report.studentReports);

    // Replay is visible only to the owning teacher.
    result = await request(
      baseUrl,
      `/api/teacher/sessions/${sessionId}/students/${replayStudentId}/replay`,
      {},
      teacherJar,
    );
    assert.equal(result.response.status, 200);
    assert.equal(result.body.totalSubmissions, 1);

    createUser(db, {
      username: "replay-other-teacher",
      displayName: "Replay Other Teacher",
      role: "teacher",
      passwordHash: await hashPassword("ReplayTeacher123!"),
    });
    const otherTeacherJar = {};
    await request(baseUrl, "/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "replay-other-teacher", password: "ReplayTeacher123!" }),
    }, otherTeacherJar);
    result = await request(
      baseUrl,
      `/api/teacher/sessions/${sessionId}/students/${replayStudentId}/replay`,
      {},
      otherTeacherJar,
    );
    assert.equal(result.response.status, 404);

    // Ownership 404
    await request(baseUrl, "/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "teacher", password: "Teacher123!" }),
    }, teacherJar);
    result = await request(baseUrl, `/api/teacher/sessions/${sessionId + 9999}/overview`, {}, teacherJar);
    assert.equal(result.response.status, 404);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("admin backup endpoints return db info and reject download for in-memory", async () => {
  const { db, server, baseUrl } = await makeServer();
  const teacherJar = {};
  try {
    let result = await request(baseUrl, "/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "teacher", password: "Teacher123!" }),
    }, teacherJar);
    assert.equal(result.response.status, 200);

    result = await request(baseUrl, "/api/admin/db-info", {}, teacherJar);
    assert.equal(result.response.status, 200);
    assert.equal(result.body.path, ":memory:");

    result = await request(baseUrl, "/api/admin/backup", {}, teacherJar);
    assert.equal(result.response.status, 404, "GET backup endpoint is removed");
    result = await request(baseUrl, "/api/admin/backup", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "WrongPassword123!" }) }, teacherJar);
    assert.equal(result.response.status, 403, "backup requires the caller's own password");
    result = await request(baseUrl, "/api/admin/backup", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "Teacher123!" }) }, teacherJar);
    assert.equal(result.response.status, 400);
    assert.match(result.body.error, /内存数据库/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("student import and backup never expose recoverable initial passwords", async () => {
  const tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "zcyl-password-backup-"));
  const databasePath = path.join(tempDirectory, "classroom.sqlite");
  const knownPassword = "RecoverableSecret123!";
  const { db, server, baseUrl } = await makeServer({ databasePath });
  const teacherJar = {};
  const studentJar = {};
  try {
    let result = await request(baseUrl, "/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "teacher", password: "Teacher123!" }),
    }, teacherJar);
    assert.equal(result.response.status, 200);

    result = await request(baseUrl, "/api/classes", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Password boundary" }),
    }, teacherJar);
    const classId = result.body.class.id;

    result = await request(baseUrl, `/api/teacher/classes/${classId}/import-students`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ csv: `secure001,Safe Student,${knownPassword}` }),
    }, teacherJar);
    assert.equal(result.response.status, 200);

    const imported = db.prepare("SELECT id, profile_json FROM users WHERE username = ?").get("secure001");
    assert.equal(Object.hasOwn(JSON.parse(imported.profile_json), "initialPassword"), false);

    db.prepare("UPDATE users SET profile_json = ? WHERE id = ?").run(
      JSON.stringify({ initialPassword: knownPassword, goal: "legacy", mustChangePassword: true }),
      imported.id,
    );
    migrate(db);
    const migrated = db.prepare("SELECT profile_json FROM users WHERE id = ?").get(imported.id);
    assert.deepEqual(JSON.parse(migrated.profile_json), { goal: "legacy", mustChangePassword: true });

    result = await request(baseUrl, "/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "secure001", password: knownPassword }),
    }, studentJar);
    assert.equal(result.response.status, 200);
    result = await request(baseUrl, "/api/auth/me", {}, studentJar);
    assert.equal(JSON.stringify(result.body).includes("initialPassword"), false);
    assert.equal(JSON.stringify(result.body).includes(knownPassword), false);
    assert.equal(result.body.user.profile.mustChangePassword, true);

    const nextPassword = "ChangedSecret456!";
    result = await request(baseUrl, "/api/auth/change-password", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ currentPassword: knownPassword, nextPassword }),
    }, studentJar);
    assert.equal(result.response.status, 200);
    const changedProfile = JSON.parse(
      db.prepare("SELECT profile_json FROM users WHERE id = ?").get(imported.id).profile_json,
    );
    assert.equal(changedProfile.mustChangePassword, false);
    assert.match(changedProfile.passwordChangedAt, /^\d{4}-\d{2}-\d{2}T/);

    const backupResponse = await fetch(`${baseUrl}/api/admin/backup`, {
      method: "POST",
      headers: { cookie: teacherJar.cookie, "content-type": "application/json" },
      body: JSON.stringify({ password: "Teacher123!" }),
    });
    assert.equal(backupResponse.status, 200);
    const backupBytes = Buffer.from(await backupResponse.arrayBuffer());
    assert.equal(backupBytes.includes(Buffer.from(knownPassword, "utf8")), false);
    assert.equal(backupBytes.includes(Buffer.from(nextPassword, "utf8")), false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    db.close();
    fs.rmSync(tempDirectory, { recursive: true, force: true });
  }
});

test("teacher can download class archive.zip with 5 files, no secrets, fast enough for 150 students", async () => {
  const { db, server, baseUrl } = await makeServer();
  const teacherJar = {};
  const studentJar = {};
  try {
    // 登录教师
    let result = await request(baseUrl, "/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "teacher", password: "Teacher123!" }),
    }, teacherJar);
    assert.equal(result.response.status, 200);

    // 创建班级并导入 150 名学生
    result = await request(baseUrl, "/api/classes", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "150人班" }),
    }, teacherJar);
    assert.ok([200, 201].includes(result.response.status), "create class should succeed");
    const classId = result.body.class?.id ?? result.body.id;

    const csvLines = [];
    for (let i = 1; i <= 150; i++) {
      const username = `load${String(i).padStart(3, "0")}`;
      csvLines.push(`${username},学生${i},Student123!`);
    }
    result = await request(baseUrl, `/api/teacher/classes/${classId}/import-students`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ csv: csvLines.join("\n") }),
    }, teacherJar);
    assert.equal(result.response.status, 200);

    // 一个学生登录并提交一次
    result = await request(baseUrl, "/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "load001", password: "Student123!" }),
    }, studentJar);
    assert.equal(result.response.status, 200);
    await completeFirstLogin(baseUrl, studentJar, "Student123!");
    result = await request(baseUrl, "/api/student/attempts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ challengeId: "computer-components", result: { passed: true, score: 92, errors: [], elapsedMinutes: 5, overviewCompletion: "guided-assembly" } }),
    }, studentJar);
    assert.ok([200, 201].includes(result.response.status), "student attempt should succeed");

    // 下载 archive.zip 并计时
    const startedAt = Date.now();
    const archiveResponse = await fetch(`${baseUrl}/api/teacher/classes/${classId}/archive.zip`, {
      headers: { cookie: teacherJar.cookie },
    });
    const elapsedMs = Date.now() - startedAt;
    assert.equal(archiveResponse.status, 200);
    assert.match(archiveResponse.headers.get("content-type") ?? "", /application\/zip/);

    const zipBytes = Buffer.from(await archiveResponse.arrayBuffer());
    assert.ok(elapsedMs < 10_000, `archive export took ${elapsedMs}ms, must be under 10s`);
    assert.ok(zipBytes.length > 200);

    // ZIP 签名与中央目录
    assert.equal(zipBytes.readUInt32LE(0), 0x04034b50);
    const eocd = zipBytes.length - 22;
    assert.equal(zipBytes.readUInt32LE(eocd), 0x06054b50);
    assert.equal(zipBytes.readUInt16LE(eocd + 10), 5, "exactly 5 files in archive");

    // 不含明文密码
    assert.equal(zipBytes.includes(Buffer.from("Student123!", "utf8")), false, "no plaintext passwords in archive");
  } finally {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  }
});

test("student mistake book aggregates failed attempts with error types after a failed submission", async () => {
  const { db, server, baseUrl } = await makeServer();
  const teacherJar = {};
  const studentJar = {};
  try {
    // 登录教师并创建班级导入学生
    let result = await request(baseUrl, "/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "teacher", password: "Teacher123!" }),
    }, teacherJar);
    assert.equal(result.response.status, 200);
    result = await request(baseUrl, "/api/classes", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "错题本测试班" }),
    }, teacherJar);
    const classId = result.body.class?.id ?? result.body.id;
    result = await request(baseUrl, `/api/teacher/classes/${classId}/import-students`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ csv: "m001,错题学生,Student123!" }),
    }, teacherJar);
    assert.equal(result.response.status, 200);
    result = await request(baseUrl, `/api/teacher/classes/${classId}/skip-locked`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ allow: true }),
    }, teacherJar);
    assert.equal(result.response.status, 200);

    // 学生登录并提交一次失败 + 一次成功
    result = await request(baseUrl, "/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "m001", password: "Student123!" }),
    }, studentJar);
    assert.equal(result.response.status, 200);
    await completeFirstLogin(baseUrl, studentJar, "Student123!");
    result = await request(baseUrl, "/api/student/attempts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ challengeId: "computer-components", result: { passed: true, score: 100, errors: [], elapsedMinutes: 1, overviewCompletion: "guided-assembly" } }),
    }, studentJar);
    assert.ok([200, 201].includes(result.response.status));
    result = await request(baseUrl, "/api/student/attempts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ challengeId: "program-flow", result: { passed: false, score: 30, errors: [], elapsedMinutes: 4, circuitEdges: [] } }),
    }, studentJar);
    assert.ok([200, 201].includes(result.response.status));
    result = await request(baseUrl, "/api/student/attempts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ challengeId: "program-flow", result: { passed: false, score: 45, errors: [], elapsedMinutes: 3, circuitEdges: [] } }),
    }, studentJar);
    assert.ok([200, 201].includes(result.response.status));

    // 查询错题本
    result = await request(baseUrl, "/api/student/mistakes", {}, studentJar);
    assert.equal(result.response.status, 200);
    assert.equal(result.body.overview.totalMistakes, 2, "two failed attempts are mistakes");
    assert.ok(result.body.items.length >= 1);
    const item = result.body.items[0];
    assert.equal(item.challengeId, "program-flow");
    assert.ok(item.count >= 2, "same error type merged with count");
    assert.equal(item.snapshots.length, 2);
    assert.equal(item.snapshots[0].score, 0, "server regrades the incomplete circuit");
    assert.match(item.errorType, /路径缺失/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  }
});

test("audit logs record 8 operation types and are queryable without secrets", async () => {
  const { db, server, baseUrl } = await makeServer();
  const teacherJar = {};
  const studentJar = {};
  try {
    // 登录成功/失败
    let result = await request(baseUrl, "/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "teacher", password: "WrongPass123" }),
    }, teacherJar);
    assert.equal(result.response.status, 401);
    result = await request(baseUrl, "/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "teacher", password: "Teacher123!" }),
    }, teacherJar);
    assert.equal(result.response.status, 200);

    // 创建班级 + 导入学生
    result = await request(baseUrl, "/api/classes", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "审计测试班" }),
    }, teacherJar);
    const classId = result.body.class?.id ?? result.body.id;
    result = await request(baseUrl, `/api/teacher/classes/${classId}/import-students`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ csv: "a001,审计学生,Student123!" }),
    }, teacherJar);
    assert.equal(result.response.status, 200);

    // 导出 CSV + archive.zip + AI 报告 + 备份
    result = await request(baseUrl, `/api/teacher/classes/${classId}/export.csv`, {}, teacherJar);
    assert.equal(result.response.status, 200);
    result = await request(baseUrl, `/api/teacher/classes/${classId}/archive.zip`, {}, teacherJar);
    assert.equal(result.response.status, 200);
    result = await request(baseUrl, `/api/teacher/classes/${classId}/assistant-report`, { method: "POST" }, teacherJar);
    assert.ok([200, 201].includes(result.response.status));
    result = await request(baseUrl, "/api/admin/backup", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "Teacher123!" }) }, teacherJar);
    assert.equal(result.response.status, 400); // 内存库不支持备份；口令确认已通过

    // 重置密码 + 停用/启用 + 归档
    const studentId = db.prepare("SELECT id FROM users WHERE username = 'a001'").get().id;
    result = await request(baseUrl, `/api/teacher/students/${studentId}/reset-password`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "NewSecret456!" }) }, teacherJar);
    assert.equal(result.response.status, 200);
    result = await request(baseUrl, `/api/teacher/students/${studentId}/disable`, { method: "POST" }, teacherJar);
    assert.equal(result.response.status, 200);
    result = await request(baseUrl, `/api/teacher/students/${studentId}/enable`, { method: "POST" }, teacherJar);
    assert.equal(result.response.status, 200);
    result = await request(baseUrl, `/api/teacher/classes/${classId}/archive`, { method: "POST" }, teacherJar);
    assert.equal(result.response.status, 200);
    result = await request(baseUrl, `/api/teacher/classes/${classId}/unarchive`, { method: "POST" }, teacherJar);
    assert.equal(result.response.status, 200);

    // 查询审计日志：分页 + 过滤
    result = await request(baseUrl, "/api/teacher/audit-logs", {}, teacherJar);
    assert.equal(result.response.status, 200);
    assert.ok(result.body.total >= 8, `expected >=8 audit entries, got ${result.body.total}`);
    const actions = new Set(result.body.items.map((entry) => entry.action));
    for (const expected of ["login_success", "login_failure", "import_students", "export_csv", "export_archive", "ai_report", "reset_password", "disable_student", "archive_class"]) {
      assert.ok(actions.has(expected), `audit action ${expected} should be recorded`);
    }

    // 按 action 过滤
    result = await request(baseUrl, "/api/teacher/audit-logs?action=export_csv", {}, teacherJar);
    assert.equal(result.response.status, 200);
    assert.ok(result.body.items.length >= 1);
    assert.ok(result.body.items.every((entry) => entry.action === "export_csv"));

    // 不包含敏感数据
    const serialized = JSON.stringify(result.body) + JSON.stringify(await request(baseUrl, "/api/teacher/audit-logs", {}, teacherJar).then((r) => r.body));
    assert.equal(serialized.includes("Student123!"), false, "no plaintext passwords in audit logs");
    assert.equal(serialized.includes("NewSecret456!"), false, "no reset passwords in audit logs");
  } finally {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  }
});

test("skip-locked toggle allows students to submit locked challenges when enabled", async () => {
  const { db, server, baseUrl } = await makeServer();
  const teacherJar = {};
  const studentJar = {};
  try {
    // 教师登录，创建班级导入学生
    let result = await request(baseUrl, "/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "teacher", password: "Teacher123!" }),
    }, teacherJar);
    assert.equal(result.response.status, 200);
    result = await request(baseUrl, "/api/classes", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "跳关测试班" }),
    }, teacherJar);
    const classId = result.body.class?.id ?? result.body.id;
    result = await request(baseUrl, `/api/teacher/classes/${classId}/import-students`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ csv: "s001,跳关学生,Student123!" }),
    }, teacherJar);
    assert.equal(result.response.status, 200);

    // 学生登录，尝试提交 locked 关卡（默认拒绝）
    result = await request(baseUrl, "/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "s001", password: "Student123!" }),
    }, studentJar);
    assert.equal(result.response.status, 200);
    await completeFirstLogin(baseUrl, studentJar, "Student123!");
    const circuitEdges = [
      { from: { nodeId: "input-a", portId: "out" }, to: { nodeId: "xor-1", portId: "a" } },
      { from: { nodeId: "input-b", portId: "out" }, to: { nodeId: "xor-1", portId: "b" } },
    ];
    result = await request(baseUrl, "/api/student/attempts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ challengeId: "half-adder", result: { passed: false, score: 30, errors: [{ type: "连接错误" }], elapsedMinutes: 2, circuitEdges } }),
    }, studentJar);
    assert.equal(result.response.status, 403, "locked challenge rejected by default");

    // 教师开启跳关
    result = await request(baseUrl, `/api/teacher/classes/${classId}/skip-locked`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ allow: true }),
    }, teacherJar);
    assert.equal(result.response.status, 200);
    assert.equal(result.body.allowSkipLocked, true);

    // 学生 progress 接口返回开关
    result = await request(baseUrl, "/api/student/progress", {}, studentJar);
    assert.equal(result.body.allowSkipLocked, true);

    // 现在可提交 locked 关卡
    result = await request(baseUrl, "/api/student/attempts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ challengeId: "half-adder", result: { passed: false, score: 30, errors: [{ type: "连接错误" }], elapsedMinutes: 2, circuitEdges } }),
    }, studentJar);
    assert.ok([200, 201].includes(result.response.status), "locked challenge allowed after toggle");

    // 关闭跳关后重新拒绝
    result = await request(baseUrl, `/api/teacher/classes/${classId}/skip-locked`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ allow: false }),
    }, teacherJar);
    assert.equal(result.body.allowSkipLocked, false);
    const fullAdderEdges = [
      { from: { nodeId: "input-a", portId: "out" }, to: { nodeId: "xor-1", portId: "a" } },
      { from: { nodeId: "input-b", portId: "out" }, to: { nodeId: "xor-1", portId: "b" } },
    ];
    result = await request(baseUrl, "/api/student/attempts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ challengeId: "full-adder", result: { passed: false, score: 30, errors: [{ type: "连接错误" }], elapsedMinutes: 2, circuitEdges: fullAdderEdges } }),
    }, studentJar);
    assert.equal(result.response.status, 403, "locked challenge rejected again after toggle off");
  } finally {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  }
});

test("teacher can list and revoke own sessions; student password change enforces strength hints", async () => {
  const { db, server, baseUrl } = await makeServer();
  const teacherJar = {};
  const studentJar = {};
  try {
    // 教师登录两次（两个 session）
    let result = await request(baseUrl, "/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "teacher", password: "Teacher123!" }),
    }, teacherJar);
    assert.equal(result.response.status, 200);
    const secondJar = {};
    result = await request(baseUrl, "/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "teacher", password: "Teacher123!" }),
    }, secondJar);
    assert.equal(result.response.status, 200);

    // 列出 session（≥2 个）
    result = await request(baseUrl, "/api/teacher/sessions", {}, teacherJar);
    assert.equal(result.response.status, 200);
    assert.ok(result.body.sessions.length >= 2, "two logins create two sessions");
    const serialized = JSON.stringify(result.body);
    assert.equal(serialized.includes("token"), false, "session list never exposes tokens");

    // 当前 session（sessions[0]，刚被 GET touch 过 last_active_at）不能下线
    const currentId = result.body.sessions[0].id;
    result = await request(baseUrl, `/api/teacher/sessions/${currentId}`, { method: "DELETE" }, teacherJar);
    assert.equal(result.response.status, 400, "cannot revoke the session currently in use");
    result = await request(baseUrl, "/api/teacher/sessions", {}, teacherJar);
    assert.ok(result.body.sessions.length >= 2, "current session not revoked");

    // 下线一个非当前 session
    const other = result.body.sessions.find((s) => s.id !== currentId);
    result = await request(baseUrl, `/api/teacher/sessions/${other.id}`, { method: "DELETE" }, teacherJar);
    assert.equal(result.response.status, 200);
    result = await request(baseUrl, "/api/teacher/sessions", {}, teacherJar);
    assert.ok(result.body.sessions.every((s) => s.id !== other.id), "revoked session disappears");

    // 学生：先建班级导入学生
    result = await request(baseUrl, "/api/classes", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "密码测试班" }),
    }, teacherJar);
    const classId = result.body.class?.id ?? result.body.id;
    result = await request(baseUrl, `/api/teacher/classes/${classId}/import-students`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ csv: "p001,密码学生,Student123!" }),
    }, teacherJar);
    assert.equal(result.response.status, 200);

    result = await request(baseUrl, "/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "p001", password: "Student123!" }),
    }, studentJar);
    assert.equal(result.response.status, 200);

    // 弱密码被拒
    result = await request(baseUrl, "/api/auth/change-password", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ currentPassword: "Student123!", nextPassword: "short" }),
    }, studentJar);
    assert.equal(result.response.status, 400, "short password rejected");

    // 强密码成功
    result = await request(baseUrl, "/api/auth/change-password", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ currentPassword: "Student123!", nextPassword: "StrongNewPass456!" }),
    }, studentJar);
    assert.equal(result.response.status, 200);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  }
});

test("195f009：名单字段经 CSV 引号转义后可还原，BOM 与换行格式不影响结果", () => {
  const fragments = ["", "李", ",", '"', '甲,"乙'];
  for (const newline of ["\n", "\r\n"]) {
    for (const bom of ["", "\uFEFF"]) {
      const rows = fragments.flatMap(left => fragments.map(right => left + right));
      const lines = rows.map((name, i) => `s${i},"${name.replaceAll('"', '""')}",p`);
      const text = bom + ["学号,姓名,初始密码", ...lines].join(newline);
      assert.deepEqual(parseStudentCsv(text), rows.map((displayName, i) => ({
        line: i + 2, username: `s${i}`, displayName, password: "p",
      })));
    }
  }
});

test("parseStudentCsv strips BOM, handles quoted fields, enforces limits", () => {
  // BOM + 表头 + 引号字段（姓名含逗号）+ CRLF
  const rows = parseStudentCsv("\uFEFFusername,displayName,password\r\n2026001,\"李,同学\",Student123!\r\n");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].username, "2026001");
  assert.equal(rows[0].displayName, "李,同学");
  assert.equal(rows[0].password, "Student123!");

  // 引号内转义（双引号）
  const quoted = parseStudentCsv('u,n,p\nx,"He said ""hi""",p1\n');
  // 表头 u,n,p 不被过滤，故第二行才是数据行
  assert.equal(quoted[1].displayName, 'He said "hi"');

  // 空学号行：跳过不抛错
  const emptyRows = parseStudentCsv("u,n,p\n2026001,A,p1\n,缺学号,\n");
  assert.equal(emptyRows.length, 3);
  assert.equal(emptyRows[2].username, "");

  // 超长字段抛 400 语义错误（带 status）
  assert.throws(
    () => parseStudentCsv("u,n,p\n" + "x".repeat(65) + ",B,p1\n"),
    (error) => error.status === 400 && /第 2 行/.test(error.message),
  );

  // 行数上限
  const many = Array.from({ length: 1001 }, (_, i) => `u${i},N${i},p`).join("\n");
  assert.throws(
    () => parseStudentCsv(many),
    (error) => error.status === 400 && /上限/.test(error.message),
  );
});

test("teacher cannot hijack another teacher or another class's student", async () => {
  const { db, server, baseUrl } = await makeServer();
  const teacherAJar = {};
  const jsonHeaders = { "content-type": "application/json" };
  try {
    const teacherB = createUser(db, { username: "teacher-b", displayName: "教师B", role: "teacher", passwordHash: await hashPassword("TeacherB123!") });
    const classB = createClass(db, teacherB.id, "B 的班级");
    const studentB = createUser(db, { username: "student-b", displayName: "学生B", role: "student", passwordHash: await hashPassword("StudentB123!") });
    addStudentToClass(db, classB.id, studentB.id);

    let result = await request(baseUrl, "/api/auth/login", {
      method: "POST", headers: jsonHeaders, body: JSON.stringify({ username: "teacher", password: "Teacher123!" }),
    }, teacherAJar);
    assert.equal(result.response.status, 200);

    const classA1 = (await request(baseUrl, "/api/classes", { method: "POST", headers: jsonHeaders, body: JSON.stringify({ name: "A 班一" }) }, teacherAJar)).body.class.id;
    const classA2 = (await request(baseUrl, "/api/classes", { method: "POST", headers: jsonHeaders, body: JSON.stringify({ name: "A 班二" }) }, teacherAJar)).body.class.id;

    // 不能用 transfer 把其他教师或他班学生拉进自己的花名册
    for (const targetId of [teacherB.id, studentB.id]) {
      result = await request(baseUrl, `/api/teacher/students/${targetId}/transfer`, {
        method: "POST", headers: jsonHeaders, body: JSON.stringify({ fromClassId: classA1, toClassId: classA2 }),
      }, teacherAJar);
      assert.equal(result.response.status, 404, `transfer of user ${targetId} must be rejected`);

      result = await request(baseUrl, `/api/teacher/students/${targetId}/reset-password`, {
        method: "POST", headers: jsonHeaders, body: JSON.stringify({ password: "Hijacked123!" }),
      }, teacherAJar);
      assert.equal(result.response.status, 404, `password reset of user ${targetId} must be rejected`);
    }

    // 原口令仍然有效，劫持口令无效
    result = await request(baseUrl, "/api/auth/login", { method: "POST", headers: jsonHeaders, body: JSON.stringify({ username: "teacher-b", password: "Hijacked123!" }) });
    assert.equal(result.response.status, 401);
    result = await request(baseUrl, "/api/auth/login", { method: "POST", headers: jsonHeaders, body: JSON.stringify({ username: "teacher-b", password: "TeacherB123!" }) });
    assert.equal(result.response.status, 200);

    // 正规转班仍然可用
    await request(baseUrl, `/api/teacher/classes/${classA1}/import-students`, {
      method: "POST", headers: jsonHeaders, body: JSON.stringify({ csv: "own-student,本班学生,OwnPass123!" }),
    }, teacherAJar);
    const ownStudentId = db.prepare("SELECT id FROM users WHERE username = 'own-student'").get().id;
    result = await request(baseUrl, `/api/teacher/students/${ownStudentId}/transfer`, {
      method: "POST", headers: jsonHeaders, body: JSON.stringify({ fromClassId: classA1, toClassId: classA2 }),
    }, teacherAJar);
    assert.equal(result.response.status, 200);

    // 导入不得改写他班学生资料，也不得复活被停用的账号
    db.prepare("UPDATE users SET status = 'disabled' WHERE id = ?").run(studentB.id);
    result = await request(baseUrl, `/api/teacher/classes/${classA1}/import-students`, {
      method: "POST", headers: jsonHeaders, body: JSON.stringify({ csv: "student-b,被篡改的姓名,StudentB123!" }),
    }, teacherAJar);
    assert.equal(result.response.status, 200);
    const afterImport = db.prepare("SELECT display_name AS displayName, status FROM users WHERE id = ?").get(studentB.id);
    assert.equal(afterImport.displayName, "学生B");
    assert.equal(afterImport.status, "disabled");

    // CSV 公式注入载荷被拒绝，不会建出账号
    result = await request(baseUrl, `/api/teacher/classes/${classA1}/import-students`, {
      method: "POST", headers: jsonHeaders, body: JSON.stringify({ csv: "formula,=cmd|'/c calc'!A0,FormulaPass123!" }),
    }, teacherAJar);
    assert.equal(result.response.status, 200);
    assert.equal(result.body.imported, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM users WHERE username = 'formula'").get().count, 0);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  }
});

test("teacher can reattach to the running classroom session after a page reload", async () => {
  const { db, server, baseUrl } = await makeServer();
  const teacherJar = {};
  const otherTeacherJar = {};
  const jsonHeaders = { "content-type": "application/json" };
  try {
    await request(baseUrl, "/api/auth/login", {
      method: "POST", headers: jsonHeaders, body: JSON.stringify({ username: "teacher", password: "Teacher123!" }),
    }, teacherJar);
    let result = await request(baseUrl, "/api/classes", {
      method: "POST", headers: jsonHeaders, body: JSON.stringify({ name: "重连班" }),
    }, teacherJar);
    const classId = result.body.class.id;

    // 还没有课堂时必须返回 null，而不是报错
    result = await request(baseUrl, `/api/teacher/classes/${classId}/sessions/current`, {}, teacherJar);
    assert.equal(result.response.status, 200);
    assert.equal(result.body.session, null);

    const session = (await request(baseUrl, `/api/teacher/classes/${classId}/sessions`, {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({ templateKey: "computer-data-flow", durationMinutes: 45, passScore: 80, allowMakeup: false }),
    }, teacherJar)).body.session;
    await request(baseUrl, `/api/teacher/sessions/${session.id}/start`, { method: "POST" }, teacherJar);

    // 教师刷新页面后应能重新发现进行中的课堂
    result = await request(baseUrl, `/api/teacher/classes/${classId}/sessions/current`, {}, teacherJar);
    assert.equal(result.response.status, 200);
    assert.equal(result.body.session.id, session.id);
    assert.equal(result.body.session.status, "live");

    // 其他教师不能查询别人班级的当前课堂
    createUser(db, { username: "teacher-c", displayName: "教师C", role: "teacher", passwordHash: await hashPassword("TeacherC123!") });
    await request(baseUrl, "/api/auth/login", {
      method: "POST", headers: jsonHeaders, body: JSON.stringify({ username: "teacher-c", password: "TeacherC123!" }),
    }, otherTeacherJar);
    result = await request(baseUrl, `/api/teacher/classes/${classId}/sessions/current`, {}, otherTeacherJar);
    assert.equal(result.response.status, 404);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  }
});

test("imported account must change its initial password before using APIs", async () => {
  const { db, server, baseUrl } = await makeServer();
  const teacherJar = {};
  const studentJar = {};
  const jsonHeaders = { "content-type": "application/json" };
  try {
    await request(baseUrl, "/api/auth/login", {
      method: "POST", headers: jsonHeaders, body: JSON.stringify({ username: "teacher", password: "Teacher123!" }),
    }, teacherJar);
    let result = await request(baseUrl, "/api/classes", {
      method: "POST", headers: jsonHeaders, body: JSON.stringify({ name: "首登改密班" }),
    }, teacherJar);
    const classId = result.body.class.id;

    // 不提供初始密码 → 服务端生成一次性随机口令并回传给教师
    result = await request(baseUrl, `/api/teacher/classes/${classId}/import-students`, {
      method: "POST", headers: jsonHeaders, body: JSON.stringify({ csv: "学号,姓名\ns1001,学生甲" }),
    }, teacherJar);
    assert.equal(result.response.status, 200);
    assert.equal(result.body.imported, 1);
    const credential = result.body.credentials[0];
    assert.equal(credential.username, "s1001");
    assert.ok(credential.password, "应回传初始口令供教师发放");
    assert.notEqual(credential.password, "ChangeMe123!", "不得再使用平台统一的默认口令");

    // 初始密码登录后未改密前，业务接口被服务端拦截，只放行认证相关接口。
    result = await request(baseUrl, "/api/auth/login", {
      method: "POST", headers: jsonHeaders, body: JSON.stringify({ username: "s1001", password: credential.password }),
    }, studentJar);
    assert.equal(result.response.status, 200);
    assert.equal(result.body.user.profile.mustChangePassword, true);
    assert.equal(result.body.user.profile.initialPasswordIsStudentNo, false, "随机初始口令不是学号");
    result = await request(baseUrl, "/api/student/progress", {}, studentJar);
    assert.equal(result.response.status, 403);
    assert.equal(result.body.code, "PASSWORD_CHANGE_REQUIRED");
    assert.equal((await request(baseUrl, "/api/auth/me", {}, studentJar)).response.status, 200, "认证接口仍放行");
    result = await request(baseUrl, "/api/auth/login", {
      method: "POST", headers: jsonHeaders, body: JSON.stringify({ username: "teacher", password: "Teacher123!" }),
    }, studentJar);
    assert.equal(result.response.status, 200, "existing student session must not block another login");
    await request(baseUrl, "/api/auth/login", {
      method: "POST", headers: jsonHeaders, body: JSON.stringify({ username: "s1001", password: credential.password }),
    }, studentJar);

    // 改密规则同样在服务端生效：不能与当前密码相同、不能使用学号。
    result = await request(baseUrl, "/api/auth/change-password", {
      method: "POST", headers: jsonHeaders, body: JSON.stringify({ currentPassword: credential.password, nextPassword: credential.password }),
    }, studentJar);
    assert.equal(result.response.status, 400);
    assert.match(result.body.error, /不能与当前密码相同/);

    // 主动改密功能仍然可用，改密后业务接口恢复访问。
    result = await request(baseUrl, "/api/auth/change-password", {
      method: "POST", headers: jsonHeaders, body: JSON.stringify({ currentPassword: credential.password, nextPassword: "NewSecret123!" }),
    }, studentJar);
    assert.equal(result.response.status, 200);
    result = await request(baseUrl, "/api/student/progress", {}, studentJar);
    assert.equal(result.response.status, 200);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  }
});
