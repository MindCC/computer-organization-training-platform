/**
 * 讲义参考电路：四个实验各一份可以直接载入的接线方案。
 *
 * 目的是让学生不必从零手搭几十根线：载入后先看“讲义要求的接法长什么样”，
 * 再改开关、打脉冲、读结果；教师也可以把它当演示电路。
 * 接线一律按讲义原理图的核心信号走（操作数、功能选择、片选、写使能、时钟），
 * 不是“能跑就算”的简化版。
 */
import { addComponent, addWire, createCircuit, moveComponent, pinIndices, removeComponent, removeWire, updateComponentState } from "./engine.js";
import { MEMORY_LAB_INITIAL_RAM } from "../memoryLab.js";
import { DATAPATH_LAB_INITIAL_RAM } from "../datapathLab.js";
import { MEMORY_BOARD_LAYOUT } from "./memoryWiring.js";
import { PHYSICAL_LAYOUT } from "./physicalLayout.js";

function ramImage(initial) {
  const cells = new Uint8Array(2048);
  for (const [address, value] of Object.entries(initial)) cells[Number(address)] = value;
  return cells;
}

/** 引脚名 → 序号（单引脚器件只有一个无名脚，用 0）。 */
function pinIndex(type, pin) {
  if (typeof pin === "number") return pin;
  const index = pinIndices(type).byName.get(pin);
  if (index === undefined) throw new Error(`${type} 没有引脚 ${pin}`);
  return index;
}

function place(circuit, spec) {
  let next = circuit;
  for (const item of spec) {
    next = addComponent(next, item.type, item.x, item.y, { id: item.id, label: item.label ?? "" });
    if (item.state) next = updateComponentState(next, item.id, item.state);
  }
  return next;
}

function connect(circuit, spec) {
  const byId = new Map(circuit.components.map((component) => [component.id, component]));
  let next = circuit;
  for (const [aId, aPin, bId, bPin] of spec) {
    const a = byId.get(aId);
    const b = byId.get(bId);
    if (!a || !b) throw new Error(`参考电路接线引用了不存在的器件：${aId} / ${bId}`);
    next = addWire(next, { comp: aId, pin: pinIndex(a.type, aPin) }, { comp: bId, pin: pinIndex(b.type, bPin) });
  }
  return next;
}

/** 一排开关：第 i 个开关接第 i 个目标脚。 */
function busSwitches(targetId, pins, { prefix, x, y, dx = 52, on = null, onFor = null }) {
  const components = pins.map((unused, i) => {
    const state = onFor ? { on: onFor(i) ? 1 : 0 } : on === null ? undefined : { on: on ? 1 : 0 };
    return { id: `${prefix}${i}`, type: "Switch", x: x + i * dx, y, label: `SW${i}`, state };
  });
  const wires = pins.map((pin, i) => [`${prefix}${i}`, 0, targetId, pin]);
  return { components, wires };
}

/* -------------------------------------------------------------- 实验一：运算器 */

// 按讲义图 1.2 分层放置器件。位序从左到右为高位到低位。
const ALU_BOARD_LAYOUT = {
  U245A: [320, 94], ALU2: [146, 244], ALU1: [473, 216],
  DR1: [132, 405], DR2: [461, 405], U245S: [326, 558],
  P1: [360, 420], P2: [684, 426],
  SWALU: [266, 106], SWMR: [72, 503], SWSW: [267, 557], DIR: [666, 503],
  SWS3: [729, 364], SWS2: [766, 364], SWS1: [803, 364], SWS0: [840, 364],
  SWM: [877, 364], SWC: [914, 364], LEDC: [594, 18],
  ...Object.fromEntries(Array.from({ length: 8 }, (_, bit) => [
    [`LED${bit}`, [345 + (7 - bit) * 27, 18]],
    [`SWD${bit}`, [304 + (7 - bit) * 34, 660]],
  ]).flat()),
};

