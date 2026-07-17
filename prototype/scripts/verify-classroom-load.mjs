import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";

import { createApp } from "../server/app.js";
import { hashPassword } from "../server/auth.js";
import {
  addStudentToClass,
  createClass,
  createUser,
  migrate,
  openDatabase,
} from "../server/db.js";

const STUDENT_COUNT = 150;
const MAX_CONCURRENCY = 30;
const studentPassword = "Student123!";
const previousNodeEnv = process.env.NODE_ENV;
process.env.NODE_ENV = "test";

const db = openDatabase(":memory:");
let server;

async function request(baseUrl, pathname, options = {}, cookie = "") {
  const headers = { ...(options.headers ?? {}) };
  if (cookie) headers.cookie = cookie;
  const response = await fetch(baseUrl + pathname, { ...options, headers });
  const text = await response.text();
  let body = text;
  try { body = text ? JSON.parse(text) : null; } catch {}
  return {
    response,
    body,
    text,
    cookie: response.headers.get("set-cookie")?.split(";")[0] ?? cookie,
  };
}

async function boundedMap(values, concurrency, operation) {
  const results = new Array(values.length);
  let nextIndex = 0;
  async function worker() {
    while (nextIndex < values.length) {
      const index = nextIndex;
      nextIndex += 1;
      results[index] = await operation(values[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, values.length) }, worker));
  return results;
}

try {
  migrate(db);
  const passwordHash = await hashPassword(studentPassword);
  const teacher = createUser(db, {
    username: "load-teacher",
    displayName: "Load QA Teacher",
    role: "teacher",
    passwordHash,
  });
  const classRow = createClass(db, teacher.id, "150 Student Load QA Class");
  const students = [];
  for (let index = 0; index < STUDENT_COUNT; index += 1) {
    const student = createUser(db, {
      username: `load-student-${String(index + 1).padStart(3, "0")}`,
      displayName: `Load Student ${index + 1}`,
      role: "student",
      passwordHash,
    });
    addStudentToClass(db, classRow.id, student.id);
    students.push(student);
  }

  const app = createApp({ db, serveStatic: false });
  const classroomService = app.locals.classroomSessionService;
  const session = classroomService.createDraft({
    teacherId: teacher.id,
    classId: classRow.id,
    config: {
      templateKey: "computer-data-flow",
      durationMinutes: 45,
      passScore: 80,
      allowMakeup: false,
    },
  });
  classroomService.start({ teacherId: teacher.id, sessionId: session.id });

  server = app.listen(0, "127.0.0.1");
  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const records = await boundedMap(students, MAX_CONCURRENCY, async (student, index) => {
    const login = await request(baseUrl, "/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: student.username, password: studentPassword }),
    });
    assert.equal(login.response.status, 200, `login failed for ${student.username}: ${login.text}`);

    const entered = await request(
      baseUrl,
      `/api/student/classroom/${session.id}/enter`,
      { method: "POST" },
      login.cookie,
    );
    assert.equal(entered.response.status, 200, `enter failed for ${student.username}: ${entered.text}`);

    const clientSubmissionId = `load-stage-one-${session.id}-${student.id}-${index}`;
    const startedAt = performance.now();
    const submitted = await request(baseUrl, "/api/student/attempts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        clientSubmissionId,
        challengeId: "computer-components",
        result: { completed: true, elapsedMinutes: 1 },
      }),
    }, login.cookie);
    const elapsedMs = performance.now() - startedAt;
    return {
      username: student.username,
      clientSubmissionId,
      status: submitted.response.status,
      elapsedMs,
      bodyText: submitted.text,
    };
  });

  const successes = records.filter((record) => record.status >= 200 && record.status < 300).length;
  const serverErrors = records.filter((record) => record.status >= 500).length;
  const sqliteBusy = records.filter((record) => /SQLITE_BUSY/i.test(record.bodyText)).length;
  const sortedElapsed = records.map((record) => record.elapsedMs).sort((left, right) => left - right);
  const p95 = sortedElapsed[Math.ceil(sortedElapsed.length * 0.95) - 1];
  const uniqueSubmissionIds = new Set(records.map((record) => record.clientSubmissionId));

  assert.equal(records.length, STUDENT_COUNT);
  assert.equal(uniqueSubmissionIds.size, STUDENT_COUNT, "clientSubmissionId values must be unique");
  assert.equal(successes, STUDENT_COUNT, `only ${successes}/${STUDENT_COUNT} submissions succeeded`);
  assert.equal(serverErrors, 0, `${serverErrors} submissions returned 5xx`);
  assert.equal(sqliteBusy, 0, `${sqliteBusy} submissions contained SQLITE_BUSY`);
  assert.ok(p95 <= 2_000, `submission P95 ${p95.toFixed(1)}ms exceeds 2000ms`);

  console.log(
    `Classroom load QA passed: ${successes}/${STUDENT_COUNT} success, 5xx=${serverErrors}, SQLITE_BUSY=${sqliteBusy}, P95=${p95.toFixed(1)}ms, concurrency<=${MAX_CONCURRENCY}`,
  );
} finally {
  if (server) {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
  db.close();
  if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = previousNodeEnv;
}
