/**
 * 实验二　双端口存储器（6116 + 74LS273 作地址寄存器 AR + 74LS245）。
 *
 * 讲义顺序：SW-BUS=0 送地址 → LDAR=1 发 P2，上升沿把总线地址存入 AR →
 * SW-BUS=1 → CE=0、WE=1（此时读，能看到该地址原有数据）→ 送数据（SW-BUS=0）→
 * 发 P1，上升沿把总线数据写入 RAM → CE=1 → SW-BUS=1。
 *
 * 脉冲属于外围电路：芯片只认 ~CE / WE / P1 / P2 的实际引脚电平，
 * 所以“没发 P2，AR 保持原值”“CE=1 时写脉冲无效”都由引脚状态自然导出，而不是特判。
 */
import { bitString, hex8 } from "./chips.js";

export const MEMORY_LAB_ID = "dsvlab-memory";

export const MEMORY_LAB_WIRES = Object.freeze([
  { id: "power", from: "电源 +5V", to: "6116 / 74LS273 / 74LS245 的 VCC", hint: "先接电源。" },
  { id: "sw-245", from: "数据开关 SW7～SW0", to: "74LS245（输入侧）", hint: "地址和数据都从数据开关来。" },
  { id: "245-bus", from: "74LS245（输出侧）", to: "8 位数据总线", hint: "收发器输出接数据总线。" },
  { id: "bus-ar", from: "数据总线", to: "AR（74LS273）的 D7～D0", hint: "总线上的地址要送进地址寄存器。" },
  { id: "ar-6116", from: "AR.Q7～Q0", to: "6116 的 A7～A0", hint: "AR 输出接存储器地址端。" },
  { id: "bus-6116", from: "8 位数据总线", to: "6116 的 IO7～IO0", hint: "6116 的数据端挂在同一条总线上。" },
  { id: "bus-lights", from: "数据总线", to: "数据显示灯 D7～D0", hint: "数据灯显示总线电平。" },
  { id: "p1-we", from: "单脉冲 P1", to: "写控制逻辑（配合 WE）", hint: "P1 提供写入脉冲。" },
  { id: "p2-cp", from: "单脉冲 P2", to: "AR 的 CP", hint: "P2 上升沿锁存地址。" },
  { id: "ce", from: "片选开关 CE", to: "6116 的 ~CE", hint: "CE=1 时芯片不工作。" },
  { id: "we", from: "读写开关 WE", to: "写控制逻辑 → 6116 的 ~WE", hint: "面板 WE=1 时允许 P1 把芯片 ~WE 拉低。" },
  { id: "ldar", from: "LDAR 开关", to: "AR 的锁存允许", hint: "LDAR=1 才允许在 P2 打入地址。" },
  { id: "mr", from: "清零开关 ~MR", to: "AR 的 ~MR", hint: "~MR=0 会把 AR 清零。" },
]);

/** 讲义提示“6116 中预存了一些代码和数据”，本实验预置下方映像（仅低 8 位地址）。 */
export const MEMORY_LAB_INITIAL_RAM = Object.freeze({ 0x01: 0x20, 0x02: 0x08, 0x03: 0x40, 0x04: 0x09, 0x05: 0x60, 0x08: 0x0b });

export function createMemoryLabState(initial = MEMORY_LAB_INITIAL_RAM) {
  return {
    power: false,
    wired: [],
    sw: 0,
    swBus: 1,
    ce: 1,
    we: 1,
    ldar: 1,
    mr: 1,
    ar: 0,
    ram: { ...initial },
    pulses: { P1: 0, P2: 0 },
    writes: [],
    reads: [],
    log: [],
  };
}

export function observeMemoryLab(state) {
  const powered = state.power === true;
  const released = !powered || (state.swBus !== 0 && !(state.ce === 0 && state.we === 1));
  const ramRead = powered && state.ce === 0 && state.we === 1;
  const swDrive = powered && state.swBus === 0;
  const conflict = ramRead && swDrive && (Number(state.sw) & 0xff) !== readRam(state, state.ar);
  let value = null;
  let drivers = [];
  if (ramRead) { value = readRam(state, state.ar); drivers = ["RAM6116"]; }
  if (swDrive) { value = Number(state.sw) & 0xff; drivers = conflict ? ["RAM6116", "SW"] : ["SW"]; }
  const wiredComplete = MEMORY_LAB_WIRES.every((wire) => state.wired.includes(wire.id));
  return {
    powered,
    released,
    ramRead,
    swDrive,
    conflict,
    value,
    drivers,
    lights: released ? null : value,
    lightsText: value === null ? "高阻（灯不亮）" : bitString(value),
    hex: value === null ? "--" : hex8(value),
    ar: state.ar,
    ramSnapshot: Object.entries(state.ram).map(([address, cell]) => ({ address: Number(address), value: cell })).sort((a, b) => a.address - b.address),
    wiredComplete,
    missingWires: MEMORY_LAB_WIRES.filter((wire) => !state.wired.includes(wire.id)),
  };
}