function buildAlu() {
  let circuit = createCircuit({ powered: true });
  circuit = place(circuit, [
    { id: "ALU1", type: "74LS181", x: 360, y: 130, label: "181 低位" },
    { id: "ALU2", type: "74LS181", x: 720, y: 130, label: "181 高位" },
    { id: "DR1", type: "74LS273", x: 360, y: 240, label: "DR1" },
    { id: "DR2", type: "74LS273", x: 720, y: 240, label: "DR2" },
    { id: "U245S", type: "74LS245", x: 360, y: 355, label: "数据开关三态门" },
    { id: "U245A", type: "74LS245", x: 720, y: 355, label: "ALU 输出三态门" },
    { id: "P1", type: "SinglePulse", x: 290, y: 235, label: "P1 → DR1" },
    { id: "P2", type: "SinglePulse", x: 660, y: 235, label: "P2 → DR2" },
    { id: "SWM", type: "Switch", x: 140, y: 320, label: "M", state: { on: 0 } },
    { id: "SWC", type: "Switch", x: 210, y: 320, label: "Cn", state: { on: 1 } },
    { id: "SWSW", type: "Switch", x: 290, y: 425, label: "SW-BUS（0 开）", state: { on: 1 } },
    { id: "SWALU", type: "Switch", x: 660, y: 425, label: "ALU-BUS（0 开）", state: { on: 1 } },
    { id: "SWMR", type: "Switch", x: 940, y: 250, label: "MR（0 清零）", state: { on: 1 } },
    { id: "DIR", type: "Switch", x: 940, y: 400, label: "DIR（1 正向）", state: { on: 1 } },
    ...Array.from({ length: 8 }, (_, bit) => ({ id: `LED${bit}`, type: "Led", x: 300 + bit * 70, y: 20, label: `F${bit}` })),
    { id: "LEDC", type: "Led", x: 900, y: 20, label: "Cn+4（低有效）" },
  ]);
  const bits = Array.from({ length: 8 }, (_, bit) => bit);
  const data = busSwitches("U245S", bits.map(bit => `A${bit}`), { prefix: "SWD", x: 300, y: 495 });
  const select = busSwitches("ALU1", ["S0", "S1", "S2", "S3"], { prefix: "SWS", x: 45, y: 205 });
  select.components.forEach((component, bit) => { component.label = `S${bit}`; });
  circuit = place(circuit, [...data.components, ...select.components]);
  return connect(circuit, [
    ...data.wires, ...select.wires,
    ...bits.flatMap(bit => {
      const alu = bit < 4 ? "ALU1" : "ALU2";
      const low = bit % 4;
      return [
        ["DR1", `Q${bit}`, alu, `A${low}`], ["DR2", `Q${bit}`, alu, `B${low}`],
        ["U245S", `B${bit}`, "DR1", `D${bit}`], ["U245S", `B${bit}`, "DR2", `D${bit}`],
        [alu, `F${low}`, "U245A", `A${bit}`], ["U245A", `B${bit}`, `LED${bit}`, 0],
      ];
    }),
    ...[0, 1, 2, 3].map(bit => [`SWS${bit}`, 0, "ALU2", `S${bit}`]),
    ["SWM", 0, "ALU1", "M"], ["SWM", 0, "ALU2", "M"],
    ["SWC", 0, "ALU1", "Cn"], ["ALU1", "Cn+4", "ALU2", "Cn"], ["ALU2", "Cn+4", "LEDC", 0],
    ["SWMR", 0, "DR1", "-MR"], ["SWMR", 0, "DR2", "-MR"],
    ["DIR", 0, "U245S", "DIR"], ["DIR", 0, "U245A", "DIR"],
    ["SWSW", 0, "U245S", "-E"], ["SWALU", 0, "U245A", "-E"],
    ["P1", 0, "DR1", "CP"], ["P2", 0, "DR2", "CP"],
  ]);
}

/* ------------------------------------------------------------ 实验二：存储器 */

