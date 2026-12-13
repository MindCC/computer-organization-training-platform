import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import JSZip from "jszip";
import { DOMParser } from "@xmldom/xmldom";
import sharp from "sharp";
import { chromium, expect } from "@playwright/test";
import { gotoApp, fillLoginForm, submitLoginForm } from "./lib/qaLogin.mjs";
import { assertCourseLabMenu, enterCourseLabPage, COURSE_LAB_MENU } from "./lib/qaCourseLab.mjs";
import { createCourseLabRecording } from "./lib/courseLabRecording.mjs";
import { CPU_REPORT_EXPLANATIONS, CPU_REPORT_ROWS } from "../src/labs/courseLabReplay.js";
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
for (const client of [page, teacher]) {
  client.on("console", message => {
    if (message.type() === "error" && message.text().includes("ErrorBoundary caught")) {
      errors.push(message.text());
      console.error(message.text());
    }
  });
}
const lab = page.locator(".course-lab");
const realWires = lab.locator('.react-flow__edge:not([data-id="__guide-wire__"])');
const control = id => lab.locator(`[data-device-id="${id}"] button`);
const switchTo = async (id, value) => {
  if ((await control(id).getAttribute("aria-pressed") === "true") !== Boolean(value)) await control(id).click();
};
const switches = async (prefix, value, count = 8) => {
  for (let bit = count - 1; bit >= 0; bit--) await switchTo(prefix + bit, (value >> bit) & 1);
};
const measurement = lab.locator(".cl-hero-stats > div").nth(2);
const bus = lab.locator(".cl-hero-stats > div").nth(1);
const tutorial = lab.getByRole("complementary", { name: "实验教程" });
const completion = lab.getByRole("dialog", { name: "实验提交成功" });
const reportList = teacher.getByRole("region", { name: "讲义实验提交" });
const aluCell = reportList.getByRole("row").filter({ hasText: "demo2026001" }).getByRole("cell").first();
const labels = ["ALU", "6116", "数据通路", "CPU"];
const reportTitles = ["运算器组成", "双端口存储器", "数据通路", "CPU组成与机器指令的执行实验"];
const fullStudentName = "演示学生1";
const notes = [
  ["低位 74LS181 的 Cn+4 接到高位的 Cn。65H−A7H 等于 −42H，取低 8 位为 BEH。", "通过数据灯读回 65H、A7H，采集 32 项算术与逻辑结果，再验证减法。"],
  ["LDAR 使能后 P2 把地址锁进 AR，P1 通过写控制门驱动 6116 写入。读出前关闭开关侧的 74LS245。", "重新锁存 01H、02H、03H 后，通过 6116 依次读回 11H、12H、13H。"],
  ["微命令开关接到节拍控制门与总线使能端。6116 读时驱动总线，写时接收当前总线值。", "实际走完表 4-2、4-3 的八个周期，测得 0BH，并在 00H 存入 0FH。"],
  ["74LS175 输出给 2716 寻址，控制存储器的后继位和判别逻辑共同生成下一微地址。", "用节拍发生器的 Start 验证取指、ADD、STA、JMP，并从实测控制字填写表 7-2。"],
];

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

async function plugWire(wire, { drag = false } = {}) {
  const handle = end => lab.locator(`[data-device-id="${end.comp}"] [data-handleid="${end.pin}"]`);
  const from = handle(wire.a);
  const to = handle(wire.b);
  const edges = realWires;
  const count = await edges.count();
  if (drag) {
    await from.scrollIntoViewIfNeeded();
    const a = await from.boundingBox(), b = await to.boundingBox();
    assert.ok(a && b);
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 16 });
    await page.mouse.up();
  } else {
    await from.click();
    await to.click();
  }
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

