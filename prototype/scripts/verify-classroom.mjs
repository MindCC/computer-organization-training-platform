import assert from "node:assert/strict";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

import { getCircuitChallenge } from "../src/circuit/challengeCircuitModel.js";

const scriptsDir = path.dirname(fileURLToPath(import.meta.url));
const appUrl = process.env.PROTOTYPE_APP_URL ?? "http://127.0.0.1:5173";
const teacherUsername = process.env.TEACHER_USERNAME ?? "teacher";
const teacherPassword = process.env.TEACHER_PASSWORD ?? "ChangeMe123!";
const artifactDir = path.resolve(
  process.env.QA_ARTIFACT_DIR ?? path.join(scriptsDir, "..", "qa-artifacts-current", "classroom"),
);
const viewport = { width: 1366, height: 768 };
const screenshotNames = [
  "classroom-student-route.png",
  "classroom-student-workbench.png",
  "classroom-student-settlement.png",
  "classroom-teacher-command-center.png",
  "classroom-student-no-webgl.png",
];

await mkdir(artifactDir, { recursive: true });
await Promise.all(screenshotNames.map((name) => rm(path.join(artifactDir, name), { force: true })));

let browser;
const contexts = [];
const severeMessages = [];
const firstStageRequests = [];
const authProbeStates = new WeakMap();

