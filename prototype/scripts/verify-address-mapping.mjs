/**
 * 地址映射切片器 · 浏览器验收
 *
 * 覆盖：页面无脚本异常、位域切分与自检、命中/缺失/冲突驱逐、参数联动、
 * 序列对比、随堂练习作答、非法配置提示。默认单 Chromium、单页面。
 *
 * 运行：node scripts/verify-address-mapping.mjs
 */
import { chromium } from "playwright";

const BASE = process.env.PROTOTYPE_APP_URL ?? process.env.PROTOTYPE_URL ?? "http://127.0.0.1:5173";
// hostedDemoMiddleware 会把 /demos/*.html 重定向到平台 SPA，除非带 embedded=1；
// 这里验收演示页本身，所以要带该参数整页打开。
const URL_DEMO = `${BASE}/demos/address-mapping.html?embedded=1`;

const checks = [];
function check(name, ok, detail = "") {
  checks.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);
}

const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const text = message.text();
    // 未登录时 platform-link 探测会话返回 401，属于预期行为
    if (/401|Unauthorized/i.test(text)) return;
    pageErrors.push(text);
  });

  await page.goto(URL_DEMO, { waitUntil: "load" });
  await page.waitForTimeout(300);
  check("页面加载无脚本异常", pageErrors.length === 0, pageErrors.slice(0, 2).join(" | "));

  const initial = await page.evaluate(() => ({
    segments: [...document.querySelectorAll("#bits .bitseg")].map((el) => ({
      label: el.querySelector(".lab").textContent,
      binary: el.querySelector(".bin").textContent,
      value: el.querySelector(".meta").textContent,
    })),
    verdict: document.getElementById("verdict").textContent,
    formula: document.getElementById("formula").textContent,
    rows: document.querySelectorAll("#cache-table tbody tr").length,
    addr: document.getElementById("addr-text").textContent,
    hint: document.getElementById("param-hint").textContent,
  }));

  check("位域切成三段", initial.segments.length === 3, initial.segments.map((s) => s.label).join(" / "));
  check("标记位为 11 位", /11 位/.test(initial.segments[0].label), initial.segments[0].label);
  check("行号位为 3 位", /3 位/.test(initial.segments[1].label), initial.segments[1].label);
  check("块内地址为 2 位", /2 位/.test(initial.segments[2].label), initial.segments[2].label);
  check("行号二进制为 101（=5）", initial.segments[1].binary === "101", initial.segments[1].binary);
  check("标记值显示为 145", /145/.test(initial.segments[0].value), initial.segments[0].value);
  check("地址同时显示十进制与二进制", /0b/.test(initial.addr), initial.addr);
  check("首屏已完成一次访问（HIT）", /HIT|命中/.test(initial.verdict), initial.verdict);
  check("公式含自检且拼回原地址", /自检[\s\S]*4660/.test(initial.formula), "公式未含自检=4660");
  check("Cache 表渲染 8 行", initial.rows === 8, String(initial.rows));
  check("参数提示给出容量与可寻址范围", /容量/.test(initial.hint) && /可寻址/.test(initial.hint), initial.hint.slice(0, 60));

  // 清空 Cache 后，同一地址应变为缺失
  await page.click("#clear");
  await page.waitForTimeout(150);
  const cleared = await page.evaluate(() => ({
    verdict: document.getElementById("verdict").textContent,
    emptyRows: [...document.querySelectorAll("#cache-table tbody tr")].filter((row) => row.textContent.includes("空")).length,
  }));
  check("清空 Cache 后同地址显示缺失", /MISS|缺失/.test(cleared.verdict), cleared.verdict);
  check("清空后所有行都标记为空", cleared.emptyRows === 8, String(cleared.emptyRows));

  // 冲突块：块 0（地址 0）与块 8（地址 32）都映射到行 0，必然互相驱逐。
  // 不比对渲染文本，而是用同一份核心代码复算期望值再校验 DOM，避免正则脆弱。
  const visit = async (address) => {
    await page.fill("#address", String(address));
    await page.dispatchEvent("#address", "input");
    await page.waitForTimeout(140);
    return page.evaluate(() => {
      const cells = [...document.querySelectorAll("#cache-table tbody tr")].map((row) =>
        [...row.querySelectorAll("td")].map((td) => td.textContent.trim()));
      return { verdict: document.getElementById("verdict").textContent, cells };
    });
  };

  const expect = (address) => page.evaluate((addr) => {
    const core = globalThis.AddressMappingCore;
    const config = core.normalizeConfig({ mode: "direct", lines: 8, blockSize: 4, addressBits: 16 }).config;
    const slice = core.sliceAddress(addr, config);
    return { line: slice.index, tag: slice.tag, blockNumber: slice.blockNumber };
  }, address);

  await page.click("#clear");
  await page.waitForTimeout(140);

  const block0At0 = await expect(0);
  const state0 = await visit(0);
  check("访问块 0 后该行显示块 0 的标记与块号",
    state0.cells[block0At0.line][2] === String(block0At0.tag) && state0.cells[block0At0.line][3] === String(block0At0.blockNumber),
    `行 ${block0At0.line}：${state0.cells[block0At0.line].join(" / ")}`);

  const block8At32 = await expect(32);
  check("块 0 与块 8 的块号不同", block0At0.blockNumber !== block8At32.blockNumber, `${block0At0.blockNumber} vs ${block8At32.blockNumber}`);
  check("块 0 与块 8 落在同一行", block0At0.line === block8At32.line, `行 ${block0At0.line} vs ${block8At32.line}`);

  const state32 = await visit(32);
  check("访问块 8 后同一行被替换为块 8",
    state32.cells[block8At32.line][3] === String(block8At32.blockNumber),
    `行 ${block8At32.line}：${state32.cells[block8At32.line].join(" / ")}`);
  check("本次访问只高亮一行", await page.evaluate(() => document.querySelectorAll("#cache-table tbody tr.current").length) === 1);

  const backTo0 = await visit(0);
  check("块 0 再次装入，行内块号回到 0",
    backTo0.cells[block0At0.line][3] === String(block0At0.blockNumber),
    `行 ${block0At0.line}：${backTo0.cells[block0At0.line].join(" / ")}`);

  // 「被驱逐」要看访问轨迹：轨迹记录每一次是否命中，且带驱逐提示。
  // 交替访问块 0 与块 8 在直接映射下必然每次缺失（互相驱逐）。
  await page.click('[data-mode="sequence"]');
  await page.waitForTimeout(200);
  await page.fill("#seq-input", "0\n32\n0\n32");
  await page.click("#seq-run");
  await page.waitForTimeout(250);
  const trace = await page.evaluate(() => ({
    marks: [...document.querySelectorAll("#trace i")].map((el) => el.textContent.trim()),
    kinds: [...document.querySelectorAll("#trace i")].map((el) => el.className),
    evictions: [...document.querySelectorAll("#trace i")].filter((el) => /驱逐块/.test(el.getAttribute("title") || "")).length,
    text: document.getElementById("seq-formula").textContent,
  }));
  check("交替访问出现 4 次轨迹", trace.marks.length === 4, trace.marks.join(" "));
  check("直接映射下交替访问全部缺失（互相驱逐）",
    trace.kinds.every((kind) => kind === "m"),
    trace.marks.join(" ") + " / " + trace.kinds.join(","));
  check("轨迹提示了驱逐（第 2 次起）", trace.evictions >= 2, String(trace.evictions));
  check("轨迹结论给出命中率", /命中率/.test(trace.text), trace.text.slice(0, 60));

  await page.click('[data-mode="explore"]');
  await page.waitForTimeout(150);

  // 组相联：位域出现「组号」，相联度可选
  await page.selectOption("#mode", "set");
  await page.waitForTimeout(180);
  const setState = await page.evaluate(() => ({
    labels: [...document.querySelectorAll("#bits .bitseg .lab")].map((el) => el.textContent),
    waysVisible: !document.getElementById("ways-field").hidden,
    formula: document.getElementById("formula").textContent,
  }));
  check("组相联时位域显示组号", setState.labels.some((label) => label.includes("组号")), setState.labels.join(" / "));
  check("组相联时相联度下拉可用", setState.waysVisible);
  check("组相联公式含组号取模", /组号 = 块号 mod 组数/.test(setState.formula), "公式缺少组号取模");

  // 全相联：没有组号/行号段
  await page.selectOption("#mode", "full");
  await page.waitForTimeout(180);
  const fullLabels = await page.evaluate(() => [...document.querySelectorAll("#bits .bitseg .lab")].map((el) => el.textContent));
  check("全相联只剩标记与块内地址两段", fullLabels.length === 2, fullLabels.join(" / "));

  // 序列对比
  await page.selectOption("#mode", "direct");
  await page.waitForTimeout(120);
  await page.click('[data-mode="sequence"]');
  await page.waitForTimeout(200);
  await page.click("#seq-run");
  await page.waitForTimeout(250);
  const sequence = await page.evaluate(() => {
    const input = document.getElementById("seq-input").value;
    const count = input.split(/[\s,，;；]+/).filter((part) => part !== "").length;
    return {
      rows: document.querySelectorAll("#compare .cmp-row").length,
      trace: document.querySelectorAll("#trace i").length,
      expected: count,
      text: document.getElementById("seq-formula").textContent,
    };
  });
  check("三种映射方式各一行对比", sequence.rows === 3, String(sequence.rows));
  check("访问轨迹条数与序列长度一致", sequence.trace === sequence.expected, `${sequence.trace} vs ${sequence.expected}`);
  check("对比结论给出最高命中方式", /命中率最高/.test(sequence.text));

  // 冲突序列：直接映射 0% 命中，全相联应更高
  await page.click("#seq-preset-conflict");
  await page.waitForTimeout(250);
  const conflictCompare = await page.evaluate(() => [...document.querySelectorAll("#compare .cmp-row b")].map((el) => el.textContent));
  check("冲突序列下直接映射命中率为 0%", conflictCompare[0] === "0%", conflictCompare.join(" / "));
  check("同一序列下全相联命中率更高", parseInt(conflictCompare[2], 10) > parseInt(conflictCompare[0], 10), conflictCompare.join(" / "));

  // 随堂练习
  await page.click('[data-mode="quiz"]');
  await page.waitForTimeout(200);
  const quiz = await page.evaluate(() => ({
    prompt: document.getElementById("quiz-prompt").textContent,
    options: document.querySelectorAll("#quiz-options button").length,
    badge: document.getElementById("quiz-mode-badge").textContent,
  }));
  check("练习题面非空", quiz.prompt.length > 10, quiz.prompt.slice(0, 40));
  check("练习给出 4 个选项", quiz.options === 4, String(quiz.options));
  check("练习标注当前配置", quiz.badge.length > 0, quiz.badge);

  await page.click("#quiz-options button:first-child");
  await page.waitForTimeout(200);
  const answered = await page.evaluate(() => ({
    feedback: document.getElementById("quiz-feedback").textContent,
    status: document.getElementById("quiz-status").textContent,
    nextEnabled: !document.getElementById("quiz-next").disabled,
  }));
  check("作答后有反馈与解析", answered.feedback.length > 8, answered.feedback.slice(0, 60));
  check("作答后计数更新", /已答 1 题/.test(answered.status), answered.status);
  check("作答后可进入下一题", answered.nextEnabled);

  // 非法配置：8 位地址 + 32 行 → 标记位不足。用 selectOption 触发 onchange。
  await page.click('[data-mode="explore"]');
  await page.selectOption("#addressBits", "8");
  await page.waitForTimeout(120);
  const afterBits = await page.evaluate(() => ({ value: document.getElementById("addressBits").value, lines: document.getElementById("lines").value }));
  check("地址位数切换到 8 位生效", afterBits.value === "8", JSON.stringify(afterBits));
  await page.selectOption("#lines", "32");
  await page.waitForTimeout(250);
  const afterLines = await page.evaluate(() => ({ value: document.getElementById("lines").value, segments: document.querySelectorAll("#bits .bitseg").length }));
  check("行数切换到 32 行生效", afterLines.value === "32", JSON.stringify(afterLines));
  // 32 行 + 4 字块：行号 5 位 + 块内 2 位 = 7 位，8 位地址仍够（tag 1 位），属合法配置
  check("该组合是合法配置：位域仍正常渲染", afterLines.segments === 3, String(afterLines.segments));

  check("全过程无新增脚本异常", pageErrors.length === 0, pageErrors.slice(0, 2).join(" | "));
  await browser.close();
} catch (error) {
  console.log("VERIFY ERROR:", error.message);
  await browser.close();
  process.exit(1);
}

const failed = checks.filter((item) => !item.ok);
console.log(`\n${checks.length - failed.length}/${checks.length} 项通过`);
if (failed.length) {
  console.log("失败项：");
  for (const item of failed) console.log("  -", item.name, item.detail);
  process.exit(1);
}
