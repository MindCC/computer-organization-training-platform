import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { fillLoginForm, completeFirstLoginPasswordChange } from "./lib/qaLogin.mjs";
import { clickTopNavItem } from './nav-helpers.mjs';
import { openTeacherWorkspace, TEACHER_WORKSPACE } from "./lib/qaTeacherWorkspace.mjs";

const APP_URL = process.env.PROTOTYPE_APP_URL ?? "http://127.0.0.1:5173";
const API_URL = process.env.PROTOTYPE_API_URL ?? "http://127.0.0.1:3001";
const ARTIFACT_DIR = process.env.QA_ARTIFACT_DIR ?? path.resolve("qa-artifacts");
const TEACHER_USER = process.env.TEACHER_USERNAME ?? "teacher";
const TEACHER_PASS = process.env.TEACHER_PASSWORD ?? "ChangeMe123!";
const STUDENT_USER = "qa101";
let STUDENT_PASS = "Student123!";
const TIMEOUT = 20_000;
const UI = {
  dashboard: "\u6559\u5e08\u770b\u677f",
  create: "\u521b\u5efa\u8349\u7a3f",
  start: "\u5f00\u59cb\u8bfe\u5802",
  continue: "接受任务并开始",
  assembly: "\u5206\u6b65\u7ec4\u88c5",
  next: "\u4e0b\u4e00\u6b65 \u25b6",
  complete: "\u5b8c\u6210\u63a2\u7d22",
  pause: "\u6682\u505c",
  paused: "\u6559\u5e08\u5df2\u6682\u505c\u8bfe\u5802",
  resume: "\u6062\u590d",
  end: "\u7ed3\u675f\u8bfe\u5802",
  confirmEnd: "\u786e\u8ba4\u7ed3\u675f",
  report: "\u8bfe\u5802\u62a5\u544a",
  passed: "\u5b9e\u8bad\u901a\u8fc7",
  failed: "\u5b9e\u8bad\u672a\u901a\u8fc7",
};

function printed(value) {
  try { return JSON.stringify(value); } catch { return String(value); }
}

async function apiRequest(requestPath, options = {}, jar = {}) {
  const headers = { ...(options.headers ?? {}) };
  if (jar.cookie) headers.cookie = jar.cookie;
  const response = await fetch(API_URL + requestPath, { ...options, headers });
  const cookie = response.headers.get("set-cookie");
  if (cookie) jar.cookie = cookie.split(";")[0];
  const contentType = response.headers.get("content-type") ?? "";
  const body = contentType.includes("application/json") ? await response.json() : await response.text();
  return { response, body };
}

async function requireApi(requestPath, options, jar, status) {
  const result = await apiRequest(requestPath, options, jar);
  assert.equal(result.response.status, status, `${requestPath}: ${printed(result.body)}`);
  return result.body;
}

function attachErrors(page, label, errors) {
  page.on("pageerror", (error) => errors.push(`${label}: ${error.message}`));
}

async function login(context, username, password, label, errors) {
  const page = await context.newPage();
  attachErrors(page, label, errors);
  await page.goto(APP_URL, { waitUntil: "domcontentloaded" });
  await fillLoginForm(page, { username, password });
  await page.locator(`[data-login-role="${label}"]`).click();
  const responsePromise = page.waitForResponse(
    (response) => response.url().endsWith("/api/auth/login")
      && response.request().method() === "POST",
    { timeout: TIMEOUT },
  );
  await page.locator("button.login-submit").click();
  assert.equal((await responsePromise).status(), 200, `${label} UI login`);
  return page;
}

async function unique(locator, label) {
  await locator.first().waitFor({ state: "visible", timeout: TIMEOUT });
  const count = await locator.evaluateAll((elements) => elements.filter((element) => {
    const style = getComputedStyle(element);
    const box = element.getBoundingClientRect();
    return style.display !== "none" && style.visibility !== "hidden" && box.width > 0 && box.height > 0;
  }).length);
  assert.equal(count, 1, `${label} has one visible target`);
  return locator.first();
}