async function alu() {
  const locate = id => lab.locator(`[data-device-id="${id}"]`).boundingBox();
  const [output, high, low, dr1, dr2, input, highLamp, highSwitch, controlBank] = await Promise.all(
    ["U245A", "ALU2", "ALU1", "DR1", "DR2", "U245S", "LED7", "SWD7", "SWS3"].map(locate),
  );
  assert.ok(highLamp.y < output.y && output.y < low.y && output.y < high.y && high.x < low.x);
  assert.ok(high.y < dr1.y && low.y < dr2.y && dr1.x < dr2.x && dr2.y < input.y && input.y < highSwitch.y);
  assert.ok(controlBank.x > low.x + low.width);
  const readLamps = () => lab.locator('[data-device-id^="LED"] .ff-led-lens').evaluateAll(lamps => {
    const digits = new Map(lamps.map(lamp => [lamp.closest("[data-device-id]").dataset.deviceId, lamp.textContent]));
    return Array.from({ length: 8 }, (_, i) => digits.get(`LED${7 - i}`)).join("");
  });
  const firstCell = lab.getByLabel("0001 算术输出", { exact: true });
  await expect(firstCell).toHaveValue("");
  await mark("置数：直接拨画布上的 SW-BUS 和 SW7～SW0，再点击 P1、P2。", control("SWSW"));
  await switchTo("SWSW", 0);
  await switches("SWD", 0x65);
  const wire = courseCanvasPreset("dsvlab-alu").wires.find(({ a, b }) => a.comp === "P1" && b.comp === "DR1");
  await mark("先断开 P1→DR1.CP，再按 P1。即使拨码是 65H，DR1 仍然为 00H。");
  await unplugWire(wire);
  await control("P1").click();
  await expect(lab.getByText(/DR1 00H · DR2 00H/)).toBeAttached();
  await mark("把 P1 的输出重新接到 DR1 的 CP，再按 P1。现在 65H 才能锁存。");
  await plugWire(wire, { drag: true });
  await control("P1").click();
  await expect(lab.getByText(/DR1 65H · DR2 00H/)).toBeAttached();
  await switches("SWD", 0xa7);
  await control("P2").click();
  await switchTo("SWSW", 1);
  await switchTo("SWALU", 0);
  assert.equal(await readLamps(), "01100101");
  await mark("现在指示灯读回 65H。Cn=1、M=0、S=0000。");
  await switchTo("SWM", 1);
  await switches("SWS", 0b1010, 4);
  assert.equal(await readLamps(), "10100111");
  await mark("现在指示灯读回 A7H。M=1、S=1010。");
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
  await switchTo("SWM", 0);
  await switches("SWS", 0b0110, 4);
  await switchTo("SWC", 0);
  assert.equal(await readLamps(), "10111110");
  await lab.getByLabel("减法灯态", { exact: true }).fill(await readLamps());
  await expect(measurement).toContainText("33/33");
  await expect(bus).toContainText("F7～F0");
  await expect(firstCell).toHaveValue("11100111");
  await firstCell.fill("00000000");
  await expect(firstCell).toHaveAttribute("aria-invalid", "false");
  if (keepAluLayout) return;
  const register = lab.locator('[data-device-id="DR1"] .ff-chip-name');
  const before = await register.boundingBox();
  await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
  await page.mouse.down();
  await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2 + 36, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await register.boundingBox()).y - before.y).toBeGreaterThan(20);
}

async function memory() {
  await expect(tutorial.getByRole("heading")).toHaveText("准备电路");
  await expect(lab.getByRole("img", { name: /^D0，高阻/ })).toBeVisible();
  await tutorial.getByRole("button", { name: "下一步" }).click();
  await expect(tutorial.getByRole("heading")).toHaveText("用 P2 选中 01H");
  await tutorial.getByRole("button", { name: "定位本步元件" }).click();
  await expect(lab.locator('[data-device-id="P2"]')).toHaveClass(/ff-node-guided/);
  await tutorial.getByRole("button", { name: "恢复全图" }).click();
  await expect(lab.locator('[data-device-id="P2"]')).not.toHaveClass(/ff-node-guided/);
  await tutorial.getByRole("button", { name: "下一步" }).click();
  await expect(tutorial.getByRole("heading")).toHaveText("用 P1 把 11H 写到 01H");
  const address = async value => {
    await switchTo("SWCE", 1);
    await switches("SWD", value);
    await switchTo("SWE", 0);
    await control("P2").click();
    await switchTo("SWE", 1);
  };
  for (const [index, value] of [[1, 0x11], [2, 0x12], [3, 0x13]]) {
    await mark(`把 ${index} 送上总线后点 P2 锁住 AR，再点 P1 写入 ${value.toString(16)}H。`, control("P2"));
    await address(index);
    await switchTo("SWOE", 1);
    await switchTo("SWCE", 0);
    await switches("SWD", value);
    await switchTo("SWE", 0);
    await control("P1").click();
    await switchTo("SWCE", 1);
    await switchTo("SWE", 1);
  }
  if (recording) {
    await lab.getByRole("button", { name: /查看存储器/ }).click();
    await mark("在存储器工具中检查 01H、02H、03H 的实际存储值，再重新选址读回。", lab.locator(".ff-dialog"), { pause: 2300 });
    await lab.getByRole("button", { name: "关闭", exact: true }).click();
  }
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
      await switchTo("SWE", 0);
      await expect(lab.getByRole("img", { name: /^D4，电平冲突/ })).toBeVisible();
      await switchTo("SWE", 1);
      await expect(bus).toContainText(output);
      await tutorial.getByRole("button", { name: "下一步" }).click();
      await tutorial.getByRole("button", { name: "下一步" }).click();
      await expect(tutorial.getByRole("heading")).toHaveText("重新选址，独立读回");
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
      const port = lab.getByTestId(`pin-RAM1-${blueprintOf("RAM6116").pins.findIndex(pin => pin.name === "A0")}`);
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
}

