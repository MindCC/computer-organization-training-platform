/**
 * 实验三　数据通路（预接电路 + 学生补齐 13 个控制信号）。
 *
 * 微命令集合取自讲义表 4-1（13 位）：
 *   bit12 S3 · 11 S2 · 10 S1 · 9 S0 · 8 M · 7 ~Cn · 6 ~CE · 5 WE ·
 *   bit4 LDAR · 3 LDDR1 · 2 LDDR2 · 1 ~ALU-B · 0 ~SW-B
 *
 * LDAR、LDDR1、LDDR2 为高电平允许锁存，位序沿用讲义表 4-2；
 * ~CE、~ALU-B、~SW-B 记 0 为“选中/驱动”；WE 记 1 为写、0 为读
 * （表 4-2 第 3 行“存储器操作数→DR2”是 ~CE=0、WE=0，即读）。
 */
import { bitString, hex8, ls181Pair } from "./chips.js";

export const DATAPATH_LAB_ID = "dsvlab-datapath";

export const MICRO_FIELDS = Object.freeze([
  { key: "s3", bit: 12, label: "S3" },
  { key: "s2", bit: 11, label: "S2" },
  { key: "s1", bit: 10, label: "S1" },
  { key: "s0", bit: 9, label: "S0" },
  { key: "m", bit: 8, label: "M" },
  { key: "cn", bit: 7, label: "~Cn" },
  { key: "ce", bit: 6, label: "~CE" },
  { key: "we", bit: 5, label: "WE" },
  { key: "ldar", bit: 4, label: "LDAR" },
  { key: "lddr1", bit: 3, label: "LDDR1" },
  { key: "lddr2", bit: 2, label: "LDDR2" },
  { key: "aluBus", bit: 1, label: "~ALU-B" },
  { key: "swBus", bit: 0, label: "~SW-B" },
]);

export const DATAPATH_LAB_WIRES = Object.freeze(MICRO_FIELDS.map((field) => ({
  id: field.key,
  from: `控制开关 ${field.label}`,
  to: `电路控制点 ${field.label}`,
  hint: `表 4-1 微控制命令要求接 ${field.label}。`,
})));

/**
 * 本实验独立的初始存储器（版本化，与实验二互不污染）。
 * 表 4-2 的 A=03H 来自数据开关，B=08H 来自 6116 的 02H 单元。
 */
export const DATAPATH_LAB_INITIAL_RAM = Object.freeze({
  0x00: 0x00,
  0x01: 0x20,
  0x02: 0x08,
  0x03: 0x40,
  0x04: 0x09,
  0x05: 0x60,
  0x08: 0x0b,
});

export function createDatapathLabState(initial = DATAPATH_LAB_INITIAL_RAM) {
  return {
    power: false,
    wired: [],
    sw: 0,
    micro: { s3: 0, s2: 0, s1: 0, s0: 0, m: 0, cn: 1, ce: 1, we: 0, ldar: 0, lddr1: 0, lddr2: 0, aluBus: 1, swBus: 1 },
    dr1: 0,
    dr2: 0,
    ar: 0,
    ram: { ...initial },
    timing: 0, // T1～T4 灯序
    cycles: [],
    mistakes: [],
    log: [],
  };
}

/** S3～S0 → 0～15 功能选择（注意别用 Number(str, 2)，Number 只吃一个参数）。 */
export function aluIndex(micro) {
  return ((micro.s3 & 1) << 3) | ((micro.s2 & 1) << 2) | ((micro.s1 & 1) << 1) | (micro.s0 & 1);
}

export function encodeMicro(micro) {  return MICRO_FIELDS.reduce((word, field) => (micro[field.key] ? word | (1 << field.bit) : word), 0);
}

export function microBits(micro) {
  const word = encodeMicro(micro);
  return Array.from({ length: 13 }, (_, index) => (word >> (12 - index)) & 1);
}

export function matchesDatapathControls(word, expected) {
  // S3～S0、M、Cn 只影响运算器输出。CE 未选中时，WE 不影响存储器。
  const aluMask = expected.aluBus === 1 ? 0b1111110000000 : 0;
  const ramMask = expected.ce === 1 ? 1 << 5 : 0;
  return ((word ^ encodeMicro(expected)) & ~(aluMask | ramMask)) === 0;
}