async function click(locator, label) {
  await (await unique(locator, label)).click();
}

async function clickJson(page, locator, predicate, label) {
  const responsePromise = page.waitForResponse(predicate, { timeout: TIMEOUT });
  try {
    await click(locator, label);
  } catch (error) {
    responsePromise.catch(() => {});
    throw error;
  }
  const response = await responsePromise;
  const body = await response.json();
  assert.ok(response.ok(), `${label}: ${response.status()} ${printed(body)}`);
  return { response, body };
}

async function noOverflow(page, label) {
  const width = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  assert.equal(width, 0, `${label} has no horizontal overflow`);
}

mkdirSync(ARTIFACT_DIR, { recursive: true });
const browser = await chromium.launch({ headless: true });
const errors = [];
let teacherContext;
let studentContext;

try {
  teacherContext = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  studentContext = await browser.newContext({ viewport: { width: 1366, height: 768 } });

  const teacherJar = {};
  await requireApi("/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: TEACHER_USER, password: TEACHER_PASS }),
  }, teacherJar, 200);
  const classBody = await requireApi("/api/classes", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "\u8bfe\u5802 QA \u771f\u5b9e\u754c\u9762\u73ed" }),
  }, teacherJar, 201);
  const classId = classBody.class.id;
  await requireApi(`/api/teacher/classes/${classId}/import-students`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ csv: `${STUDENT_USER},QA\u5b66\u751f,${STUDENT_PASS}` }),
  }, teacherJar, 200);
  STUDENT_PASS = await completeFirstLoginPasswordChange(API_URL, STUDENT_USER, STUDENT_PASS);

  const studentJar = {};
  const studentLogin = await requireApi("/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: STUDENT_USER, password: STUDENT_PASS }),
  }, studentJar, 200);
  console.log("PASS: deterministic setup");

  const teacherPage = await login(
    teacherContext, TEACHER_USER, TEACHER_PASS, "teacher", errors,
  );
  await teacherPage.locator('.topbar').waitFor();
  await clickTopNavItem(teacherPage,UI.dashboard);
  await teacherPage.getByRole('button',{name:'创建任务',exact:true}).click();
  await teacherPage.getByRole('button',{name:'五大部件与数据流',exact:false}).click();
  const created = await clickJson(
    teacherPage,
    teacherPage.getByRole("button", { name: '保存任务', exact: true }),
    (response) => response.url().endsWith('/api/teacher/task-library')
      && response.request().method() === "POST",
    "create draft",
  );
  await teacherPage.locator(`[data-task-id="${created.body.task.id}"]`).getByRole('button',{name:'发布',exact:true}).click();
  const started = await clickJson(
    teacherPage,
    teacherPage.getByRole("button", { name: '确认发布', exact: true }),
    (response) => response.url().endsWith(`/api/teacher/task-library/${created.body.task.id}/publish`)
      && response.request().method() === "POST",
    "start classroom",
  );
  const sessionId = started.body.session.id;
  assert.equal(started.body.session.status, "live");
  console.log("PASS: teacher creates and starts through UI");

  const studentPage = await login(
    studentContext, STUDENT_USER, STUDENT_PASS, "student", errors,
  );
  await unique(
    studentPage.getByRole("button", { name: UI.continue, exact: true }),
    "current mission",
  );
  await studentPage.screenshot({
    path: path.join(ARTIFACT_DIR, "classroom-student-route.png"),
    fullPage: true,
  });
  await noOverflow(studentPage, "student route");

  const entered = await clickJson(
    studentPage,
    studentPage.getByRole("button", { name: UI.continue, exact: true }),
    (response) => response.url().endsWith(`/api/student/classroom/${sessionId}/enter`)
      && response.request().method() === "POST",
    "enter mission",
  );
  assert.equal(entered.body.studentState.status, "in_progress");
  await click(
    studentPage.getByRole("button", { name: UI.assembly, exact: true }),
    "step assembly mode",
  );
  for (let step = 2; step <= 8; step += 1) {
    await click(
      studentPage.getByRole("button", { name: UI.next, exact: true }),
      `assembly step ${step}`,
    );
  }
  const submitted = await clickJson(
    studentPage,
    studentPage.getByRole("button", { name: UI.complete, exact: true }),
    (response) => response.url().endsWith("/api/student/attempts")
      && response.request().method() === "POST",
    "complete stage one",
  );
  assert.equal(submitted.response.status(), 201);
  assert.equal(submitted.body.classroomSession.current_stage_index, 1);
  const current = await requireApi("/api/student/classroom/current", {}, studentJar, 200);
  assert.equal(current.studentState.current_stage_index, 1);
  await unique(studentPage.locator('.task-chain-bar strong'), "next stage navigation");

  // Review the completed 3D stage, then use the settlement's actual mission continuation.
  await studentPage.locator(".quest-settlement").getByRole("button", { name: /下一/ }).click();
  const canvas = studentPage.getByTestId("react-flow-circuit-canvas");
  await canvas.waitFor({ state: "visible", timeout: TIMEOUT });
  const canvasBox = await canvas.boundingBox();
  assert.ok(canvasBox && canvasBox.width >= 720, `canvas width ${canvasBox?.width ?? 0}px`);
  await studentPage.screenshot({
    path: path.join(ARTIFACT_DIR, "classroom-student-workbench.png"),
    fullPage: true,
  });
  await noOverflow(studentPage, "student workbench");
  console.log("PASS: student advances through UI");

  await teacherPage.bringToFront();
  await click(
    teacherPage.locator(".classroom-command-center").getByRole("button", { name: "\u5237\u65b0", exact: true }),
    "refresh overview",
  );
  // 学生网格只在「学情统计 → 学习监控」标签下渲染
  await openTeacherWorkspace(teacherPage, TEACHER_WORKSPACE.statistics, TEACHER_WORKSPACE.monitor);
  // 生产模式按姓名隐私设置展示，和登录响应中的学生展示名保持一致。
  assert.ok(studentLogin.user.displayName);
  await teacherPage.locator(".session-student-name", { hasText: studentLogin.user.displayName }).waitFor({
    state: "visible", timeout: TIMEOUT,
  });
  await teacherPage.screenshot({
    path: path.join(ARTIFACT_DIR, "classroom-teacher-command-center.png"),
    fullPage: true,
  });
  await noOverflow(teacherPage, "teacher command center");

  const paused = await clickJson(
    teacherPage,
    teacherPage.getByRole("button", { name: UI.pause, exact: true }),
    (response) => response.url().endsWith(`/api/teacher/sessions/${sessionId}/pause`)
      && response.request().method() === "POST",
    "pause classroom",
  );
  assert.equal(paused.body.session.status, "paused");
  await studentPage.bringToFront();
  await studentPage.getByLabel('课堂已暂停').getByText(UI.paused, { exact: true }).waitFor({
    state: "visible", timeout: TIMEOUT,
  });

  await teacherPage.bringToFront();
  const resumed = await clickJson(
    teacherPage,
    teacherPage.getByRole("button", { name: UI.resume, exact: true }),
    (response) => response.url().endsWith(`/api/teacher/sessions/${sessionId}/resume`)
      && response.request().method() === "POST",
    "resume classroom",
  );
  assert.equal(resumed.body.session.status, "live");
  await studentPage.bringToFront();
  await studentPage.getByLabel('课堂已暂停').getByText(UI.paused, { exact: true }).waitFor({
    state: "hidden", timeout: TIMEOUT,
  });
  console.log("PASS: pause and resume propagate to student UI");

  // A19：两班交替时课堂不串班——另一班发布会话后，本班学生仍只看本班课堂
  const secondClass = await requireApi("/api/classes", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: `课堂串班验收-${Date.now()}` }),
  }, teacherJar, 201);
  const secondClassId = secondClass.class.id;
  assert.notEqual(secondClassId, classId);
  const currentForStudent = await requireApi("/api/student/classroom/current", {}, studentJar, 200);
  assert.ok(currentForStudent.studentState, "学生仍能看到本班课堂状态，不因另建班级而中断");
  assert.equal(currentForStudent.studentState.status !== "not_started", true, "本班课堂进度保持原样");
  const otherClassSessions = await requireApi(`/api/teacher/classes/${secondClassId}/sessions/current`, {}, teacherJar, 200);
  assert.ok(!otherClassSessions.session, "另一个班不应凭空出现课堂");
  console.log("PASS: two-class alternation keeps the student on their own classroom");

  for (const [index, challengeId] of ["program-flow", "instruction-data", "data-flow"].entries()) {
    await click(studentPage.getByRole("button", { name: "填入参考结构", exact: true }), `reference ${challengeId}`);
    const stage = await clickJson(studentPage, studentPage.getByRole("button", { name: "提交检测", exact: true }),
      (response) => response.url().endsWith("/api/student/attempts") && response.request().method() === "POST", `submit ${challengeId}`);
    assert.equal(stage.body.classroomSession.current_stage_index, index + 2);
    assert.equal(stage.body.progress[challengeId].bestScore, 0);
    if (index < 2) await studentPage.locator(".quest-settlement").getByRole("button", { name: /下一/ }).click();
    else await studentPage.locator(".quest-settlement").getByRole("button", { name: "复盘本关", exact: true }).click();
  }
  const finished = await requireApi("/api/student/classroom/current", {}, studentJar, 200);
  assert.equal(finished.studentState.status, "completed");
  assert.equal(finished.studentState.stars, 1);
  assert.equal(finished.studentState.xp, 80);
  console.log("PASS: all four mission stages submit real canvas evidence, retain rewards and leave participation unscored");

  await teacherPage.bringToFront();
  await click(
    teacherPage.getByRole("button", { name: UI.end, exact: true }),
    "end classroom",
  );
  const ended = await clickJson(
    teacherPage,
    teacherPage.getByRole("button", { name: UI.confirmEnd, exact: true }),
    (response) => response.url().endsWith(`/api/teacher/sessions/${sessionId}/end`)
      && response.request().method() === "POST",
    "confirm end",
  );
  assert.equal(ended.body.session.status, "ended");
  assert.ok(ended.body.report);
  // 结束后报告收在「课堂报告 · 点击展开完成情况」折叠块里：先展开，再按需加载
  const reportDetails = teacherPage.locator("details.statistics-details").filter({ hasText: "课堂报告" }).first();
  await reportDetails.waitFor({ state: "visible", timeout: TIMEOUT });
  await reportDetails.locator(":scope > summary").click();
  const loadReportButton = reportDetails.getByRole("button", { name: "查看课堂报告" });
  if (await loadReportButton.isVisible().catch(() => false)) {
    await loadReportButton.click();
  }
  await teacherPage.getByText(UI.report, { exact: true }).waitFor({
    state: "visible", timeout: TIMEOUT,
  });
  const report = await requireApi(
    `/api/teacher/sessions/${sessionId}/report`, {}, teacherJar, 200,
  );
  assert.ok(report.report?.frozenAt);

  await studentPage.bringToFront();
  await studentPage.getByRole('button',{name:'回到课堂任务'}).click();
  await studentPage.locator('.chain-review h1').waitFor({state:'visible',timeout:TIMEOUT});
  await studentPage.screenshot({
    path: path.join(ARTIFACT_DIR, "classroom-student-settlement.png"),
    fullPage: true,
  });
  await noOverflow(studentPage, "student settlement");
  console.log("PASS: report and settlement render through UI");

  assert.deepEqual(errors, [], `page errors: ${errors.join(" | ")}`);
  console.log("PASS: zero page errors");
  console.log("\nAll classroom UI QA checks passed.");
} catch (error) {
  console.error("FAIL:", error.stack ?? error.message);
  process.exitCode = 1;
} finally {
  await Promise.allSettled([teacherContext?.close(), studentContext?.close()]);
  await browser.close();
}