function readRam(state, address) {
  return Number(state.ram[address & 0xff] ?? 0) & 0xff;
}

const HISTORY_LIMIT = 24;
function pushLog(state, message, tone = "info") {
  return { ...state, log: [{ message, tone }, ...state.log].slice(0, HISTORY_LIMIT) };
}

export function applyMemoryLabAction(state, action) {
  const view = observeMemoryLab(state);
  switch (action?.type) {
    case "power": {
      const next = { ...state, power: !state.power };
      return { state: pushLog(next, next.power ? "已打开电源。" : "已关闭电源。"), feedback: { tone: "info", message: next.power ? "电源已打开。" : "电源已关闭。" } };
    }
    case "wire": {
      const id = action.id;
      if (!MEMORY_LAB_WIRES.some((wire) => wire.id === id)) return { state, feedback: { tone: "error", message: "未知导线。" } };
      const wired = state.wired.includes(id) ? state.wired.filter((item) => item !== id) : [...state.wired, id];
      const next = { ...state, wired };
      const done = MEMORY_LAB_WIRES.every((wire) => wired.includes(wire.id));
      return { state: pushLog(next, done ? "接线完成。" : `已${wired.includes(id) ? "连接" : "拆除"}：${MEMORY_LAB_WIRES.find((wire) => wire.id === id)?.from ?? id}`), feedback: { tone: done ? "ok" : "info", message: done ? "接线检查通过。" : "继续按原理图接线。" } };
    }
    case "switch":
    case "switches": {
      const sw = action.type === "switch" ? toggleBit(state.sw, action.bit, action.value) : Number(action.value) & 0xff;
      const next = { ...state, sw };
      return { state: recordRead(next, observeMemoryLab(next)), feedback: { tone: "info", message: `数据开关 = ${hex8(sw)}H` } };
    }
    case "control": {
      const key = action.key;
      if (!["swBus", "ce", "we", "ldar", "mr"].includes(key)) return { state, feedback: { tone: "error", message: "未知控制开关。" } };
      const value = Number(action.value) ? 1 : 0;
      const next = { ...state, [key]: value, ...(key === "mr" && value === 0 && state.power ? { ar: 0 } : {}) };
      return { state: recordRead(next, observeMemoryLab(next)), feedback: { tone: "info", message: controlMessage(key, next) } };
    }
    case "pulse":
      return applyPulse(state, action.name, view);
    case "reset":
      return { state: createMemoryLabState(), feedback: { tone: "info", message: "已重置本实验。" } };
    default:
      return { state, feedback: { tone: "error", message: "未知操作。" } };
  }
}

function applyPulse(state, name, view) {
  if (!state.power) return { state: pushLog(state, "没开电源，脉冲无效。", "warn"), feedback: { tone: "warn", message: "请先打开电源。" } };
  if (!view.wiredComplete) return { state: pushLog(state, "接线未完成，脉冲没有送达芯片。", "warn"), feedback: { tone: "warn", message: "先完成接线。" } };
  if (name === "P2") {
    if (state.mr === 0) return { state: pushLog(state, "~MR=0 时 AR 被清零，P2 打不进地址。", "warn"), feedback: { tone: "warn", message: "先把 ~MR 置 1。" } };
    if (state.ldar !== 1) return { state: pushLog(state, "LDAR=0，P2 不锁存地址，AR 保持原值。", "warn"), feedback: { tone: "warn", message: "LDAR 需置 1 才允许打入地址。" } };
    if (state.swBus !== 0 || view.ramRead) return { state: pushLog(state, "地址须由数据开关单独驱动，AR 保持原值。", "warn"), feedback: { tone: "warn", message: "先释放 RAM 读输出，然后打开 SW-BUS 送地址。" } };
    const ar = Number(state.sw) & 0xff;
    const next = { ...state, ar, pulses: { ...state.pulses, P2: state.pulses.P2 + 1 } };
    return { state: recordRead(pushLog(next, `P2 上升沿：AR ← ${hex8(ar)}H`), observeMemoryLab(next)), feedback: { tone: "ok", message: `AR = ${hex8(ar)}H` } };
  }
  if (name === "P1") {
    if (state.ce !== 0) return { state: pushLog(state, "CE=1 芯片未选中，写脉冲不改变存储器。", "error"), feedback: { tone: "error", message: "CE=1 时写入无效。" } };
    if (state.we !== 0) return { state: pushLog(state, "面板 WE=0 是读状态，P1 不会写入。", "warn"), feedback: { tone: "warn", message: "先把面板 WE 置 1，再发 P1 写入。" } };
    if (state.swBus !== 0) return { state: pushLog(state, "SW-BUS 关着，总线没有数据可写。", "warn"), feedback: { tone: "warn", message: "SW-BUS 需置 0 把数据送上总线。" } };
    const value = Number(state.sw) & 0xff;
    const address = state.ar;
    const next = {
      ...state,
      ram: { ...state.ram, [address]: value },
      pulses: { ...state.pulses, P1: state.pulses.P1 + 1 },
      writes: [...state.writes, { address, value, p2: state.pulses.P2, seq: state.writes.length }],
    };
    return { state: pushLog(next, `P1 上升沿：RAM[${hex8(address)}H] ← ${hex8(value)}H`), feedback: { tone: "ok", message: `已写入 ${hex8(address)}H = ${hex8(value)}H` } };
  }
  return { state, feedback: { tone: "error", message: "未知脉冲。" } };
}

