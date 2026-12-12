/**
 * 实验四　CPU 组成与机器指令的执行（微程序控制器）。
 *
 * 控存为三片 2716 级联的 15 个 24 位控制字（讲义图 7-2「微程序二进制代码」）。
 * 位序与讲义表 7-2 一致：
 *   23 S3 · 22 S2 · 21 S1 · 20 S0 · 19 M · 18 ~Cn · 17 ~CE · 16 WE ·
 *   15 ~LOAD · 14 ~LDR0 · 13 ~LDR1 · 12 ~LDR2 · 11 ~LDIR · 10 ~LDPC · 9 ~LDAR ·
 *   8 ~ALU-B · 7 ~PC-B · 6 ~SW-B · 5 ~R0-B · 4 P(1) · 3 µA3 · 2 µA2 · 1 µA1 · 0 µA0
 *
 * 电平约定（由 15 个控制字与流程图互相印证得到，单测逐条锁住）：
 * - LDR0/LDR1/LDR2/LDIR/LDAR 记 1 为“允许打入”，~LOAD=0 并行装入 PC，LDPC=1 使 PC 自增；
 * - ~CE / ~ALU-B / ~PC-B / ~SW-B / ~R0-B 记 0 为“选中/驱动”；
 * - ~CE=0 且 WE=0 为读，~CE=0、WE=1 为写；
 * - P(1)=1 表示本拍由判别逻辑给出后继微地址低 3 位（8 + IR7～IR5）。
 */
import { bitString, hex8, ls181Pair } from "./chips.js";

export const CPU_LAB_ID = "dsvlab-cpu";

export const CPU_FIELDS = Object.freeze([
  { key: "s3", bit: 23, label: "S3" }, { key: "s2", bit: 22, label: "S2" },
  { key: "s1", bit: 21, label: "S1" }, { key: "s0", bit: 20, label: "S0" },
  { key: "m", bit: 19, label: "M" }, { key: "cn", bit: 18, label: "~Cn" },
  { key: "ce", bit: 17, label: "~CE" }, { key: "we", bit: 16, label: "WE" },
  { key: "load", bit: 15, label: "~LOAD" },
  { key: "ldr0", bit: 14, label: "LDR0" }, { key: "ldr1", bit: 13, label: "LDDR1" },
  { key: "ldr2", bit: 12, label: "LDDR2" }, { key: "ldir", bit: 11, label: "LDIR" },
  { key: "ldpc", bit: 10, label: "LDPC" }, { key: "ldar", bit: 9, label: "LDAR" },
  { key: "aluBus", bit: 8, label: "ALU→E" }, { key: "pcBus", bit: 7, label: "PC→E" },
  { key: "swBus", bit: 6, label: "SW→E" }, { key: "r0Bus", bit: 5, label: "R0→E" },
  { key: "p1", bit: 4, label: "P(1)" },
  { key: "ua3", bit: 3, label: "µA3" }, { key: "ua2", bit: 2, label: "µA2" },
  { key: "ua1", bit: 1, label: "µA1" }, { key: "ua0", bit: 0, label: "µA0" },
]);

