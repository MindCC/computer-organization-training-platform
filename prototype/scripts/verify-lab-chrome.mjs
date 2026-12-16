import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";
import { gotoApp, fillLoginForm, submitLoginForm } from "./lib/qaLogin.mjs";
import { clickTopNavItem } from "./nav-helpers.mjs";
import { openChallengeFromHome } from "./lib/qaHome.mjs";

const app = process.env.PROTOTYPE_APP_URL ?? "http://127.0.0.1:5173";
const artifacts = process.env.QA_ARTIFACT_DIR ?? "qa-artifacts";
/**
 * A09 / U13 验收口径：1366×768 下画布顶边不得超过 200px。
 * 旧脚本只断言“首屏可见 ≥260px”，把 305 / 347.5px 的超出当成了通过，这是交接文档点名的缺口。
 */
const MAX_CANVAS_TOP = 200;
await mkdir(artifacts, { recursive: true });
let browser;
try { browser = await chromium.launch({ channel: "msedge", headless: true }); } catch { browser = await chromium.launch({ headless: true }); }
const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
page.on("console", message => {
  if (message.type() === "error") console.error(message.text());
});

async function viewportStyle() {
  return page.locator(".react-flow__viewport").first().getAttribute("style");
}
async function markCanvas(selector) {
  await page.locator(selector).evaluate((element) => { element.dataset.labInstanceProbe = "kept"; });
  return () => page.locator(selector).evaluate((element) => element.dataset.labInstanceProbe === "kept");
}