function buildMemory() {
  let circuit = createCircuit({ powered: true });
  circuit = place(circuit, [
    { id: "RAM1", type: "RAM6116", x: 380, y: 55, label: "6116 (2K×8)", state: { cells: ramImage(MEMORY_LAB_INITIAL_RAM) } },
    { id: "AR", type: "74LS273", x: 380, y: 190, label: "地址寄存器 AR" },
    { id: "U245", type: "74LS245", x: 380, y: 330, label: "数据开关三态门" },
    { id: "P1", type: "SinglePulse", x: 680, y: 100, label: "P1 写入" },
    { id: "P2", type: "SinglePulse", x: 680, y: 210, label: "P2 锁存地址" },
    { id: "NWE", type: "NOTgate", x: 650, y: 155, label: "写脉冲反相" },
    { id: "SWCE", type: "Switch", x: 745, y: 60, label: "CE（0 选中）", state: { on: 1 } },
    { id: "SWOE", type: "Switch", x: 745, y: 145, label: "OE（0 读出）", state: { on: 1 } },
    { id: "SWE", type: "Switch", x: 745, y: 280, label: "SW-BUS（0 开）", state: { on: 1 } },
    { id: "DIR", type: "Switch", x: 745, y: 345, label: "DIR / AR 常态", state: { on: 1 } },
    ...Array.from({ length: 8 }, (_, bit) => ({ id: `LED${bit}`, type: "Led", x: 60 + bit * 56, y: 20, label: `D${bit}` })),
  ]);
  const pins = Array.from({ length: 8 }, (_, bit) => `A${bit}`);
  const data = busSwitches("U245", pins, { prefix: "SWD", x: 60, y: 465 });
  circuit = place(circuit, data.components);
  return connect(circuit, [
    ...data.wires,
    ...pins.flatMap((pin, bit) => [
      ["AR", `Q${bit}`, "RAM1", pin],
      ["U245", `B${bit}`, "AR", `D${bit}`],
      ["U245", `B${bit}`, "RAM1", `IO${bit}`],
      ["U245", `B${bit}`, `LED${bit}`, 0],
    ]),
    ["SWCE", 0, "RAM1", "-CE"],
    ["SWOE", 0, "RAM1", "-OE"],
    ["P1", 0, "NWE", 0],
    ["NWE", 1, "RAM1", "-WE"],
    ["P2", 0, "AR", "CP"],
    ["DIR", 0, "AR", "-MR"],
    ["DIR", 0, "U245", "DIR"],
    ["SWE", 0, "U245", "-E"],
  ]);
}

/* ------------------------------------------------------------ 实验三：数据通路 */

