/**
 * 实验一　运算器组成（两片 74LS181 级联 + 两片 74LS273 + 两片 74LS245）。
 *
 * 与讲义《实验一 运算器组成实验》一一对应：
 * - 前置：ALU-BUS=1 关闭运算器输出三态门，两片 273 的 ~MR=1 否则一直清零，然后开电源。
 * - 置数：SW-BUS=0 打开数据开关三态门 → 拨 SW7～SW0 → P1 上升沿打入 DR1 / P2 打入 DR2。
 * - 读回：ALU-BUS=0 打开运算器输出，S=0000 M=0 读 DR1，S=1010 M=1 读 DR2。
 * - 验证：16 组 S3～S0 在两个模式下各记录一次输出，与理论值比较。
 */
import { ALU_FUNCTION_ROWS, bitString, hex8, ls181Pair } from "./chips.js";

export const ALU_LAB_ID = "dsvlab-alu";

export const ALU_LAB_WIRES = Object.freeze([
  { id: "power", from: "电源 +5V", to: "各芯片 VCC/GND", hint: "先接电源，芯片才工作。" },
  { id: "sw-245", from: "数据开关 SW7～SW0", to: "74LS245（输入侧）", hint: "开关数据要先进三态收发器。" },
  { id: "245-bus", from: "74LS245（输出侧）", to: "8 位数据总线", hint: "收发器输出接数据总线。" },
  { id: "bus-dr1", from: "数据总线", to: "DR1 74LS273 的 D7～D0", hint: "总线数据要接到 DR1 输入端。" },
  { id: "bus-dr2", from: "数据总线", to: "DR2 74LS273 的 D7～D0", hint: "总线数据要接到 DR2 输入端。" },
  { id: "dr1-alu", from: "DR1.Q7～Q0", to: "两片 74LS181 的 A3～A0", hint: "DR1 提供操作数 A。" },
  { id: "dr2-alu", from: "DR2.Q7～Q0", to: "两片 74LS181 的 B3～B0", hint: "DR2 提供操作数 B。" },
  { id: "alu-carry", from: "低位 181 的 Cn+4", to: "高位 181 的 Cn", hint: "两片级联靠 Cn+4→Cn 传递进位。" },
  { id: "alu-bus", from: "181 的 F7～F0", to: "74LS245 → 数据总线", hint: "运算结果经三态门送回总线。" },
  { id: "bus-lights", from: "数据总线", to: "数据显示灯 D7～D0", hint: "数据灯显示总线电平。" },
  { id: "p1", from: "单脉冲 P1", to: "DR1 的 CP", hint: "P1 上升沿锁存 DR1。" },
  { id: "p2", from: "单脉冲 P2", to: "DR2 的 CP", hint: "P2 上升沿锁存 DR2。" },
  { id: "mr", from: "清零开关 ~MR", to: "两片 74LS273 的 ~MR", hint: "~MR=0 会一直清零，置 1 才能锁存。" },
]);

export const ALU_LAB_TARGETS = Object.freeze({ dr1: 0x65, dr2: 0xa7 });

export function createAluLabState() {
  return {
    power: false,
    wired: [],
    sw: 0,
    swBus: 1, // 0 = 打开（驱动总线），1 = 关闭
    aluBus: 1,
    mr: 1, // 1 = 不清零
    sIndex: 0,
    m: 0,
    cn: 1, // 1 = 无进位输入
    dr1: 0,
    dr2: 0,
    pulses: { P1: 0, P2: 0 },
    loads: [],
    readings: {},
    readback: { dr1: false, dr2: false },
    cleared: 0,
    log: [],
  };
}

/** 依据当前状态推导总线、灯、运算结果。低有效信号在这里统一换算成“是否驱动/是否锁存”。 */
export function observeAluLab(state) {
  const powered = state.power === true;
  const alu = ls181Pair({
    a: state.dr1,
    b: state.dr2,
    index: state.sIndex,
    m: state.m,
    carryIn: state.cn === 0,
  });
  const bits = powered ? resolveBusBits(state) : null;
  const wiredComplete = ALU_LAB_WIRES.every((wire) => state.wired.includes(wire.id));
  return {
    powered,
    alu,
    bits,
    busValue: bits?.value ?? null,
    busConflict: bits?.conflict ?? false,
    activeDrivers: bits?.active ?? [],
    lights: bits?.value ?? 0,
    lightsText: !bits || bits.value === null ? "高阻（灯不亮）" : bitString(bits.value),
    hex: !bits || bits.value === null ? "--" : hex8(bits.value),
    wiredComplete,
    missingWires: ALU_LAB_WIRES.filter((wire) => !state.wired.includes(wire.id)),
  };
}

