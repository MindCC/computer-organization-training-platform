import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const base = process.env.QA_BASE_URL ?? "http://127.0.0.1:5173";
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const results = [];
const check = (name, ok) => { results.push({ name, ok: !!ok }); console.log(`${ok ? "✔" : "✖"} ${name}`); };

try {
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await page.waitForTimeout(400);
  await page.locator("button", { hasText: "教师演示" }).first().click();
  await page.waitForTimeout(1800);
  const review = page.locator("button,a", { hasText: "学习复盘" });
  if (await review.count()) await review.first().hover();
  await page.waitForTimeout(350);
  const records = page.locator("button,a", { hasText: "学习记录" }).first();
  if (await records.count()) await records.click();
  await page.waitForSelector(".teacher-learning-review", { timeout: 10000 });
  await page.waitForTimeout(1200);
  check("二级菜单包含四个入口", (await page.locator(".teacher-review-subtabs button").allTextContents()).join(",") === "全班学情分析,默契值审核,补练回看,学生学情");
  check("首页默认显示全班学情分析", (await page.locator(".teacher-review-analysis").count()) === 1);
  check("首页不堆叠学生学情表", (await page.locator(".teacher-review-roster").count()) === 0);
  await page.locator(".teacher-review-subtabs button", { hasText: "学生学情" }).click();
  await page.waitForTimeout(400);
  check("二级菜单可切换到学生学情", (await page.locator(".teacher-review-roster").count()) === 1 && (await page.locator(".teacher-review-analysis").count()) === 0);
  await page.locator(".teacher-review-subtabs button", { hasText: "补练回看" }).click();
  await page.waitForTimeout(500);
  check("二级菜单可切换到补练回看", (await page.locator(".teacher-learning-review").innerText()).includes("补练") || (await page.locator(".teacher-learning-review").innerText()).includes("回看"));
} finally {
  await browser.close();
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} 项通过`);
process.exit(failed.length ? 1 : 0);