export function observeDatapathLab(state) {
  const powered = state.power === true;
  const micro = state.micro;
  const alu = ls181Pair({ a: state.dr1, b: state.dr2, index: aluIndex(micro), m: micro.m, carryIn: micro.cn === 0 });
  const ramRead = powered && micro.ce === 0 && micro.we === 0;
  const aluDrive = powered && micro.aluBus === 0;
  const swDrive = powered && micro.swBus === 0;
  const drivers = [];
  if (ramRead) drivers.push({ id: "RAM6116", value: Number(state.ram[state.ar & 0xff] ?? 0) & 0xff });
  if (aluDrive) drivers.push({ id: "ALU", value: alu.f });
  if (swDrive) drivers.push({ id: "SW", value: Number(state.sw) & 0xff });
  const value = drivers.length ? drivers[0].value : null;
  const conflict = drivers.some((driver) => driver.value !== value);
  const wiredComplete = DATAPATH_LAB_WIRES.every((wire) => state.wired.includes(wire.id));
  return {
    powered,
    alu,
    ramRead,
    drivers: drivers.map((driver) => driver.id),
    conflict,
    busValue: value,
    hex: value === null ? "--" : hex8(value),
    lightsText: value === null ? "高阻（灯不亮）" : bitString(value),
    word: encodeMicro(micro),
    wiredComplete,
    missingWires: DATAPATH_LAB_WIRES.filter((wire) => !state.wired.includes(wire.id)),
  };
}

const HISTORY_LIMIT = 24;
function pushLog(state, message, tone = "info") {
  return { ...state, log: [{ message, tone }, ...state.log].slice(0, HISTORY_LIMIT) };
}

export function applyDatapathLabAction(state, action) {
  const view = observeDatapathLab(state);
  switch (action?.type) {
    case "power": {
      const next = { ...state, power: !state.power };
      return { state: pushLog(next, next.power ? "已打开电源。" : "已关闭电源。"), feedback: { tone: "info", message: next.power ? "电源已打开。" : "电源已关闭。" } };
    }
    case "wire": {
      const id = action.id;
      if (!DATAPATH_LAB_WIRES.some((wire) => wire.id === id)) return { state, feedback: { tone: "error", message: "未知控制线。" } };
      const wired = state.wired.includes(id) ? state.wired.filter((item) => item !== id) : [...state.wired, id];
      const next = { ...state, wired };
      const done = DATAPATH_LAB_WIRES.every((wire) => wired.includes(wire.id));
      return { state: pushLog(next, done ? "13 个控制信号已全部接好。" : `已${wired.includes(id) ? "连接" : "拆除"}控制线 ${id.toUpperCase()}`), feedback: { tone: done ? "ok" : "info", message: done ? "控制线齐了，可以按表 4-2 设微命令。" : "按表 4-1 逐条接控制信号线。" } };
    }
    case "switch":
    case "switches": {
      const sw = action.type === "switch" ? toggleBit(state.sw, action.bit, action.value) : Number(action.value) & 0xff;
      return { state: { ...state, sw }, feedback: { tone: "info", message: `数据开关 = ${hex8(sw)}H` } };
    }
    case "micro": {
      const key = action.key;
      if (!MICRO_FIELDS.some((field) => field.key === key)) return { state, feedback: { tone: "error", message: "未知微命令位。" } };
      const micro = { ...state.micro, [key]: Number(action.value) ? 1 : 0 };
      return { state: { ...state, micro }, feedback: { tone: "info", message: `微命令 ${key.toUpperCase()} = ${micro[key]}` } };
    }
    case "applyMicro": {
      const micro = { ...state.micro, ...(action.micro ?? {}) };
      return { state: { ...state, micro }, feedback: { tone: "info", message: "已载入一组微命令。" } };
    }
    case "start":
      return runCycle(state, view);
    case "reset":
      return { state: createDatapathLabState(), feedback: { tone: "info", message: "已重置本实验。" } };
    default:
      return { state, feedback: { tone: "error", message: "未知操作。" } };
  }
}