/** 读操作记录：只有 CE=0、WE=1 且总线由存储器驱动时才记一条，用于追溯“后来独立读到的值”。 */
function recordRead(state, view) {
  if (!view.wiredComplete || !view.ramRead || view.swDrive || state.pulses.P2 === 0) return state;
  const last = state.reads[state.reads.length - 1];
  if (last && last.address === state.ar && last.value === view.value && last.p2 === state.pulses.P2) return state;
  return { ...state, reads: [...state.reads, { address: state.ar, value: view.value, p2: state.pulses.P2, seq: state.reads.length }] };
}

function controlMessage(key, state) {
  if (key === "swBus") return `SW-BUS = ${state.swBus}（${state.swBus === 0 ? "三态门打开，开关接入总线" : "三态门关闭，器件释放总线"}）`;
  if (key === "ce") return `CE = ${state.ce}（${state.ce === 0 ? "已选中 6116" : "未选中，芯片不工作"}）`;
  if (key === "we") return `面板 WE = ${1 - state.we}（${state.we === 1 ? "读：芯片驱动总线" : "写：等待 P1 写入脉冲"}）`;
  if (key === "ldar") return `LDAR = ${state.ldar}（${state.ldar === 1 ? "允许 P2 打入地址" : "禁止打入地址"}）`;
  return `~MR = ${state.mr}（${state.mr === 0 ? "AR 一直在清零" : "允许锁存"}）`;
}

function toggleBit(value, bit, next) {
  const index = Number(bit);
  if (!Number.isInteger(index) || index < 0 || index > 7) return value;
  const mask = 1 << index;
  const target = next === undefined ? !(value & mask) : Boolean(next);
  return target ? value | mask : value & ~mask;
}

const EXPECTED = Object.freeze([
  { address: 0x01, value: 0x11 },
  { address: 0x02, value: 0x12 },
  { address: 0x03, value: 0x13 },
]);

/** 三次写入 + 三次“写入之后重新选址的读取”。 */
export function memoryLabProgress(state) {
  const verified = EXPECTED.map((item) => {
    const lastWrite = state.writes.findLast(entry => entry.address === item.address);
    const write = lastWrite?.value === item.value ? lastWrite : null;
    const reread = write && state.reads.find((entry) => entry.address === item.address && entry.value === item.value && entry.p2 > write.p2);
    return { ...item, written: Boolean(write), reread: Boolean(reread) };
  });
  return {
    writes: state.writes,
    reads: state.reads,
    verified,
    done: verified.filter((item) => item.reread).length,
    total: EXPECTED.length,
    wired: state.wired.length,
    wires: MEMORY_LAB_WIRES.length,
  };
}

export function memoryLabResult(state) {
  const view = observeMemoryLab(state);
  const progress = memoryLabProgress(state);
  const errors = [];
  if (!view.wiredComplete) errors.push({ type: "接线未完成", message: `还差 ${view.missingWires.length} 条导线：${view.missingWires.map((wire) => wire.from).join("、")}` });
  for (const item of progress.verified) {
    if (!item.written) errors.push({ type: "未写入", message: `${hex8(item.address)}H 单元还没写入 ${hex8(item.value)}H。` });
    else if (!item.reread) errors.push({ type: "未独立读回", message: `${hex8(item.address)}H 写入后没有重新选址读出 ${hex8(item.value)}H。` });
  }
  const passed = errors.length === 0;
  return {
    passed,
    score: passed ? 100 : Math.round((progress.done / progress.total) * 80 + (view.wiredComplete ? 20 : 0)),
    structure: { errors, missingEdges: view.missingWires.map((wire) => wire.id), extraEdges: [] },
    circuitEdges: state.wired.map((id) => ({ id, from: MEMORY_LAB_WIRES.find((wire) => wire.id === id)?.from ?? id })),
    measurements: { writes: state.writes, reads: state.reads },
  };
}

export const MEMORY_LAB_HELP = Object.freeze([
  "预置：~MR=1（AR 不清零）、CE=1（不片选）、SW-BUS=1（三态门关闭），再开电源。",
  "写地址：SW-BUS=0 送地址 → LDAR=1 → 发 P2（上升沿把地址存入 AR）→ SW-BUS=1。",
  "写数据：先把面板 WE 置 1，选中 CE=0，拨数据并打开 SW-BUS，发 P1 写入。写完将 CE 和 SW-BUS 置 1。",
  "读回：CE=1 时重新送地址并发 P2。关闭 SW-BUS，设面板 WE=0、CE=0，观察数据灯。",
  "对照：AR 是地址寄存器，改动开关但没发 P2 时 AR 应保持原值；CE=1 时写脉冲不改变存储器。",
]);
