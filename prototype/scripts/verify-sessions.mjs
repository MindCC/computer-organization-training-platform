import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import { fillLoginForm, submitLoginForm, gotoApp, completeFirstLoginPasswordChange } from "./lib/qaLogin.mjs";

// P2-E: 活跃会话 + 密码强度提示
const appUrl = process.env.PROTOTYPE_URL ?? process.env.PROTOTYPE_APP_URL ?? "http://127.0.0.1:8787";
const apiUrl = process.env.PROTOTYPE_API_URL ?? "http://127.0.0.1:8787";

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
const page = await context.newPage();
const pageErrors = [];
page.on("pageerror", (e) => pageErrors.push(e.message));

// 1. 教师登录（两个会话，模拟多设备）
await gotoApp(page, appUrl);
await fillLoginForm(page, { username: "teacher", password: "ChangeMe123!" });
await page.locator('[data-login-role="teacher"]').click();
await submitLoginForm(page);
await page.locator(".profile-button").waitFor({ state: "visible", timeout: 20_000 });

// API 创建第二个教师会话（模拟另一设备）
await fetch(apiUrl + "/api/auth/login", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ username: "teacher", password: "ChangeMe123!" }),
});

// 2. 打开设置页，查看活跃会话（个人设置 → 课堂管理标签）
await page.locator(".profile-button").click();
await page.getByRole("button", { name: "个人设置", exact: true }).click();
// 设置弹层是懒加载的：先等弹层出现
const overlay = page.locator(".settings-overlay");
await overlay.waitFor({ state: "visible", timeout: 30_000 });
await overlay.getByRole("tab", { name: "课堂管理", exact: true }).click();

await overlay.getByText("活跃会话", { exact: true }).first().waitFor({ state: "visible", timeout: 30_000 });
console.log("活跃会话 section visible");
// 会话列表是异步取的：等首行真正渲染出来再计数
await page.locator(".teacher-session-row").first().waitFor({ state: "visible", timeout: 30_000 });
const sessionRows = await page.locator(".teacher-session-row").count();
console.log("session rows:", sessionRows);
assert.ok(sessionRows >= 1, "at least one active session shown");

// 3. 学生端：改密码 + 强度提示
// 先造一个学生
const teacherLogin = await fetch(apiUrl + "/api/auth/login", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ username: "teacher", password: "ChangeMe123!" }),
});
const teacherCookie = (teacherLogin.headers.get("set-cookie") ?? "").split(";")[0];
const className = "P2E验证班-" + Date.now();
const createClass = await fetch(apiUrl + "/api/classes", {
  method: "POST",
  headers: { "Content-Type": "application/json", cookie: teacherCookie },
  body: JSON.stringify({ name: className }),
});
const classId = (await createClass.json()).class?.id;
const username = "p2e-" + Date.now();
await fetch(apiUrl + `/api/teacher/classes/${classId}/import-students`, {
  method: "POST",
  headers: { "Content-Type": "application/json", cookie: teacherCookie },
  body: JSON.stringify({ csv: `${username},P2E学生,Student123!` }),
});

const studentLoginPass = await completeFirstLoginPasswordChange(apiUrl, username, "Student123!");
// 退出教师，登录学生
await page.getByRole("button", { name: "关闭" }).click();
await page.waitForTimeout(400);
if (!(await page.getByRole("button", { name: "退出登录" }).isVisible().catch(() => false))) {
  await page.locator(".profile-button").click();
}
await page.getByRole("button", { name: "退出登录" }).click();
// 退出教师，登录学生。退出后重新加载一次应用，确保弹层/菜单都已收起来，
// 拿到干净的游客首屏再登录（否则残留浮层会让登录入口点不到）。
await page.keyboard.press("Escape").catch(() => {});
await gotoApp(page, appUrl);
await fillLoginForm(page, { username, password: studentLoginPass });
await submitLoginForm(page);
await page.waitForTimeout(2500);
const postLogin = await page.locator("body").innerText().catch(() => "");
console.log("STUDENT POST-LOGIN:", JSON.stringify(postLogin.slice(0, 200)));

// 打开设置（学生个人设置）——通过顶部头像菜单「个人设置」
await page.locator(".profile-button").click();
await page.waitForTimeout(400);
await page.getByRole("button", { name: "个人设置", exact: true }).click();
await page.waitForTimeout(800);
const settingsText = await page.locator(".settings-panel").innerText().catch(() => "NO PANEL");
console.log("STUDENT SETTINGS PANEL:", JSON.stringify(settingsText.slice(0, 300)));

// 输入新密码，检查强度条
const newPassInput = page.locator('input[autocomplete="new-password"]').first();
await newPassInput.fill("weak");
await page.waitForTimeout(300);
const weakMeter = await page.locator(".password-strength-weak").count();
console.log("weak strength meter:", weakMeter);
assert.ok(weakMeter >= 1, "weak password shows weak meter");

await newPassInput.fill("StrongNewPass456!");
await page.waitForTimeout(300);
const strongMeter = await page.locator(".password-strength-strong").count();
console.log("strong strength meter:", strongMeter);
assert.ok(strongMeter >= 1, "strong password shows strong meter");

assert.equal(pageErrors.length, 0, `page errors: ${pageErrors.join(" | ")}`);
console.log("P2-E PASS: sessions list and password strength hint work");
await browser.close();
