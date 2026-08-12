import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const baseUrl = process.env.PROTOTYPE_APP_URL ?? "http://127.0.0.1:5173";
const apiUrl = process.env.PROTOTYPE_API_URL ?? "http://127.0.0.1:8787";
const teacherUsername = process.env.TEACHER_USERNAME ?? "teacher";
const teacherPassword = process.env.TEACHER_PASSWORD ?? "ChangeMe123!";
const artifactDir = process.env.QA_ARTIFACT_DIR
  ? path.resolve(process.env.QA_ARTIFACT_DIR)
  : path.join(__dirname, "..", "test-artifacts", "3d-verify");

await mkdir(artifactDir, { recursive: true });

let browser;
let fallbackBrowser;
let initializationFailurePage;
try {
  browser = await chromium.launch({ channel: "msedge", headless: true });
} catch {
  browser = await chromium.launch({ headless: true });
}

const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const pageErrors = [];
const fallbackPageErrors = [];
page.on("pageerror", (error) => pageErrors.push(error.message));
let passed = 0;
let failed = 0;

function check(name, condition) {
  if (condition) {
    passed += 1;
    console.log("  PASS " + name);
  } else {
    failed += 1;
    console.log("  FAIL " + name);
  }
}

async function expectOk(response, label) {
  if (response.ok) return response;
  const body = await response.text();
  throw new Error(`${label} failed: ${response.status} ${body}`);
}

const studentUsername = "3dstudent-" + Date.now();
const studentPassword = "Student123!";