export const CPU_LAB_WIRES = Object.freeze([
  { id: "power", from: "电源 +5V", to: "2716 / 74LS175 / 时序发生器 VCC", hint: "先接电源。" },
  { id: "ir-judge", from: "IR7～IR5 开关", to: "判别逻辑输入", hint: "判别逻辑读 IR7～IR5 三根引脚。" },
  { id: "judge-ua", from: "判别逻辑输出", to: "微地址寄存器 µA1、µA0", hint: "分支时由判别逻辑改写低两位。" },
  { id: "ua-175", from: "控制字 µA3～µA0", to: "74LS175 的 D 端", hint: "后继微地址写回微地址寄存器。" },
  { id: "175-rom", from: "74LS175 的 Q 端", to: "2716 的 A3～A0", hint: "微地址寄存器输出作为控存地址。" },
  { id: "rom-ce", from: "CE、OE、A4、A5", to: "低电平（0）", hint: "讲义要求 CE、OE、A4、A5 都置 0。" },
  { id: "rom-word", from: "三片 2716 的 Q0～Q23", to: "24 位控制字总线", hint: "三片 2716 合成 24 位控制字。" },
  { id: "clk", from: "时序发生器", to: "74LS175 的 CP", hint: "Start 每按一次发一个时钟。" },
  { id: "clr", from: "清零开关 CLR", to: "74LS175 的 ~CLR", hint: "CLR=0 时微地址寄存器清零。" },
  { id: "data-sw", from: "数据开关 SW7～SW0", to: "PC / R0 输入通路", hint: "SW→PC 与 SW→R0 的数据来源。" },
  { id: "word-lights", from: "24 位控制字", to: "控制字指示灯", hint: "用指示灯逐位核对控制字。" },
]);

/** 机器指令：IR7～IR5 为操作码，操作数地址紧随指令之后存放。 */
export const CPU_OPCODES = Object.freeze({ "000": "IN", "001": "ADD", "010": "STA", "011": "JMP" });

/** 本实验独立的初始存储器：一段含 ADD / STA / JMP 的小程序。 */
export const CPU_LAB_INITIAL_RAM = Object.freeze({
  0x10: 0x20, // ADD
  0x11: 0x1f, // 操作数地址
  0x12: 0x40, // STA
  0x13: 0x1e, // 存放地址
  0x14: 0x60, // JMP
  0x15: 0x10, // 跳转目标
  0x1e: 0x00,
  0x1f: 0x07,
});

/**
 * 控存 15 个单元（下标即微地址；显示用八进制，与讲义流程图标签 00～16 一致）。
 *
 * 本表就是本实验烧入三片 2716 的实际内容：每条低 4 位（μA3～μA0）串出后继微地址，
 * 取指回路 00→01→02→03 与 ADD/STA/JMP 三条分支都由它自己走出来。
 * 分支入口由判别逻辑给出（8 + IR7～IR5）：ADD→11、STA→12、JMP→13。
 */
export const CONTROL_STORE = Object.freeze([
  0x0681e1, 0x0605a2, 0x068763, 0x0489f8, 0x0483e5,
  0x0491e6, 0x06a1c7, 0x96c0e2, 0x06c1a2, 0x068764,
  0x06876c, 0x06876e, 0x0483ed, 0x0581c2, 0x0405e2,
]);

/** 讲义流程图上的显示标签：微地址按八进制两位显示（10₈ = 8）。 */
export function addressLabel(address) {
  return Number(address).toString(8).padStart(2, "0");
}

/**
 * 讲义表 7-2《微程序二进制代码表》给出的 24 位字段位序（这是唯一有出处的定义）：
 *
 *   位 23～20  S3 S2 S1 S0     位 19  M            位 18  ~Cn
 *   位 17      ~CE             位 16  WE           位 15  ~LOAD
 *   位 14      LDR0            位 13  LDDR1        位 12  LDDR2
 *   位 11      LDIR            位 10  LDPC         位 9   LDAR
 *   位 8       ALU→E           位 7   PC→E         位 6   SW→E
 *   位 5       R0→E            位 4   P(1)         位 3～0 μA3 μA2 μA1 μA0
 *
 * 这就是本平台唯一的微指令格式。讲义只给了 24 位，控存也只有 15 条，
 * 因此不提供 32 位（C4）版本：多出来的 8 位在原始资料里没有任何字段定义。
 */
export const CONTROL_STORE_WIDTH = 24;