function buildDatapath() {
  let circuit = createCircuit({ powered: true });
  circuit = place(circuit, [
    { id: "ALU_LO", type: "74LS181", x: 330, y: 120, label: "181 低位" },
    { id: "ALU_HI", type: "74LS181", x: 330, y: 210, label: "181 高位" },
    { id: "DR1", type: "74LS273", x: 60, y: 60, label: "DR1" },
    { id: "DR2", type: "74LS273", x: 60, y: 190, label: "DR2" },
    { id: "AR", type: "74LS273", x: 620, y: 60, label: "AR 地址寄存器" },
    { id: "RAM1", type: "RAM6116", x: 600, y: 320, label: "6116", state: { cells: ramImage(DATAPATH_LAB_INITIAL_RAM) } },
    { id: "BUS1", type: "BUS", x: 60, y: 480, label: "数据总线" },
    { id: "U245A", type: "74LS245", x: 330, y: 330, label: "运算器输出 245" },
    { id: "U245B", type: "74LS245", x: 60, y: 330, label: "数据开关 245" },
    { id: "T1", type: "SequeTimer", x: 620, y: 480, label: "节拍 T1~T4" },
    { id: "P1", type: "SinglePulse", x: 740, y: 480, label: "写脉冲" },
    { id: "NWE", type: "NOTgate", x: 790, y: 480, label: "写脉冲反相" },
    { id: "SWEN_S", type: "Switch", x: 820, y: 120, label: "-E 数据开关", state: { on: 1 } },
    { id: "SWEN_A", type: "Switch", x: 820, y: 190, label: "-E 运算器出", state: { on: 1 } },
    { id: "DIR", type: "Switch", x: 820, y: 260, label: "DIR 正向", state: { on: 1 } },
    { id: "SWCE", type: "Switch", x: 850, y: 330, label: "-CE（0 选中）", state: { on: 1 } },
    { id: "SWOE", type: "Switch", x: 900, y: 330, label: "-OE（0 读出）", state: { on: 1 } },
    { id: "SWM", type: "Switch", x: 820, y: 400, label: "M 算术", state: { on: 0 } },
    { id: "SWC", type: "Switch", x: 880, y: 400, label: "Cn 无进位", state: { on: 1 } },
  ]);
  const data = busSwitches("U245B", ["A0", "A1", "A2", "A3", "A4", "A5", "A6", "A7"], { prefix: "SWD", x: 40, y: 620, dx: 48, onFor: (i) => i === 0 || i === 2 });
  circuit = place(circuit, data.components);
  const s = busSwitches("ALU_LO", ["S0", "S1", "S2", "S3"], { prefix: "SWS", x: 560, y: 620, dx: 48, onFor: (i) => i === 0 });
  circuit = place(circuit, s.components);

  const wires = [
    // 寄存器 ← 总线（Q 是输出，D 是输入）
    ...Array.from({ length: 8 }, (unused, i) => ["BUS1", `A${i}`, "DR1", `D${i}`]),
    ...Array.from({ length: 8 }, (unused, i) => ["BUS1", `A${i}`, "DR2", `D${i}`]),
    ...Array.from({ length: 8 }, (unused, i) => ["BUS1", `A${i}`, "AR", `D${i}`]),
    // ALU 的 A/B 来自 DR1/DR2
    ...Array.from({ length: 4 }, (unused, i) => ["DR1", `Q${i}`, "ALU_LO", `A${i}`]),
    ...Array.from({ length: 4 }, (unused, i) => ["DR1", `Q${i + 4}`, "ALU_HI", `A${i}`]),
    ...Array.from({ length: 4 }, (unused, i) => ["DR2", `Q${i}`, "ALU_LO", `B${i}`]),
    ...Array.from({ length: 4 }, (unused, i) => ["DR2", `Q${i + 4}`, "ALU_HI", `B${i}`]),
    // 低位进位 → 高位进位
    ["ALU_LO", "Cn+4", "ALU_HI", "Cn"],
    // 运算器输出经 245 挂总线
    ...Array.from({ length: 4 }, (unused, i) => ["ALU_LO", `F${i}`, "U245A", `A${i}`]),
    ...Array.from({ length: 4 }, (unused, i) => ["ALU_HI", `F${i}`, "U245A", `A${i + 4}`]),
    ...Array.from({ length: 8 }, (unused, i) => ["U245A", `B${i}`, "BUS1", `A${i}`]),
    // 数据开关经 245 挂总线
    ...Array.from({ length: 8 }, (unused, i) => ["U245B", `B${i}`, "BUS1", `A${i}`]),
    // 地址寄存器 → 存储器地址，存储器数据 ← 总线
    ...Array.from({ length: 8 }, (unused, i) => ["AR", `Q${i}`, "RAM1", `A${i}`]),
    ...Array.from({ length: 8 }, (unused, i) => ["BUS1", `A${i}`, "RAM1", `IO${i}`]),
    // 时钟与微命令
    ["T1", "T1", "DR1", "CP"],
    ["T1", "T2", "DR2", "CP"],
    ["T1", "T3", "AR", "CP"],
    ["P1", 0, "NWE", 0],
    ["NWE", 1, "RAM1", "-WE"],
    ["SWEN_S", 0, "U245B", "-E"],
    ["SWEN_A", 0, "U245A", "-E"],
    ["DIR", 0, "U245A", "DIR"],
    ["DIR", 0, "U245B", "DIR"],
    ["SWCE", 0, "RAM1", "-CE"],
    ["SWOE", 0, "RAM1", "-OE"],
    ["DIR", 0, "DR1", "-MR"],
    ["DIR", 0, "DR2", "-MR"],
    ["DIR", 0, "AR", "-MR"],
    ["SWM", 0, "ALU_LO", "M"],
    ["SWM", 0, "ALU_HI", "M"],
    ["SWC", 0, "ALU_LO", "Cn"],
  ];

  return connect(circuit, [
    ...wires,
    ...data.wires,
    ...s.wires,
    // 高位 181 的功能选择与低位共用（讲义里 S3~S0 同时送两片）
    ...["S0", "S1", "S2", "S3"].map((pin, i) => [`SWS${i}`, 0, "ALU_HI", pin]),
  ]);
}

/* ------------------------------------------------------------ 实验四：微程序 */

