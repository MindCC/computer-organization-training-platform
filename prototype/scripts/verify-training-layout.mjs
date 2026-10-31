import { createRequire } from "node:module";
const require = createRequire("E:/workspace/composition-principle-platform/prototype/package.json");
const { chromium } = require("playwright");

const base = process.env.QA_BASE_URL ?? "http://127.0.0.1:5173";
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const results = [];
const check = (name, ok, detail = "") => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? "✔" : "✖"} ${name}${detail ? ` — ${detail}` : ""}`); };

try {
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await page.waitForTimeout(400);
  await page.locator(".demo-login-button").first().click();
  await page.waitForTimeout(1800);
  const training = page.locator("button,a", { hasText: "实训平台" });
  if (await training.count()) await training.first().click();
  await page.waitForTimeout(1200);
  const cards = await page.locator(".training-chapter:not(.is-collapsed)").evaluateAll((items) => items.map((card) => ({
    height: card.getBoundingClientRect().height,
    bodyClient: card.querySelector(".training-chapter-body")?.clientHeight ?? 0,
    bodyScroll: card.querySelector(".training-chapter-body")?.scrollHeight ?? 0,
  })));
  check("章节卡片高度统一", new Set(cards.map((card) => card.height)).size === 1, [...new Set(cards.map((card) => card.height))].join(", "));
  check("实验较多的章节在卡片内部滚动", cards.some((card) => card.bodyScroll > card.bodyClient));
  check("短内容章节不产生内部滚动条", cards.some((card) => card.bodyScroll === card.bodyClient));
} finally {
  await browser.close();
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} 项通过`);
process.exit(failed.length ? 1 : 0);