/** 逐位归并两个 8 位驱动源，多位冲突时整体标记冲突（教具只需整体判定）。 */
function resolveBusBits(state) {
  const drivers = [];
  if (state.swBus === 0) drivers.push({ id: "SW", value: state.sw & 0xff, enabled: true });
  if (state.aluBus === 0) {
    drivers.push({ id: "ALU", value: ls181Pair({ a: state.dr1, b: state.dr2, index: state.sIndex, m: state.m, carryIn: state.cn === 0 }).f, enabled: true });
  }
  const active = drivers.filter((driver) => driver.value !== null);
  if (!active.length) return { value: null, conflict: false, active: [] };
  const mask = active.reduce((acc, driver) => acc | driver.value, 0);
  const andMask = active.reduce((acc, driver) => acc & driver.value, 0xff);
  return { value: active[0].value, conflict: mask !== andMask, active: active.map((driver) => driver.id) };
}
const CONTROL_KEYS = new Set(["swBus", "aluBus", "mr", "m", "cn", "sIndex", "sw"]);
const HISTORY_LIMIT = 24;

function pushLog(state, message, tone = "info") {
  return { ...state, log: [{ message, tone, at: state.pulses.P1 + state.pulses.P2 + state.log.length }, ...state.log].slice(0, HISTORY_LIMIT) };
}

/** 记录一次“实测”：ALU 正在驱动总线时把当前 S/M/Cn 与总线值写进读数表。 */
function recordReading(state, view) {
  if (!state.power || !view.wiredComplete || state.aluBus !== 0 || state.swBus !== 1 || view.busValue === null) return state;
  if (state.dr1 !== ALU_LAB_TARGETS.dr1 || state.dr2 !== ALU_LAB_TARGETS.dr2 || (state.m === 0 && state.cn !== 1)) return state;
  const key = `${state.m}-${state.sIndex}`;
  const row = {
    key,
    index: state.sIndex,
    code: ALU_FUNCTION_ROWS[state.sIndex].code,
    m: state.m,
    cn: state.cn,
    f: view.busValue,
    carryOut: view.alu.carryOut,
  };
  const readback = { ...state.readback };
  if (state.m === 0 && state.sIndex === 0 && state.cn === 1 && view.busValue === ALU_LAB_TARGETS.dr1) readback.dr1 = true;
  if (state.m === 1 && state.sIndex === 10 && view.busValue === ALU_LAB_TARGETS.dr2) readback.dr2 = true;
  return { ...state, readings: { ...state.readings, [key]: row }, readback };
}

/**
 * 执行一步实验操作。
 * action: { type: 'power'|'wire'|'switch'|'switches'|'control'|'pulse'|'reset', ... }
 */
