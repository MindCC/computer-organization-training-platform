import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { PDFParse } from "pdf-parse";
import JSZip from "jszip";
import { DOMParser } from "@xmldom/xmldom";
import sharp from "sharp";
import { chromium, expect } from "@playwright/test";
import { gotoApp, fillLoginForm, submitLoginForm } from "./lib/qaLogin.mjs";
import { COURSE_LAB_MENU } from "./lib/qaCourseLab.mjs";
import { createCourseLabRecording } from "./lib/courseLabRecording.mjs";
import { CPU_REPORT_ROWS } from "../src/labs/courseLabReplay.js";
import { DATAPATH_ANSWER_KEY } from "../src/labs/datapathLab.js";
import { blueprintOf } from "../src/labs/freeform/engine.js";
import { courseCanvasPreset, DATAPATH_CONTROL_SWITCHES } from "../src/labs/freeform/presets.js";

const base = process.env.PROTOTYPE_APP_URL ?? "http://127.0.0.1:5173";
const artifacts = path.resolve(process.env.QA_ARTIFACT_DIR ?? "qa-artifacts", "course-lab-production");
await mkdir(artifacts, { recursive: true });
const recording = process.env.QA_COURSE_LAB_RECORD === "1";
const keepAluLayout = process.env.QA_ALU_KEEP_LAYOUT === "1";
if (recording && !process.env.QA_VIDEO_FFMPEG) throw new Error("请通过 QA_VIDEO_FFMPEG 指定 FFmpeg。");
const viewport = process.env.QA_LAB_LAPTOP === "1" ? { width: 1366, height: 768 } : { width: 1600, height: 1080 };
let browser;
try { browser = await chromium.launch({ channel: "msedge", headless: true, slowMo: recording ? 95 : 0 }); }
catch { browser = await chromium.launch({ headless: true }); }
const page = await browser.newPage({ viewport });
const teacher = await browser.newPage({ viewport });
const studentVideo = await createCourseLabRecording(page, artifacts, "01-元件画布四项实验", recording);
const teacherVideo = await createCourseLabRecording(teacher, artifacts, "02-教师端实验进度", recording);
const mark = studentVideo.mark;
const errors = [];
page.on("pageerror", error => errors.push(error.message));
const lab = page.locator(".course-lab");
const control = id => lab.locator(`[data-device-id="${id}"] button`);
const timerStatus = lab.locator('[data-device-id="T1"]').getByRole("status");
const switchTo = async (id, value) => {
  if ((await control(id).getAttribute("aria-pressed") === "true") !== Boolean(value)) await control(id).click();
};
const switches = async (prefix, value, count = 8) => {
  for (let bit = count - 1; bit >= 0; bit--) await switchTo(prefix + bit, (value >> bit) & 1);
};
const measurement = lab.locator(".cl-hero-stats > div").nth(2);
const bus = lab.locator(".cl-hero-stats > div").nth(1);
const tutorial = lab.getByRole("complementary", { name: "实验教程" });
const nextStep = () => tutorial.getByRole("button", { name: "下一步", exact: true }).click();
const trial = tutorial.locator("[data-probe]");
async function predict(choice) {
  await trial.getByRole("button", { name: choice, exact: true }).click();
  await expect(trial.getByRole("status")).not.toContainText("和预测");
}
async function verifyTrial(text, correct = true) {
  await expect(trial.getByRole("status")).toContainText(correct ? "和预测一致" : "和预测不同");
  await expect(trial.getByRole("status")).toContainText(text);
}
const completion = lab.getByRole("dialog", { name: "实验提交成功" });
const reportList = teacher.getByRole("region", { name: "讲义实验提交" });
const aluCell = reportList.getByRole("row").filter({ hasText: "demo2026001" }).getByRole("cell").first();
const labels = ["ALU", "6116", "数据通路", "CPU"];
const reportTitles = ["运算器组成", "双端口存储器", "数据通路", "CPU组成与机器指令的执行实验"];
const fullStudentName = "演示学生1";

async function openTeacher(classId) {
  await gotoApp(teacher, base);
  const credentials = { username: process.env.TEACHER_USERNAME ?? "teacher", password: process.env.TEACHER_PASSWORD ?? "ChangeMe123!" };
  await fillLoginForm(teacher, credentials);
  await teacher.locator('[data-login-role="teacher"]').click();
  await fillLoginForm(teacher, credentials);
  await submitLoginForm(teacher);
  await teacher.getByRole("combobox", { name: "当前班级" }).selectOption(classId);
  await teacher.getByRole("button", { name: "教学活动", exact: true }).click();
  await teacher.getByText("课程建设与项目评价", { exact: true }).click();
}

async function checkProgress(text) {
  await expect.poll(async () => {
    const response = teacher.waitForResponse(r => r.url().endsWith("/course-lab-reports") && r.request().method() === "GET");
    await reportList.getByRole("button", { name: "刷新实验进度" }).click();
    await response;
    return aluCell.textContent();
  }, { timeout: 12000 }).toContain(text);
}

async function plugWire(wire) {
  const handle = end => lab.locator(`[data-device-id="${end.comp}"] [data-handleid="${end.pin}"]`);
  const from = handle(wire.a);
  const to = handle(wire.b);
  const edges = lab.locator(".react-flow__edge");
  const count = await edges.count();
  await from.scrollIntoViewIfNeeded();
  const a = await from.boundingBox(), b = await to.boundingBox();
  assert.ok(a && b);
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 16 });
  await page.mouse.up();
  await expect(edges, `${wire.a.comp}#${wire.a.pin} → ${wire.b.comp}#${wire.b.pin}`).toHaveCount(count + 1);
}

async function unplugWire(wire) {
  const edge = lab.getByTestId(`rf__edge-${wire.id}`);
  await edge.focus();
  await page.keyboard.press("Enter");
  await expect(edge).toHaveClass(/selected/);
  await page.keyboard.press("Delete");
  await expect(edge).toHaveCount(0);
}

async function startIndependent() {
  await lab.getByRole("button", { name: "开始独立练习" }).click();
  return lab.getByRole("complementary", { name: "独立练习" });
}

async function completeIndependent(panel, label, value, choice) {
  const field = panel.getByLabel(label);
  await expect(field).toHaveValue("");
  await field.fill(value);
  await panel.getByRole("button", { name: "核对独立练习" }).click();
  await expect(panel.getByRole("status")).toContainText("还没选故障判断");
  await panel.getByRole("radio", { name: choice }).check();
  await panel.getByRole("button", { name: "核对独立练习" }).click();
  await expect(panel.getByRole("status")).toContainText("已核对独立操作和实测结果");
}

