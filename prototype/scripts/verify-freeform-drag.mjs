/**
 * 讲义操作画布：拖动稳定性 / 开关可拖 / 断电拨动可见
 * 前置：API(8787) 与 Vite(5173) 已启动。
 */
import { chromium } from "playwright";

const BASE_URL = process.env.QA_BASE_URL ?? "http://127.0.0.1:5173";
const results = [];
function check(name, ok, detail = "") {
  results.push({ name, passed: Boolean(ok), detail });
  console.log(`${ok ? "✔" : "✖"} ${name}${detail ? ` — ${detail}` : ""}`);
}

const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String(err)));

  await page.goto(`${BASE_URL}/`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await page.getByRole("button", { name: /学生演示/ }).click();
  await page.waitForTimeout(3000);
  await page.getByRole("button", { name: "开始第一个实验" }).click();
  await page.waitForTimeout(3000);
  await page.getByText("讲义实验").first().click();
  await page.waitForTimeout(800);
  await page.getByText("运算器组成").first().click();
  await page.waitForTimeout(4000);

  check("自由接线画布已打开", await page.locator(".ff-lab").count() === 1);
  const nodes = page.locator(".react-flow__node");
  const count = await nodes.count();
  check("画布已铺开器件", count > 10, `节点数 ${count}`);

  // ── 1. 拖动稳定性 ────────────────────────────────────────────────
  const first = nodes.first();
  const box = await first.boundingBox();
  const otherBoxBefore = await nodes.nth(1).boundingBox();

  await page.evaluate(() => {
    window.__ffMut = 0;
    const target = document.querySelector(".react-flow__nodes");
    window.__ffObserver = new MutationObserver((list) => { window.__ffMut += list.length; });
    if (target) window.__ffObserver.observe(target, { childList: true, subtree: true, attributes: true });
  });

  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 10; i += 1) {
    await page.mouse.move(box.x + box.width / 2 + i * 5, box.y + box.height / 2 + i * 3);
    await page.waitForTimeout(16);
  }
  await page.mouse.up();
  await page.waitForTimeout(500);

  const mutTotal = await page.evaluate(() => { window.__ffObserver?.disconnect(); return window.__ffMut; });
  const firstAfter = await first.boundingBox();
  const otherBoxAfter = await nodes.nth(1).boundingBox();
  const movedSelf = Math.abs(firstAfter.x - box.x) > 15 || Math.abs(firstAfter.y - box.y) > 10;
  const otherStable = otherBoxBefore && otherBoxAfter &&
    Math.abs(otherBoxBefore.x - otherBoxAfter.x) < 1.5 && Math.abs(otherBoxBefore.y - otherBoxAfter.y) < 1.5;

  check("被拖节点确实移动了", movedSelf, `dx=${(firstAfter.x - box.x).toFixed(1)} dy=${(firstAfter.y - box.y).toFixed(1)}`);
  check("其他节点没有被带动位移", otherStable,
    `before=(${otherBoxBefore?.x.toFixed(1)},${otherBoxBefore?.y.toFixed(1)}) after=(${otherBoxAfter?.x.toFixed(1)},${otherBoxAfter?.y.toFixed(1)})`);
  check("拖动期间未整画布重建", mutTotal < 300, `mutations=${mutTotal}`);

  // ── 2. 开关：断电拨动可见 + 可拖动 ───────────────────────────────
  const sw = page.locator(".ff-switch").first();
  check("开关存在于画布", await sw.count() === 1);
  const powerOn = await page.locator(".ff-power.on").count();
  const textBefore = (await sw.locator(".ff-switch-text").innerText()).trim();

  await sw.locator(".ff-switch-btn").click();
  await page.waitForTimeout(350);
  const textAfter = (await sw.locator(".ff-switch-text").innerText()).trim();
  const onClass = await sw.evaluate(el => el.classList.contains("is-on"));
  check("断电时拨动开关可见（数字与高亮都变化）",
    textBefore !== textAfter && onClass,
    `电源=${powerOn ? "合" : "断"} ${textBefore}→${textAfter} is-on=${onClass}`);

  // 拖动开关：直接按在开关本体上（学生不会去对准 8px 的抓握条）
  const swNode = page.locator(".react-flow__node", { has: page.locator(".ff-switch") }).first();
  const swBox = await swNode.boundingBox();
  const bodyBox = await sw.boundingBox();
  const textBeforeDrag = (await sw.locator(".ff-switch-text").innerText()).trim();
  await page.mouse.move(bodyBox.x + bodyBox.width / 2, bodyBox.y + bodyBox.height * 0.7);
  await page.mouse.down();
  await page.mouse.move(bodyBox.x + bodyBox.width / 2 + 80, bodyBox.y + bodyBox.height * 0.7 + 50, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(500);
  const swBoxAfter = await swNode.boundingBox();
  const swMoved = Math.abs(swBoxAfter.x - swBox.x) > 30 || Math.abs(swBoxAfter.y - swBox.y) > 20;
  check("开关本体可被拖动移位", swMoved,
    `dx=${(swBoxAfter.x - swBox.x).toFixed(1)} dy=${(swBoxAfter.y - swBox.y).toFixed(1)}`);
  const textAfterDrag = (await sw.locator(".ff-switch-text").innerText()).trim();
  check("拖动开关不会误拨动", textBeforeDrag === textAfterDrag, `${textBeforeDrag}→${textAfterDrag}`);

  // 拖动后仍可拨动
  const t1 = (await sw.locator(".ff-switch-text").innerText()).trim();
  await sw.locator(".ff-switch-btn").click();
  await page.waitForTimeout(300);
  const t2 = (await sw.locator(".ff-switch-text").innerText()).trim();
  check("拖动后仍能正常拨动开关", t1 !== t2, `${t1}→${t2}`);

  check("无运行期错误", pageErrors.length === 0, pageErrors.join(" | ").slice(0, 200));
} finally {
  await browser.close();
}

const failed = results.filter(r => !r.passed);
console.log(`\n${results.length - failed.length}/${results.length} 通过`);
if (failed.length) { console.log("失败项："); failed.forEach(f => console.log(` - ${f.name} ${f.detail}`)); process.exit(1); }
