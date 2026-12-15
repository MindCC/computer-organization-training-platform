import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";
import { gotoApp, fillLoginForm, submitLoginForm, completeFirstLoginPasswordChange } from "./lib/qaLogin.mjs";
import { clickTopNavItem } from "./nav-helpers.mjs";

const app = process.env.PROTOTYPE_APP_URL ?? "http://127.0.0.1:5173";
const artifacts = process.env.QA_ARTIFACT_DIR ?? "qa-artifacts";
await mkdir(artifacts, { recursive: true });
const teacher = "teacher";
const password = process.env.TEACHER_PASSWORD ?? "ChangeMe123!";
const studentNo = "home-" + Date.now();
const studentPass = "Student123!";

async function apiLogin() {
  const response = await fetch(app + "/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: teacher, password }),
  });
  assert.equal(response.status, 200, "teacher login");
  return (response.headers.get("set-cookie") ?? "").split(";")[0];
}
async function api(path, cookie, body, method = "POST") {
  const response = await fetch(app + path, { method, headers: { "content-type": "application/json", cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
  if (!response.ok) assert.fail(path + ": " + response.status + " " + await response.text());
  return response.json();
}

const cookie = await apiLogin();
const klass = (await api("/api/classes", cookie, { name: "首页优先级验证班" })).class;
assert.ok(klass?.id);
await api(`/api/teacher/classes/${klass.id}/import-students`, cookie, { csv: `${studentNo},首页验证学生,${studentPass}` });
const loginPass = await completeFirstLoginPasswordChange(app, studentNo, studentPass);

let browser;
try { browser = await chromium.launch({ channel: "msedge", headless: true }); } catch { browser = await chromium.launch({ headless: true }); }
const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
const page = await context.newPage();
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
try {
  await gotoApp(page, app);
  await fillLoginForm(page, { username: studentNo, password: loginPass });
  await submitLoginForm(page);
  await expect(page.locator(".quest-student-home")).toBeVisible({ timeout: 30_000 });
  const map = page.getByTestId("course-adventure-map");
  const task = page.getByTestId("home-current-task");
  await expect(map).toBeVisible();
  await expect(task).toBeVisible();
  await expect(task).toHaveAttribute("data-home-task-kind", "explore");
  assert.equal(await task.count(), 1, "single current task marker");
  const exploreMeta = await task.locator("small").innerText().catch(() => "");
  assert.doesNotMatch(exploreMeta, /0 \/ 0|%/, "no invented progress on first exploration");

  await map.locator('[data-region-id="ch2"]').click();
  await expect(map.locator(".adventure-map-inspector")).toContainText("第二章");
  await map.getByRole("button", { name: "放大地图", exact: true }).click();
  await expect(map.getByLabel("地图缩放比例")).toHaveText("125%");
  await map.locator(".adventure-map-challenge-actions button").first().click();
  await expect(map).toHaveCount(0, { timeout: 15_000 });
  await clickTopNavItem(page, "课程首页");
  await expect(map).toBeVisible();
  await expect(map.locator(".adventure-map-inspector")).toContainText("第二章");
  await expect(map.locator('[data-region-id="ch2"]')).toHaveAttribute("aria-pressed", "true");
  await expect(map.getByLabel("地图缩放比例")).toHaveText("125%");
  console.log("PASS: map restores selected chapter and zoom after route return");

  await page.route("**/api/student/progress", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    body.progress = { ...(body.progress ?? {}), "machine-number": { status: "in-progress", attempts: 3, bestScore: 40 } };
    await route.fulfill({ response, json: body });
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(task).toHaveAttribute("data-home-task-kind", "resume");
  await expect(task).toContainText("需续做");
  await expect(task).toContainText("已尝试 3 次");
  await expect(task.getByRole("button", { name: "继续实验", exact: true })).toBeVisible();
  await page.unroute("**/api/student/progress");
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(task).toBeVisible();

  await page.route("**/api/student/projects", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    body.projects = [{ id: "p-home", title: "第二章协作项目", team: { name: "验证小组" }, submissions: [], milestones: [{ id: "m-home", title: "阶段成果一", description: "提交反思", dueAt: "2026-12-20" }] }];
    await route.fulfill({ response, json: body });
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(task).toHaveAttribute("data-home-task-kind", "due");
  await expect(task).toContainText("待交项目");
  await expect(task).toContainText("阶段成果一");
  await expect(task).toContainText("截止 2026-12-20");
  await page.unroute("**/api/student/projects");
  await page.reload({ waitUntil: "domcontentloaded" });

  for (const width of [390, 1366]) {
    await page.setViewportSize({ width, height: width < 500 ? 844 : 768 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `no overflow at ${width}`);
    const box = await task.boundingBox();
    assert.ok(box && box.width > 0 && box.x >= 0 && box.x + box.width <= width + 1, `task readable at ${width}`);
  }
  await page.screenshot({ path: `${artifacts}/student-home-task-card.png`, fullPage: true });
  assert.deepEqual(errors, []);
  console.log("PASS: student home priority task card, map session restore and responsive layout");
} finally {
  await browser.close();
}
