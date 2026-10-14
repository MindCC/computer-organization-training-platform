/**
 * 历年真题卷 · 浏览器验收
 *
 * 老师反馈的第三个功能：知识库放历年真题卷，能提取、能找到、能溯源。
 * 这里用真实浏览器走完整闭环：教师登录 → 知识库 → 上传真题卷 → 自动提取
 * → 复核（章节/知识点/答案/出处）→ 入库 → 题库里能查到并显示知识点。
 *
 * 需要应用已在运行，且本地库已执行过 npm run seed:exam。
 * 运行：node scripts/verify-exam-paper-shelf.mjs
 */
import { chromium } from "playwright";
import { gotoApp, fillLoginForm, submitLoginForm } from "./lib/qaLogin.mjs";
import { clickTopNavItem } from "./nav-helpers.mjs";

const BASE = process.env.PROTOTYPE_APP_URL ?? process.env.PROTOTYPE_URL ?? "http://127.0.0.1:5173";
const TEACHER = {
  username: process.env.PROTOTYPE_TEACHER_USERNAME ?? "teacher",
  password: process.env.PROTOTYPE_TEACHER_PASSWORD ?? "ChangeMe123!",
};
const PAPER_YEAR = "2018";
const PAPER_TEXT = [
  `${PAPER_YEAR} 年计算机学科专业基础综合 真题卷`,
  "一、单项选择题（每小题 2 分）",
  "1. 某 Cache 采用直接映射，主存地址 32 位，块大小 16 字节，Cache 共 128 行。",
  "标记字段与行号字段各占多少位？",
  "A. 标记 21 位、行号 7 位",
  "B. 标记 20 位、行号 7 位",
  "C. 标记 21 位、行号 6 位",
  "D. 标记 19 位、行号 8 位",
  "答案：A",
  "解析：块内地址 log2(16) = 4 位；行号 log2(128) = 7 位；标记 = 32 − 7 − 4 = 21 位。",
  "",
  "2. 某 5 段流水线，每段 1 个时钟周期，连续执行 200 条指令的加速比约为多少？",
  "A. 约 5",
  "B. 约 4.9",
  "C. 约 200",
  "D. 约 20",
  "答案：B",
  "解析：非流水线 5 × 200 = 1000 周期；流水线 5 + 199 = 204 周期；加速比 1000 ÷ 204 ≈ 4.9。",
].join("\n");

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
  await page.locator('[data-login-role="teacher"]').click();
  await fillLoginForm(page, TEACHER);
  await submitLoginForm(page);
  await page.waitForTimeout(2500);
  check("教师登录成功", !(await page.locator("#login-username").isVisible().catch(() => false)));

  // 进入知识库：它在「学习复盘」的悬停下拉里，必须用项目约定的导航助手
  await clickTopNavItem(page, "知识库");
  await page.waitForTimeout(1500);

  const shelf = page.locator('[data-testid="exam-paper-shelf"]');
  await shelf.waitFor({ timeout: 20000 });
  check("知识库出现「历年真题卷」区域", true);

  // 上传一份卷子（用内存文件，不落盘）
  await shelf.locator("#exam-paper-file-input").setInputFiles({
    name: `${PAPER_YEAR}-408-真题卷.txt`,
    mimeType: "text/plain",
    buffer: Buffer.from(PAPER_TEXT, "utf8"),
  });
  await shelf.locator('select[aria-label="卷子年份"]').selectOption(PAPER_YEAR);
  const uploadButton = shelf.getByRole("button", { name: /收录并提取/ });
  await uploadButton.click();
  await page.waitForTimeout(4000);

  const review = page.locator('[data-testid="exam-paper-review"]');
  await review.waitFor({ timeout: 30000 });
  check("上传后自动提取出候选题", true);

  const headText = (await review.locator(".exam-paper-review-head").textContent()) ?? "";
  check("提取结果给出统计（共几题/可直接入库/需确认）", /共 \d+ 题/.test(headText), headText.trim());

  const rows = review.locator("table.exam-paper-table tbody tr");
  const rowCount = await rows.count();
  check("候选题列出（至少 2 题）", rowCount >= 2, `${rowCount} 行`);

  // 每题都能看到出处（溯源）
  const origins = await review.locator("td.exam-paper-origin").allTextContents();
  check("每题显示出处（含年份）", origins.length === rowCount && origins.every((text) => text.includes(PAPER_YEAR)),
    origins[0]?.replace(/\s+/g, " ").trim() ?? "");

  // 章节被猜对：Cache 题 → 第四章；流水线题 → 第六章
  const chapterSelects = review.locator('select[aria-label$="题章节"]');
  const firstChapter = await chapterSelects.first().inputValue();
  check("Cache 题被归到第四章", firstChapter === "ch4", firstChapter);
  const chapterCount = await chapterSelects.count();
  check("每题都有章节选择（可人工改）", chapterCount === rowCount, `${chapterCount}/${rowCount}`);

  // 知识点下拉：选项应与所选章节一致
  const firstKp = review.locator('select[aria-label$="题知识点"]').first();
  const kpOptions = await firstKp.locator("option").allTextContents();
  check("知识点下拉按章节给出选项", kpOptions.length > 1, `${kpOptions.length} 个选项`);
  const kpValue = await firstKp.inputValue();
  check("知识点被自动预填", kpValue === "concept-cache-mapping", kpValue);

  // 答案被解析成选项文本
  const answerInput = review.locator('input[aria-label$="题答案"]').first();
  const answerValue = await answerInput.inputValue();
  check("答案被解析为选项文本", /标记 21 位/.test(answerValue), answerValue);

  // 入库
  const commitButton = review.getByRole("button", { name: /存入题库/ });
  const commitLabel = (await commitButton.textContent()) ?? "";
  check("入库按钮显示勾选数量", /勾选的 \d+ 题/.test(commitLabel), commitLabel.trim());
  await commitButton.click();
  await page.waitForTimeout(3000);
  const commitResult = (await review.locator(".exam-paper-commit-result").textContent().catch(() => "")) ?? "";
  check("入库成功并给出结果", /已入库 \d+ 题/.test(commitResult), commitResult.trim());

  // 题库里能查到：题库入口在教师看板内，先回教师看板再进题库出卷
  await clickTopNavItem(page, "教师看板");
  await page.waitForTimeout(1500);
  const bankNav = page.locator(".teacher-workspace-nav button").filter({ hasText: "题库出卷" }).first();
  await bankNav.waitFor({ timeout: 20000 });
  await bankNav.click();
  await page.waitForTimeout(2000);
  const panel = page.locator('[data-testid="question-bank"]');
  await panel.waitFor({ timeout: 20000 });
  await panel.locator("button.qb-exam-chip").filter({ hasText: "考研真题" }).first().click();
  await page.waitForTimeout(1500);

  const tableText = (await panel.locator("table.qb-table tbody").textContent()) ?? "";
  check("题库能查到从卷子提取的题目", /Cache 采用直接映射|标记字段与行号字段/.test(tableText), "");
  check("题库里显示该题的出处（含卷子年份）", tableText.includes(PAPER_YEAR));
  check("题库里显示该题串联的知识点", /知识点：Cache 地址映像/.test(tableText));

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