function buildCpu() {
  let circuit = createCircuit({ powered: true });
  circuit = place(circuit, [
    { id: "U_CTRL", type: "EPROM2716C3", x: 240, y: 90, label: "控存 2716（C3）" },
    { id: "U_uAR", type: "74LS175", x: 240, y: 210, label: "微地址寄存器 175" },
    { id: "U_AR", type: "74LS273", x: 620, y: 90, label: "AR" },
    { id: "RAM1", type: "RAM6116", x: 600, y: 210, label: "6116" },
    { id: "T1", type: "SequeTimer", x: 620, y: 330, label: "节拍发生器" },
    { id: "P1", type: "SinglePulse", x: 740, y: 330, label: "微地址脉冲" },
    { id: "SWCE", type: "Switch", x: 240, y: 330, label: "-CE/-OE 低", state: { on: 0 } },
    { id: "SWMR", type: "Switch", x: 300, y: 330, label: "-MR 不清零", state: { on: 1 } },
  ]);
  const data = busSwitches("U_AR", ["D0", "D1", "D2", "D3", "D4", "D5", "D6", "D7"], { prefix: "SWD", x: 560, y: 430, dx: 46 });
  const leds = Array.from({ length: 24 }, (_, i) => ({ id: `LED${i}`, type: "Led", x: 65 + i * 43, y: 10, label: `Q${i}` }));
  const branch = [0, 1, 2].flatMap(bit => [
    { id: `IR${bit}`, type: "Switch", x: 60 + bit * 80, y: 470, label: `IR${5 + bit}` },
    { id: `AND${bit}`, type: "ANDgate", x: 60 + bit * 80, y: 405 },
    { id: `OR${bit}`, type: "ORgate", x: 60 + bit * 80, y: 345 },
  ]);
  circuit = place(circuit, [...branch, ...data.components, ...leds]);
  return connect(circuit, [
    ...[0, 1, 2].flatMap(bit => [
      [`IR${bit}`, 0, `AND${bit}`, 0], ["U_CTRL", "Q4", `AND${bit}`, 1],
      [`AND${bit}`, 2, `OR${bit}`, 0], ["U_CTRL", `Q${bit}`, `OR${bit}`, 1],
      [`OR${bit}`, 2, "U_uAR", `D${bit}`],
    ]),
    ["U_CTRL", "Q3", "U_uAR", "D3"],
    ...data.wires,
    ["SWCE", 0, "U_CTRL", "-CE"],
    ["SWCE", 0, "U_CTRL", "-OE"],
    ["SWCE", 0, "U_CTRL", "A4"],
    ["SWCE", 0, "U_CTRL", "A5"],
    ["SWMR", 0, "U_uAR", "-MR"],
    ["SWMR", 0, "U_AR", "-MR"],
    ["U_uAR", "Q0", "U_CTRL", "A0"],
    ["U_uAR", "Q1", "U_CTRL", "A1"],
    ["U_uAR", "Q2", "U_CTRL", "A2"],
    ["U_uAR", "Q3", "U_CTRL", "A3"],
    ["P1", 0, "U_uAR", "CP"],
    ["T1", "T1", "U_AR", "CP"],
    ...Array.from({ length: 24 }, (_, i) => [`LED${i}`, 0, "U_CTRL", `Q${i}`]),
    ...Array.from({ length: 8 }, (unused, i) => ["U_AR", `Q${i}`, "RAM1", `A${i}`]),
    ["SWCE", 0, "RAM1", "-CE"],
    ["SWCE", 0, "RAM1", "-OE"],
  ]);
}

export const PRESETS = Object.freeze({
  "dsvlab-alu": buildAlu,
  "dsvlab-memory": buildMemory,
  "dsvlab-datapath": buildDatapath,
  "dsvlab-cpu": buildCpu,
});

/** 取某个实验的参考电路（每次调用返回一份新电路，学生改了不会污染模板）。 */
export function presetFor(labId) {
  const build = PRESETS[labId];
  return build ? build() : null;
}

export const DATAPATH_CONTROL_SWITCHES = Object.freeze({
  s3: "SWS3", s2: "SWS2", s1: "SWS1", s0: "SWS0", m: "SWM", cn: "SWC",
  ce: "SWCE", we: "SWOE", ldar: "SWAR", lddr1: "SWDR1", lddr2: "SWDR2",
  aluBus: "SWEN_A", swBus: "SWEN_S",
});

function replaceWires(circuit, predicate) {
  return circuit.wires.filter(predicate).reduce((next, wire) => removeWire(next, wire.id), circuit);
}