export function decodeControlWord(word) {
  const bits = {};
  for (const field of CPU_FIELDS) bits[field.key] = (word >> field.bit) & 1;
  return {
    ...bits,
    word,
    wordText: `0x${word.toString(16).toUpperCase().padStart(6, "0")}`,
    microAddress: (bits.ua3 << 3) | (bits.ua2 << 2) | (bits.ua1 << 1) | bits.ua0,
    sIndex: (bits.s3 << 3) | (bits.s2 << 2) | (bits.s1 << 1) | bits.s0,
    aluDrives: bits.aluBus === 0,
    pcDrives: bits.pcBus === 0,
    swDrives: bits.swBus === 0,
    r0Drives: bits.r0Bus === 0,
    ramSelected: bits.ce === 0,
    // 表 7-2：~CE=0 选中 6116；WE=0 读、WE=1 写。~LOAD 单独控制 PC。
    ramRead: bits.ce === 0 && bits.we === 0,
    ramWrite: bits.ce === 0 && bits.we === 1,
    // LDR0/LDR1/LDR2/LDIR/LDAR 记 1 为“打入”（与表 7-2 逐行核对：
    // 00 号全 0=NOP、10 号 ~LDR0=1 才是 SW→R0、13 号 WE=1 才是写入）。
    loads: { r0: bits.ldr0 === 1, dr1: bits.ldr1 === 1, dr2: bits.ldr2 === 1, ir: bits.ldir === 1, ar: bits.ldar === 1 },
    // ~LOAD=0 表示由总线并行装入 PC（01 号 SW→PC、16 号 RAM→PC）；~LDPC=1 表示 PC 自增（02 号起各拍）。
    pcLoad: bits.load === 0,
    pcIncrement: bits.ldpc === 1,
    branch: bits.p1 === 1,
  };
}

/** 讲义流程图给出的微操作文字，用于界面表格与报告。 */
export const MICRO_OP_TEXT = Object.freeze({
  0: "NOP",
  1: "SW→PC",
  2: "PC→AR，PC+1",
  3: "RAM→BUS，BUS→IR（P1 判别）",
  4: "RAM→BUS，BUS→AR（取操作数地址）",
  5: "RAM→BUS，BUS→DR2（取操作数）",
  6: "R0→DR1",
  7: "DR1+DR2→R0",
  8: "SW→R0",
  9: "PC→AR，PC+1（ADD 入口）",
  10: "PC→AR，PC+1（STA 入口）",
  11: "PC→AR，PC+1（JMP 入口）",
  12: "RAM→BUS，BUS→AR（取存放地址）",
  13: "R0→BUS，BUS→RAM",
  14: "RAM→BUS，BUS→PC",
});

export function createCpuLabState(initial = CPU_LAB_INITIAL_RAM) {
  return {
    power: false,
    wired: [],
    sw: 0,
    ir7_5: 0,
    clr: 0, // 0 = 微地址寄存器清零（复位状态）
    uaddr: 0,
    pc: 0,
    ar: 0,
    ir: 0,
    r0: 0,
    dr1: 0,
    dr2: 0,
    ram: { ...initial },
    trace: [],
    log: [],
  };
}