/** 一个 CPU 周期：求稳定总线 → 按微命令打入/写入 → 记录 AR/DR1/DR2 与内存变化。 */
function runCycle(state, view) {
  if (!state.power) return { state: pushLog(state, "没开电源，时序信号无效。", "warn"), feedback: { tone: "warn", message: "请先打开电源。" } };
  if (!view.wiredComplete) return { state: pushLog(state, "控制线没有接完，微命令送不到电路。", "warn"), feedback: { tone: "warn", message: `还差 ${view.missingWires.length} 条控制线。` } };
  if (view.conflict) return { state: pushLog(state, "总线上有两个器件同时驱动且电平不同，结果不可信。", "error"), feedback: { tone: "error", message: "总线冲突：只能让一个三态门驱动总线。" } };
  const micro = state.micro;
  const bus = view.busValue;
  const before = { dr1: state.dr1, dr2: state.dr2, ar: state.ar, ram: state.ram[state.ar & 0xff] ?? 0 };
  const ramWrite = micro.ce === 0 && micro.we === 1 && bus !== null;
  const next = {
    ...state,
    dr1: micro.lddr1 && bus !== null ? bus : state.dr1,
    dr2: micro.lddr2 && bus !== null ? bus : state.dr2,
    ar: micro.ldar && bus !== null ? bus : state.ar,
    ram: ramWrite && bus !== null ? { ...state.ram, [state.ar & 0xff]: bus } : state.ram,
    timing: (state.timing + 1) % 4,
  };
  const cycle = {
    index: state.cycles.length + 1,
    word: view.word,
    micro: { ...micro },
    bus,
    busFrom: view.drivers.join("+") || "（无）",
    alu: view.alu.f,
    dr1Before: before.dr1,
    dr1After: next.dr1,
    dr2Before: before.dr2,
    dr2After: next.dr2,
    arBefore: before.ar,
    arAfter: next.ar,
    ramAddress: state.ar & 0xff,
    ramBefore: before.ram,
    ramAfter: next.ram[state.ar & 0xff] ?? 0,
    ramWrite,
  };
  // 讲义要求区分“总线结果正确、但没使能写入”的错误过程：这里单独留证。
  const mistakes = [...state.mistakes];
  if (micro.aluBus === 0 && view.alu.f === 0x0f && !ramWrite && state.ar === 0x00) mistakes.push({ type: "未使能写入", message: "总线已出现正确结果 0FH，但 ~CE/WE 没有组合成写状态，存储单元 00H 未改变。", cycle: cycle.index });
  const withCycle = { ...next, cycles: [...state.cycles, cycle], mistakes };
  return { state: pushLog(withCycle, `第 ${cycle.index} 拍：BUS=${bus === null ? "高阻" : `${hex8(bus)}H`}${ramWrite ? `，写入 RAM[${hex8(cycle.ramAddress)}H]` : ""}`), feedback: { tone: "ok", message: `第 ${cycle.index} 拍完成。` } };
}

function toggleBit(value, bit, next) {
  const index = Number(bit);
  if (!Number.isInteger(index) || index < 0 || index > 7) return value;
  const mask = 1 << index;
  const target = next === undefined ? !(value & mask) : Boolean(next);
  return target ? value | mask : value & ~mask;
}

/** 判定：A+B 看到总线结果、C-D 真正写回 00H。 */
export function datapathLabProgress(state) {
  const loadedA = state.cycles.findIndex(cycle => cycle.micro.lddr1 === 1 && cycle.busFrom === "SW" && cycle.dr1After === 0x03);
  const loadedAddress = state.cycles.findIndex((cycle, index) => index > loadedA && cycle.micro.ldar === 1 && cycle.busFrom === "SW" && cycle.arAfter === 0x02);
  const loadedB = state.cycles.findIndex((cycle, index) => loadedA >= 0 && loadedAddress >= 0 && index > loadedAddress &&
    cycle.micro.lddr2 === 1 && cycle.busFrom === "RAM6116" && cycle.ramAddress === 0x02 && cycle.dr2After === DATAPATH_LAB_INITIAL_RAM[0x02]);
  const addCycle = state.cycles.find((cycle, index) => loadedB >= 0 && index > loadedB && cycle.busFrom === "ALU" &&
    cycle.dr1Before === 0x03 && cycle.dr2Before === DATAPATH_LAB_INITIAL_RAM[0x02] &&
    !cycle.micro.m && aluIndex(cycle.micro) === 9 && cycle.bus === 0x0b);
  const storeCycle = state.cycles.findLast(cycle => cycle.ramWrite && cycle.ramAddress === 0x00);
  const storedDifference = storeCycle?.busFrom === "ALU" && storeCycle.dr1Before === 0x17 && storeCycle.dr2Before === 0x08 &&
    !storeCycle.micro.m && aluIndex(storeCycle.micro) === 6 && storeCycle.ramAfter === 0x0f;
  return {
    addCycle,
    storeCycle,
    loadedDr1: loadedA >= 0,
    loadedDr2FromRam: loadedB >= 0,
    storedDifference,
    ram00: state.ram[0x00] ?? 0,
    cycles: state.cycles,
    mistakes: state.mistakes,
    wired: state.wired.length,
    wires: DATAPATH_LAB_WIRES.length,
  };
}