async function alu() {
  const locate = id => lab.locator(`[data-device-id="${id}"]`).boundingBox();
  const [output, high, low, dr1, dr2, input, highLamp, highSwitch, controlBank] = await Promise.all(
    ["U245A", "ALU2", "ALU1", "DR1", "DR2", "U245S", "LED7", "SWD7", "SWS3"].map(locate),
  );
  assert.ok(highLamp.y < output.y && output.y < low.y && output.y < high.y && low.x < high.x);
  assert.ok(low.y < dr1.y && high.y < dr2.y && dr1.x < dr2.x && dr2.y < input.y && input.y < highSwitch.y);
  assert.ok(controlBank.x > high.x);
  const readLamps = () => lab.locator('[data-device-id^="LED"] .ff-led-lens').evaluateAll(lamps => {
    const digits = new Map(lamps.map(lamp => [lamp.closest("[data-device-id]").dataset.deviceId, lamp.textContent]));
    return Array.from({ length: 8 }, (_, i) => digits.get(`LED${7 - i}`)).join("");
  });
  const firstCell = lab.getByLabel("0001 算术输出", { exact: true });
  await expect(firstCell).toHaveValue("");
  const highBit = control("SWD7");
  const highBitPin = lab.locator('[data-device-id="SWD7"] .ff-handle');
  await expect(highBit.locator(".ff-switch-lever")).toHaveCSS("top", "18px");
  await expect(highBitPin).toHaveAttribute("title", /（0）/);
  await highBit.click();
  await expect(highBit.locator(".ff-switch-lever")).toHaveCSS("top", "4px");
  await expect(highBitPin).toHaveAttribute("title", /（1）/);
  await highBit.click();
  await mark("置数：直接拨画布上的 SW-BUS 和 SW7～SW0，再点击 P1、P2。", control("SWSW"));
  await switchTo("SWSW", 0);
  await switches("SWD", 0x65);
  const wire = courseCanvasPreset("dsvlab-alu").wires.find(({ a, b }) => a.comp === "P1" && b.comp === "DR1");
  await mark("先断开 P1→DR1.CP，再按 P1。即使拨码是 65H，DR1 仍然为 00H。");
  await unplugWire(wire);
  await control("P1").click();
  await expect(lab.getByText(/DR1 00H · DR2 00H/)).toBeAttached();
  await mark("把 P1 的输出重新接到 DR1 的 CP，再按 P1。现在 65H 才能锁存。");
  await plugWire(wire);
  await control("P1").click();
  await expect(lab.locator('[data-device-id="P1"]').getByRole("status")).toContainText("脉冲已发出");
  await expect(lab.getByText(/DR1 65H · DR2 00H/)).toBeAttached();
  await switches("SWD", 0xa7);
  await predict("也变成 A7H");
  await control("P2").click();
  await verifyTrial("DR1 65H，DR2 A7H", false);
  await expect(lab.locator('[data-device-id="P2"]').getByRole("status")).toContainText("脉冲已发出");
  await expect(lab.getByText(/DR1 65H · DR2 A7H/)).toBeAttached();
  await switchTo("SWSW", 1);
  await nextStep();
  await switchTo("SWALU", 0);
  assert.equal(await readLamps(), "01100101");
  await predict("加 1");
  await switchTo("SWC", 0);
  await verifyTrial("01100101 → 01100110");
  await page.screenshot({ path: path.join(artifacts, "运算器-进位预测.png") });
  await switchTo("SWC", 1);
  await nextStep();
  await mark("现在指示灯读回 65H。Cn=1、M=0、S=0000。");
  await switchTo("SWM", 1);
  await switches("SWS", 0b1010, 4);
  assert.equal(await readLamps(), "10100111");
  await mark("现在指示灯读回 A7H。M=1、S=1010。");
  await switchTo("SWM", 0);
  await switches("SWS", 9, 4);
  await predict("灭变亮");
  await switchTo("SWM", 1);
  await verifyTrial("00001100 → 00111101");
  await nextStep();
  for (const mode of [0, 1]) {
    await mark(mode ? "逐个拨动 S0～S3，采集 M=1 的逻辑结果。" : "逐个拨动 S0～S3，采集 M=0 的算术结果。", control("SWS0"));
    await switchTo("SWM", mode);
    for (let select = 0; select < 16; select++) {
      const setting = select ^ (select >> 1);
      await switches("SWS", setting, 4);
      const code = setting.toString(2).padStart(4, "0");
      const cell = lab.getByLabel(`${code} ${mode ? "逻辑" : "算术"}输出`, { exact: true });
      await expect(cell).toHaveValue("");
      const lights = await readLamps();
      assert.match(lights, /^[01]{8}$/);
      await cell.fill(lights);
    }
  }
  await expect(measurement).toContainText("32/33");
  await nextStep();
  await switchTo("SWM", 0);
  await switches("SWS", 0b0110, 4);
  await predict("改为 Cn=0");
  await switchTo("SWC", 0);
  await verifyTrial("10111101 → 10111110");
  await expect(tutorial.locator(".cl-lesson-plan summary")).toContainText("已验证 4/4");
  assert.equal(await readLamps(), "10111110");
  await lab.getByLabel("减法灯态", { exact: true }).fill(await readLamps());
  await expect(measurement).toContainText("33/33");

  // A14：三探针分别给读数，C/V 分栏同时可见
  const probes = lab.locator(".cl-alu-probes");
  await expect(probes).toBeVisible();
  await expect(probes).toContainText("低四位探针");
  await expect(probes).toContainText("高四位探针");
  await expect(probes).toContainText("进位探针");
  await expect(probes.locator("tbody tr")).toHaveCount(3);
  await expect(probes).toContainText("C=");
  await expect(probes).toContainText("V=");

  await expect(bus).toContainText("F7～F0");
  await expect(firstCell).toHaveValue("11100111");
  await firstCell.fill("00000000");
  await expect(firstCell).toHaveAttribute("aria-invalid", "false");
  if (!keepAluLayout) {
    const register = lab.locator('[data-device-id="DR1"] .ff-chip-name');
    const before = await register.boundingBox();
    await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
    await page.mouse.down();
    await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2 + 36, { steps: 8 });
    await page.mouse.up();
    await expect.poll(async () => (await register.boundingBox()).y - before.y).toBeGreaterThan(20);
  }
  const practice = await startIndependent();
  await switchTo("SWALU", 1);
  await switchTo("SWSW", 0);
  await switches("SWD", 0x3f);
  await control("P1").click();
  await switches("SWD", 0x13);
  await control("P2").click();
  await switchTo("SWSW", 1);
  await switchTo("SWALU", 0);
  await switchTo("SWC", 1);
  await switches("SWS", 9, 4);
  const observed = await readLamps();
  assert.equal(observed, "01010010");
  await completeIndependent(practice, "实测灯态（F7 到 F0）", observed, "关闭数据开关的总线输出，保留 ALU 输出");
}

