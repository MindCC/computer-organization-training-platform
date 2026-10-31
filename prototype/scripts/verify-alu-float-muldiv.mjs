import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";

const require = createRequire("E:/workspace/composition-principle-platform/prototype/package.json");
const { chromium } = require("playwright");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const url = process.env.ALU_DEMO_URL ?? pathToFileURL(path.join(root, "public/demos/alu.html")).href;
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
page.setDefaultTimeout(10000);

async function playCurrentToEnd() {
  await page.locator("#fmdReset").click();
  await page.locator("#fmdPlay").click();
  await page.waitForFunction(() => window.__floatMDState.idx === 5 && !window.__floatMDState.playing, null, { timeout: 12000 });
}

try {
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.locator("#speedRange").evaluate((input) => {
    input.value = "2.5";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });

  await page.locator("[data-mode=\"floatmuldiv\"]").click();
  assert.equal(await page.locator("#stage .stage-title h2").innerText(), "浮点乘除运算");
  assert.equal(await page.locator(".pipe-six .pipe-chip").count(), 6);
  assert(await page.locator("#presetList .preset-btn").count() >= 2);
  assert(await page.locator("#fmdPlay").isVisible());
  assert(await page.locator("#fmdNext").isVisible());
  assert(await page.locator("#fmdReset").isVisible());
  console.log("PASS 浮点乘除模式可进入，预设与播放/单步/重置控件完整");

  await page.locator("#presetList .preset-btn").filter({ hasText: "1.5 × 2.5" }).click();
  await playCurrentToEnd();
  const multiplication = await page.evaluate(() => {
    const r = window.__floatMDState.result;
    return { bits: r.bits, value: r.value, exact: r.exact, domBits: document.getElementById("fmdResult").dataset.resultBits, domValue: document.getElementById("fmdResultValue").textContent };
  });
  assert.equal(multiplication.exact, 3.75);
  assert.equal(multiplication.value, 3.75);
  assert.equal(multiplication.bits, "010001110000");
  assert.equal(multiplication.domBits, multiplication.bits);
  assert.equal(multiplication.domValue, "3.75");
  console.log("PASS 浮点乘法自动播放完成：1.5 × 2.5 = 3.75，位串与 DOM 一致");

  await page.locator("#fmdReset").click();
  assert.equal(await page.evaluate(() => window.__floatMDState.idx), 0);
  await page.locator("#fmdNext").click();
  assert.equal(await page.evaluate(() => window.__floatMDState.idx), 1);
  await page.locator("#fmdPrev").click();
  assert.equal(await page.evaluate(() => window.__floatMDState.idx), 0);
  console.log("PASS 浮点乘法单步与重置状态正确");

  await page.locator("#presetList .preset-btn").filter({ hasText: "5.0 ÷ 2.0" }).click();
  await playCurrentToEnd();
  const division = await page.evaluate(() => {
    const r = window.__floatMDState.result;
    return { bits: r.bits, value: r.value, exact: r.exact, domBits: document.getElementById("fmdResult").dataset.resultBits, domValue: document.getElementById("fmdResultValue").textContent };
  });
  assert.equal(division.exact, 2.5);
  assert.equal(division.value, 2.5);
  assert.equal(division.bits, "010000100000");
  assert.equal(division.domBits, division.bits);
  assert.equal(division.domValue, "2.5");
  console.log("PASS 浮点除法自动播放完成：5.0 ÷ 2.0 = 2.5，位串与 DOM 一致");

  const rounding = await page.evaluate(() => {
    const p = window.__alu.FLOAT_MD_PRESETS.find((item) => item.sub.includes("0.5 ULP"));
    const r = window.__alu.buildFloatMulDiv(p.op, window.__alu.encodeFloatNumber(p.a), window.__alu.encodeFloatNumber(p.b));
    return { fraction: r.roundFraction, mant: r.mant, value: r.value, exact: r.exact };
  });
  assert.equal(rounding.fraction, 0.5);
  assert.equal(rounding.mant % 2, 0);
  assert.equal(rounding.value, 1.515625);
  assert.notEqual(rounding.value, rounding.exact);
  console.log("PASS 0.5 ULP 中点取偶规则由统一计算核心执行");

  await page.locator("#fmdA").fill("1.5");
  await page.locator("#fmdOp").selectOption("div");
  await page.locator("#fmdB").fill("1.25");
  await page.locator("#fmdApply").click();
  await page.locator("#fmdNext").click();
  await page.locator("#fmdNext").click();
  await page.locator("#fmdNext").click();
  await page.locator("#fmdNext").click();
  await page.locator("#fmdNext").click();
  assert.equal(await page.evaluate(() => window.__floatMDState.result.value), 1.203125);
  assert.equal(await page.locator("#fmdResultValue").innerText(), "1.203125");
  console.log("PASS 用户可修改操作数与运算，显示结果实时重算");

  const quizProblems = await page.evaluate(() => {
    const problems = [];
    for (const type of ["floatmul", "floatdiv"]) {
      for (let i = 0; i < 80; i++) {
        const q = generateQuestion(type);
        const op = type === "floatmul" ? "mul" : "div";
        const r = window.__alu.buildFloatMulDiv(op, q.aBits, q.bBits);
        const a = window.__alu.decodeFloat(q.aBits).value;
        const b = window.__alu.decodeFloat(q.bBits).value;
        const exact = op === "mul" ? a * b : a / b;
        const correct = q.choices[q.answer];
        const ulp = Math.pow(2, r.E - window.__alu.FMT.bias - window.__alu.FMT.fracBits);
        if (!correct.startsWith(r.bits + "₂")) problems.push(`${type} ${i}: 答案位串不一致`);
        if (q.choices.length !== 4 || new Set(q.choices).size !== 4) problems.push(`${type} ${i}: 选项不唯一`);
        if (Math.abs(r.exact - exact) > 1e-12) problems.push(`${type} ${i}: 操作数或精确值不一致`);
        if (Math.abs(r.value - exact) > ulp / 2 + 1e-12) problems.push(`${type} ${i}: 超出 0.5 ULP`);
        if (window.__alu.decodeFloat(r.bits).value !== r.value) problems.push(`${type} ${i}: 还原值不一致`);
        if (!q.explain.includes(r.bits) || !q.explain.includes("就近舍入")) problems.push(`${type} ${i}: 解析未使用同一计算结果`);
      }
    }
    return problems;
  });
  assert.deepEqual(quizProblems, []);
  console.log("PASS 160 道随机浮点乘/除题的答案、选项、解析与 0.5 ULP 界自洽");

  await page.evaluate(() => {
    window.__quizReports = [];
    window.__platformLink = {
      recordQuestionShown() {},
      recordQuizAnswer(isCorrect, question, selected) {
        window.__quizReports.push({ isCorrect, type: question.type, selected, answer: question.answer });
      },
    };
    window.__forceQuizType = "floatmul";
  });
  await page.locator("[data-mode=\"quiz\"]").click();
  for (const type of ["floatmul", "floatdiv"]) {
    await page.evaluate((forced) => {
      window.__forceQuizType = forced;
      startQuizRound();
    }, type);
    assert.equal(await page.evaluate(() => window.__quizState.current.type), type);
    assert.match(await page.locator("#quizPrompt").innerText(), /12 位浮点格式/);
    await page.evaluate(() => document.querySelector(`.quiz-choice[data-idx="${window.__quizState.current.answer}"]`).click());
    await page.locator("#quizSubmit").click();
    assert.match(await page.locator("#quizFeedback").getAttribute("class"), /\bok\b/);
  }
  const reports = await page.evaluate(() => window.__quizReports);
  assert.equal(reports.length, 2);
  assert.deepEqual(reports.map((report) => report.type), ["floatmul", "floatdiv"]);
  assert(reports.every((report) => report.isCorrect && report.selected === report.answer));
  console.log("PASS 练习模式可出浮点乘法和除法题，并通过 recordQuizAnswer 正确上报");

  for (const mode of ["multiply", "booth", "divide", "float"]) {
    await page.locator(`[data-mode="${mode}"]`).click();
    assert(await page.locator("#stage .stage-title h2").isVisible());
  }
  assert.deepEqual(errors, []);
  console.log("PASS 原有四种演示模式仍可进入，浏览器无运行期错误");
  console.log("PASS verify-alu-float-muldiv.mjs 全部验收通过");
} finally {
  await browser.close();
}
