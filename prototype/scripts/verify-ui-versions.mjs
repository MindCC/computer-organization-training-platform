import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import { gotoApp, fillLoginForm, submitLoginForm } from "./lib/qaLogin.mjs";
import { clickTopNavItem } from "./nav-helpers.mjs";

// A07 / U01–U02：可回退界面版本开关、焦点与间距变量、键盘/触控导航、无模糊内容区、投影降级、重连与退出后后退。
const base = process.env.PROTOTYPE_APP_URL;
const teacher = {
  username: process.env.TEACHER_USERNAME ?? "teacher",
  password: process.env.TEACHER_PASSWORD ?? "ChangeMe123!",
};
const browser = await chromium.launch({ headless: true });
const errors = [];
try {
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const page = await context.newPage();
  page.on("pageerror", error => errors.push(error.message));
  const rootVersion = () => page.evaluate(() => document.documentElement.dataset.uiVersion);

  await gotoApp(page, base);
  assert.equal(await rootVersion(), "coa-v1", "默认进入新版布局，可通过开关回退");
  const vars = await page.evaluate(() => {
    const style = getComputedStyle(document.documentElement);
    return {
      bg: style.getPropertyValue("--coa-bg").trim(),
      focusRing: style.getPropertyValue("--coa-focus-ring").trim(),
      touch: style.getPropertyValue("--coa-touch-target").trim(),
      space: style.getPropertyValue("--coa-space-2").trim(),
    };
  });
  assert.equal(vars.bg, "#f3f6fa");
  assert.match(vars.focusRing, /3px/);
  assert.equal(vars.touch, "44px");
  assert.equal(vars.space, "16px");

  // U01：登录门户先选角色，凭据不丢
  await fillLoginForm(page, teacher);
  await page.locator('[data-login-role="teacher"]').click();
  await submitLoginForm(page);
  await expect(page.locator(".profile-button")).toBeVisible({ timeout: 30_000 });

  // U02：键盘打开二级菜单，焦点环可见，Esc 逐层关闭并返焦
  const learn = page.locator(".topbar-nav-toggle").filter({ hasText: "课程学习" }).first();
  await learn.focus();
  await learn.press("Enter");
  await expect(learn).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator("#nav-menu-learn")).toBeVisible();
  const focusRing = await learn.evaluate(el => {
    const style = getComputedStyle(el);
    return { style: style.outlineStyle, width: parseFloat(style.outlineWidth) };
  });
  assert.notEqual(focusRing.style, "none", "键盘焦点必须有可见轮廓");
  assert.ok(focusRing.width >= 3, `焦点环至少 3px，实际 ${focusRing.width}`);
  await page.keyboard.press("Escape");
  await expect(learn).toHaveAttribute("aria-expanded", "false");
  assert.ok(await learn.evaluate(el => document.activeElement === el), "Esc 关闭后焦点回到分组按钮");

  // 顶栏允许轻玻璃，内容区保持实底无模糊
  const blur = await page.evaluate(() => ({
    topbar: getComputedStyle(document.querySelector(".topbar"), "::before").backdropFilter,
    content: getComputedStyle(document.querySelector(".workspace") ?? document.querySelector(".dashboard")).backdropFilter,
  }));
  assert.match(blur.topbar, /blur\(12px\)/, "顶栏使用 12px 轻玻璃");
  assert.equal(blur.content, "none", "内容区不使用毛玻璃");

  // 设置内切换布局版本：立即生效、刷新保留
  await page.locator(".profile-button").click();
  await page.getByRole("button", { name: "个人设置", exact: true }).click();
  const dialog = page.getByRole("dialog");
  const group = dialog.getByRole("group", { name: "界面版本" });
  await expect(group).toBeVisible();
  await group.getByRole("button", { name: "经典布局", exact: true }).click();
  assert.equal(await rootVersion(), "legacy");
  assert.equal(await page.locator(".app-shell").first().getAttribute("data-ui-version"), "legacy");
  await page.reload({ waitUntil: "domcontentloaded" });
  assert.equal(await rootVersion(), "legacy", "经典布局在刷新后保留");

  // 投影模式：顶栏退回实色且关闭模糊
  await page.locator(".profile-button").click();
  await page.getByRole("button", { name: "个人设置", exact: true }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "投影模式", exact: true }).click();
  assert.equal(await page.evaluate(() => document.documentElement.getAttribute("data-projection")), "true");
  await dialog.getByRole("button", { name: "新版布局", exact: true }).click();
  assert.equal(await rootVersion(), "coa-v1");
  const projected = await page.evaluate(() => {
    const style = getComputedStyle(document.querySelector(".topbar"), "::before");
    return { blur: style.backdropFilter, bg: style.backgroundColor };
  });
  assert.equal(projected.blur, "none", "投影模式关闭模糊");
  assert.equal(projected.bg, "rgb(255, 255, 255)");
  await dialog.getByRole("button", { name: "投影模式", exact: true }).click();
  assert.equal(await page.evaluate(() => document.documentElement.getAttribute("data-projection")), null);
  await dialog.getByRole("button", { name: "关闭", exact: true }).click();
  await expect(dialog).toHaveCount(0);

  // 地址栏开关优先于本地偏好
  await gotoApp(page, `${base}/?ui=legacy`);
  assert.equal(await rootVersion(), "legacy");
  await gotoApp(page, `${base}/?ui=coa-v1`);
  assert.equal(await rootVersion(), "coa-v1");

  // 重连：断网就地显示，恢复后消失且不丢已输入内容
  await page.locator(".profile-button").click();
  await page.getByRole("button", { name: "个人设置", exact: true }).click();
  await dialog.getByLabel("姓名", { exact: true }).fill("重连不丢输入");
  await context.setOffline(true);
  await expect(page.locator(".platform-sync-banner")).toContainText("网络连接已断开");
  await context.setOffline(false);
  await expect(page.locator(".platform-sync-banner")).toHaveCount(0);
  assert.equal(await dialog.getByLabel("姓名", { exact: true }).inputValue(), "重连不丢输入");
  await dialog.getByRole("button", { name: "关闭", exact: true }).click();

  // 退出后后退/刷新不得恢复上一账号
  await page.locator(".profile-button").click();
  await page.getByRole("button", { name: "退出登录", exact: true }).click();
  await expect(page.locator(".profile-button")).toHaveCount(0);
  await page.goBack({ waitUntil: "domcontentloaded" }).catch(() => {});
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator(".profile-button")).toHaveCount(0);
  await expect(page.locator(".login-submit")).toHaveCount(0);
  await context.close();

  // 触控：点按展开二级菜单，窄屏无横向溢出
  const mobileContext = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: "reduce" });
  const mobile = await mobileContext.newPage();
  mobile.on("pageerror", error => errors.push(`mobile: ${error.message}`));
  await gotoApp(mobile, base);
  await fillLoginForm(mobile, teacher);
  await mobile.locator('[data-login-role="teacher"]').tap();
  await mobile.locator(".login-submit").tap();
  await expect(mobile.locator(".profile-button")).toBeVisible({ timeout: 30_000 });
  const touchToggle = mobile.locator(".topbar-nav-toggle").filter({ hasText: "课程学习" }).first();
  await expect(touchToggle).toBeVisible();
  await touchToggle.tap();
  await expect(touchToggle).toHaveAttribute("aria-expanded", "true");
  await expect(mobile.locator("#nav-menu-learn")).toBeVisible();
  assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "窄屏不横向溢出");
  const touchHeight = await touchToggle.evaluate(el => el.getBoundingClientRect().height);
  assert.ok(touchHeight >= 43.5, `触控目标至少 44px，实际 ${touchHeight}`);
  await mobileContext.close();

  // 视图切换后可用（前进后退由真实链接导航承载）
  assert.deepEqual(errors, []);
  console.log("PASS A07/U01–U02: 界面版本回退、焦点环与间距变量、键盘/触控导航、内容无模糊、投影实底、重连、退出后后退与窄屏");
} finally {
  await browser.close();
}