async function verifyMemoryDragging() {
  const viewport = lab.locator(".react-flow__viewport");
  const viewTransform = () => viewport.evaluate(element => element.style.transform);
  const position = id => lab.locator(`[data-id="${id}"].react-flow__node`).evaluate(element => element.style.transform);
  const center = async locator => {
    const bounds = await locator.boundingBox();
    return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
  };
  const drag = async (locator, dx, dy) => {
    // Loading the preset animates back from the wiring guide. Wait for a stable hit target.
    await locator.hover();
    const { x, y } = await center(locator);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 10 });
    await page.mouse.up();
  };

  await lab.locator(".react-flow__controls-fitview").click();
  const bit = control("SWD4");
  const bitPin = lab.locator('[data-device-id="SWD4"] .ff-handle');
  const before = await position("SWD4");
  await drag(bit.locator(".ff-switch-lever"), 0, -18);
  await expect.poll(() => position("SWD4")).not.toBe(before);
  await expect(bit).toHaveAttribute("aria-pressed", "false");
  await bit.press("Space");
  await expect(bit).toHaveAttribute("aria-pressed", "true");
  await expect(bitPin).toHaveAttribute("title", /悬空/);
  await bit.click();
  await expect(bit).toHaveAttribute("aria-pressed", "false");
  await bit.click();
  const afterDrag = await position("SWD4");

  await drag(lab.locator('[data-device-id="SWD4"] .ff-switch-grip'), 34, -22);
  await expect.poll(() => position("SWD4")).not.toBe(afterDrag);
  await expect(bit).toHaveAttribute("aria-pressed", "true");
  const moved = await position("SWD4");

  const ram = lab.locator('[data-device-id="RAM1"] .ff-chip');
  const muted = lab.locator('[data-wire-muted="true"]');
  await bitPin.hover();
  await expect(muted.first()).toBeAttached();
  const { x, y } = await center(ram);
  const canvas = await lab.locator(".react-flow").boundingBox();
  await page.mouse.move(x, y);
  const beforePan = await viewTransform();
  const ramBefore = await position("RAM1");
  await page.mouse.down();
  await page.mouse.move(canvas.x + canvas.width - 7, y, { steps: 18 });
  await bitPin.dispatchEvent("pointermove", { buttons: 1, pointerId: 1 });
  await expect(muted).toHaveCount(0);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await viewTransform(), beforePan);
  await page.mouse.up();
  assert.notEqual(await position("RAM1"), ramBefore);
  assert.equal(await position("SWD4"), moved);
  await bitPin.hover();
  await expect(muted.first()).toBeAttached();
}

async function memory() {
  const startPractice = lab.getByRole("button", { name: "开始独立练习" });
  await expect(startPractice).toHaveCount(0);
  await expect(tutorial.getByRole("heading")).toHaveText("准备电路");
  await expect(lab.getByRole("img", { name: /^D0，高阻/ })).toBeVisible();
  await tutorial.getByRole("button", { name: "下一步" }).click();
  await expect(tutorial.getByRole("heading")).toHaveText("用 P2 选中 01H");
  await tutorial.getByRole("button", { name: "定位本步元件" }).click();
  await expect(lab.locator('[data-device-id="P2"]')).toHaveClass(/ff-node-guided/);
  await tutorial.getByRole("button", { name: "恢复全图" }).click();
  await expect(lab.locator('[data-device-id="P2"]')).not.toHaveClass(/ff-node-guided/);
  const predict = tutorial.getByRole("button", { name: "变成 11H", exact: true });
  await expect(predict).toBeDisabled();
  await switches("SWD", 1);
  await switchTo("SWE", 0);
  await control("P2").click();
  await predict.click();
  await expect(tutorial.getByRole("status")).not.toContainText("和预测不同");
  await tutorial.getByRole("link", { name: /现在拨起 SW4/ }).click();
  for (const id of ["SWD4", "AR", "LED4", "ALED4"]) {
    await expect(lab.locator(`[data-device-id="${id}"] .ff-node-beacon`)).toBeAttached();
  }
  await switchTo("SWD4", 1);
  await expect(tutorial.getByRole("status")).toContainText("总线 11H · AR 01H");
  await expect(tutorial.getByRole("status")).toContainText("和预测不同");
  await page.screenshot({ path: path.join(artifacts, "6116-地址锁存对照.png") });
  await tutorial.getByRole("button", { name: "下一步" }).click();
  await expect(tutorial.getByRole("heading")).toHaveText("用 P1 把 11H 写到 01H");
  await expect(tutorial.getByRole("status")).toContainText("01H 单元 20H");
  const address = async value => {
    await switchTo("SWCE", 1);
    await switches("SWD", value);
    await switchTo("SWE", 0);
    await control("P2").click();
    await switchTo("SWE", 1);
  };
  const write = async value => {
    await switchTo("SWOE", 1);
    await switches("SWD", value);
    await switchTo("SWE", 0);
    await switchTo("SWCE", 0);
    await control("P1").click();
    await switchTo("SWCE", 1);
    await switchTo("SWE", 1);
  };
  for (const [index, value] of [[1, 0x11], [2, 0x12], [3, 0x13]]) {
    const label = index.toString().padStart(2, "0");
    const digits = value.toString(16);
    if (index > 1) {
      await tutorial.getByRole("button", { name: "下一步" }).click();
      await expect(tutorial.getByRole("heading")).toHaveText(`把 ${digits}H 写到 ${label}H`);
      const help = tutorial.locator(".cl-step-help");
      await expect(help.locator("ol")).toBeHidden();
      await help.locator("summary").click();
      await expect(help.getByRole("link", { name: "P2", exact: true })).toBeVisible();
      await expect(help.getByRole("link", { name: "P1", exact: true })).toBeVisible();
      if (index === 2) await page.screenshot({ path: path.join(artifacts, "6116-跟着做-写02H.png") });
    }
    await mark(`把 ${index} 送上总线后点 P2 锁住 AR，再点 P1 写入 ${value.toString(16)}H。`, control("P2"));
    if (index > 1) await address(index);
    await expect(lab.locator('[data-device-id="AR"]')).toContainText(`Q=${label}H`);
    await write(value);
    if (index === 1) await expect(tutorial.getByRole("status")).toContainText("已记录 P1 写入");
    await lab.getByRole("button", { name: /查看存储器/ }).click();
    const cell = lab.locator(".ff-memory-cell").filter({ has: page.getByText(label, { exact: true }) });
    await expect(cell.locator(".ff-memory-value")).toHaveText(digits);
    await mark(`打开「查看存储器」，核对地址 ${label}H 已写入 ${digits}H。`, cell, { pause: 1400 });
    await lab.getByRole("button", { name: "关闭", exact: true }).click();
  }
  await tutorial.getByRole("button", { name: "下一步" }).click();
  await expect(tutorial.getByRole("heading")).toHaveText("重新选址，独立读回");
  for (const [index, output] of [[1, "11H"], [2, "12H"], [3, "13H"]]) {
    await mark(`重新用 P2 选中 ${index}H，关闭开关三态门，再让 6116 驱动数据灯。`, control("P2"));
    await address(index);
    await switchTo("SWOE", 0);
    await switchTo("SWCE", 0);
    await expect(bus).toContainText(output);
    if (index === 1) {
      await expect(lab.getByRole("img", { name: "D0，灯亮，高电平", exact: true })).toBeVisible();
      await expect(lab.getByRole("img", { name: "D4，灯亮，高电平", exact: true })).toBeVisible();
      await expect(lab.getByRole("img", { name: "D1，灯灭，低电平", exact: true })).toBeVisible();
      await tutorial.getByRole("button", { name: "仍然亮", exact: true }).click();
      await tutorial.getByRole("link", { name: /现在拨下 SW0/ }).click();
      for (const id of ["SWD0", "LED0", "U245", "RAM1"]) {
        await expect(lab.locator(`[data-device-id="${id}"] .ff-node-beacon`)).toBeAttached();
      }
      await switchTo("SWD0", 0);
      await expect(tutorial.getByRole("status")).toContainText("SW0=0 · D0=1");
      await expect(tutorial.getByRole("status")).toContainText("和预测一致");
      await page.screenshot({ path: path.join(artifacts, "6116-独立读出对照.png") });
      await tutorial.getByRole("button", { name: "恢复全图" }).click();
      await switchTo("SWE", 0);
      await expect(lab.getByRole("img", { name: /^D4，电平冲突/ })).toBeVisible();
      await expect(tutorial.getByRole("status")).toContainText("冲突");
      await switchTo("SWE", 1);
      await switchTo("SWD0", 1);
      await expect(bus).toContainText(output);
      await page.screenshot({ path: path.join(artifacts, "6116-指示灯与逐步教程.png") });
      const wires = lab.getByRole("group", { name: "按用途查看导线" });
      const addresses = lab.locator('[data-wire-group="address"]');
      const dataWires = lab.locator('[data-wire-group="data"]');
      await expect(addresses).toHaveCount(16);
      await expect(dataWires).toHaveCount(32);
      await page.screenshot({ path: path.join(artifacts, "6116-导线分组.png") });
      await wires.getByRole("button", { name: "地址线" }).click();
      await expect(dataWires.first()).toHaveAttribute("data-wire-muted", "true");
      await expect(addresses.first()).toHaveAttribute("data-wire-muted", "false");
      // 引脚提示改为三段式（引脚名 · 电平 · 连接状态），按引脚名做前缀匹配
      const port = lab.locator('[data-device-id="RAM1"] .ff-handle[title^="A0 · "]');
      await port.hover();
      await expect(lab.locator(".ff-wire-help")).toContainText("A0 · 1 高");
      await expect(lab.locator('[data-wire-highlighted="true"]')).toHaveCount(2);
      await page.screenshot({ path: path.join(artifacts, "6116-A0走线高亮.png") });
      await wires.getByRole("button", { name: "全部" }).click();
      await expect(dataWires.first()).toHaveAttribute("data-wire-muted", "false");
      await expect(bus).toContainText(output);
    }
    await mark(`地址 0${index}H 数据灯实测 ${output}。`);
  }
  await expect(measurement).toContainText("3/3");
  await expect(lab.locator(".cl-practice-reminder")).toContainText("30 分");
  const firstWrite = lab.getByLabel("01H 写入值", { exact: true });
  await expect(firstWrite).toHaveValue("11");
  await firstWrite.fill("");
  await firstWrite.blur();
  await expect(firstWrite).toHaveValue("11");
  await startPractice.click();
  const independent = lab.getByRole("complementary", { name: "独立练习" });
  const bits = independent.getByLabel("实测灯态（D7 到 D0）");
  const check = independent.getByRole("button", { name: "核对独立练习" });
  const status = independent.getByRole("status");
  await expect(bits).toHaveValue("");
  await bits.fill("00101101");
  await independent.getByRole("radio", { name: "总线发生冲突，数据灯的读数无效" }).check();
  await check.click();
  await expect(status).toContainText("还没核对到");
  await independent.getByRole("button", { name: "查看第一级提示" }).click();
  await expect(independent.getByText(/谁在驱动数据灯/)).toBeVisible();
  await expect(independent.getByText(/写完以后，用 P2/)).toHaveCount(0);
  await independent.getByRole("button", { name: "回看示例" }).click();
  await expect(tutorial.getByRole("heading")).toHaveText("重新选址，独立读回");
  await tutorial.getByRole("button", { name: "返回独立练习" }).click();
  await expect(independent.getByText(/谁在驱动数据灯/)).toBeVisible();
  await address(4);
  await write(0x2d);
  await address(4);
  await switchTo("SWOE", 0);
  await switchTo("SWCE", 0);
  await expect(bus).toContainText("2DH");
  await check.click();
  await expect(status).toContainText("已核对写入、重新选址和读回");
  await page.screenshot({ path: path.join(artifacts, "6116-独立练习-核对通过.png") });
}

