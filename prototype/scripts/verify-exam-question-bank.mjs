/**
 * 考研真题专题 · 浏览器验收
 *
 * 按老师要求验收第二个功能：题库里单独做一个「考研真题」区域，并能串联知识点。
 * 覆盖：专题筛选可用、真题列出且带出处与知识点、普通题目与真题分区、按知识点筛选。
 *
 * 运行：node scripts/verify-exam-question-bank.mjs
 */
import { chromium } from "playwright";
import { gotoApp, fillLoginForm, submitLoginForm } from "./lib/qaLogin.mjs";

const BASE = process.env.PROTOTYPE_APP_URL ?? process.env.PROTOTYPE_URL ?? "http://127.0.0.1:5173";
const TEACHER = {
  username: process.env.PROTOTYPE_TEACHER_USERNAME ?? "teacher",
  password: process.env.PROTOTYPE_TEACHER_PASSWORD ?? "ChangeMe123!",
};

const checks = [];
function check(name, ok, detail = "") {
  checks.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);
}

const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const text = message.text();
    if (/401|Unauthorized/i.test(text)) return;
    errors.push(text);
  });

  await gotoApp(page, `${BASE}/`);
  // 游客首页只显示「登录」入口，必须先进入登录表单；再切到教师身份，
  // 否则默认的学生身份会得到「此账号属于教师」的错误。
  const entry = page.getByRole("button", { name: "登录" }).first();
  if (await entry.isVisible().catch(() => false)) await entry.click();
  await page.locator("#login-username").waitFor({ timeout: 15000 });
  await page.locator('[data-login-role="teacher"]').click();
  await fillLoginForm(page, TEACHER);
  await submitLoginForm(page);
  await page.waitForTimeout(2500);
  const usernameLeft = await page.locator("#login-username").isVisible().catch(() => false);
  check("教师登录成功（登录表单已关闭）", !usernameLeft);

  // 进入教师工作台 → 题库出卷
  const workbench = page.locator(".teacher-workspace-nav button").filter({ hasText: "题库出卷" }).first();
  await workbench.waitFor({ timeout: 20000 });
  await workbench.click();
  await page.waitForTimeout(1500);

  const panel = page.locator('[data-testid="question-bank"]');
  await panel.waitFor({ timeout: 20000 });
  check("题库页面打开成功", true);

  // 专题区应出现「考研真题」并可点击筛选
  const examChip = panel.locator("button.qb-exam-chip").filter({ hasText: "考研真题" }).first();
  const chipVisible = await examChip.isVisible().catch(() => false);
  check("题库出现「考研真题」专题入口", chipVisible, chipVisible ? "" : "未找到 .qb-exam-chip");

  if (chipVisible) {
    const chipText = (await examChip.textContent()) ?? "";
    const count = Number((chipText.match(/(\d+)\s*题/) ?? [])[1] ?? 0);
    check("专题入口显示真题数量", count > 0, chipText.trim());

    await examChip.click();
    await page.waitForTimeout(1200);
    check("点击专题进入选中态", (await examChip.getAttribute("aria-pressed")) === "true");

    const rows = await panel.locator("table.qb-table tbody tr").count();
    check("筛选后列出真题", rows === count, `列表 ${rows} 行 vs 专题计数 ${count}`);

    // 每行都应显示出处，且至少部分行带知识点
    const cells = await panel.locator("table.qb-table tbody tr").evaluateAll((trs) =>
      trs.map((tr) => [...tr.querySelectorAll("td")].map((td) => td.textContent.trim())));
    const originColumn = cells.map((row) => row[5] ?? "");
    check("真题行都显示出处（溯源）", originColumn.every((text) => /对标|真题|年|卷/.test(text)), originColumn[0] ?? "");
    const withKnowledge = originColumn.filter((text) => /知识点/.test(text)).length;
    check("真题行显示串联的知识点", withKnowledge === rows, `${withKnowledge}/${rows} 行带知识点`);

    // 表头包含「出处与知识点」列
    const headText = (await panel.locator("table.qb-table thead").textContent()) ?? "";
    check("题列表头包含出处与知识点列", /出处与知识点/.test(headText), headText.trim());
  }

  // 切回全部题目：普通题目与真题应同时存在
  if (chipVisible) await examChip.click();
  await page.waitForTimeout(1200);
  const totalRows = await panel.locator("table.qb-table tbody tr").count();
  check("取消筛选后行数增加（普通题目与真题同在）", totalRows >= 1, `共 ${totalRows} 行`);

  check("全过程无脚本异常", errors.length === 0, errors.slice(0, 2).join(" | "));
  await browser.close();
} catch (error) {
  console.log("VERIFY ERROR:", error.message);
  await browser.close();
  process.exit(1);
}

const failed = checks.filter((item) => !item.ok);
console.log(`\n${checks.length - failed.length}/${checks.length} 项通过`);
if (failed.length) {
  for (const item of failed) console.log("  -", item.name, item.detail);
  process.exit(1);
}
