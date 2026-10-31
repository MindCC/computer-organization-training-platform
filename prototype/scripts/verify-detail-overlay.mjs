import { createRequire } from "node:module";
const require = createRequire("E:/workspace/composition-principle-platform/prototype/package.json");
const { chromium } = require("playwright");

const base = process.env.QA_BASE_URL ?? "http://127.0.0.1:5173";
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const results = [];
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
const check = (name, ok, detail = "") => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? "✔" : "✖"} ${name}${detail ? ` — ${detail}` : ""}`); };

try {
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await page.locator("button", { hasText: "教师演示" }).first().click();
  await page.waitForTimeout(1600);
  const dashboard = page.locator("button,a", { hasText: "教师看板" });
  if (await dashboard.count()) await dashboard.first().click();
  await page.waitForTimeout(1500);
  const stats = page.locator("button,a", { hasText: "学情统计" });
  if (await stats.count()) await stats.first().click();
  await page.waitForTimeout(1200);

  const detailButton = page.locator(".teacher-quest-detail-button:visible").first();
  check("课程明细按钮可见", (await detailButton.count()) === 1);
  await detailButton.click();
  await page.waitForSelector(".detail-overlay", { timeout: 5000 });
  const courseText = await page.locator(".detail-overlay").innerText();
  check("课程明细覆盖窗口打开且内容正确", courseText.includes("课程明细") && courseText.includes("实验"));
  await page.locator(".detail-overlay-close").click();
  await page.waitForTimeout(250);
  check("课程明细可关闭", (await page.locator(".detail-overlay").count()) === 0);

  const detailNav = page.locator("button,a", { hasText: "学情明细" });
  if (await detailNav.count()) await detailNav.first().click();
  await page.waitForTimeout(1200);
  const studentButton = page.getByRole("button", { name: "查看详情", exact: true }).first();
  check("学生详情入口可见", (await studentButton.count()) === 1);
  await studentButton.click();
  await page.waitForSelector(".detail-overlay", { timeout: 5000 });
  const studentText = await page.locator(".detail-overlay").innerText();
  check("学生详情覆盖窗口打开且含学情", studentText.includes("学生详情") && studentText.includes("逐关最佳成绩"));
  await page.locator(".detail-overlay-close").click();
  await page.waitForTimeout(250);
  check("学生详情可关闭", (await page.locator(".detail-overlay").count()) === 0);
  check("全程无运行期错误", errors.length === 0, errors[0] ?? "");
} finally {
  await browser.close();
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} 项通过`);
process.exit(failed.length ? 1 : 0);