async function datapath() {
  const { table42, table43 } = DATAPATH_ANSWER_KEY;
  for (const [index, row] of [...table42, ...table43].entries()) {
    const value = [3, 2, null, null, 0x17, 8, 0, null][index];
    await mark(`表 ${index < 4 ? "4-2" : "4-3"} 第 ${index % 4 + 1} 拍｜${row.action}。先拨微命令，再点节拍发生器的 Start。`);
    if (value !== null) await switches("SWD", value);
    for (const [key, value] of Object.entries(row.micro)) await switchTo(DATAPATH_CONTROL_SWITCHES[key], value);
    await control("T1").click();
    await expect(lab.getByText(`已从画布节拍发生器记录 ${index + 1} 个周期。`)).toBeAttached();
    if (index === 3) await expect(lab.getByText("本拍总线采样 0BH，DR1 03H→0BH。", { exact: true })).toBeAttached();
  }
  await expect(measurement).toContainText("2/2");
}

async function cpu() {
  await control("T1").click();
  await expect(tutorial.getByRole("status")).toContainText("填写取指顺序预测");
  await tutorial.getByRole("button", { name: "填写取指顺序预测" }).click();
  await expect(lab.getByLabel("取指顺序预测")).toBeFocused();
  await lab.getByLabel("取指顺序预测").fill("000 时 00→01→02→03→10→02，001、010、011 分别选择 ADD、STA、JMP。");
  await expect(tutorial.getByRole("status")).toHaveCount(0);
  await mark("控存 2716 选中，CLR=0 时 74LS175 保持 00。先拨 CLR=1。", control("SWMR"));
  await switchTo("SWMR", 1);
  for (const [opcode, count, label] of [[0, 6, "000 取指"], [1, 7, "001 ADD"], [2, 5, "010 STA"], [3, 4, "011 JMP"]]) {
    await mark(`在判别电路上拨到 ${label}，逐次点击画布上的 Start，跟踪每拍的微地址与 24 位灯。`, control("IR0"));
    await switches("IR", opcode, 3);
    for (let index = 0; index < count; index++) {
      await control("T1").click();
      if (recording) await page.waitForTimeout(390);
    }
  }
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
  const explanations = ["一条微指令规定一个微周期的微操作和后继地址，完成一条机器指令需要一个微程序。",
    "控存 2716、微地址寄存器 74LS175、判别逻辑和节拍发生器共同组成控制器。",
    "寄存器寻址控存，节拍使后继微地址锁存，P(1) 决定是否按操作码分支。"];
  for (const [index, label] of Object.values(CPU_REPORT_EXPLANATIONS).entries()) {
    await lab.getByLabel(label, { exact: true }).fill(explanations[index]);
  }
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
  await enterCourseLabPage(page, { expect });
  await assertCourseLabMenu(page, { expect, assert });
  const files = [];
  let aluSubmission;
  for (const [index, perform] of [alu, memory, datapath, cpu].entries()) {
    await page.bringToFront();
    if (index) {
      await page.getByRole("button", { name: "返回课程路线" }).click();
      await page.locator(".lab-course-lab-menu > summary").first().click();
    }
    await page.locator(".lab-course-lab-list button", { hasText: COURSE_LAB_MENU[index].menu }).click();
    await expect(lab.locator(".ff-canvas")).toBeVisible();
    await expect(lab.locator(".cl-console")).toHaveCount(0);
    const submit = lab.getByRole("button", { name: "提交并导出 Word", exact: true });
    await expect(submit).toBeDisabled();
    await expect(completion).toHaveCount(0);
    const classSelect = lab.getByLabel("提交班级");
    await expect(classSelect).toBeVisible();
    if (await classSelect.locator("option").count() > 2) await classSelect.selectOption({ index: 1 });
    await expect(classSelect).not.toHaveValue("");
    if (!index) {
      await openTeacher(await classSelect.inputValue());
      await expect(aluCell).toContainText("未开始");
      await expect(reportList.getByRole("row").filter({ hasText: currentStudent.username })).toContainText(fullStudentName);
      await page.bringToFront();
    }
    await page.getByRole("button", { name: "全屏实验", exact: true }).click();
    await expect(page.getByRole("button", { name: "退出全屏", exact: true })).toBeVisible();
    const panel = lab.getByRole("region", { name: "实验记录和报告" });
    await expect(panel).toBeInViewport();
    const canvasBounds = await lab.locator(".ff-canvas").boundingBox();
    const reportBounds = await panel.boundingBox();
    assert.ok(canvasBounds.x + canvasBounds.width <= reportBounds.x && canvasBounds.height > 350);
    await lab.locator(".react-flow__controls-fitview").click();
    await mark(`实验 ${index + 1}｜${labels[index]}：本次直接使用画布上的器件、引脚和指示灯。`, lab.locator(".ff-toolbar"), { chapter: true, pause: 1800 });
    if (!index) {
      const wire = courseCanvasPreset("dsvlab-alu").wires.find(({ a, b }) => a.comp === "P1" && b.comp === "DR1");
      await mark("在器件引脚之间拖出一条真实导线，把 P1 接到 DR1.CP。");
      await plugWire(wire, { drag: true });
      await expect(realWires).toHaveCount(1);
      await checkProgress("接线中");
      await teacherVideo.mark("教师端看到学生已经在画布上连接第一条导线。", reportList.locator("h3"), { chapter: true, pause: 2100 });
      await page.bringToFront();
    }
    if (index === 2) {
      await lab.getByRole("tab", { name: "讲义步骤" }).click();
      await tutorial.getByRole("button", { name: "查看控制引脚表" }).click();
      const controlsTable = lab.getByRole("table", { name: "表 4-1 控制开关接线" });
      const cyclesTable = lab.getByRole("table", { name: "表 4-2、4-3 逐拍设置" });
      await expect(controlsTable.locator("tbody tr")).toHaveCount(13);
      await expect(cyclesTable.locator("tbody tr")).toHaveCount(8);
      await expect(cyclesTable.locator("tbody tr").last()).toContainText("0FH");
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
    } else {
      await mark("载入讲义参考电路，在同一张画布上操作这些真实引脚。", lab.locator(".ff-toolbar"));
      await lab.getByRole("button", { name: "载入讲义参考电路", exact: true }).click();
    }
    await lab.getByRole("button", { name: /合上电源/ }).click();
    await perform();
    if (index === 0) {
      const cell = panel.getByLabel("0001 算术输出");
      await expect(cell).toHaveValue("00000000");
      await page.screenshot({ path: path.join(artifacts, "实验一-画布旁填写实测表.png") });
    }
    if (!index) await checkProgress("撰写报告");
    await mark("填写原理和总结，提交当前的接线和芯片实测值。", lab.getByLabel("原理说明"));
    await lab.getByLabel("原理说明").fill(notes[index][0]);
    await lab.getByLabel("实验总结").fill(notes[index][1]);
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
    assert.ok([201, 202].includes(response.status()), await response.text());
    let { report } = await response.json();
    if (response.status() === 202) {
      const id = response.request().postDataJSON().submissionId;
      await expect(lab.getByRole("status").filter({ hasText: "排队生成" })).toBeVisible();
      await expect.poll(async () => {
        const status = await page.request.get(`${base}/api/student/course-lab-reports/status/${id}`);
        assert.equal(status.status(), 200);
        report = (await status.json()).report;
        return Boolean(report);
      }, { timeout: 70000, intervals: [1000, 2000] }).toBe(true);
    }
    assert.equal(report.score, index ? 100 : 97);
    const submission = response.request().postDataJSON();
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
    if (index === 0) await expect(completion).toContainText("97/100");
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
    assert.equal(bytes.length, report.size);
    const docx = await JSZip.loadAsync(bytes, { checkCRC32: true });
    const word = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
    const readXml = async part => new DOMParser().parseFromString(await docx.file(part).async("string"), "application/xml");
    const body = await readXml("word/document.xml");
    assert.ok(body.getElementsByTagNameNS(word, "tbl").length >= 2);
    assert.ok(docx.file("word/media/circuit.png"));
    assert.ok(docx.file("word/media/reference-circuit.png"));
    const settings = await readXml("word/settings.xml");
    for (const lock of Array.from(settings.getElementsByTagNameNS(word, "documentProtection"))) {
      assert.ok(!["true", "1", "on"].includes(lock.getAttributeNS(word, "enforcement")), "报告应可编辑");
    }
    const textOf = doc => Array.from(doc.getElementsByTagNameNS(word, "t"), item => item.textContent).join("").replace(/\s+/g, "");
    const text = textOf(body) + textOf(await readXml("word/header1.xml"));
    for (const note of notes[index]) assert.ok(text.includes(note.replace(/\s+/g, "")), note);
    for (const expected of ["计算机组成原理", "信息工程学院", fullStudentName, currentStudent.username, "实验总结", "提交时的画布截图", "讲义操作与提交", "提交并导出Word", `本次实验得分${report.score}/100`]) assert.ok(text.includes(expected), expected);
    const referenceCaption = ["8位运算器信号流图", "6116选址、写入与读出信号流图", "数据通路与微命令信号流图", "微程序控制器信号流图"][index];
    assert.equal(text.split(referenceCaption).length, 2, referenceCaption);
    assert.doesNotMatch(text, /多思|circuit5|存储器芯片读写|第[12]关|截图留存|选A|排版必须美观|讲义参考布局|讲义参考图/i);
    if (index === 0) {
      for (const expected of ["00000000", "00001100", "10111110", "97/100"]) assert.ok(text.includes(expected), expected);
      assert.match(text, /0001A或B00000000\(A或B\)取反00011000/);
    }
    if (index === 1) for (const expected of ["11H", "12H", "13H", "独立读回实测", "根据本次实测生成", "查看存储器"]) assert.ok(text.includes(expected), expected);
    if (index === 2) for (const expected of ["表4-2", "表4-3", "DR1写回：0BH", "00H单元写回：0FH", "根据本次实测生成", "点击Start，使DR1+DR2经总线写回DR1", "用T4锁存对应寄存器"]) assert.ok(text.includes(expected), expected);
    if (index === 3) for (const expected of ["表7-2", "STA从12进入14", "微地址实测", "LDDR1", "LDDR2", "~LOAD"]) assert.ok(text.includes(expected), expected);
    if (recording) await studentVideo.showReport(expectedFilename, notes[index], submission.boardImage);
    files.push({ report, bytes });
    await page.getByRole("button", { name: "退出全屏", exact: true }).click();
    await mark(`核对下载的 Word｜${labels[index]} 的实测数据已填入讲义报告`, null, { chapter: true });
    console.log(`${labels[index]}：元件画布操作、报告提交与表格检查通过。`);
  }
  await teacher.bringToFront();
  await checkProgress("已提交");
  await expect(aluCell).toContainText("97 分 · 通过");
  await expect(reportList.getByRole("link", { name: "下载 Word 报告" })).toHaveCount(4);
  await teacherVideo.mark("教师端可查看四项实验的正式报告。", aluCell, { chapter: true, pause: 2300 });
  for (const { report, bytes } of files) {
    const fileResponse = await teacher.request.head(new URL(report.downloadUrl, base).href);
    assert.equal(fileResponse.status(), 200);
    assert.equal(fileResponse.headers()["content-type"], "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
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
  for (const [label, tableEntries, expectedScore] of [["all-wrong", incorrectAnswers, 0], ["perfect", correctAnswers, 100]]) {
    const response = await page.request.post(`${base}/api/student/course-lab-reports`, { timeout: 90000, data: {
      ...aluSubmission, submissionId: `qa-alu-${label}`, answers: { ...aluSubmission.answers, tableEntries },
    } });
    assert.equal(response.status(), 201, await response.text());
    const { report } = await response.json();
    assert.equal(report.score, expectedScore);
    assert.equal(report.passed, expectedScore === 100);
  }
  console.log("运算器评分校验通过：全对 100，一格错误 97，全错 0 且未通过。");
  await Promise.all([studentVideo.save(), teacherVideo.save()]);
  console.log("师生下载的四份 Word 逐字节一致。");
} catch (error) {
  await page.screenshot({ path: path.join(artifacts, "failure.png"), fullPage: true }).catch(() => {});
  throw error;
} finally {
  await browser.close();
}