try {
  await gotoApp(page, app);
  await fillLoginForm(page, { username: "demo2026001", password: "Student123!" });
  await submitLoginForm(page);
  await expect(page.locator(".quest-student-home")).toBeVisible({ timeout: 30_000 });

  await clickTopNavItem(page, "讲义实验");
  await page.getByRole("button", { name: "进入运算器组成", exact: true }).click();
  const workbench = page.locator(".course-lab");
  await expect(workbench).toBeVisible({ timeout: 20_000 });
  const hero = workbench.locator(".lab-compact-bar.cl-hero");
  await expect(hero).toBeVisible();
  await expect(workbench.locator(".cl-hero h2")).toContainText("运算器组成");
  const heroBox = await hero.boundingBox();
  assert.ok(heroBox.height <= 92, `讲义实验紧凑标题栏高度应不超过 92px，实际 ${heroBox.height}`);
  await expect(workbench.locator(".ff-canvas [data-device-id]").first()).toBeVisible({ timeout: 20_000 });
  const canvasBox = await page.locator(".ff-canvas").boundingBox();
  console.log("讲义画布顶边", canvasBox.y);
  assert.ok(canvasBox.y <= MAX_CANVAS_TOP, `讲义画布顶边应 ≤ ${MAX_CANVAS_TOP}px（1366×768），实际 ${canvasBox.y}px`);
  assert.ok(canvasBox.y < 768 && Math.min(canvasBox.y + canvasBox.height, 768) - Math.max(canvasBox.y, 0) >= 260, "1366×768 首屏可见可操作画布");
  const canvasKept = await markCanvas(".ff-canvas");
  await expect.poll(viewportStyle).not.toBeNull();
  const beforeToggle = await viewportStyle();

  await workbench.getByRole("button", { name: "收起报告", exact: true }).click();
  await expect(page.locator("#cl-report-pane")).toBeHidden();
  await expect.poll(() => canvasKept()).toBe(true);
  await expect.poll(viewportStyle).toBe(beforeToggle);
  await workbench.getByRole("button", { name: "展开报告", exact: true }).click();
  await expect(page.locator("#cl-report-pane")).toBeVisible();
  await expect.poll(() => canvasKept()).toBe(true);
  await expect.poll(viewportStyle).toBe(beforeToggle);

  const nextStep = page.locator("#cl-report-pane .cl-guide-nav").getByRole("button", { name: "下一步", exact: true }).first();
  if (await nextStep.isEnabled().catch(() => false)) {
    const beforeGuide = await page.locator("#cl-report-pane .cl-canvas-guide h3").first().innerText();
    await nextStep.click();
    await expect.poll(async () => page.locator("#cl-report-pane .cl-canvas-guide h3").first().innerText()).not.toBe(beforeGuide);
    await expect.poll(() => canvasKept()).toBe(true);
    await expect.poll(viewportStyle).toBe(beforeToggle);
  }

  const inspectorToggle = workbench.getByRole("button", { name: "观测面板", exact: true });
  await inspectorToggle.click();
  const inspector = page.locator("#ff-inspector.lab-drawer");
  await expect(inspector).toBeVisible();
  await expect(inspectorToggle).toHaveAttribute("aria-expanded", "true");
  await expect.poll(() => canvasKept()).toBe(true);
  await expect.poll(viewportStyle).toBe(beforeToggle);
  await inspector.getByRole("button", { name: "收起观测面板", exact: true }).click();
  await expect(inspector).toBeHidden();
  await expect.poll(() => canvasKept()).toBe(true);
  await expect.poll(viewportStyle).toBe(beforeToggle);
  console.log("PASS: 讲义实验紧凑标题栏与报告/观测抽屉，画布实例与视口保持不变");

  await clickTopNavItem(page, "课程首页");
  await openChallengeFromHome(page, "认识数据流");
  const compact = page.locator(".lab-compact-bar.lab-experiment-context");
  await expect(compact).toBeVisible({ timeout: 20_000 });
  await expect(compact).toContainText("认识数据流");
  const compactBox = await compact.boundingBox();
  assert.ok(compactBox.height <= 72, `闯关实验紧凑标题栏高度应不超过 72px，实际 ${compactBox.height}`);
  const circuit = page.getByTestId("react-flow-circuit-canvas");
  await expect(circuit.locator(".react-flow__node").first()).toBeVisible({ timeout: 20_000 });
  const circuitKept = await markCanvas(".lab-studio-canvas-shell .react-flow__viewport");
  const circuitViewport = await viewportStyle();
  const circuitShell = page.locator(".lab-studio-canvas-shell .circuit-flow-canvas");
  const wideBox = await circuitShell.boundingBox();
  const routeDrawer = page.locator("#lab-course-route");
  await expect(routeDrawer).toBeHidden();
  await page.getByRole("button", { name: "展开课程路线", exact: true }).click();
  await expect(routeDrawer).toBeVisible();
  await expect(routeDrawer).toHaveAttribute("data-lab-drawer", "true");
  const narrowBox = await circuitShell.boundingBox();
  assert.ok(narrowBox.width < wideBox.width - 120, `展开路线后画布应让出列宽（展开前 ${wideBox.width} → 展开后 ${narrowBox.width}）`);
  await expect.poll(() => circuitKept()).toBe(true);
  await page.getByRole("button", { name: "收起课程路线", exact: true }).click();
  await expect(routeDrawer).toBeHidden();
  await expect.poll(() => circuitKept()).toBe(true);
  await expect.poll(async () => (await circuitShell.boundingBox()).width).toBeGreaterThan(wideBox.width - 8);
  await expect.poll(viewportStyle).toBe(circuitViewport);
  await page.waitForTimeout(200);
  assert.equal(await viewportStyle(), circuitViewport, "抽屉开合后画布视口应保持学生当前平移/缩放");
  const circuitBox = await page.locator(".circuit-flow-canvas").first().boundingBox();
  console.log("闯关画布顶边", circuitBox.y);
  assert.ok(circuitBox.y <= MAX_CANVAS_TOP, `闯关画布顶边应 ≤ ${MAX_CANVAS_TOP}px（1366×768），实际 ${circuitBox.y}px`);
  assert.ok(circuitBox.y < 768 && Math.min(circuitBox.y + circuitBox.height, 768) - Math.max(circuitBox.y, 0) >= 260, "闯关实验 1366×768 首屏可见画布");
  await page.screenshot({ path: `${artifacts}/lab-compact-chrome.png`, fullPage: false });
  assert.deepEqual(errors, []);
  console.log("PASS: 闯关实验共享紧凑标题栏与挑战路径抽屉，画布实例与视口保持不变");
} finally {
  await browser.close();
}