export function datapathLabResult(state) {
  const view = observeDatapathLab(state);
  const progress = datapathLabProgress(state);
  const expectedSum = DATAPATH_LAB_INITIAL_RAM[0x02] + 0x03;
  const errors = [];
  if (!view.wiredComplete) errors.push({ type: "控制线未接完", message: `还差 ${view.missingWires.length} 条控制线。` });
  if (!progress.loadedDr1) errors.push({ type: "未完成 A→DR1", message: "需要一次 ~SW-B=0、LDDR1=1 的周期，把数据开关的值打进 DR1。" });
  if (!progress.loadedDr2FromRam) errors.push({ type: "未从存储器取 B", message: "先将 03H 存入 DR1，再将 02H 存入 AR，用 ~CE=0、WE=0 将 RAM[02H] 的 08H 打进 DR2。" });
  if (!progress.addCycle) errors.push({ type: "加法未观察", message: `需要一次 ~ALU-B=0、S=1001、M=0 的周期，总线上应出现 ${hex8(expectedSum)}H。` });
  if (!progress.storedDifference) errors.push({ type: "减法未写回", message: `应从 ALU 将 17H−08H 的结果写入 00H。当前 00H = ${hex8(progress.ram00)}H。` });
  const passed = errors.length === 0;
  return {
    passed,
    score: passed ? 100 : Math.min(90, 20 * [progress.loadedDr1, progress.loadedDr2FromRam, progress.addCycle, progress.storedDifference].filter(Boolean).length + (view.wiredComplete ? 10 : 0)),
    structure: { errors, missingEdges: view.missingWires.map((wire) => wire.id), extraEdges: [] },
    circuitEdges: state.wired.map((id) => ({ id, from: id.toUpperCase() })),
    measurements: { cycles: state.cycles, mistakes: state.mistakes },
  };
}

/** 表 4-2 / 4-3 参考答案（学生填答后可比对）。 */
export const DATAPATH_ANSWER_KEY = Object.freeze({
  table42: [
    { action: "数据开关→DR1", micro: { s3: 0, s2: 0, s1: 0, s0: 0, m: 0, cn: 1, ce: 1, we: 0, ldar: 0, lddr1: 1, lddr2: 0, aluBus: 1, swBus: 0 }, note: "与讲义表 4-2 第 1 行一致。" },
    { action: "存储单元地址→AR", micro: { s3: 0, s2: 0, s1: 0, s0: 0, m: 0, cn: 1, ce: 1, we: 0, ldar: 1, lddr1: 0, lddr2: 0, aluBus: 1, swBus: 0 }, note: "与讲义表 4-2 第 2 行一致。" },
    { action: "存储器操作数→DR2", micro: { s3: 0, s2: 0, s1: 0, s0: 0, m: 0, cn: 1, ce: 0, we: 0, ldar: 0, lddr1: 0, lddr2: 1, aluBus: 1, swBus: 1 }, note: "~CE=0、WE=0 时读取，LDDR2=1 时锁存，对应表 4-2 第 3 行。" },
    { action: "DR1+DR2→BUS→DR1", micro: { s3: 1, s2: 0, s1: 0, s0: 1, m: 0, cn: 1, ce: 1, we: 0, ldar: 0, lddr1: 1, lddr2: 0, aluBus: 0, swBus: 1 }, note: "S=1001、M=0、Cn=1 无进位，结果经总线写回 DR1。" },
  ],
  table43: [
    { action: "数据开关→DR1", micro: { s3: 0, s2: 0, s1: 0, s0: 0, m: 0, cn: 1, ce: 1, we: 0, ldar: 0, lddr1: 1, lddr2: 0, aluBus: 1, swBus: 0 }, note: "送 C=17H。" },
    { action: "数据开关→DR2", micro: { s3: 0, s2: 0, s1: 0, s0: 0, m: 0, cn: 1, ce: 1, we: 0, ldar: 0, lddr1: 0, lddr2: 1, aluBus: 1, swBus: 0 }, note: "送 D=08H。" },
    { action: "存储单元地址→AR", micro: { s3: 0, s2: 0, s1: 0, s0: 0, m: 0, cn: 1, ce: 1, we: 0, ldar: 1, lddr1: 0, lddr2: 0, aluBus: 1, swBus: 0 }, note: "送 E=00H。" },
    { action: "DR1-DR2→存储单元", micro: { s3: 0, s2: 1, s1: 1, s0: 0, m: 0, cn: 0, ce: 0, we: 1, ldar: 0, lddr1: 0, lddr2: 0, aluBus: 0, swBus: 1 }, note: "S=0110（A 减 B 减 1）配合 ~Cn=0 补上进位，得到 A-B；~CE=0、WE=1 写。" },
  ],
});

export const DATAPATH_LAB_HELP = Object.freeze([
  "预置：DR1、DR2、AR 的 ~MR 置 1，时序发生器 Step 置 1，再开电源。",
  "按表 4-1 接齐 13 个控制信号，注意同一个开关可以接到多个引脚。",
  "A+B：SW=03H→DR1；SW=02H→AR；存储器操作数→DR2（B 从 RAM 实际读出）；DR1+DR2 经总线写回 DR1。",
  "C-D→E：17H→DR1、08H→DR2、00H→AR，最后一次周期要 ~CE=0、WE=1 才真正写入 00H。",
  "每一步单击 Start 走一个 CPU 周期，观察 T1～T4 与总线灯。",
]);
