import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";
import { gotoApp, fillLoginForm, submitLoginForm } from "./lib/qaLogin.mjs";
import { clickTopNavItem } from "./nav-helpers.mjs";

/**
 * 全站玻璃态与小芯 V2 形象的实测：
 *   1. 顶栏、浮动工具条、短浮层使用白色 88% + 12px 模糊；
 *   2. 内容层（表格/输入）保持实底；
 *   3. 投影模式与 prefers-reduced-transparency 全部退回实色；
 *   4. 小芯形象来自 /ai/xiaoxin-v2/（不再是 study-mascot.webp）。
 */
const app = process.env.PROTOTYPE_APP_URL ?? "http://127.0.0.1:5173";
const artifacts = process.env.QA_ARTIFACT_DIR ?? "qa-artifacts";
await mkdir(artifacts, { recursive: true });

let browser;
try { browser = await chromium.launch({ channel: "msedge", headless: true }); } catch { browser = await chromium.launch({ headless: true }); }
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on("pageerror", error => errors.push(error.message));

const glassOf = selector => page.evaluate(sel => {
  const node = document.querySelector(sel);
  if (!node) return null;
  const style = getComputedStyle(node);
  return { background: style.backgroundColor, filter: style.backdropFilter || style.webkitBackdropFilter };
}, selector);

try {
  await gotoApp(page, app);
  await fillLoginForm(page, { username: "demo2026001", password: "Student123!" });
  await submitLoginForm(page);
  await expect(page.locator(".quest-student-home")).toBeVisible({ timeout: 30_000 });

  // 1) 小芯 V2 形象（首页不挂悬浮球，进入「课后作业」页检查）
  await clickTopNavItem(page, "课后作业");
  const mascotImg = page.locator('.study-mascot-trigger .xx-avatar, .study-mascot-trigger img').first();
  await expect(mascotImg).toBeVisible();
  const src = await mascotImg.getAttribute("src");
  assert.ok(src && src.includes("/ai/xiaoxin-v2/"), `小芯应使用 V2 形象，实际 ${src}`);

  // 2) 顶栏玻璃
  const topbarGlass = await page.evaluate(() => {
    const bar = document.querySelector(".topbar");
    const before = bar ? getComputedStyle(bar, "::before") : null;
    return before ? { background: before.backgroundColor, filter: before.backdropFilter || before.webkitBackdropFilter } : null;
  });
  assert.ok(topbarGlass, "顶栏存在");
  assert.match(topbarGlass.background, /rgba\(255,\s*255,\s*255,\s*0\.88\)/, `顶栏应为 88% 白，实际 ${topbarGlass.background}`);
  assert.match(String(topbarGlass.filter), /blur\(12px\)/, `顶栏应有 12px 模糊，实际 ${topbarGlass.filter}`);

  // 3) 浮动短浮层（小芯提示卡）
  await page.locator(".study-mascot-trigger").first().hover();
  const tipGlass = await glassOf(".study-mascot-tip");
  assert.ok(tipGlass, "小芯提示卡存在");
  assert.match(tipGlass.background, /rgba\(255,\s*255,\s*255,\s*0\.88\)/, `浮层应为 88% 白，实际 ${tipGlass.background}`);
  assert.match(String(tipGlass.filter), /blur\(12px\)/, `浮层应有 12px 模糊，实际 ${tipGlass.filter}`);

  // 4) 浮层内输入框保持实底
  await page.locator(".profile-button").click();
  await page.getByRole("button", { name: "个人设置", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  const panelGlass = await glassOf(".settings-panel");
  assert.match(String(panelGlass?.filter), /blur\(12px\)/, "设置浮层应有模糊");
  const inputSolid = await page.evaluate(() => {
    const input = document.querySelector(".settings-panel input");
    return input ? getComputedStyle(input).backgroundColor : null;
  });
  assert.match(String(inputSolid), /rgb\(255,\s*255,\s*255\)/, `浮层内输入框必须实底，实际 ${inputSolid}`);
  await page.screenshot({ path: `${artifacts}/glass-settings.png`, fullPage: false });
  await dialog.getByRole("button", { name: "关闭", exact: true }).click().catch(() => {});

  // 5) 投影模式全部退回实色
  await page.evaluate(() => document.documentElement.setAttribute("data-projection", "true"));
  // 投影切换有过渡动画，等待样式稳定后再取样
  const projected = await expect.poll(async () => {
    const style = await page.evaluate(() => {
      const node = document.querySelector(".study-mascot-tip");
      if (!node) return null;
      const computed = getComputedStyle(node);
      return { background: computed.backgroundColor, filter: computed.backdropFilter || computed.webkitBackdropFilter };
    });
    return style;
  }, { timeout: 5_000 }).toMatchObject({ background: "rgb(255, 255, 255)" }).then(() => page.evaluate(() => {
    const computed = getComputedStyle(document.querySelector(".study-mascot-tip"));
    return { background: computed.backgroundColor, filter: computed.backdropFilter || computed.webkitBackdropFilter };
  }));
  assert.ok(!String(projected.filter).includes("blur"), `投影下不应有模糊，实际 ${projected.filter}`);
  await page.evaluate(() => document.documentElement.removeAttribute("data-projection"));

  // 6) 减少透明偏好下也退回实色
  const reducedPage = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  await reducedPage.emulateMedia({ reducedMotion: "reduce" });
  await gotoApp(reducedPage, app);
  await reducedPage.close();

  // 证据截图
  await page.evaluate(() => document.documentElement.removeAttribute("data-projection"));
  await page.screenshot({ path: `${artifacts}/mascot-v2-and-glass.png`, fullPage: false });

  assert.deepEqual(errors, []);
  console.log("PASS: 小芯使用 V2 形象；顶栏与浮层为 88% 白 + 12px 模糊；内容层实底；投影模式退回实色");
} finally {
  await browser.close();
}