export function observeCpuLab(state) {
  const powered = state.power === true;
  const word = CONTROL_STORE[state.uaddr & 0x0f] ?? 0;
  const control = decodeControlWord(word);
  const alu = ls181Pair({ a: state.dr1, b: state.dr2, index: control.sIndex, m: control.m, carryIn: control.cn === 0 });
  const ramRead = powered && control.ramRead;
  const drivers = [];
  if (ramRead) drivers.push({ id: "RAM6116", value: Number(state.ram[state.ar & 0xff] ?? 0) & 0xff });
  if (powered && control.pcDrives) drivers.push({ id: "PC", value: state.pc & 0xff });
  if (powered && control.r0Drives) drivers.push({ id: "R0", value: state.r0 & 0xff });
  if (powered && control.aluDrives) drivers.push({ id: "ALU", value: alu.f & 0xff });
  if (powered && control.swDrives) drivers.push({ id: "SW", value: state.sw & 0xff });
  const value = drivers.length ? drivers[0].value : null;
  const conflict = drivers.some((driver) => driver.value !== value);
  const wiredComplete = CPU_LAB_WIRES.every((wire) => state.wired.includes(wire.id));
  const branchTarget = 8 | (state.ir7_5 & 0x07);
  return {
    powered,
    control,
    alu,
    busValue: value,
    busDrivers: drivers.map((driver) => driver.id),
    conflict,
    hex: value === null ? "--" : hex8(value),
    lightsText: value === null ? "高阻（灯不亮）" : bitString(value),
    nextAddress: control.branch ? branchTarget : control.microAddress,
    branchTarget,
    wiredComplete,
    missingWires: CPU_LAB_WIRES.filter((wire) => !state.wired.includes(wire.id)),
    microOp: MICRO_OP_TEXT[state.uaddr] ?? "",
    addressLabel: addressLabel(state.uaddr),
    irBits: (state.ir >> 5) & 0x07,
    opcode: CPU_OPCODES[String((state.ir >> 5) & 0x07).padStart(3, "0")] ?? "?",
  };
}

const HISTORY_LIMIT = 24;
function pushLog(state, message, tone = "info") {
  return { ...state, log: [{ message, tone }, ...state.log].slice(0, HISTORY_LIMIT) };
}

export function applyCpuLabAction(state, action) {
  const view = observeCpuLab(state);
  switch (action?.type) {
    case "power": {
      const next = { ...state, power: !state.power };
      return { state: pushLog(next, next.power ? "已打开电源。" : "已关闭电源。"), feedback: { tone: "info", message: next.power ? "电源已打开。" : "电源已关闭。" } };
    }
    case "wire": {
      const id = action.id;
      if (!CPU_LAB_WIRES.some((wire) => wire.id === id)) return { state, feedback: { tone: "error", message: "未知导线。" } };
      const wired = state.wired.includes(id) ? state.wired.filter((item) => item !== id) : [...state.wired, id];
      const next = { ...state, wired };
      const done = CPU_LAB_WIRES.every((wire) => wired.includes(wire.id));
      return { state: pushLog(next, done ? "仿真电路接线完成。" : `已${wired.includes(id) ? "连接" : "拆除"}：${CPU_LAB_WIRES.find((wire) => wire.id === id)?.from ?? id}`), feedback: { tone: done ? "ok" : "info", message: done ? "接线检查通过。" : "继续按原理图接线。" } };
    }
    case "switch":
    case "switches": {
      const sw = action.type === "switch" ? toggleBit(state.sw, action.bit, action.value) : Number(action.value) & 0xff;
      return { state: { ...state, sw }, feedback: { tone: "info", message: `数据开关 = ${hex8(sw)}H` } };
    }
    case "ir": {
      const ir7_5 = Number(action.value) & 0x07;
      const bits = ir7_5.toString(2).padStart(3, "0");
      return { state: { ...state, ir7_5 }, feedback: { tone: "info", message: `IR7～IR5 = ${bits}（${CPU_OPCODES[bits] ?? "保留"}）` } };
    }
    case "clr": {
      const clr = Number(action.value) ? 1 : 0;
      const next = { ...state, clr, ...(clr === 0 ? { uaddr: 0 } : {}) };
      return { state: pushLog(next, clr === 0 ? "CLR=0：微地址寄存器清零，控存输出 00 号微指令。" : "CLR=1：解除清零，可以发时钟。"), feedback: { tone: clr ? "ok" : "warn", message: clr ? "已解除清零。" : "微地址已复位到 00。" } };
    }
    case "start":
      return runMicroCycle(state, view);
    case "reset":
      return { state: createCpuLabState(), feedback: { tone: "info", message: "已重置本实验。" } };
    default:
      return { state, feedback: { tone: "error", message: "未知操作。" } };
  }
}