export function applyAluLabAction(state, action) {
  const view = observeAluLab(state);
  switch (action?.type) {
    case "power": {
      const next = pushLog({ ...state, power: !state.power }, state.power ? "已关闭电源。" : "已打开电源。");
      if (!view.wiredComplete && !state.power) return { state: pushLog(next, "接线还没完成，先补齐导线再开电源更稳妥。", "warn"), feedback: { tone: "warn", message: "接线未完成，仍可通观察知结果。" } };
      return { state: recordReading(next, observeAluLab(next)), feedback: { tone: "info", message: state.power ? "电源已关闭。" : "电源已打开。" } };
    }
    case "wire": {
      const id = action.id;
      if (!ALU_LAB_WIRES.some((wire) => wire.id === id)) return { state, feedback: { tone: "error", message: "未知导线。" } };
      const wired = state.wired.includes(id) ? state.wired.filter((item) => item !== id) : [...state.wired, id];
      const next = { ...state, wired };
      const done = ALU_LAB_WIRES.every((wire) => wired.includes(wire.id));
      return { state: pushLog(next, done ? "接线完成，可以按讲义预置后开电源。" : `已${wired.includes(id) ? "连接" : "拆除"}：${labelOfWire(id)}`, done ? "ok" : "info"), feedback: { tone: done ? "ok" : "info", message: done ? "接线检查通过。" : "继续按原理图接线。" } };
    }
    case "switch":
    case "switches": {
      const sw = action.type === "switch"
        ? toggleBit(state.sw, action.bit, action.value)
        : Number(action.value) & 0xff;
      const next = { ...state, sw };
      return { state: recordReading(next, observeAluLab(next)), feedback: { tone: "info", message: `数据开关 = ${hex8(sw)}H` } };
    }
    case "control": {
      if (!CONTROL_KEYS.has(action.key)) return { state, feedback: { tone: "error", message: "未知控制开关。" } };
      const next = applyControl(state, action.key, action.value);
      return { state: recordReading(next, observeAluLab(next)), feedback: { tone: "info", message: controlMessage(action.key, next) } };
    }
    case "pulse": {
      if (!state.power) return { state: pushLog(state, "没开电源，脉冲打不进寄存器。", "warn"), feedback: { tone: "warn", message: "请先打开电源。" } };
      if (!view.wiredComplete) return { state: pushLog(state, "接线未完成，脉冲没有送达寄存器。", "warn"), feedback: { tone: "warn", message: "先完成接线。" } };
      if (view.busConflict) return { state: pushLog(state, "总线上有两个器件同时驱动且电平不同（冲突），锁存值不可信。", "error"), feedback: { tone: "error", message: "总线冲突：请只保留一个三态门打开。" } };
      if (action.name === "P1") {
        if (state.mr === 0) return { state: pushLog(state, "~MR=0 时 DR1 被清零，P1 打不进数据。", "warn"), feedback: { tone: "warn", message: "先把 ~MR 置 1。" } };
        if (state.swBus !== 0) return { state: pushLog(state, "SW-BUS 关着，总线上没有数据，P1 打进的是总线当前值。", "warn"), feedback: { tone: "warn", message: "SW-BUS 需置 0 打开数据开关三态门。" } };
        const value = view.busValue ?? 0;
        const next = { ...state, dr1: value, pulses: { ...state.pulses, P1: state.pulses.P1 + 1 }, loads: [...state.loads, { register: "DR1", value, source: view.activeDrivers.join("+") }] };
        return { state: recordReading(pushLog(next, `P1 上升沿：DR1 ← ${hex8(value)}H`), observeAluLab(next)), feedback: { tone: "ok", message: `DR1 = ${hex8(value)}H` } };
      }
      if (action.name === "P2") {
        if (state.mr === 0) return { state: pushLog(state, "~MR=0 时 DR2 被清零，P2 打不进数据。", "warn"), feedback: { tone: "warn", message: "先把 ~MR 置 1。" } };
        if (state.swBus !== 0) return { state: pushLog(state, "SW-BUS 关着，总线上没有数据，P2 打进的是总线当前值。", "warn"), feedback: { tone: "warn", message: "SW-BUS 需置 0 打开数据开关三态门。" } };
        const value = view.busValue ?? 0;
        const next = { ...state, dr2: value, pulses: { ...state.pulses, P2: state.pulses.P2 + 1 }, loads: [...state.loads, { register: "DR2", value, source: view.activeDrivers.join("+") }] };
        return { state: recordReading(pushLog(next, `P2 上升沿：DR2 ← ${hex8(value)}H`), observeAluLab(next)), feedback: { tone: "ok", message: `DR2 = ${hex8(value)}H` } };
      }
      return { state, feedback: { tone: "error", message: "未知脉冲。" } };
    }
    case "clearRegisters": {
      const next = { ...state, dr1: 0, dr2: 0, cleared: state.cleared + 1 };
      return { state: pushLog(next, "两片 74LS273 被清零（~MR=0）。", "warn"), feedback: { tone: "warn", message: "DR1、DR2 已清零。" } };
    }
    case "reset": {
      return { state: createAluLabState(), feedback: { tone: "info", message: "已重置本实验。" } };
    }
    default:
      return { state, feedback: { tone: "error", message: "未知操作。" } };
  }
}

function applyControl(state, key, value) {
  if (key === "sw") return { ...state, sw: Number(value) & 0xff };
  if (key === "sIndex") return { ...state, sIndex: Number(value) & 0x0f };
  if (key === "m") return { ...state, m: Number(value) ? 1 : 0 };
  if (key === "cn") return { ...state, cn: Number(value) ? 1 : 0 };
  return { ...state, [key]: Number(value) ? 1 : 0 };
}