/** 正式版在原画布模板上接入讲义的锁存使能和 Step 时序。 */
export function courseCanvasPreset(labId) {
  let circuit = presetFor(labId);
  if (!circuit) return null;
  circuit = { ...circuit, powered: false };
  if (labId === "dsvlab-alu") {
    for (const [id, [x, y]] of Object.entries(PHYSICAL_LAYOUT["dsvlab-alu"])) circuit = moveComponent(circuit, id, x, y);
    return circuit;
  }
  if (labId === "dsvlab-memory") {
    circuit = replaceWires(circuit, wire => ["NWE", "P1", "P2"].includes(wire.a.comp));
    circuit = place(circuit, [
      { id: "SWLDAR", type: "Switch", x: 850, y: 205, label: "LDAR", state: { on: 1 } },
      { id: "GAR", type: "ANDgate", x: 540, y: 255, label: "地址锁存使能" },
      { id: "GWE", type: "ANDgate", x: 625, y: 115, label: "写使能" },
      ...Array.from({ length: 8 }, (_, bit) => ({ id: `ALED${bit}`, type: "Led", x: 60 + bit * 39, y: 330, label: `A${bit}` })),
    ]);
    circuit = { ...circuit, components: circuit.components.map(item => item.id === "SWOE" ?
      { ...item, label: "WE（1 写）", state: { on: 0 } } : item) };
    for (const [id, [x, y]] of Object.entries(PHYSICAL_LAYOUT["dsvlab-memory"])) circuit = moveComponent(circuit, id, x, y);
    return connect(circuit, [
      ["P1", 0, "GWE", 0], ["SWOE", 0, "GWE", 1], ["GWE", 2, "NWE", 0], ["NWE", 1, "RAM1", "-WE"],
      ["P2", 0, "GAR", 0], ["SWLDAR", 0, "GAR", 1], ["GAR", 2, "AR", "CP"],
      ...Array.from({ length: 8 }, (_, bit) => ["AR", `Q${bit}`, `ALED${bit}`, 0]),
    ]);
  }
  if (labId === "dsvlab-datapath") {
    circuit = removeComponent(removeComponent(circuit, "P1"), "NWE");
    circuit = replaceWires(circuit, wire => wire.a.comp === "T1");
    circuit = moveComponent(circuit, "BUS1", 60, 557);
    const registers = [["AR", "SWAR"], ["DR1", "SWDR1"], ["DR2", "SWDR2"]];
    circuit = place(circuit, [
      ...registers.flatMap(([id, control], index) => [
        { id: control, type: "Switch", x: 950 + index * 64, y: 505, label: `LD${id}`, state: { on: 0 } },
        { id: `G${id}`, type: "ANDgate", x: 950 + index * 64, y: 435, label: `锁存 ${id}` },
      ]),
      { id: "GWE", type: "NANDgate", x: 890, y: 475, label: "写入门" },
      ...Array.from({ length: 8 }, (_, bit) => ({ id: `LED${bit}`, type: "Led", x: 308 + bit * 48, y: 10, label: `D${bit}` })),
    ]);
    circuit = { ...circuit, components: circuit.components.map(item => {
      if (item.id === "SWOE") return { ...item, label: "WE（1 写）", state: { on: 0 } };
      if (item.id === "T1") return { ...item, state: { ...item.state, phase: -1 } };
      if (/^SWS\d$/.test(item.id)) return { ...item, label: `S${item.id.at(-1)}`, state: { on: 0 } };
      if (/^SWD\d$/.test(item.id)) return { ...item, state: { on: 0 } };
      return item;
    }) };
    for (const [id, [x, y]] of Object.entries(PHYSICAL_LAYOUT["dsvlab-datapath"])) circuit = moveComponent(circuit, id, x, y);
    return connect(circuit, [
      ...registers.flatMap(([id, control]) => [
        ["T1", "T4", `G${id}`, 0], [control, 0, `G${id}`, 1], [`G${id}`, 2, id, "CP"],
      ]),
      ["SWOE", 0, "GWE", 0], ["T1", "T3", "GWE", 1], ["GWE", 2, "RAM1", "-WE"],
      ...Array.from({ length: 8 }, (_, bit) => ["BUS1", `A${bit}`, `LED${bit}`, 0]),
    ]);
  }
  if (labId === "dsvlab-cpu") {
    for (const id of ["P1", "U_AR", "RAM1", ...Array.from({ length: 8 }, (_, bit) => `SWD${bit}`)]) {
      circuit = removeComponent(circuit, id);
    }
    for (const [id, [x, y]] of Object.entries(PHYSICAL_LAYOUT["dsvlab-cpu"])) circuit = moveComponent(circuit, id, x, y);
    circuit = moveComponent(moveComponent(circuit, "SWCE", 250, 420), "SWMR", 320, 420);
    circuit = updateComponentState(updateComponentState(circuit, "T1", { phase: -1 }), "SWMR", { on: 0 });
    circuit = { ...circuit, components: circuit.components.map(item => item.id === "SWMR" ?
      { ...item, label: "CLR（0 清零）" } : item) };
    return connect(circuit, [["T1", "T4", "U_uAR", "CP"]]);
  }
  return circuit;
}

export const PRESET_LAB_IDS = Object.freeze(Object.keys(PRESETS));