/** 一个时钟周期：控存放在当前地址输出控制字 → 总线稳定 → 打入寄存器 → 形成后继微地址。 */
function runMicroCycle(state, view) {
  if (!state.power) return { state: pushLog(state, "没开电源，时钟无效。", "warn"), feedback: { tone: "warn", message: "请先打开电源。" } };
  if (!view.wiredComplete) return { state: pushLog(state, "接线未完成，控制字送不到各部件。", "warn"), feedback: { tone: "warn", message: `还差 ${view.missingWires.length} 条导线。` } };
  if (state.clr === 0) return { state: pushLog(state, "CLR=0 时微地址寄存器一直被清零，微地址停在 00。", "warn"), feedback: { tone: "warn", message: "先把 CLR 置 1。" } };
  if (view.conflict) return { state: pushLog(state, "总线冲突：多个驱动源电平不同，本拍结果不可信。", "error"), feedback: { tone: "error", message: "总线冲突。" } };

  const control = view.control;
  const bus = view.busValue;
  const before = { pc: state.pc, ar: state.ar, ir: state.ir, r0: state.r0, dr1: state.dr1, dr2: state.dr2, ram: state.ram[state.ar & 0xff] ?? 0 };
  const next = { ...state };
  if (control.loads.ar && bus !== null) next.ar = bus & 0xff;
  if (control.loads.ir && bus !== null) next.ir = bus & 0xff;
  if (control.loads.dr1 && bus !== null) next.dr1 = bus & 0xff;
  if (control.loads.dr2 && bus !== null) next.dr2 = bus & 0xff;
  if (control.loads.r0 && bus !== null) next.r0 = bus & 0xff;
  if (control.ramWrite && bus !== null) next.ram = { ...state.ram, [state.ar & 0xff]: bus & 0xff };
  // ~LOAD=0 走并行装入（PC←总线），~LDPC=1 走自增，两者在表 7-2 里互斥。
  if (control.pcLoad) next.pc = (bus ?? state.pc) & 0xff;
  else if (control.pcIncrement) next.pc = (state.pc + 1) & 0xff;
  next.uaddr = view.nextAddress & 0x0f;

  const cycle = {
    index: state.trace.length + 1,
    address: state.uaddr,
    label: addressLabel(state.uaddr),
    word: control.word,
    wordText: control.wordText,
    microOp: view.microOp,
    bus,
    busDrivers: view.busDrivers,
    alu: view.alu.f,
    pcBefore: before.pc, pcAfter: next.pc,
    arBefore: before.ar, arAfter: next.ar,
    irBefore: before.ir, irAfter: next.ir,
    r0Before: before.r0, r0After: next.r0,
    dr1After: next.dr1, dr2After: next.dr2,
    ramAddress: state.ar & 0xff,
    ramBefore: before.ram, ramAfter: next.ram[state.ar & 0xff] ?? 0,
    ramWrite: control.ramWrite,
    branch: control.branch,
    ir7_5: state.ir7_5,
    nextAddress: next.uaddr,
    nextLabel: addressLabel(next.uaddr),
  };
  const withTrace = { ...next, trace: [...state.trace, cycle] };
  return { state: pushLog(withTrace, `${cycle.label} 拍：${view.microOp} → 后继 ${cycle.nextLabel}`), feedback: { tone: "ok", message: `微地址 ${cycle.label} 执行完毕，后继 ${cycle.nextLabel}。` } };
}

function toggleBit(value, bit, next) {
  const index = Number(bit);
  if (!Number.isInteger(index) || index < 0 || index > 7) return value;
  const mask = 1 << index;
  const target = next === undefined ? !(value & mask) : Boolean(next);
  return target ? value | mask : value & ~mask;
}

/** 讲义要求的三个分支轨迹（微地址按流程图的八进制标签表示）。 */
export const EXPECTED_BRANCHES = Object.freeze({
  ADD: ["11", "04", "05", "06", "07", "02"],
  STA: ["12", "14", "15", "02"],
  JMP: ["13", "16", "02"],
});

