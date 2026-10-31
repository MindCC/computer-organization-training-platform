import { createRequire } from "node:module";
const require = createRequire("E:/workspace/composition-principle-platform/prototype/package.json");
const { chromium } = require("playwright");

const base = process.env.QA_BASE_URL ?? "http://127.0.0.1:5173";
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
const results = [];
const check = (name, ok, detail = "") => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? "✔" : "✖"} ${name}${detail ? ` — ${detail}` : ""}`); };

try {
  await page.goto(`${base}/demos/opcode-expansion.html?embedded=1`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#preset", { timeout: 10000 });
  check("页面无报错加载", errors.length === 0, errors[0] ?? "");
  check("默认扩展示例为 20 位", (await page.locator("#encodeResult").innerText()).includes("共 20 位"));

  await page.locator("#preset").selectOption("0");
  check("基础指令为 16 位", (await page.locator("#encodeResult").innerText()).includes("共 16 位"));
  await page.locator("#preset").selectOption("4");
  check("嵌套扩展判非法", (await page.locator("#encodeResult").innerText()).includes("非法"));
  await page.locator("#preset").selectOption("5");
  check("只有前缀无扩展码判非法", (await page.locator("#encodeResult").innerText()).includes("必须接 4 位扩展操作码"));

  await page.locator('[data-mode="lab"]').click();
  await page.locator("#baseOp").fill("1111");
  await page.locator("#extOp").fill("0010");
  await page.locator("#useExt").selectOption("1");
  check("实验室扩展编码合法", (await page.locator("#labResult").innerText()).includes("✓ 合法"));
  check("扩展位字段齐全", (await page.locator("#labBits .bit.prefix").count()) === 4 && (await page.locator("#labBits .bit.ext").count()) === 4 && (await page.locator("#labBits .bit.addr").count()) === 12);
  await page.locator("#baseOp").fill("0001");
  check("普通操作码接扩展段判非法", (await page.locator("#labResult").innerText()).includes("不能再接扩展段"));

  await page.evaluate(() => { window.__recorded = []; window.__platformLink = { recordQuizAnswer: (ok) => window.__recorded.push(ok) }; });
  await page.locator('[data-mode="quiz"]').click();
  await page.waitForSelector(".quiz-choice", { timeout: 5000 });
  const answer = await page.evaluate(() => window.__quizState.current.answer);
  await page.locator(`.quiz-choice[data-idx="${answer}"]`).click();
  await page.locator("#quizSubmit").click();
  check("练习可作答且判分", (await page.locator("#quizFeedback").innerText()).includes("回答正确"));
  check("recordQuizAnswer 被调用", (await page.evaluate(() => window.__recorded.length)) === 1);
  check("无运行期错误", errors.length === 0, errors[0] ?? "");
} finally {
  await browser.close();
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} 项通过`);
process.exit(failed.length ? 1 : 0);
