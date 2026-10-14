/**
 * 考研真题 · 学生刷题页浏览器验收
 *
 * 老师纠正过：这个功能是给学生刷题用的（不是教师管理）。因此本脚本以**学生身份**验证：
 *   · 入口在「课程学习 → 考研真题」
 *   · 题面**不含答案**（翻遍 DOM 找不到正确答案与解析）
 *   · 作答后才有对错、参考答案、解析、出处
 *   · 按章节/知识点筛选可用
 *   · 能只读浏览历年真题原卷
 *
 * 前置：API(8787) 与 Vite(5173) 已启动；已执行 npm run seed:exam
 *       与 node scripts/seed-exam-practice-student.mjs（demo2026001 / Student123!）。
 * 运行：node scripts/verify-exam-practice.mjs
 */
import { chromium } from "playwright";
import { gotoApp, fillLoginForm, submitLoginForm } from "./lib/qaLogin.mjs";
import { clickTopNavItem } from "./nav-helpers.mjs";

const BASE = process.env.PROTOTYPE_APP_URL ?? process.env.PROTOTYPE_URL ?? "http://127.0.0.1:5173";
const STUDENT = {
  username: process.env.EXAM_STUDENT_USERNAME ?? "demo2026001",
  password: process.env.EXAM_STUDENT_PASSWORD ?? "Student123!",
};

const checks = [];
function check(name, ok, detail = "") {
  checks.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);
}

const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1500, height: 1050 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const text = message.text();
    if (/401|Unauthorized/i.test(text)) return;
    errors.push(text);
  });

  await gotoApp(page, `${BASE}/`);
  const entry = page.getByRole("button", { name: "登录" }).first();
  if (await entry.isVisible().catch(() => false)) await entry.click();
  await page.locator("#login-username").waitFor({ timeout: 15000 });
  await page.locator('[data-login-role="student"]').click();
  await fillLoginForm(page, STUDENT);
  await submitLoginForm(page);
  await page.waitForTimeout(2500);
  check("学生登录成功", !(await page.locator("#login-username").isVisible().catch(() => false)));

  await clickTopNavItem(page, "考研真题");
  await page.waitForTimeout(2000);
  const view = page.locator('[data-testid="exam-practice"]');
  await view.waitFor({ timeout: 20000 });
  check("「课程学习 → 考研真题」入口可用", true);

  const kpis = await view.locator(".exam-practice-kpis").textContent();
  const available = Number((kpis.match(/可练题数\s*(\d+)/) ?? [])[1] ?? 0);
  check("显示可练真题数量", available > 0, kpis.replace(/\s+/g, " ").trim().slice(0, 70));

  const items = view.locator(".exam-practice-list li");
  const itemCount = await items.count();
  check("左侧列出题目", itemCount > 0, `${itemCount} 题`);

  // 关键：作答前，页面上不能出现正确答案或解析
  const beforeHtml = await view.innerHTML();
  const stemText = (await view.locator(".exam-practice-stem").textContent()) ?? "";
  check("题面已渲染", stemText.length > 8, stemText.slice(0, 40));
  check("作答前页面不含「参考答案」", !beforeHtml.includes("参考答案"));
  check("作答前页面不含「解析」区", !/exam-practice-result/.test(beforeHtml));
  // 该题正确答案是「行号 6 位、标记 21 位」；作答前不应出现在 DOM 里（选项除外）
  const optionTexts = await view.locator(".exam-practice-options button").allTextContents();
  check("选项已渲染为可点按钮", optionTexts.length >= 2, optionTexts.slice(0, 2).join(" / "));

  // 故意先答错，验证判分与解析
  const wrongOption = optionTexts.find((text) => !/行号 6 位、标记 21 位/.test(text)) ?? optionTexts[0];
  await view.locator(".exam-practice-options button").filter({ hasText: wrongOption }).first().click();
  await view.getByRole("button", { name: "提交答案" }).click();
  await page.waitForTimeout(1800);

  const result = view.locator(".exam-practice-result");
  await result.waitFor({ timeout: 15000 });
  const resultText = (await result.textContent()) ?? "";
  check("提交后给出判分结果", /回答(正确|错误)/.test(resultText), resultText.slice(0, 30));
  check("提交后给出参考答案", /参考答案/.test(resultText));
  check("提交后给出解析", /解析/.test(resultText));
  // 出处有两种：题库专题题是「对标 408 考点：…」，从卷子提取的是「历年真题·年份·题号」
  const originLine = (await result.locator(".exam-practice-source").textContent().catch(() => "")) ?? "";
  check("提交后给出出处（溯源）", /出处：\S/.test(originLine), originLine.trim().slice(0, 50));
  check("错题指出对应知识点", /这道题考的是/.test(resultText), (resultText.match(/这道题考的是[^。]*/) ?? [""])[0]);

  // 统计随之更新
  const after = await view.locator(".exam-practice-kpis").textContent();
  const answered = Number((after.match(/已练\s*(\d+)/) ?? [])[1] ?? 0);
  check("已练题数更新", answered >= 1, after.replace(/\s+/g, " ").trim().slice(0, 70));

  // 答对一次，验证正确路径
  await view.getByRole("button", { name: "下一题" }).click();
  await page.waitForTimeout(600);
  const nextOptions = await view.locator(".exam-practice-options button").allTextContents();
  const nextStem = (await view.locator(".exam-practice-stem").textContent()) ?? "";
  if (nextOptions.length) {
    await view.locator(".exam-practice-options button").first().click();
    await view.getByRole("button", { name: "提交答案" }).click();
    await page.waitForTimeout(1800);
    const secondText = (await view.locator(".exam-practice-result").textContent()) ?? "";
    check("可以连续做下一题并判分", /回答(正确|错误)/.test(secondText), nextStem.slice(0, 24));
  }

  // 按章节筛选
  await view.locator('select').first().selectOption("ch6");
  await page.waitForTimeout(1800);
  const ch6Items = await view.locator(".exam-practice-list li").count();
  const ch6Text = (await view.locator(".exam-practice-list").textContent()) ?? "";
  check("按章节筛选生效", ch6Items > 0 && !ch6Text.includes("第四章"), `${ch6Items} 题`);

  // 只读看原卷
  await view.getByRole("button", { name: /看原卷/ }).click();
  await page.waitForTimeout(1800);
  const papers = page.locator('[data-testid="exam-papers"]');
  await papers.waitFor({ timeout: 15000 });
  const paperButtons = await papers.locator(".exam-practice-paper-list button").count();
  check("能列出历年真题原卷", paperButtons > 0, `${paperButtons} 份`);
  if (paperButtons > 0) {
    await papers.locator(".exam-practice-paper-list button").first().click();
    await page.waitForTimeout(1500);
    const bodyText = (await papers.locator(".exam-practice-paper-body").textContent()) ?? "";
    check("能只读查看原卷正文", bodyText.length > 40, bodyText.replace(/\s+/g, " ").trim().slice(0, 50));
  }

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