// 一条记录同时包含本拍地址和到达的地址。IR 只在 03 判别拍参与寻址。
export function matchesCpuBranch(trace, start, opcode, path) {
  const dispatch = trace[start];
  if (dispatch?.label !== "03" || (dispatch.opcode ?? dispatch.ir7_5) !== opcode) return false;
  return path.every((target, i) => {
    const row = trace[start + i];
    return row?.label === (i === 0 ? "03" : path[i - 1]) && row.nextLabel === target;
  });
}

export function cpuTracePaths(trace) {
  const paths = [];
  let path = [];
  for (const { label, nextLabel } of trace) {
    if (path.at(-1) !== label) {
      if (path.length) paths.push(path);
      path = [label];
    }
    path.push(nextLabel);
    if (nextLabel === "02" && label !== "01") {
      paths.push(path);
      path = [];
    }
  }
  if (path.length) paths.push(path);
  return paths;
}

export function cpuLabProgress(state) {
  const labels = state.trace.map((cycle) => cycle.label);
  const branches = Object.fromEntries(Object.entries(CPU_OPCODES).filter(([, name]) => EXPECTED_BRANCHES[name])
    .map(([opcode, name]) => [name, state.trace.some((_, i) =>
      matchesCpuBranch(state.trace, i, parseInt(opcode, 2), EXPECTED_BRANCHES[name]))]));
  const inLoop = state.trace.some((row, i) => row.label === "02" && row.nextLabel === "03" &&
    matchesCpuBranch(state.trace, i + 1, 0, ["10", "02"]));
  return {
    steps: state.trace.length,
    labels,
    branches,
    inLoop,
    wired: state.wired.length,
    wires: CPU_LAB_WIRES.length,
    wordsFilled: new Set(state.trace.map((cycle) => cycle.address)).size,
  };
}

export function cpuLabResult(state) {
  const view = observeCpuLab(state);
  const progress = cpuLabProgress(state);
  const errors = [];
  if (!view.wiredComplete) errors.push({ type: "接线未完成", message: `还差 ${view.missingWires.length} 条导线。` });
  if (!progress.inLoop) errors.push({ type: "取指回路未验证", message: "IR7～IR5=000 时连续运行应出现 02→03→10→02 的顺序。" });
  for (const [name, done] of Object.entries(progress.branches)) {
    if (!done) errors.push({ type: `${name} 分支未验证`, message: `${name} 应出现 ${EXPECTED_BRANCHES[name].join("→")}。` });
  }
  const passed = errors.length === 0;
  return {
    passed,
    score: passed ? 100 : Math.min(90, progress.steps * 4 + (view.wiredComplete ? 10 : 0) + Object.values(progress.branches).filter(Boolean).length * 15),
    structure: { errors, missingEdges: view.missingWires.map((wire) => wire.id), extraEdges: [] },
    circuitEdges: state.wired.map((id) => ({ id, from: CPU_LAB_WIRES.find((wire) => wire.id === id)?.from ?? id })),
    measurements: { trace: state.trace },
  };
}

export const CPU_LAB_HELP = Object.freeze([
  "预置：2716 的 CE、OE、A4、A5 置 0；74LS175 的 CLR 置 0；时序发生器 Step 置 1。",
  "开电源：CLR=0 时微地址寄存器清零，控存输出 00 号微指令（NOP）。",
  "把 CLR 置 1 解除清零，否则微地址一直停在 00。",
  "IR7～IR5 全 0 时先预测连续运行的顺序，再连续单击 Start 验证（应为 02→03→10→02 的取指回路）。",
  "分别把 IR7～IR5 设为 001/010/011，用单步读出 ADD、STA、JMP 三个分支的微程序，记录后继微地址与 24 位控制字。",
  "STA 分支逐拍核对后继微地址应为 12→14→15→02：14 取存放地址，15 把 R0 写入该地址，再回 02 取指。",
]);
