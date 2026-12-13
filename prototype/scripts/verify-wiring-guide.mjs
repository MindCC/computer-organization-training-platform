/**
 * 接线指引验收（讲义操作模式）：
 *  A. 侧栏两个页签：接线指引 / 讲义步骤；
 *  B. 进入实验默认就停在接线指引：器件已由讲义摆好，学生一根一根照做，接上就自动打勾；
 *  C. 四个实验都要有可用的指引。
 *
 * 该功能只在「讲义操作」里出现——学生没有自由接线练习入口。
 */
import { chromium } from "playwright";

const BASE_URL = process.env.QA_BASE_URL ?? "http://127.0.0.1:5173";
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, passed: Boolean(ok), detail });
  console.log(`${ok ? "✔" : "✖"} ${name}${detail ? ` — ${detail}` : ""}`);
};

const browser = await chromium.launch({ headless: true });

async function enterLab(page, lab = "运算器组成") {
  await page.goto(`${BASE_URL}/`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await page.getByRole("button", { name: /学生演示/ }).click();
  await page.waitForTimeout(2500);
  await page.getByRole("button", { name: "开始第一个实验" }).click();
  await page.waitForTimeout(2500);
  await page.getByText("讲义实验").first().click();
  await page.waitForTimeout(700);
  await page.getByText(lab).first().click();
  await page.waitForTimeout(4000);
}

try {
  /* ---------------- A. 只有讲义操作，指引页签在 ---------------- */
  {
    const page = await (await browser.newContext({ viewport: { width: 1600, height: 950 } })).newPage();
    const errs = [];
    page.on("pageerror", (error) => errs.push(String(error)));
    await enterLab(page);

    check("没有「自由接线练习」入口", (await page.getByRole("button", { name: "自由接线练习" }).count()) === 0);

    const tabs = page.locator(".ff-pane-tabs button");
    check("侧栏有「接线指引」页签", (await tabs.count()) === 2 && /接线指引/.test(await tabs.first().innerText()), (await tabs.first().innerText()).trim());
    const guide = page.locator(".ff-guide");
    const total = Number(await guide.getAttribute("data-guide-total"));
    check("指引把参考电路拆成逐根步骤", total > 20, `${total} 根`);
    check("步骤分组可折叠（默认只开下一组）", (await page.locator(".ff-guide-group").count()) > 3 && (await page.locator(".ff-guide-group.is-open").count()) === 1,
      `组=${await page.locator(".ff-guide-group").count()} 展开=${await page.locator(".ff-guide-group.is-open").count()}`);

    await page.getByRole("button", { name: "在画布上指出来" }).click();
    await page.waitForTimeout(900);
    check("点「指出来」会在画布画出虚影走线", (await page.locator(".ff-guide-wire").count()) === 1);
    check("并圈出要连的两个引脚", (await page.locator(".ff-handle-guide").count()) === 2);
    check("讲义操作无运行期错误", errs.length === 0, errs.join(" | ").slice(0, 160));
    await page.screenshot({ path: "qa-artifacts/wiring-guide-guided.png" });
    await page.context().close();
  }

  /* ---------------- B. 默认停在接线指引，接一根就勾一根 ---------------- */
  {
    const page = await (await browser.newContext({ viewport: { width: 1600, height: 950 } })).newPage();
    const errs = [];
    page.on("pageerror", (error) => errs.push(String(error)));
    await enterLab(page);

    const guide = page.locator(".ff-guide");
    check("进实验默认就打开接线指引", (await guide.count()) === 1);
    const total = Number(await guide.getAttribute("data-guide-total"));
    check("一开始一根都没接", Number(await guide.getAttribute("data-guide-progress")) === 0, `共 ${total} 根`);

    const nodes = await page.locator(".react-flow__node").count();
    check("器件已由讲义摆上画布，学生只需接线", nodes > 10, `器件=${nodes}`);

    const endpoints = await page.evaluate(() => {
      const card = document.querySelector(".ff-guide-next");
      return { from: card?.getAttribute("data-guide-from"), to: card?.getAttribute("data-guide-to"), step: card?.getAttribute("data-guide-next") };
    });
    check("给出「下一步」是哪两个脚", Boolean(endpoints.from && endpoints.to), `${endpoints.from} ⟷ ${endpoints.to}`);

    await page.getByRole("button", { name: "在画布上指出来" }).click();
    await page.waitForTimeout(900);
    check("画出虚影走线并圈出两个引脚",
      (await page.locator(".ff-guide-wire").count()) === 1 && (await page.locator(".ff-handle-guide").count()) === 2);

    const [fromComp, fromPin] = endpoints.from.split("#");
    const [toComp, toPin] = endpoints.to.split("#");
    const a = await page.locator(`.react-flow__node[data-id="${fromComp}"] .ff-handle[data-handleid="${fromPin}"]`).boundingBox();
    const b = await page.locator(`.react-flow__node[data-id="${toComp}"] .ff-handle[data-handleid="${toPin}"]`).boundingBox();
    check("这一步的两个引脚都在画布上", Boolean(a && b));

    if (a && b) {
      await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
      await page.mouse.down();
      await page.mouse.move(a.x + a.width / 2 + 8, a.y + a.height / 2 + 8, { steps: 3 });
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 14 });
      await page.mouse.up();
      await page.waitForTimeout(1200);
      const progressAfter = Number(await page.locator(".ff-guide").getAttribute("data-guide-progress"));
      const doneFlag = await page.locator(`[data-guide-step="${endpoints.step}"]`).getAttribute("data-guide-done");
      check("学生真接上后进度 +1", progressAfter === 1, `进度=${progressAfter}`);
      check("刚接完的那一步自动打勾", doneFlag === "true", `data-guide-done=${doneFlag}`);
      check("下一根自动换新", (await page.locator(".ff-guide-next").getAttribute("data-guide-next")) !== endpoints.step);
    }

    await page.screenshot({ path: "qa-artifacts/wiring-guide-practice.png" });

    // 点某一步 → 画布定位到那两个器件并虚拟走线
    const stepButtons = page.locator(".ff-guide-step");
    if (await stepButtons.count() > 2) {
      await stepButtons.nth(2).click();
      await page.waitForTimeout(800);
      check("点任意一步都能在画布上指出来", (await page.locator(".ff-guide-wire").count()) === 1);
    }

    // 载入参考电路 → 指引一次拉满，并自动切到「讲义步骤」继续做操作
    await page.getByRole("button", { name: "载入讲义参考电路" }).first().click();
    await page.waitForTimeout(2500);
    const tabText = await page.locator(".ff-pane-tabs button").first().innerText();
    const full = Number((tabText.match(/(\d+)\/(\d+)/) ?? [])[1]);
    check("载入参考电路后指引全部打勾", full === total, `${full}/${total}（页签：${tabText.replace(/\s+/g, " ")}）`);
    const activeTab = (await page.locator('.ff-pane-tabs button[aria-selected="true"]').innerText()).trim();
    check("接完线自动切到讲义步骤", /讲义步骤/.test(activeTab), activeTab);
    await page.locator(".ff-pane-tabs button").first().click();
    await page.waitForTimeout(500);
    check("接线完成有明确提示", (await page.locator("[data-guide-complete]").count()) === 1);
    check("讲义操作无运行期错误", errs.length === 0, errs.join(" | ").slice(0, 160));
    await page.screenshot({ path: "qa-artifacts/wiring-guide-complete.png" });
    await page.context().close();
  }

  /* ---------------- C. 四个实验都要有可用的指引 ---------------- */
  for (const lab of ["运算器组成", "双端口存储器", "数据通路", "CPU组成"]) {
    const page = await (await browser.newContext({ viewport: { width: 1600, height: 950 } })).newPage();
    try {
      await enterLab(page, lab);
      const guide = page.locator(".ff-guide");
      const total = Number(await guide.getAttribute("data-guide-total"));
      const groups = await page.locator(".ff-guide-group").count();
      const nodes = await page.locator(".react-flow__node").count();
      check(`[${lab}] 指引可用`, total > 20 && groups > 1 && nodes > 5,
        `步骤=${total} 分组=${groups} 器件=${nodes}`);
      const names = await page.locator(".ff-guide-step .ff-guide-pair-mini").first().innerText().catch(() => "");
      check(`[${lab}] 第一步写清了哪两个引脚`, /⟷/.test(names), names.replace(/\n+/g, " "));
    } finally {
      await page.context().close();
    }
  }

} finally {
  await browser.close();
}

const failed = results.filter(item => !item.passed);
console.log(`\n${results.length - failed.length}/${results.length} 通过`);
if (failed.length) {
  console.log("失败项：");
  failed.forEach(item => console.log(` - ${item.name} ${item.detail}`));
  process.exit(1);
}