function controlMessage(key, state) {
  switch (key) {
    case "swBus": return `SW-BUS = ${state.swBus}（${state.swBus === 0 ? "三态门打开，数据开关接入总线" : "三态门关闭"}）`;
    case "aluBus": return `ALU-BUS = ${state.aluBus}（${state.aluBus === 0 ? "运算器输出接入总线" : "运算器输出与总线断开"}）`;
    case "mr": return `~MR = ${state.mr}（${state.mr === 0 ? "寄存器一直在清零" : "允许锁存"}）`;
    case "m": return `M = ${state.m}（${state.m ? "逻辑运算" : "算术运算"}）`;
    case "cn": return `Cn = ${state.cn}（${state.cn ? "无进位输入" : "有进位输入"}）`;
    case "sIndex": return `S3～S0 = ${ALU_FUNCTION_ROWS[state.sIndex].code}：${state.m ? ALU_FUNCTION_ROWS[state.sIndex].logicLabel : ALU_FUNCTION_ROWS[state.sIndex].arithLabel}`;
    case "sw": return `数据开关 = ${hex8(state.sw)}H`;
    default: return "控制信号已更新。";
  }
}

function toggleBit(value, bit, next) {
  const index = Number(bit);
  if (!Number.isInteger(index) || index < 0 || index > 7) return value;
  const mask = 1 << index;
  const target = next === undefined ? !(value & mask) : Boolean(next);
  return target ? value | mask : value & ~mask;
}

function labelOfWire(id) { return ALU_LAB_WIRES.find((wire) => wire.id === id)?.from ?? id; }

/** 已记录/应记录的读数数量：16 组 S 码 × 2 个模式。 */
export function aluLabProgress(state) {
  const total = 32;
  const measured = Object.keys(state.readings).length;
  return {
    measured,
    total,
    wired: state.wired.length,
    wires: ALU_LAB_WIRES.length,
    loaded: state.dr1 === ALU_LAB_TARGETS.dr1 && state.dr2 === ALU_LAB_TARGETS.dr2,
    readbackDr1: state.readback.dr1,
    readbackDr2: state.readback.dr2,
    loads: state.loads,
  };
}

/** 交给 React Flow 关卡同一套进度/提交通道的结果对象。 */
export function aluLabResult(state) {
  const view = observeAluLab(state);
  const progress = aluLabProgress(state);
  const errors = [];
  if (!view.wiredComplete) errors.push({ type: "接线未完成", message: `还差 ${view.missingWires.length} 条导线：${view.missingWires.map((wire) => wire.from).join("、")}` });
  if (!progress.loaded) errors.push({ type: "置数不正确", message: `应按讲义置 DR1=65H、DR2=A7H，当前 DR1=${hex8(state.dr1)}H、DR2=${hex8(state.dr2)}H` });
  if (!progress.readbackDr1 || !progress.readbackDr2) errors.push({ type: "未按讲义读回", message: "用 S=0000 M=0 读 DR1、S=1010 M=1 读 DR2，读回一致后才算验证通过。" });
  if (progress.measured < progress.total) errors.push({ type: "实测表未填完", message: `运算结果表已记录 ${progress.measured}/${progress.total} 格（16 组 S 码 × 算术/逻辑两个模式）。` });
  const passed = errors.length === 0;
  return {
    passed,
    score: passed ? 100 : Math.round((progress.measured / progress.total) * 60 + (progress.loaded ? 20 : 0) + (view.wiredComplete ? 20 : 0)),
    structure: { errors, missingEdges: view.missingWires.map((wire) => wire.id), extraEdges: [] },
    circuitEdges: state.wired.map((id) => ({ id, from: labelOfWire(id) })),
    measurements: state.readings,
  };
}

export const ALU_LAB_HELP = Object.freeze([
  "先接线：数据开关经 74LS245 上总线，DR1/DR2 从总线取数，两片 181 的 A/B 分别接 DR1、DR2。",
  "预置：ALU-BUS=1 断开运算器输出，两片 273 的 ~MR=1，再开电源。",
  "置数：SW-BUS=0 → 拨 01100101 → P1；拨 10100111 → P2；置完把 SW-BUS 关回 1。",
  "读回：ALU-BUS=0，S=0000/M=0 应显示 65H；S=1010/M=1 应显示 A7H。",
  "填表：逐组改 S3～S0，M 取 0 与 1 各记录一次。算术列取 Cn=1（无进位输入）。",
]);