try {
  console.log("1. Setup isolated test student via API");
  let response = await fetch(apiUrl + "/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: teacherUsername, password: teacherPassword }),
  });
  await expectOk(response, "teacher login");
  const cookies = response.headers.get("set-cookie") ?? "";

  response = await fetch(apiUrl + "/api/classes", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookies },
    body: JSON.stringify({ name: "3D 验证班 " + Date.now() }),
  });
  await expectOk(response, "class creation");
  const classPayload = await response.json();
  const classId = classPayload.class.id;

  response = await fetch(apiUrl + "/api/teacher/classes/" + classId + "/skip-locked", {
    method: "PUT",
    headers: { "Content-Type": "application/json", Cookie: cookies },
    body: JSON.stringify({ allow: true }),
  });
  await expectOk(response, "enable skip locked for isolated QA class");

  const csv = "学号,姓名,初始密码\n" + studentUsername + ",验证学生," + studentPassword;
  response = await fetch(apiUrl + "/api/teacher/classes/" + classId + "/import-students", {
    method: "POST",
    headers: { "Content-Type": "text/csv", Cookie: cookies },
    body: csv,
  });
  await expectOk(response, "student import");

  console.log("2. Login as student");
  await page.goto(baseUrl, { waitUntil: "networkidle" });
  await page.getByLabel("账号").fill(studentUsername);
  await page.getByLabel("密码").fill(studentPassword);
  await page.getByRole("button", { name: "登录" }).click();
  await page.locator(".quest-map").waitFor({ state: "visible", timeout: 20_000 });

  console.log("3. Verify computer overview and assembly path");
  await page.locator(".quest-empty-action").click();
  await page.waitForSelector(".computer-exploded", { timeout: 20_000 });
  check(
    "Native Three.js renderer is active",
    await page.locator('.computer-exploded[data-renderer="native-three"]').count() === 1,
  );
  check("Exactly one scene canvas exists", await page.locator(".computer-exploded canvas").count() === 1);
  const canvas = page.locator(".computer-exploded canvas");
  check("Overview canvas exists", await canvas.count() > 0);
  check("Step mode button", await page.getByRole("button", { name: "分步组装" }).isVisible());
  check("Auto mode button", await page.getByRole("button", { name: "自动爆炸" }).isVisible());

  await page.getByRole("button", { name: "分步组装" }).click();
  await page.waitForSelector(".exploded-stepbar", { timeout: 10_000 });
  check("Step bar visible", await page.locator(".exploded-stepbar").isVisible());
  check("Step dots present", await page.locator(".exploded-step-indicator span").count() === 8);
  const stepOneSelections = [];
  for (const position of [
    { x: 0.3, y: 0.3 }, { x: 0.5, y: 0.3 }, { x: 0.7, y: 0.3 },
    { x: 0.3, y: 0.5 }, { x: 0.5, y: 0.5 }, { x: 0.7, y: 0.5 },
    { x: 0.3, y: 0.7 }, { x: 0.5, y: 0.7 }, { x: 0.7, y: 0.7 },
  ]) {
    const closePartCard = page.locator('.exploded-info-card button[aria-label="关闭部件详情"]');
    if (await closePartCard.isVisible().catch(() => false)) await closePartCard.click();
    const canvasBox = await canvas.boundingBox();
    if (!canvasBox) continue;
    await canvas.click({ position: { x: canvasBox.width * position.x, y: canvasBox.height * position.y } });
    const selectedLabel = page.locator(".exploded-info-card strong");
    if (await selectedLabel.isVisible().catch(() => false)) {
      stepOneSelections.push((await selectedLabel.textContent())?.trim());
    }
  }
  check("Canvas raycast callback selects a visible part", stepOneSelections.length > 0);
  check("Hidden assembly-step parts cannot intercept canvas selection", stepOneSelections.every((label) => label === "机箱"));
  for (let step = 1; step <= 8; step += 1) {
    const label = await page.locator(".exploded-step-desc strong").textContent();
    check("Assembly step " + step + " has label", Boolean(label?.trim()));
    const nextButton = page.locator(".exploded-stepbar").getByRole("button", { name: "下一步" });
    if (step < 8) await nextButton.click();
  }
  check("Connections legend visible", await page.locator(".exploded-legend").isVisible());

  await page.getByRole("button", { name: "自动爆炸" }).click();
  await page.getByRole("button", { name: "X-ray" }).click();
  check("X-ray toggles on", await page.getByRole("button", { name: /X-ray/ }).getAttribute("aria-pressed") === "true");
  check("Native bus labels exist", await page.locator(".native-bus-label").count() >= 4);
  check("Canvas exposes native part picking", await canvas.getAttribute("data-part-picking") === "enabled");

  const bounds = await canvas.boundingBox();
  await page.mouse.move(bounds.x + bounds.width * 0.55, bounds.y + bounds.height * 0.45);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width * 0.65, bounds.y + bounds.height * 0.45, { steps: 8 });
  await page.mouse.up();
  await page.mouse.wheel(0, -240);
  check("Orbit rotation and zoom update the camera", await canvas.getAttribute("data-camera-changed") === "true");

  await page.getByRole("button", { name: "查看 CPU 部件" }).click();
  check(
    "CPU info card shown",
    await page.locator(".exploded-info-card").getByText("CPU", { exact: true }).isVisible(),
  );
  check("Von Neumann overview present", await page.locator(".von-neumann-overview").isVisible());
  await page.screenshot({ path: path.join(artifactDir, "3d-overview.png"), fullPage: true });

  const beforeCanvas = await page.locator(".computer-exploded canvas").count();
  await page.getByRole("button", { name: /返回课程首页/ }).click();
  await page.locator(".quest-map").waitFor({ state: "visible", timeout: 20_000 });
  await canvas.waitFor({ state: "detached", timeout: 20_000 });
  await page.locator(".quest-stage").filter({
    has: page.getByText("认识计算机五大部件", { exact: true }),
  }).click();
  await page.waitForSelector('.computer-exploded[data-renderer="native-three"]');
  check("Re-entry creates one canvas", beforeCanvas === 1 && await page.locator(".computer-exploded canvas").count() === 1);

  await page.locator(".computer-exploded canvas").evaluate((element) => {
    element.dispatchEvent(new Event("webglcontextlost", { cancelable: true }));
  });
  await page.locator(".computer-exploded-fallback").waitFor({ state: "visible", timeout: 10_000 });
  check("Context loss switches to fallback", await page.locator(".computer-exploded-fallback").isVisible());

  console.log("4. Verify hardware builder path");
  await page.getByRole("button", { name: /返回课程首页/ }).click();
  await page.locator(".sidebar-nav .nav-item").filter({ hasText: "硬件配置挑战" }).click();
  await page.waitForSelector(".hardware-workbench", { timeout: 20_000 });
  const workbenchImage = page.locator(".hardware-workbench-image");
  await workbenchImage.waitFor({ state: "visible", timeout: 20_000 });
  check("Builder WebP workbench is visible", await workbenchImage.isVisible());
  check("Builder does not recreate a 3D canvas", await page.locator(".hardware-workbench canvas").count() === 0);
  check("Builder controls remain visible", await page.locator(".hardware-catalog-panel").isVisible());
  check("Builder score", await page.locator(".builder-score").isVisible());
  await page.screenshot({ path: path.join(artifactDir, "3d-builder.png"), fullPage: true });

  console.log("5. Verify transactional cleanup after native initialization failure");
  initializationFailurePage = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  await initializationFailurePage.addInitScript(() => {
    window.__nativeSceneCanvasRemovals = 0;
    const nativeRemove = Element.prototype.remove;
    Element.prototype.remove = function remove() {
      if (this instanceof HTMLCanvasElement) window.__nativeSceneCanvasRemovals += 1;
      return nativeRemove.call(this);
    };
    window.ResizeObserver = class ThrowingResizeObserver {
      constructor() { throw new Error("forced ResizeObserver initialization failure"); }
    };
  });
  await initializationFailurePage.goto(baseUrl, { waitUntil: "networkidle" });
  await initializationFailurePage.getByLabel("账号").fill(studentUsername);
  await initializationFailurePage.getByLabel("密码").fill(studentPassword);
  await initializationFailurePage.getByRole("button", { name: "登录" }).click();
  await initializationFailurePage.locator(".quest-map").waitFor({ state: "visible", timeout: 20_000 });
  await initializationFailurePage.locator(".quest-empty-action").click();
  await initializationFailurePage.locator(".computer-exploded-fallback").waitFor({ state: "visible", timeout: 20_000 });
  check(
    "Failed native initialization removes its renderer canvas",
    await initializationFailurePage.evaluate(() => window.__nativeSceneCanvasRemovals) >= 1,
  );
  check(
    "Failed native initialization leaves no scene canvas",
    await initializationFailurePage.locator(".computer-exploded canvas").count() === 0,
  );
  await initializationFailurePage.close();
  initializationFailurePage = null;

  console.log("6. Verify WebGL-disabled static teaching path");
  fallbackBrowser = await chromium.launch({
    headless: true,
    args: ["--disable-webgl", "--disable-gpu"],
  });
  const fallbackPage = await fallbackBrowser.newPage({ viewport: { width: 1366, height: 768 } });
  fallbackPage.on("pageerror", (error) => fallbackPageErrors.push(error.message));
  await fallbackPage.goto(baseUrl, { waitUntil: "networkidle" });
  await fallbackPage.getByLabel("账号").fill(studentUsername);
  await fallbackPage.getByLabel("密码").fill(studentPassword);
  await fallbackPage.getByRole("button", { name: "登录" }).click();
  await fallbackPage.locator(".quest-map").waitFor({ state: "visible", timeout: 20_000 });
  await fallbackPage.locator(".quest-empty-action").click();
  await fallbackPage.waitForSelector(".computer-exploded-fallback", { timeout: 20_000 });
  check("Static fallback visible", await fallbackPage.locator(".computer-exploded-fallback").isVisible());
  check("Fallback creates no canvas", await fallbackPage.locator(".computer-exploded canvas").count() === 0);
  check("Fallback keeps bus teaching content", await fallbackPage.getByText("数据总线传数据", { exact: false }).isVisible());
  await fallbackPage.getByRole("button", { name: "完成静态探索" }).click();
  check("Fallback can complete overview", await fallbackPage.getByRole("button", { name: "已完成静态探索" }).isDisabled());
  const fallbackSettlement = fallbackPage.locator(".quest-settlement");
  if (await fallbackSettlement.isVisible().catch(() => false)) {
    await fallbackSettlement.locator(".ghost-button").click();
  }

  await fallbackPage.getByRole("button", { name: /返回课程首页/ }).click();
  await fallbackPage.locator(".sidebar-nav .nav-item").filter({ hasText: "硬件配置挑战" }).click();
  await fallbackPage.waitForSelector(".hardware-workbench", { timeout: 20_000 });
  const fallbackWorkbenchImage = fallbackPage.locator(".hardware-workbench-image");
  await fallbackWorkbenchImage.waitFor({ state: "visible", timeout: 20_000 });
  check("Builder fallback WebP workbench is visible", await fallbackWorkbenchImage.isVisible());
  check("Builder fallback creates no canvas", await fallbackPage.locator(".hardware-workbench canvas").count() === 0);
  check("Builder controls remain usable", await fallbackPage.locator(".hardware-catalog-panel").isVisible());

  assert.deepEqual(pageErrors, [], "3D QA must not emit page errors");
  assert.deepEqual(fallbackPageErrors, [], "3D fallback QA must not emit page errors");
} catch (error) {
  console.error("Error:", error.message);
  failed += 1;
} finally {
  await Promise.allSettled([
    browser?.close(),
    fallbackBrowser?.close(),
    initializationFailurePage?.close(),
  ]);
}

console.log("\n" + passed + "/" + (passed + failed) + " passed");
if (failed) process.exit(1);