async function datapath() {
  const { table42, table43 } = DATAPATH_ANSWER_KEY;
  let cycleCount = 0;
  async function executeCycle(row, data) {
    if (data !== null) await switches("SWD", data);
    for (const [key, value] of Object.entries(row.micro)) await switchTo(DATAPATH_CONTROL_SWITCHES[key], value);
    if (cycleCount === 0) await control("T1").press("Enter");
    else await control("T1").click();
    cycleCount++;
    await expect(timerStatus).toHaveText(`已记录周期 ${cycleCount}`);
  }
  await nextStep();
  await nextStep();
  for (const [index, row] of [...table42, ...table43].entries()) {
    if ([2, 3, 4].includes(index)) await nextStep();
    if (index === 1) await predict("只更新 AR");
    if (index === 2) await predict("开关的 02H");
    if (index === 3) await predict("会重新计算");
    if (index === 7) await predict("点 Start 产生写脉冲");
    const value = [3, 2, null, null, 0x17, 8, 0, null][index];
    await mark(`表 ${index < 4 ? "4-2" : "4-3"} 第 ${index % 4 + 1} 拍｜${row.action}。先拨微命令，再点节拍发生器的 Start。`);
    if (index === 7 && !recording) {
      await executeCycle(table43[0], 0x18);
      await executeCycle(table43[1], 9);
      await executeCycle(table43[3], null);
      await expect(bus).toContainText("0FH");
      await expect(measurement).toContainText("1/2");
      await expect(trial.getByRole("status")).not.toContainText("和预测一致");
      await executeCycle(table43[0], 0x17);
      await executeCycle(table43[1], 8);
      await executeCycle(table43[2], 0);
    }
    await executeCycle(row, value);
    if (index === 1) await verifyTrial("AR 02H，DR1 03H");
    if (index === 2) await verifyTrial("DR2 08H", false);
    if (index === 3) {
      await verifyTrial("DR1 0BH，拍后总线 13H");
      await page.screenshot({ path: path.join(artifacts, "数据通路-拍后总线.png") });
    }
    if (index === 7) await verifyTrial("→0FH");
    await expect(lab.getByText(`已从画布节拍发生器记录 ${cycleCount} 个周期。`)).toBeAttached();
    if (index === 0) await page.screenshot({ path: path.join(artifacts, "数据通路-Start周期反馈.png") });
    if (index === 3) await expect(lab.getByText("本拍总线采样 0BH，DR1 03H→0BH。", { exact: true })).toBeAttached();
  }
  await expect(measurement).toContainText("2/2");
  await expect(tutorial.locator(".cl-lesson-plan summary")).toContainText("已验证 4/4");
  await expect(lab.locator('[data-guide-table="cycles"] tbody tr').last()).toContainText("0FH");
  // A16：故障样例可点击执行，展示保存前后寄存器与结论
  const faultList = lab.locator(".cl-fault-samples");
  await expect(faultList.locator("li")).toHaveCount(3);
  await faultList.getByRole("button", { name: "缺使能", exact: true }).click();
  await expect(lab.locator(".cl-fault-verdict")).toContainText("目的保持");
  await faultList.getByRole("button", { name: "两源争用", exact: true }).click();
  await expect(lab.locator(".cl-fault-verdict")).toContainText("冲突被标出");
  await faultList.getByRole("button", { name: "写门未开", exact: true }).click();
  await expect(lab.locator(".cl-fault-verdict")).toContainText("写门未开");
  await expect(lab.locator(".cl-fault-verdict")).toContainText("保存前");
  const practice = await startIndependent();
  await switches("SWD", 0x2a);
  for (const [key, value] of Object.entries({ ...table42[0].micro, lddr1: 0, lddr2: 1 })) await switchTo(DATAPATH_CONTROL_SWITCHES[key], value);
  await control("T1").click();
  await expect(bus).toContainText("2AH");
  await expect(lab.locator('[data-device-id="DR2"]')).toContainText("2AH");
  await completeIndependent(practice, "本拍灯态（D7 到 D0）", "00101010", "LDDR2");
}

