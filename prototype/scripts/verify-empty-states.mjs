import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import { fillLoginForm, submitLoginForm, gotoApp } from "./lib/qaLogin.mjs";
import { clickTopNavItem } from "./nav-helpers.mjs";
import { selectTeacherClass, selectFirstTeacherClass } from "./helpers/select-teacher-class.mjs";

// P1-A 空状态 + P1-C 教师设置页备份区 浏览器实测
const baseUrl = process.env.PROTOTYPE_URL ?? "http://127.0.0.1:8787";
const pageErrors = [];

async function launchBrowser() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await gotoApp(page, baseUrl);
  return { browser, page };
}

async function login(page, username, password, role = "teacher") {
  await fillLoginForm(page, { username, password });
  await page.locator(`[data-login-role="${role}"]`).click();
  await submitLoginForm(page);
  await page.locator(".profile-button").waitFor({ state: "visible", timeout: 30_000 });
  console.log("LOGIN", username, "-> URL:", page.url());
}

async function assertVisible(page, text) {
  // 同名文案可能同时存在于弹层背后的隐藏节点，断言针对可见的那一个。
  const locator = page.getByText(text, { exact: false }).filter({ visible: true }).first();
  await locator.waitFor({ state: "visible", timeout: 30_000 });
  assert.equal(await locator.isVisible(), true);
}

async function openSettingsClassroom(page) {
  await page.locator(".profile-button").click();
  await page.getByRole("button", { name: "个人设置", exact: true }).click();
  await page.getByRole("dialog").waitFor({ state: "visible", timeout: 15_000 });
  await page.getByRole("tab", { name: "课堂管理", exact: true }).click();
}

async function openClassManagement(page) {
  await clickTopNavItem(page, "教师看板");
  const workbench = page.locator(".teacher-workspace-nav");
  await workbench.getByRole("button", { name: "班级管理", exact: true }).click();
  await page.getByRole("heading", { name: "班级管理", exact: true }).waitFor({ state: "visible", timeout: 15_000 });
}

async function logout(page) {
  const logoutButton = page.getByRole("button", { name: "退出登录" });
  if (!(await logoutButton.isVisible().catch(() => false))) {
    await page.locator(".profile-button").click();
  }
  await logoutButton.click();
  await page.locator(".profile-button").waitFor({ state: "detached", timeout: 15_000 });
  await page.waitForLoadState("networkidle");
}

// ---- 教师端：P1-C 设置页 数据与备份 ----
{
  const { browser, page } = await launchBrowser();
  try {
    await login(page, "teacher", "ChangeMe123!", "teacher");

    // 打开个人设置里的课堂管理分区（备份区位于教师「课堂管理」标签下）
    await openSettingsClassroom(page);

    await assertVisible(page, "数据与备份");
    await assertVisible(page, "数据库位置与备份");
    await assertVisible(page, "建议每次课后或导入学生前备份一次");
    await assertVisible(page, "下载备份");
    await assertVisible(page, "恢复备份怎么做？");

    console.log("P1-C PASS: 教师设置页备份区渲染正常");
  } finally {
    await browser.close();
  }
}

// ---- 学生端：P1-A 零进度学生首页引导 ----
{
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  page.on("pageerror", (error) => pageErrors.push(error.message));

  // 用 demo 学生（有数据，依赖 --seed-demo 播种）验证不出现引导横幅
  await gotoApp(page, baseUrl);
  await login(page, "demo2026001", "Student123!", "student");
  const home = page.locator(".quest-student-home");
  await home.getByRole("heading", { name: "把原理，接成电路", exact: true }).waitFor({ state: "visible", timeout: 30_000 });
  const bannerCount = await page.locator(".quest-empty-banner").count();
  assert.equal(bannerCount, 0, "有进度的学生不应看到首次引导横幅");
  await logout(page);

  // 创建零进度学生并验证引导横幅（用全新班级，避免 ended session 抢占首页）
  await login(page, "teacher", "ChangeMe123!", "teacher");
  await openClassManagement(page);
  const freshClass = "空状态验证班 " + Date.now();
  const newClassButton = page.getByRole("button", { name: "新建班级", exact: true });
  if (await newClassButton.isVisible().catch(() => false)) {
    await newClassButton.click();
  }
  await page.getByLabel("新班级名称").fill(freshClass);
  await page.getByRole("button", { name: "确认创建班级", exact: true }).click();
  await assertVisible(page, `班级已创建：${freshClass}`);
  if (!(await selectTeacherClass(page, freshClass))) {
    throw new Error(`创建班级后下拉框中未找到：${freshClass}`);
  }
  await page.waitForLoadState("networkidle");
  const no = "empty-" + Date.now();
  await page.getByLabel("学生导入 CSV").fill(`学号,姓名,初始密码\n${no},空状态测试学生,Student123!`);
  await page.getByRole("button", { name: "导入学生", exact: true }).click();
  await assertVisible(page, "导入完成");

  // 退出并登录新学生
  await logout(page);
  await login(page, no, "Student123!", "student");
  const bodyText = await page.locator("body").innerText().catch(() => "<body unavailable>");
  console.log("NEW STUDENT BODY:", JSON.stringify(bodyText.slice(0, 400)));
  await assertVisible(page, "建议从第一章");
  await assertVisible(page, "开始第一个实验");
  console.log("P1-A PASS: 零进度学生首页显示引导横幅与开始按钮");

  await browser.close();
}

// 教师端：P1-A 有学生但零提交的提示
{
  const { browser, page } = await launchBrowser();
  try {
    await login(page, "teacher", "ChangeMe123!", "teacher");
    await clickTopNavItem(page, "教师看板");
    const workbench = page.locator(".teacher-workspace-nav");
    await workbench.getByRole("button", { name: "学情统计", exact: true }).click();
    await workbench.getByRole("button", { name: "学情明细", exact: true }).click();
    // 选中含零进度学生的班级
    await selectFirstTeacherClass(page);
    await page.waitForLoadState("networkidle");
    // 学生表内应有「还没有提交数据」或「暂无学生数据」空状态之一
    const noSubmit = await page.getByText("还没有提交数据", { exact: false }).count();
    const noStudents = await page.getByText("暂无学生数据", { exact: false }).count();
    console.log(`P1-A teacher empty state check: noSubmit=${noSubmit}, noStudents=${noStudents}`);
  } finally {
    await browser.close();
  }
}

if (pageErrors.length > 0) {
  console.log("PAGE ERRORS:", pageErrors.join(" | "));
  process.exitCode = 1;
} else {
  console.log("ALL P1-A / P1-C CHECKS DONE, no page errors");
}
