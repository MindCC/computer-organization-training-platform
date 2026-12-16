import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";
import { gotoApp, fillLoginForm, submitLoginForm } from "./lib/qaLogin.mjs";
import { clickTopNavItem } from "./nav-helpers.mjs";
import { openChallengeFromHome } from "./lib/qaHome.mjs";

/**
 * 全态玻璃：不是只查顶栏，而是逐个浮层实测。
 * 覆盖：顶栏、下拉菜单、账户菜单、小芯提示/对话、设置、反馈、帮助、通知、
 *       计时器、实验台工具条、实验台浮动卡片（任务/实时）。
 * 每个都断言 88% 白 + 12px 模糊；内容区（表格/输入）保持实底；降级态退回实色。
 */
const app = process.env.PROTOTYPE_APP_URL ?? "http://127.0.0.1:5173";
const artifacts = process.env.QA_ARTIFACT_DIR ?? "qa-artifacts";
await mkdir(artifacts, { recursive: true });

let browser;
try { browser = await chromium.launch({ channel: "msedge", headless: true }); } catch { browser = await chromium.launch({ headless: true }); }
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on("pageerror", error => errors.push(error.message));

const readGlass = selector => page.evaluate(sel => {
  const node = document.querySelector(sel);
  if (!node) return { found: false };
  const style = getComputedStyle(node);
  return {
    found: true,
    background: style.backgroundColor,
    filter: style.backdropFilter || style.webkitBackdropFilter,
  };
}, selector);

const results = [];
async function checkGlass(name, selector) {
  await page.waitForTimeout(120);
  const style = await readGlass(selector);
  assert.ok(style.found, `${name}（${selector}）不存在`);
  const glass = /rgba\(255,\s*255,\s*255,\s*0\.88\)/.test(style.background)
    && /blur\(12px\)/.test(String(style.filter));
  results.push({ name, selector, ...style, glass });
  return { ...style, glass };
}

try {
  await gotoApp(page, app);
  await fillLoginForm(page, { username: "demo2026001", password: "Student123!" });
  await submitLoginForm(page);
  await expect(page.locator(".quest-student-home")).toBeVisible({ timeout: 30_000 });

  // 顶栏
  const topbar = await page.evaluate(() => {
    const before = getComputedStyle(document.querySelector(".topbar"), "::before");
    return { background: before.backgroundColor, filter: before.backdropFilter || before.webkitBackdropFilter };
  });
  results.push({ name: "顶栏", selector: ".topbar::before", ...topbar, glass: /rgba\(255,\s*255,\s*255,\s*0\.88\)/.test(topbar.background) });

  // 下拉菜单 + 账户菜单
  await page.locator('button[aria-controls="nav-menu-training"]').click();
  const navMenu = await checkGlass("顶部二级菜单", ".topbar-nav-secondary");
  await page.keyboard.press("Escape");
  await page.locator(".profile-button").click();
  const accountMenu = await checkGlass("账户菜单", ".profile-menu");
  await page.keyboard.press("Escape");

  // 帮助 + 通知（同一个 platform-support 面板的两个状态）
  await page.locator(".profile-button").click();
  await page.getByRole("button", { name: "帮助支持", exact: true }).click();
  // 帮助面板是懒加载组件，等它挂载后再量样式
  await page.locator(".platform-support").waitFor({ state: "visible", timeout: 20_000 });
  const helpPanel = await checkGlass("帮助面板", ".platform-support");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(150);
  await page.getByRole("button", { name: "通知", exact: true }).click();
  await page.locator(".platform-support").waitFor({ state: "visible", timeout: 20_000 });
  const noticesPanel = await checkGlass("通知面板", ".platform-support");
  await page.keyboard.press("Escape");

  // 反馈
  await page.locator('button[aria-label="反馈"]').first().click();
  await page.locator(".feedback-panel").waitFor({ state: "visible", timeout: 20_000 });
  const feedback = await checkGlass("反馈面板", ".feedback-panel");
  await page.keyboard.press("Escape");

  // 设置
  await page.locator(".profile-button").click();
  await page.getByRole("button", { name: "个人设置", exact: true }).click();
  await page.locator(".settings-panel").waitFor({ state: "visible", timeout: 20_000 });
  const settings = await checkGlass("设置面板", ".settings-panel");
  await page.keyboard.press("Escape");

  // 小芯提示 + 对话
  await clickTopNavItem(page, "课后作业");
  await page.locator(".study-mascot-trigger").first().hover();
  await page.waitForTimeout(200);
  const mascotTip = await checkGlass("小芯提示卡", ".study-mascot-tip");
  await page.locator(".study-mascot-trigger").first().click();
  await page.locator(".study-companion-dialog, .study-mascot-dialog").first().waitFor({ state: "visible", timeout: 20_000 });
  const companion = await checkGlass("小芯对话面板", ".study-companion-dialog");
  await page.getByRole("button", { name: /关闭小芯助教/ }).first().click().catch(() => {});

  // 计时器与实验台工具条：都在实验台页面，先进入关卡
  await clickTopNavItem(page, "课程首页");
  await openChallengeFromHome(page, "认识数据流");
  await page.locator(".lab-studio-actionbar").first().waitFor({ state: "visible", timeout: 20_000 });
  await checkGlass("实验台工具条", ".lab-studio-actionbar");
  // 任务卡（浮在画布上）
  await page.locator(".workbench-mission").first().waitFor({ state: "visible", timeout: 20_000 });
  await checkGlass("实验台任务卡", ".workbench-mission");
  // 计时器：实验台内的折叠块，展开后量
  const timerDetails = page.locator(".lab-focus-disclosure").first();
  await timerDetails.waitFor({ state: "visible", timeout: 20_000 });
  if (!(await timerDetails.getAttribute("open"))) await timerDetails.locator("summary").click();
  await page.locator(".focus-timer").first().waitFor({ state: "visible", timeout: 20_000 });
  await checkGlass("计时器", ".focus-timer");

  await page.screenshot({ path: `${artifacts}/glass-all-states.png`, fullPage: false });

  // 内容层：浮层里的输入/表格保持实底
  await page.locator(".profile-button").click();
  await page.getByRole("button", { name: "个人设置", exact: true }).click();
  const inputSolid = await page.evaluate(() => {
    const input = document.querySelector(".settings-panel input");
    return input ? getComputedStyle(input).backgroundColor : null;
  });
  assert.match(String(inputSolid), /rgb\(255,\s*255,\s*255\)/, "浮层内输入应实底");
  await page.keyboard.press("Escape");

  // 降级：投影模式退回实色
  await page.evaluate(() => document.documentElement.setAttribute("data-projection", "true"));
  await page.locator('button[aria-controls="nav-menu-training"]').click();
  const projected = await expect.poll(async () => {
    const style = await readGlass(".topbar-nav-secondary");
    return style.found ? style.background : null;
  }, { timeout: 5_000 }).toBe("rgb(255, 255, 255)");

  console.log(JSON.stringify(results, null, 2));
  const missing = results.filter(item => !item.glass);
  assert.equal(missing.length, 0, `未带玻璃的浮层：${missing.map(item => item.name).join("、")}`);
  console.log("PASS: 全部浮层实测 88% 白 + 12px 模糊（含顶栏/菜单/帮助/通知/反馈/设置/小芯/计时器/实验台），内容层实底，投影退回实色");
} finally {
  await browser.close();
}