async function cpu() {
  await control("T1").click();
  await expect(timerStatus).toHaveText("先把 CLR 拨到 1");
  await nextStep();
  await expect(tutorial.getByRole("heading")).toHaveText("清零并预测取指顺序");
  await expect(tutorial).toContainText("00→01");
  await tutorial.getByRole("button", { name: "填写取指顺序预测" }).click();
  const prediction = lab.getByLabel("取指顺序预测", { exact: true });
  await expect(prediction).toBeFocused();
  await expect(prediction).toBeInViewport();
  const helper = lab.getByRole("region", { name: "取指推演" });
  const lookup = helper.getByRole("combobox", { name: "查微地址" });
  await expect(helper.getByText("第一拍示范", { exact: true })).toBeInViewport();
  await expect(lookup).toHaveValue("01");
  await expect(helper).toContainText("0010");
  await expect(helper).not.toContainText("00→01→02");
  await expect(helper.getByText("第二位只加值为 1 的列")).toBeInViewport();
  await expect(helper).toContainText("0 + 2 + 0");
  await page.screenshot({ path: path.join(artifacts, "CPU-取指推演.png") });
  await helper.getByText("展开看 01 这一拍怎么算").click();
  await expect(helper.getByText(/只有中间的 Q1 亮/)).toBeVisible();
  await helper.getByText("展开看 01 这一拍怎么算").click();
  for (const [address, bits] of [["02", "0011"], ["03", "1000"], ["10", "0010"]]) {
    await lookup.selectOption(address);
    await expect(helper.locator("output")).toContainText(bits);
    if (address === "03") await expect(helper).toContainText("Q4=1");
  }
  await expect(prediction).toHaveValue("");
  await expect(lab.locator(".cl-feedback tbody tr")).toHaveCount(0);
  await expect(measurement).toContainText("0/4");
  await expect(lab.getByRole("button", { name: "填入实测" })).toBeDisabled();
  await prediction.fill("00 01 17");
  await expect(helper).toContainText("可查的行号");
  await prediction.fill("00→01");
  await expect(lookup).toHaveValue("01");
  await prediction.pressSequentially("→0");
  await expect(lookup).toHaveValue("01");
  await prediction.pressSequentially("2");
  await expect(lookup).toHaveValue("02");
  await expect(helper).toContainText("0 + 2 + 1");
  await prediction.fill("00 01 02 03");
  await expect(lookup).toHaveValue("03");
  await expect(helper.getByText(/画布停在 00 时/)).toBeInViewport();
  await expect(helper.getByRole("button", { name: "回到画布验证" })).toBeInViewport();
  await expect(helper).toContainText("第二位改看三个指令开关");
  await expect(helper).toContainText("0 + 0 + 0");
  await page.screenshot({ path: path.join(artifacts, "CPU-分支推演.png") });
  await prediction.pressSequentially(" 10");
  await expect(lookup).toHaveValue("10");
  await expect(prediction).toHaveValue("00 01 02 03 10");
  await prediction.pressSequentially(" 02");
  await expect(helper).toContainText("已写完 5 拍");
  await expect(lab.locator(".cl-feedback tbody tr")).toHaveCount(0);
  await helper.getByRole("button", { name: "回到画布验证" }).click();
  await expect(tutorial.getByRole("heading")).toHaveText("验证取指与第一次分支");
  await expect(tutorial).toContainText("00 01 02 03 10 02");
  await expect(tutorial.locator(".cl-guide-notice")).toHaveCount(0);
  await control("T1").click();
  await expect(timerStatus).toHaveText("先把 CLR 拨到 1");
  await mark("控存 2716 选中，CLR=0 时 74LS175 保持 00。先拨 CLR=1。", control("SWMR"));
  await switchTo("SWMR", 1);
  for (const [opcode, count, label] of [[0, 5, "000 取指"], [1, 7, "001 ADD"], [2, 5, "010 STA"], [3, 4, "011 JMP"]]) {
    if (opcode) {
      await nextStep();
      await expect(bus.locator("strong")).toHaveText("02");
      await control("T1").click();
      await expect(bus.locator("strong")).toHaveText("03");
    }
    await predict(["04", "加 1", "15", "更少"][opcode]);
    await mark(`在判别电路上拨到 ${label}，逐次点击画布上的 Start，跟踪每拍的微地址与 24 位灯。`, control("IR0"));
    await switches("IR", opcode, 3);
    for (let index = opcode ? 1 : 0; index < count; index++) {
      await control("T1").click();
      if (opcode === 0 && index === 0) await expect(timerStatus).toHaveText("µA 00 → 01");
      if (opcode === 0 && index === 4) await expect(tutorial).toContainText("00→01→02→03→10→02");
      if (recording) await page.waitForTimeout(390);
    }
    await expect(bus.locator("strong")).toHaveText("02");
    await expect(measurement).toContainText(`${opcode + 1}/4`);
    if (opcode === 0) await expect(tutorial).toContainText("5 拍都与预测一致");
    await verifyTrial(["03→10→02", "03→11→04", "写信号出现在 15", "03→13→16→02"][opcode], opcode !== 0);
    if (opcode === 0 && !recording) {
      await switchTo("SWMR", 0);
      await expect(tutorial).toContainText("等待第 1 拍");
      await switchTo("SWMR", 1);
      await expect(tutorial).toContainText("等待第 1 拍");
      await expect(tutorial).not.toContainText("5 拍都与预测一致");
      for (let beat = 1; beat <= 5; beat++) {
        await control("T1").click();
        await expect(tutorial).toContainText("实测 " + beat + "/5 拍");
      }
      await expect(tutorial).toContainText("5 拍都与预测一致");
    }
    if (opcode === 2) await page.screenshot({ path: path.join(artifacts, "CPU-写命令.png") });
  }
  await expect(tutorial.locator(".cl-lesson-plan summary")).toContainText("已验证 4/4");
  await expect(measurement).toContainText("4/4");
  await mark("把实际从 2716 输出灯记录的 24 位控制字填入表 7-2。", lab.locator(".cl-report-worksheet"));
  const rows = await lab.locator(".cl-feedback tbody tr").evaluateAll(items => items.map(row => [row.cells[0].textContent, row.cells[1].textContent]));
  const words = new Map(rows);
  for (const address of CPU_REPORT_ROWS.slice(0, 1)) {
    const word = words.get(address);
    assert.match(word, /^[01]{24}$/);
    await lab.getByLabel(`微地址 ${address} 控制字`).fill(word);
  }
  await lab.getByRole("button", { name: "填入实测" }).click();
  for (const address of CPU_REPORT_ROWS) await expect(lab.getByLabel(`微地址 ${address} 控制字`)).toHaveValue(words.get(address));
  const practice = await startIndependent();
  if (await bus.locator("strong").textContent() === "02") await control("T1").click();
  await expect(bus.locator("strong")).toHaveText("03");
  await switches("IR", 4, 3);
  for (const next of ["14", "15", "02"]) {
    await control("T1").click();
    await expect(bus).toContainText(next);
  }
  await completeIndependent(practice, "实测分支入口（两位八进制）", "14", "判别电路在该步使用操作码选择后继地址");
}