function observe(page, label) {
  const authState = { anonymous: true, expectedConsole401: 0, expectedConsole409: 0 };
  authProbeStates.set(page, authState);
  page.on("pageerror", (error) => severeMessages.push(`${label} pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const text = message.text();
    const expectedAnonymousProbe = authState.anonymous
      && authState.expectedConsole401 > 0
      && text === "Failed to load resource: the server responded with a status of 401 (Unauthorized)";
    const expectedPausedSubmission = authState.expectedConsole409 > 0
      && text === "Failed to load resource: the server responded with a status of 409 (Conflict)";
    if (expectedAnonymousProbe) authState.expectedConsole401 -= 1;
    else if (expectedPausedSubmission) authState.expectedConsole409 -= 1;
    else severeMessages.push(`${label} console.error: ${text}`);
  });
  page.on("response", (response) => {
    if (authState.anonymous && response.status() === 401 && response.url().endsWith("/api/auth/me")) {
      authState.expectedConsole401 += 1;
    }
    if (response.status() >= 500) severeMessages.push(`${label} HTTP ${response.status()}: ${response.url()}`);
  });
}

async function login(page, username, password) {
  await page.goto(appUrl, { waitUntil: "networkidle" });
  await page.getByLabel("账号").fill(username);
  await page.getByLabel("密码").fill(password);
  const [loginResponse] = await Promise.all([
    page.waitForResponse((response) => response.url().endsWith("/api/auth/login") && response.request().method() === "POST"),
    page.getByRole("button", { name: "登录" }).click(),
  ]);
  assert.equal(loginResponse.status(), 200, `login failed for ${username}`);
  const authState = authProbeStates.get(page);
  if (authState) authState.anonymous = false;
}

async function assertNoHorizontalOverflow(page, label) {
  const dimensions = await page.evaluate(() => ({
    clientWidth: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth,
    nodes: [document.documentElement, document.body, document.querySelector("#root"), document.querySelector(".lab-studio"), document.querySelector(".lab-studio-header"), document.querySelector(".mission-settlement")]
      .filter(Boolean)
      .map((element) => {
        const style = getComputedStyle(element);
        return {
          selector: element.id || element.className || element.tagName,
          clientWidth: element.clientWidth, scrollWidth: element.scrollWidth, offsetWidth: element.offsetWidth,
          rect: element.getBoundingClientRect().toJSON(),
          width: style.width, minWidth: style.minWidth, overflowX: style.overflowX,
        };
      }),
    offenders: [...document.querySelectorAll("body *")]
      .map((element) => {
        const rect = element.getBoundingClientRect();
        return { selector: element.className || element.tagName, left: rect.left, right: rect.right, width: rect.width };
      })
      .filter((entry) => entry.right > document.documentElement.clientWidth + 1 || entry.left < -1)
      .sort((left, right) => right.right - left.right)
      .slice(0, 5),
  }));
  assert.equal(
    dimensions.scrollWidth,
    dimensions.clientWidth,
    `${label} has horizontal overflow (${dimensions.scrollWidth} > ${dimensions.clientWidth}): ${JSON.stringify({ offenders: dimensions.offenders, nodes: dimensions.nodes })}`,
  );
}

async function capture(page, name, label) {
  await assertNoHorizontalOverflow(page, label);
  await page.screenshot({ path: path.join(artifactDir, name), fullPage: true });
}

async function pageJson(page, url, options = {}) {
  return page.evaluate(async ({ requestUrl, requestOptions }) => {
    const response = await fetch(requestUrl, requestOptions);
    const body = await response.json();
    return { status: response.status, body };
  }, { requestUrl: url, requestOptions: options });
}

function waitForAutomaticOverview(teacherPage, sessionId, timeout = 15_000) {
  return teacherPage.waitForResponse(
    (response) => response.request().method() === "GET"
      && response.url().endsWith(`/api/teacher/sessions/${sessionId}/overview`),
    { timeout },
  );
}

async function waitForStudentStage({
  teacherPage,
  sessionId,
  studentUsername,
  studentRow,
  stageText,
  expectedStageIndex,
  expectedStatus,
  previousLastActivity,
  submittedAt,
  firstOverviewPromise,
  timeout = 15_000,
}) {
  const deadline = submittedAt + timeout;
  let response = await firstOverviewPromise;
  let visibleStudent = null;
  while (Date.now() <= deadline) {
    const overview = await response.json();
    const student = overview.students?.find((item) => item.username === studentUsername);
    if (
      student?.current_stage_index === expectedStageIndex
      && student?.status === expectedStatus
      && student?.last_activity_at
      && student.last_activity_at !== previousLastActivity
    ) {
      visibleStudent = student;
      break;
    }
    response = await waitForAutomaticOverview(
      teacherPage,
      sessionId,
      Math.max(1, deadline - Date.now()),
    );
  }
  assert.ok(visibleStudent, `automatic teacher poll did not expose ${stageText}`);
  assert.notEqual(
    visibleStudent.last_activity_at,
    previousLastActivity,
    "teacher last activity did not change from the pre-submit value",
  );
  await studentRow.filter({ hasText: stageText }).waitFor({
    state: "visible",
    timeout: Math.max(1, deadline - Date.now()),
  });
  const activityText = (await studentRow.locator("span").nth(2).textContent())?.trim();
  assert.ok(activityText && activityText !== "尚无活动", "teacher last activity field stayed empty");
  const elapsed = Date.now() - submittedAt;
  assert.ok(elapsed <= timeout, `automatic teacher visibility took ${elapsed}ms`);
  return elapsed;
}

async function completeOverviewThroughUi(page) {
  await page.getByRole("button", { name: "分步组装" }).click();
  for (let step = 1; step < 8; step += 1) {
    await page.getByRole("button", { name: /下一步/ }).click();
  }
  const responsePromise = page.waitForResponse(
    (response) => response.url().endsWith("/api/student/attempts") && response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "完成探索" }).click();
  const response = await responsePromise;
  assert.equal(response.status(), 201, `stage one UI submission failed: ${response.status()} ${await response.text()}`);
  return Date.now();
}

try {
  try {
    browser = await chromium.launch({ channel: "msedge", headless: true });
  } catch {
    browser = await chromium.launch({ headless: true });
  }

  const teacherContext = await browser.newContext({ viewport });
  const studentContext = await browser.newContext({ viewport });
  const noWebglContext = await browser.newContext({ viewport });
  contexts.push(teacherContext, studentContext, noWebglContext);
  await noWebglContext.addInitScript(() => {
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function getContext(kind, ...args) {
      if (String(kind).toLowerCase().includes("webgl")) return null;
      return originalGetContext.call(this, kind, ...args);
    };
  });

  const teacherPage = await teacherContext.newPage();
  const studentPage = await studentContext.newPage();
  const noWebglPage = await noWebglContext.newPage();
  observe(teacherPage, "teacher");
  observe(studentPage, "student");
  observe(noWebglPage, "student-no-webgl");
  studentPage.on("request", (request) => {
    if (request.method() !== "POST" || !request.url().endsWith("/api/student/attempts")) return;
    const body = request.postDataJSON();
    if (body?.challengeId === "computer-components") firstStageRequests.push(body);
  });

  const suffix = Date.now();
  const className = `Classroom Release QA ${suffix}`;
  const studentUsername = `classroom-student-${suffix}`;
  const noWebglUsername = `classroom-static-${suffix}`;
  const studentPassword = "Student123!";

  console.log("1. Teacher creates a class, imports two students, and starts the session through UI");
  await login(teacherPage, teacherUsername, teacherPassword);
  await teacherPage.getByLabel("新班级名称").fill(className);
  await teacherPage.getByRole("button", { name: "创建班级" }).click();
  await teacherPage.locator(".teacher-message").filter({ hasText: `班级已创建：${className}` }).waitFor({ state: "visible" });

  await teacherPage.locator(".profile-button").click();
  await teacherPage.getByRole("button", { name: "课堂设置" }).click();
  const csv = [
    "username,displayName,password",
    `${studentUsername},Classroom Flow Student,${studentPassword}`,
    `${noWebglUsername},Static Path Student,${studentPassword}`,
  ].join("\n");
  await teacherPage.getByLabel("学生导入 CSV").fill(csv);
  const importResponse = teacherPage.waitForResponse(
    (response) => response.url().includes("/import-students") && response.request().method() === "POST",
  );
  await teacherPage.getByRole("button", { name: "导入学生" }).click();
  assert.equal((await importResponse).status(), 200, "teacher student import failed");
  await teacherPage.getByRole("button", { name: "关闭" }).click();

  await teacherPage.getByRole("button", { name: "创建课堂场次" }).click();
  await teacherPage.locator(".teacher-command-center").waitFor({ state: "visible" });
  await teacherPage.getByRole("button", { name: "开始课堂" }).click();
  await teacherPage.getByRole("button", { name: "暂停课堂" }).waitFor({ state: "visible" });
  const teacherClassroom = await pageJson(teacherPage, "/api/teacher/classes");
  assert.equal(teacherClassroom.status, 200);
  const createdClass = teacherClassroom.body.classes.find((item) => item.name === className);
  assert.ok(createdClass, "created class missing from teacher classes");
  const currentSession = await pageJson(teacherPage, `/api/teacher/classes/${createdClass.id}/classroom/current`);
  const sessionId = currentSession.body.session?.id;
  assert.ok(sessionId, "live classroom session id missing");

  console.log("2. Student discovers the route, enters, and completes stage one through the real 3D UI");
  await login(studentPage, studentUsername, studentPassword);
  await studentPage.getByRole("button", { name: /进入课堂任务/ }).waitFor({ state: "visible", timeout: 20_000 });
  await capture(studentPage, "classroom-student-route.png", "student route");
  await studentPage.getByRole("button", { name: /进入课堂任务/ }).click();
  await studentPage.locator(".mission-overview-workspace").waitFor({ state: "visible", timeout: 20_000 });
  const teacherStudentRow = teacherPage.locator(".teacher-student-row").filter({ hasText: "Classroom Flow Student" });
  const preStageOneOverview = await pageJson(teacherPage, `/api/teacher/sessions/${sessionId}/overview`);
  assert.equal(preStageOneOverview.status, 200, "pre-stage teacher overview failed");
  const preStageOneStudent = preStageOneOverview.body.students.find((item) => item.username === studentUsername);
  assert.ok(preStageOneStudent, "student missing from pre-stage teacher overview");
  const firstStageOverviewPoll = waitForAutomaticOverview(teacherPage, sessionId, 15_000);
  const firstStageSubmittedAt = await completeOverviewThroughUi(studentPage);
  assert.equal(firstStageRequests.length, 1, "stage one UI should issue exactly one submission");
  const stageUpdateMs = await waitForStudentStage({
    teacherPage,
    sessionId,
    studentUsername,
    studentRow: teacherStudentRow,
    stageText: "观察程序执行",
    expectedStageIndex: 1,
    expectedStatus: "in_progress",
    previousLastActivity: preStageOneStudent.last_activity_at,
    submittedAt: firstStageSubmittedAt,
    firstOverviewPromise: firstStageOverviewPoll,
  });

  await studentPage.reload({ waitUntil: "networkidle" });
  await studentPage.getByText("观察程序执行", { exact: true }).waitFor({ state: "visible", timeout: 20_000 });
  await studentPage.getByRole("button", { name: /继续当前阶段/ }).click();
  await studentPage.locator(".lab-studio-canvas-shell").waitFor({ state: "visible", timeout: 20_000 });
  const workbenchBox = await studentPage.locator(".lab-studio-canvas-shell").boundingBox();
  assert.ok(workbenchBox && workbenchBox.width >= 720, `main workbench canvas is ${workbenchBox?.width ?? 0}px wide`);
  await capture(studentPage, "classroom-student-workbench.png", "student workbench");

  console.log("3. Duplicate submission remains idempotent and teacher observes stage two within 15 seconds");
  const beforeReplayProgress = await pageJson(studentPage, "/api/student/progress");
  const beforeReplay = await pageJson(studentPage, "/api/student/classroom/current");
  const replay = await pageJson(studentPage, "/api/student/attempts", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(firstStageRequests[0]),
  });
  const afterReplayProgress = await pageJson(studentPage, "/api/student/progress");
  const afterReplay = await pageJson(studentPage, "/api/student/classroom/current");
  assert.equal(replay.status, 201);
  assert.equal(beforeReplayProgress.status, 200);
  assert.equal(afterReplayProgress.status, 200);
  assert.equal(
    afterReplayProgress.body.progress["computer-components"].attempts,
    beforeReplayProgress.body.progress["computer-components"].attempts,
    "duplicate request changed the overview attempt count",
  );
  assert.equal(afterReplay.body.studentState.xp, beforeReplay.body.studentState.xp, "duplicate request changed XP");
  assert.equal(afterReplay.body.studentState.current_stage_index, 1, "duplicate request changed the current stage");

  console.log("4. Teacher pauses and resumes while the student UI preserves the workbench");
  await teacherPage.getByRole("button", { name: "暂停课堂" }).click();
  await teacherPage.getByRole("button", { name: "恢复课堂" }).waitFor({ state: "visible" });
  await studentPage.getByText("教师已暂停", { exact: true }).waitFor({ state: "visible", timeout: 16_000 });
  authProbeStates.get(studentPage).expectedConsole409 += 1;
  const pausedSubmission = await pageJson(studentPage, "/api/student/attempts", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      clientSubmissionId: `classroom-qa-paused-${suffix}`,
      challengeId: "program-flow",
      result: {
        edges: getCircuitChallenge("program-flow").requiredEdges,
        elapsedMinutes: 1,
      },
    }),
  });
  assert.equal(pausedSubmission.status, 409, `paused submission returned ${pausedSubmission.status}`);
  assert.equal(pausedSubmission.body.error?.code, "SESSION_PAUSED");
  assert.match(pausedSubmission.body.error?.message ?? "", /暂停/);
  assert.equal(
    authProbeStates.get(studentPage).expectedConsole409,
    0,
    "expected paused-submission console error was not observed",
  );
  assert.ok(await studentPage.locator(".lab-studio-canvas-shell").isVisible(), "paused workbench was unmounted");
  assert.ok(await studentPage.getByRole("button", { name: "单步执行" }).isDisabled(), "paused run control remained enabled");
  await teacherPage.getByRole("button", { name: "恢复课堂" }).click();
  await teacherPage.getByRole("button", { name: "暂停课堂" }).waitFor({ state: "visible" });
  await studentPage.getByText("教师已暂停", { exact: true }).waitFor({ state: "hidden", timeout: 16_000 });

  console.log("5. A separate no-WebGL context completes stage one through the static teaching path");
  await login(noWebglPage, noWebglUsername, studentPassword);
  await noWebglPage.getByRole("button", { name: /进入课堂任务/ }).waitFor({ state: "visible", timeout: 20_000 });
  await noWebglPage.getByRole("button", { name: /进入课堂任务/ }).click();
  await noWebglPage.locator(".computer-exploded-fallback").waitFor({ state: "visible", timeout: 20_000 });
  assert.equal(await noWebglPage.locator(".computer-exploded canvas").count(), 0, "no-WebGL path created a canvas");
  await capture(noWebglPage, "classroom-student-no-webgl.png", "student no-WebGL fallback");
  const fallbackSubmit = noWebglPage.waitForResponse(
    (response) => response.url().endsWith("/api/student/attempts") && response.request().method() === "POST",
  );
  await noWebglPage.getByRole("button", { name: "完成静态探索" }).click();
  assert.equal((await fallbackSubmit).status(), 201, "static fallback stage submission failed");
  const fallbackState = await pageJson(noWebglPage, "/api/student/classroom/current");
  assert.equal(fallbackState.body.studentState.current_stage_index, 1);

  console.log("6. Student completes remaining stages with valid API evidence and teacher sees completion");
  const preCompletionOverview = await pageJson(teacherPage, `/api/teacher/sessions/${sessionId}/overview`);
  assert.equal(preCompletionOverview.status, 200, "pre-completion teacher overview failed");
  const preCompletionStudent = preCompletionOverview.body.students.find((item) => item.username === studentUsername);
  assert.ok(preCompletionStudent, "student missing from pre-completion teacher overview");
  const completionOverviewPoll = waitForAutomaticOverview(teacherPage, sessionId, 15_000);
  let completionSubmittedAt = 0;
  for (const challengeId of ["program-flow", "instruction-data", "data-flow"]) {
    const result = await pageJson(studentPage, "/api/student/attempts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        clientSubmissionId: `classroom-qa-${challengeId}-${suffix}`,
        challengeId,
        result: { edges: getCircuitChallenge(challengeId).requiredEdges, elapsedMinutes: 1 },
      }),
    });
    assert.equal(result.status, 201, `${challengeId} submission failed: ${JSON.stringify(result.body)}`);
    if (challengeId === "data-flow") {
      completionSubmittedAt = Date.now();
    }
  }
  assert.ok(completionSubmittedAt > 0, "final submission completion time was not captured");
  const completionUpdateMs = await waitForStudentStage({
    teacherPage,
    sessionId,
    studentUsername,
    studentRow: teacherStudentRow,
    stageText: "完成综合数据流实训",
    expectedStageIndex: 4,
    expectedStatus: "completed",
    previousLastActivity: preCompletionStudent.last_activity_at,
    submittedAt: completionSubmittedAt,
    firstOverviewPromise: completionOverviewPoll,
  });
  await teacherPage.locator(".teacher-student-row").filter({ hasText: "已完成" }).waitFor({ state: "visible" });
  await capture(teacherPage, "classroom-teacher-command-center.png", "teacher command center");

  console.log("7. Teacher ends the session and the student receives a frozen settlement");
  teacherPage.once("dialog", (dialog) => dialog.accept());
  await teacherPage.getByRole("button", { name: "结束课堂" }).click();
  await teacherPage.getByText("已结束", { exact: true }).waitFor({ state: "visible", timeout: 20_000 });
  await studentPage.locator(".mission-settlement").waitFor({ state: "visible", timeout: 16_000 });
  const frozenSettlement = await studentPage.locator(".mission-settlement").innerText();
  await capture(studentPage, "classroom-student-settlement.png", "student settlement");
  await studentPage.reload({ waitUntil: "networkidle" });
  await studentPage.getByRole("button", { name: /查看任务结算/ }).waitFor({ state: "visible", timeout: 20_000 });
  await studentPage.getByRole("button", { name: /查看任务结算/ }).click();
  await studentPage.locator(".mission-settlement").waitFor({ state: "visible" });
  assert.equal(await studentPage.locator(".mission-settlement").innerText(), frozenSettlement, "settlement changed after reload");

  assert.deepEqual(severeMessages, [], `browser errors:\n${severeMessages.join("\n")}`);
  console.log(`Classroom browser QA passed; teacher updates ${stageUpdateMs}ms/${completionUpdateMs}ms; artifacts: ${artifactDir}`);
} finally {
  await Promise.allSettled(contexts.map((context) => context.close()));
  await browser?.close();
}
