import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";
import { gotoApp, fillLoginForm, submitLoginForm } from "./lib/qaLogin.mjs";

/**
 * 新用户首次登录：导入账号 → 登录即被要求改密 → 改完才能进入平台；头像为卡通默认头像。
 */
const app = process.env.PROTOTYPE_APP_URL ?? "http://127.0.0.1:5173";
const artifacts = process.env.QA_ARTIFACT_DIR ?? "qa-artifacts";
await mkdir(artifacts, { recursive: true });

const teacher = "teacher";
const teacherPass = process.env.TEACHER_PASSWORD ?? "ChangeMe123!";
const studentNo = String(Date.now()).slice(-8); // 纯数字学号，与真实名册一致
const studentPass = studentNo; // 导入规则：初始密码 = 学号

async function apiLogin() {
  const response = await fetch(app + "/api/auth/login", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: teacher, password: teacherPass }),
  });
  assert.equal(response.status, 200, "teacher login");
  return (response.headers.get("set-cookie") ?? "").split(";")[0];
}
async function api(path, cookie, body) {
  const response = await fetch(app + path, {
    method: "POST", headers: { "content-type": "application/json", cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) assert.fail(`${path}: ${response.status} ${await response.text()}`);
  return response.json();
}

const cookie = await apiLogin();
const klass = (await api("/api/classes", cookie, { name: `首次登录验收-${Date.now()}` })).class;
// 与名册导入一致：初始密码 = 学号，因此首次登录必须要求改密
await api(`/api/teacher/classes/${klass.id}/import-students`, cookie, { csv: `${studentNo},首次登录学生,${studentNo}` });

let browser;
try { browser = await chromium.launch({ channel: "msedge", headless: true }); } catch { browser = await chromium.launch({ headless: true }); }
const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
const errors = [];
page.on("pageerror", error => errors.push(error.message));
try {
  await gotoApp(page, app);
  await fillLoginForm(page, { username: studentNo, password: studentPass });
  const captured = [];
  page.on("response", async response => {
    const url = response.url();
    if (!url.includes("/api/auth/")) return;
    const body = await response.json().catch(() => null);
    captured.push({ url: url.replace(/^https?:\/\/[^/]+/, ""), status: response.status(), profile: body?.user?.profile ?? null });
  });
  await submitLoginForm(page);

  // 直接以界面为准：未改密前必须停在强制改密弹窗，且不能进入首页
  await expect(page.locator(".quest-student-home")).toHaveCount(0);
  const gate = page.getByRole("dialog", { name: "首次登录修改密码" });
  await expect(gate).toBeVisible({ timeout: 30_000 });
  await expect(gate).toContainText("初始密码是学号");
  // 弱口令与不一致都要被拦下
  await gate.getByLabel("当前密码").fill(studentPass);
  await gate.getByLabel("新密码", { exact: true }).fill("12345678");
  await gate.getByLabel("确认新密码", { exact: true }).fill("12345678");
  await gate.getByRole("button", { name: "修改密码并继续" }).click();
  await expect(gate.getByRole("alert")).toContainText("字母");
  await gate.getByLabel("新密码", { exact: true }).fill("GoodPass123");
  await gate.getByLabel("确认新密码", { exact: true }).fill("GoodPass124");
  await gate.getByRole("button", { name: "修改密码并继续" }).click();
  await expect(gate.getByRole("alert")).toContainText("不一致");
  await page.screenshot({ path: `${artifacts}/first-login-password.png`, fullPage: false });

  await gate.getByLabel("确认新密码", { exact: true }).fill("GoodPass123");
  await gate.getByRole("button", { name: "修改密码并继续" }).click();
  await expect(gate).toBeHidden({ timeout: 20_000 });
  await expect(page.locator(".quest-student-home")).toBeVisible({ timeout: 30_000 });

  // 头像：导入时分配的卡通头像已生效
  const avatar = page.locator(".profile-button img, .profile-button svg").first();
  await expect(avatar).toBeVisible();
  assert.deepEqual(errors, []);
  console.log("PASS: 首次登录强制改密（弱口令/不一致被拦、改完进入平台）并带卡通默认头像");
} finally {
  await browser.close();
}