try {
  await gotoApp(page, base);
  await fillLoginForm(page, { username: "demo2026001", password: "Student123!" });
  const loginResponse = page.waitForResponse(response => response.request().method() === "POST" && response.url().endsWith("/api/auth/login"));
  await submitLoginForm(page);
  const identity = await loginResponse;
  assert.equal(identity.status(), 200);
  const { user: currentStudent } = await identity.json();
  assert.equal(currentStudent.username, "demo2026001");
  await page.locator('button[aria-controls="nav-menu-training"]').click();
  await page.locator('#nav-menu-training').getByRole('button', { name: '讲义实验', exact: true }).click();
  const companion = page.getByTestId("study-companion");
  const files = [];
  let aluSubmission;
  for (const [index, perform] of [alu, memory, datapath, cpu].entries()) {
    await page.bringToFront();
    if (index) await page.getByRole("button", { name: "返回讲义实验" }).click();
    await expect(companion).toBeVisible();
    const pendingContext = page.waitForResponse(response => response.url().includes("/course-lab-reports/context?"));
    await page.getByRole('button', { name: `进入${COURSE_LAB_MENU[index].menu}`, exact: true }).click();
    const { submissionClass } = await (await pendingContext).json();
    assert.ok(submissionClass?.id);
    await expect(lab.locator(".ff-canvas")).toBeVisible();
    const skipTour = page.getByRole("button", { name: "跳过导览" });
    if (await skipTour.isVisible()) await skipTour.click();
    await expect(lab.locator(".cl-console")).toHaveCount(0);
    await expect(companion).toHaveCount(0);
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("study-companion-request")));
    await expect(page.getByRole("dialog", { name: "小芯随行答疑" })).toHaveCount(0);
    await expect(lab.getByLabel("提交班级")).toHaveCount(0);
    const submit = lab.getByRole("button", { name: "提交并导出 Word", exact: true });
    await expect(submit).toBeDisabled();
    await expect(completion).toHaveCount(0);
    if (!index) {
      await openTeacher(String(submissionClass.id));
      await expect(aluCell).toContainText("未开始");
      await expect(reportList.getByRole("row").filter({ hasText: currentStudent.username })).toContainText(fullStudentName);
      await page.bringToFront();
    }
    await page.getByRole("button", { name: "全屏实验", exact: true }).click();
    await expect(page.getByRole("button", { name: "退出全屏", exact: true })).toBeVisible();
    const panel = lab.getByRole("region", { name: "实验记录和报告" });
    await expect(panel).toBeInViewport();
    await expect(panel.getByRole('complementary', { name: '实验教程' })).toBeVisible();
    await expect(tutorial.locator(".cl-lesson-plan summary")).toContainText("90 分钟课堂安排");
    const canvasBounds = await lab.locator(".ff-canvas").boundingBox();
    const reportBounds = await panel.boundingBox();
    assert.ok(canvasBounds.x + canvasBounds.width <= reportBounds.x && canvasBounds.height > 350);
    await lab.locator(".react-flow__controls-fitview").click();
    await mark(`实验 ${index + 1}｜${labels[index]}：本次直接使用画布上的器件、引脚和指示灯。`, lab.locator(".ff-toolbar"), { chapter: true, pause: 1800 });
    if (!index) {
      const divider = lab.getByRole('separator', { name: '调整步骤与报告栏宽度' });
      const handle = await divider.boundingBox();
      const x = handle.x + handle.width / 2;
      const y = handle.y + handle.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x - 55, y, { steps: 5 });
      await page.mouse.up();
      await expect.poll(async () => (await panel.boundingBox()).width).toBeGreaterThan(reportBounds.width + 40);
      await page.mouse.move(x - 55, y);
      await page.mouse.down();
      await page.mouse.move(x, y, { steps: 5 });
      await page.mouse.up();
      await lab.getByLabel('新导线颜色').selectOption('蓝色');
      await lab.getByRole("button", { name: "接线向导", exact: true }).click();
      const wiring = lab.getByRole("complementary", { name: "接线向导" });
      await expect(wiring).toContainText("数据开关 → 数据三态门（A0～A7）");
      await expect(wiring).toContainText("SW0 · 唯一引脚");
      // 任务式向导：先说明这一步做什么、为什么，再给当前这一根的两个引脚
      await expect(wiring).toContainText("第 1 / 11 步");
      await expect(wiring).toContainText("把 8 位数据开关接到数据三态门输入端");
      await expect(wiring).toContainText("为什么这样接");
      await expect(wiring).toContainText("还差 8 根");
      await expect(wiring).toContainText("数据开关三态门 · A0");
      await expect(lab.locator(".ff-wiring-preview")).toHaveCount(1);
      await expect(lab.locator(".react-flow__edge:not(.ff-wiring-preview)")).toHaveCount(0);
      await mark("接线向导按功能分段，先标出 SW0 的起点和 数据开关三态门.A0 的终点。");
      await page.screenshot({ path: path.join(artifacts, "实验一-逐根接线向导.png") });
      await lab.getByRole("button", { name: "接线终点 数据开关三态门 A0" }).click();
      await expect(lab.locator(".react-flow__edge:not(.ff-wiring-preview)")).toHaveCount(0);
      await lab.getByRole("button", { name: /接线起点 SW0/ }).click();
      await expect(lab.locator('[data-wiring-pin="start"]')).toHaveAttribute("data-wiring-tag", "① 已选起点");
      await lab.getByRole("button", { name: "接线终点 数据开关三态门 A0" }).click();
      await expect(wiring).toContainText("已接通 1/77");
      await expect(wiring).not.toContainText("SW0 · 唯一引脚");
      await wiring.getByRole("button", { name: "回到实验步骤" }).click();
      await expect(lab.locator(".react-flow__edge")).toHaveCount(1);
      const edge = lab.locator('.react-flow__edge-path');
      await expect(edge).toHaveCSS('stroke', 'rgb(21, 97, 166)');
      await lab.locator(".react-flow__edge").press("Enter");
      await lab.getByLabel('所选导线颜色').selectOption('紫色');
      await expect(edge).toHaveCSS('stroke', 'rgb(123, 66, 145)');
      await checkProgress("接线中");
      await teacherVideo.mark("教师端看到学生已经在画布上连接第一条导线。", reportList.locator("h3"), { chapter: true, pause: 2100 });
      await page.bringToFront();
      await control("P1").click();
      await expect(lab.locator('[data-device-id="P1"]').getByRole("status")).toContainText("请先合上总电源");
      const pulseLink = tutorial.getByRole("link", { name: "P1", exact: true });
      await pulseLink.click();
      const beacon = lab.locator('[data-device-id="P1"] .ff-node-beacon');
      await expect(beacon).toHaveCSS("animation-name", "ff-locate-device");
      await expect(control("P1")).toBeInViewport();
      await page.screenshot({ path: path.join(artifacts, "实验一-点击教程定位P1.png") });
      await tutorial.getByRole("button", { name: "下一步" }).click();
      await tutorial.getByRole("button", { name: "下一步" }).click();
      await tutorial.getByRole("link", { name: "P2", exact: true }).press("Enter");
      await expect(lab.locator('[data-device-id="P2"] .ff-node-beacon')).toBeAttached();
      await tutorial.getByRole("button", { name: "恢复全图" }).click();
      await expect(lab.locator(".ff-node-beacon")).toHaveCount(0);
    }
    if (index === 2) {
      await tutorial.getByRole("button", { name: "查看控制引脚表" }).click();
      const controlsTable = lab.getByRole("table", { name: "表 4-1 控制开关接线" });
      const cyclesTable = lab.getByRole("table", { name: "表 4-2、4-3 微命令" });
      await expect(controlsTable.locator("tbody tr")).toHaveCount(13);
      await expect(cyclesTable.locator("tbody tr")).toHaveCount(8);
      await expect(cyclesTable.locator("tbody tr").last()).not.toContainText("0FH");
      await cyclesTable.evaluate(table => table.closest(".cl-table-wrap").scrollIntoView({ block: "center" }));
      await page.screenshot({ path: path.join(artifacts, "数据通路-教程控制表.png") });
      await lab.locator(".ff-toolbar").scrollIntoViewIfNeeded();
      await mark("数据通路已预接数据线，按表 4-1 把 13 个控制开关接到器件与控制门。", lab.locator(".ff-toolbar"));
      const controls = new Set(Object.values(DATAPATH_CONTROL_SWITCHES));
      const reference = courseCanvasPreset("dsvlab-datapath");
      const wires = reference.wires.filter(wire => controls.has(wire.a.comp) || controls.has(wire.b.comp));
      const name = end => {
        const device = reference.components.find(item => item.id === end.comp);
        const pin = blueprintOf(device.type).pins[end.pin].name;
        return pin ? `${device.label}.${pin}` : device.label;
      };
      for (const wire of wires) {
        await mark(`接线｜${name(wire.a)} → ${name(wire.b)}`, null, { pause: 430 });
        await plugWire(wire);
      }
      await control("T1").click();
      await expect(timerStatus).toHaveText("请先合上总电源");
      await expect(lab.getByText("已从画布节拍发生器记录 0 个周期。")).toBeAttached();
    } else {
      await mark("载入讲义参考电路，在同一张画布上操作这些真实引脚。", lab.locator(".ff-toolbar"));
      const reference = lab.getByRole("button", { name: "示例接线（扣十分）", exact: true });
      if (index === 0) {
        await lab.getByRole("button", { name: /合上电源/ }).click();
        await reference.click();
        const confirmation = lab.getByRole("dialog", { name: /载入示例接线/ });
        await expect(confirmation).toBeVisible();
        await confirmation.getByRole("button", { name: "取消" }).click();
        await expect(lab.locator(".react-flow__edge")).toHaveCount(1);
        await reference.click();
        await confirmation.getByRole("button", { name: "载入示例接线" }).click();
        await expect(lab.locator(".react-flow__edge")).toHaveCount(77);
        await expect(lab.locator(".ff-board-notice")).toContainText("示例接线已载入");
      } else if (index === 1) {
        await reference.click();
        await expect(lab.locator(".cl-hero-stats")).toContainText("接线分扣 10 分");
        const clear = lab.getByRole("button", { name: "清空导线，自己接线" });
        await clear.click();
        await lab.getByRole("dialog", { name: /清空导线，自己接线/ }).getByRole("button", { name: "清空并开始接线" }).click();
        await expect(lab.getByRole("complementary", { name: "接线向导" })).toBeVisible();
        await expect(lab.locator(".react-flow__edge:not(.ff-wiring-preview)")).toHaveCount(0);
        await expect(lab.locator(".cl-hero-stats")).toContainText("接线分待核对");
        await reference.click();
        await verifyMemoryDragging();
        await reference.click();
        await lab.getByRole("dialog", { name: /载入示例接线/ }).getByRole("button", { name: "载入示例接线" }).click();
      } else {
        await reference.click();
      }
    }
    await lab.getByRole("button", { name: /合上电源/ }).click();
    await perform();
    if (index === 0) {
      const cell = panel.getByLabel("0001 算术输出");
      await expect(cell).toHaveValue("00000000");
      await page.screenshot({ path: path.join(artifacts, "实验一-画布旁填写实测表.png") });
    }
    await mark("核对实测表，提交当前的接线和芯片实测值。", lab.locator(".cl-report-worksheet"));
    if (index !== 1) {
      const review = lab.locator(".cl-answers .cl-lesson-plan");
      await expect(review.locator("summary")).toContainText("回看我的预测和实测（4）");
      await review.locator("summary").click();
      await expect(review.locator(".cl-memory-observe")).toHaveCount(4);
      await review.locator("summary").click();
    }
    if (!index) {
      await checkProgress("待提交");
      await teacherVideo.mark("学生已做完元件操作并填写报告，等待提交。", aluCell, { chapter: true, pause: 2100 });
      await page.bringToFront();
    }
    await expect(submit).toBeEnabled();
    const request = page.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/student/course-lab-reports"), { timeout: 90000 });
    const download = page.waitForEvent("download", { timeout: 90000 });
    await submit.click();
    const response = await request;
    assert.equal(response.status(), 201, await response.text());
    const { report } = await response.json();
    assert.equal(report.score, [89, 90, 100, 90][index]);
    assert.equal(report.scoreDetails.independent, 30);
    if (index === 1) {
      const { activeMs, ...parts } = report.scoreDetails;
      assert.ok(activeMs > 0);
      assert.deepEqual(parts, { total: 90, wiring: 0, example: 60, independent: 30, operation: 15, readout: 10, diagnosis: 5 });
      await expect(completion).toContainText("90/100");
      await expect(completion).toContainText("30/30");
    }
    assert.equal(report.classId, submissionClass.id);
    const submission = response.request().postDataJSON();
    assert.equal(Object.hasOwn(submission, "classId"), false);
    if (index === 0) {
      assert.equal(submission.actions.some(action => action.type === "move" && action.id === "DR1"), !keepAluLayout);
      aluSubmission = submission;
    }
    const captureBytes = Buffer.from(submission.boardImage.split(",")[1], "base64");
    const capture = sharp(captureBytes);
    const { width: screenshotWidth, height: screenshotHeight } = await capture.metadata();
    assert.ok(screenshotWidth > 700 && screenshotHeight > 300);
    const { data: pixels, info: { channels } } = await capture.raw().toBuffer({ resolveWithObject: true });
    let coloredPixels = 0;
    for (let i = 0; i < pixels.length; i += channels) {
      if (Math.max(pixels[i], pixels[i + 1], pixels[i + 2]) - Math.min(pixels[i], pixels[i + 1], pixels[i + 2]) > 55) coloredPixels++;
    }
    assert.ok(coloredPixels > 500, `截图缺少电平颜色：${coloredPixels}`);
    await writeFile(path.join(artifacts, `0${index + 1}-报告使用的画布截图.jpg`), captureBytes);
    await expect(page.locator(".quest-settlement")).toHaveCount(0);
    await expect(completion).toBeVisible();
    await expect(completion.locator("dl div").filter({ hasText: "学号" }).locator("dd")).toHaveText(currentStudent.username);
    await expect(completion.locator("dl div").filter({ hasText: "姓名" }).locator("dd")).toHaveText(fullStudentName);
    await expect(completion.locator("dl div").filter({ hasText: "项目名称" }).locator("dd")).toHaveText(await lab.locator(".cl-hero h2").textContent());
    if (index === 0) await expect(completion).toContainText("89/100");
    if (index === 1) await page.screenshot({ path: path.join(artifacts, "6116-实验完成弹窗.png") });
    await expect(completion.getByRole("link", { name: "下载 Word 报告" })).toHaveAttribute("href", report.downloadUrl);
    const directDownload = await download;
    const expectedFilename = `${currentStudent.username}-${fullStudentName}-0${index + 1}-${reportTitles[index]}.docx`;
    assert.equal(report.filename, expectedFilename);
    assert.equal(directDownload.suggestedFilename(), expectedFilename);
    const target = path.join(artifacts, expectedFilename);
    await directDownload.saveAs(target);
    await completion.getByRole("button", { name: "返回实验" }).click();
    await expect(completion).toHaveCount(0);
    await expect(submit).toBeFocused();
    await expect(lab.getByRole("link", { name: "下载 Word 报告" })).toHaveAttribute("href", report.downloadUrl);
    const bytes = await readFile(target);
    const zip = await JSZip.loadAsync(bytes);
    const xml = await zip.file("word/document.xml").async("string");
    const text = new DOMParser().parseFromString(xml, "application/xml").documentElement.textContent.replace(/\s+/g, "");
    assert.ok(zip.file("word/media/circuit.png"));
    assert.ok(zip.file("word/media/reference-circuit.png"));
    if (index !== 1) assert.ok(text.includes("思考"), "Word 操作清单应包含课堂思考题");
    for (const expected of ["计算机组成原理", "信息工程学院", fullStudentName, currentStudent.username, "实验总结", "提交时的画布截图", "讲义操作与提交", "提交并导出Word", "平台操作清单", "总电源", `本次实验得分${report.score}/100`]) assert.ok(text.includes(expected), expected);
    const referenceCaption = ["8位运算器信号流图", "6116选址、写入与读出信号流图", "数据通路与微命令信号流图", "微程序控制器信号流图"][index];
    assert.equal(text.split(referenceCaption).length, 2, referenceCaption);
    assert.doesNotMatch(text, /选择(?:提交)?班级|多思|circuit5|存储器芯片读写|第[12]关|截图留存|选A|排版必须美观|讲义参考布局|讲义参考图/i);
    if (index === 0) {
      for (const expected of ["00000000", "00001100", "10111110", "89/100", "01010010", "讲义灯态32/33格正确"]) assert.ok(text.includes(expected), expected);
      assert.match(text, /0001A或B00000000\(A或B\)取反00011000/);
    }
    if (index === 1) for (const expected of ["11H", "12H", "13H", "独立读回实测", "根据本次实测生成", "查看存储器",
      "6116独立练习", "00101101", "查看了1级提示", "总线发生冲突",
      "接线0/10讲义实验60/60独立题30/30", "故障判断5/5"]) assert.ok(text.includes(expected), expected);
    if (index === 2) for (const expected of ["表4-2", "表4-3", "DR1写回：0BH", "00H单元写回：0FH", "根据本次实测生成", "点击Start，使DR1+DR2经总线写回DR1", "用T4锁存对应寄存器", "00101010", "独立题30/30"]) assert.ok(text.includes(expected), expected);
    if (index === 3) for (const expected of ["表7-2", "STA从12进入14", "微地址实测", "LDDR1", "LDDR2", "~LOAD", "实测分支入口（两位八进制）14", "独立题30/30", "Q3～Q0"]) assert.ok(text.includes(expected), expected);
    if (recording) {
      const { renderCourseLabPdf } = await import("../server/courseLabPdf.js");
      const pdf = new PDFParse({ data: await renderCourseLabPdf(bytes) });
      try {
        await studentVideo.showPdf(await pdf.getScreenshot({ imageDataUrl: true, scale: 1.3 }));
      } finally {
        await pdf.destroy();
      }
    }
    files.push({ report, bytes });
    await page.getByRole("button", { name: "退出全屏", exact: true }).click();
    await mark(`核对下载的 Word｜${labels[index]} 的实测数据已填入讲义报告`, null, { chapter: true });
    console.log(`${labels[index]}：元件画布操作、报告提交与表格检查通过。`);
  }
  await teacher.bringToFront();
  await checkProgress("已提交");
  await expect(reportList.getByRole("link", { name: "下载报告" })).toHaveCount(4);
  await expect(reportList.getByText(/90\/100 · 接线 0\/10/)).toHaveCount(2);
  await expect(reportList.getByText(/可见活动用时/)).toHaveCount(4);
  await teacherVideo.mark("教师端可查看四项实验的正式报告。", aluCell, { chapter: true, pause: 2300 });
  for (const { report, bytes } of files) {
    const pendingDownload = teacher.waitForEvent("download");
    await reportList.locator(`a[href="${report.downloadUrl}"]`).click();
    const download = await pendingDownload;
    assert.equal(download.suggestedFilename(), report.filename);
    assert.deepEqual(await readFile(await download.path()), bytes);
  }
  assert.deepEqual(errors, []);
  const correctAnswers = { ...aluSubmission.answers.tableEntries, "alu-0-1": "11100111" };
  const incorrectAnswers = Object.fromEntries(Object.entries(correctAnswers).map(([key, bits]) =>
    [key, [...bits].map(bit => bit === "0" ? "1" : "0").join("")],
  ));
  for (const [label, tableEntries, expectedScore] of [["all-wrong", incorrectAnswers, 30], ["perfect", correctAnswers, 90]]) {
    const { independentPractice, ...answers } = aluSubmission.answers;
    const practiceIndex = aluSubmission.actions.findIndex(action => action.type === "start-independent-practice");
    const response = await page.request.post(`${base}/api/student/course-lab-reports`, { timeout: 90000, data: {
      ...aluSubmission, submissionId: `qa-alu-${label}`,
      actions: label === "all-wrong" ? aluSubmission.actions.slice(0, practiceIndex) : aluSubmission.actions,
      answers: { ...answers, tableEntries, ...(label === "perfect" ? { independentPractice } : {}) },
    } });
    assert.equal(response.status(), 201, await response.text());
    const { report } = await response.json();
    assert.equal(report.score, expectedScore);
    assert.equal(report.passed, expectedScore >= 60);
  }
  console.log("运算器评分校验通过：使用示例接线，全对 90，一格错误 89，仅完成讲义操作且表格全错 30。");
  await Promise.all([studentVideo.save(), teacherVideo.save()]);
  console.log("师生下载的四份 Word 报告逐字节一致。");
} catch (error) {
  await page.screenshot({ path: path.join(artifacts, "failure.png"), fullPage: true }).catch(() => {});
  throw error;
} finally {
  await browser.close();
}
