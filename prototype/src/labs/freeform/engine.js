/**
 * 自由接线实验台的电气引擎。
 *
 * 设计原则：
 * - 纯函数：所有操作返回新电路，UI 只管渲染，单测直接调用。
 * - 像素级还原旧实验台的「三态 + 总线广播 + 边沿触发」语义：
 *   多个器件同时驱动同一根线时必须报冲突，而不是静默取一个值。
 * - 电平记法：0 低、1 高、"Z" 高阻（没人驱动）、"X" 冲突（多个驱动源电平不一致）。
 */
import { DEVICE_BLUEPRINTS, blueprintOf } from "./devices.js";
import { ls181 } from "../chips.js";
import { CONTROL_STORE, CONTROL_STORE_WIDTH } from "../cpuLab.js";

export const LOW = 0;
export const HIGH = 1;
export const HIGH_Z = "Z";
export const CONFLICT = "X";

const MASK8 = 0xff;

/* ------------------------------------------------------------------ 电路构建 */

export function createCircuit(patch = {}) {
  return { powered: false, components: [], wires: [], seq: 0, ...patch };
}

let idCounter = 0;
export function nextId(prefix = "C") {
  idCounter += 1;
  return `${prefix}${idCounter}`;
}

export function addComponent(circuit, type, x, y, init = {}) {
  const blueprint = blueprintOf(type);
  if (!blueprint) throw new Error(`未知器件：${type}`);
  const behavior = behaviorOf(type);
  const component = {
    id: init.id ?? nextId(type.startsWith("74LS") ? "U" : "D"),
    type,
    x: Math.round(x),
    y: Math.round(y),
    label: init.label ?? "",
    state: behavior?.initState?.() ?? {},
    clock: {},
  };
  return {
    ...circuit,
    components: [...circuit.components, component],
    seq: circuit.seq + 1,
  };
}

export function removeComponent(circuit, id) {
  return {
    ...circuit,
    components: circuit.components.filter((component) => component.id !== id),
    wires: circuit.wires.filter((wire) => wire.a.comp !== id && wire.b.comp !== id),
    seq: circuit.seq + 1,
  };
}

export function moveComponent(circuit, id, x, y) {
  return {
    ...circuit,
    components: circuit.components.map((component) => (
      component.id === id ? { ...component, x: Math.round(x), y: Math.round(y) } : component
    )),
    seq: circuit.seq + 1,
  };
}

export function updateComponentState(circuit, id, patch) {
  return {
    ...circuit,
    components: circuit.components.map((component) => (
      component.id === id ? { ...component, state: { ...component.state, ...patch } } : component
    )),
    seq: circuit.seq + 1,
  };
}

/** 讲义实验的连线配色（与分支 course-lab-reports 一致，仅作视觉区分，不影响电平判定）。 */
export const WIRE_COLORS = Object.freeze({
  蓝色: '#1561a6', 绿色: '#23764f', 紫色: '#7b4291', 橙色: '#a95712', 深灰: '#374151',
});

/** 只接受白名单内的中文色名，其它一律视为未指定。 */
export function normalizeWireColor(color) {
  return typeof color === 'string' && Object.hasOwn(WIRE_COLORS, color) ? color : undefined;
}

/** 连线以引脚为准：a/b 都是 { comp, pin }，pin 为引脚序号；color 为可选线色。 */
export function addWire(circuit, a, b, color) {
  if (!a || !b) return circuit;
  if (a.comp === b.comp && a.pin === b.pin) return circuit;
  const exists = circuit.wires.some((wire) => (
    (wire.a.comp === a.comp && wire.a.pin === a.pin && wire.b.comp === b.comp && wire.b.pin === b.pin)
    || (wire.a.comp === b.comp && wire.a.pin === b.pin && wire.b.comp === a.comp && wire.b.pin === a.pin)
  ));
  if (exists) return circuit;
  const wireColor = normalizeWireColor(color);
  return {
    ...circuit,
    wires: [...circuit.wires, { id: `W${circuit.seq + 1}`, a: { ...a }, b: { ...b }, ...(wireColor ? { color: wireColor } : {}) }],
    seq: circuit.seq + 1,
  };
}

/** 改线色：只改视觉，不动端点与序号。 */
export function setWireColor(circuit, wireId, color) {
  const wireColor = normalizeWireColor(color);
  return {
    ...circuit,
    wires: circuit.wires.map((wire) => {
      if (wire.id !== wireId) return wire;
      const { color: _drop, ...rest } = wire;
      return wireColor ? { ...rest, color: wireColor } : rest;
    }),
  };
}

export function removeWire(circuit, wireId) {
  return { ...circuit, wires: circuit.wires.filter((wire) => wire.id !== wireId), seq: circuit.seq + 1 };
}

/* ---------------------------------------------------------------- 引脚与器件 */

const pinIndexCache = new Map();

/** 器件引脚的 name → index 映射，避免每次求值重复线性查找。 */
export function pinIndices(type) {
  if (pinIndexCache.has(type)) return pinIndexCache.get(type);
  const blueprint = blueprintOf(type);
  const byName = new Map();
  blueprint.pins.forEach((pin, index) => {
    if (pin.name && !byName.has(pin.name)) byName.set(pin.name, index);
  });
  const value = { byName, pins: blueprint.pins };
  pinIndexCache.set(type, value);
  return value;
}

export function behaviorOf(type) {
  const blueprint = blueprintOf(type);
  return blueprint ? BEHAVIORS[blueprint.behavior] ?? null : null;
}

function bitOf(value, n) {
  return (value >> n) & 1;
}

function isLevel(value) {
  return value === LOW || value === HIGH;
}

/**
 * 按引脚名收集若干位的值。
 * 悬空（高阻）位默认按 0 参与运算，但会记进 ctx.floating，
 * UI 会把“有 N 位没接”显式提示出来——既不让学生寸步难行，也不静默吃错。
 */
function collectBits(read, names, ctx) {
  let value = 0;
  for (let i = 0; i < names.length; i += 1) {
    const level = read(names[i]);
    if (!isLevel(level)) {
      if (!ctx?.lenient) return null;
      ctx.floating?.add(names[i]);
      continue;
    }
    value |= level << i;
  }
  return value;
}

const addressPinCache = new Map();

/**
 * 存储器/控存的地址引脚，按 A0 在前的顺序返回。
 * 只取芯片上真正参与寻址的脚（role=in），讲义里标成 nc 的高位空脚不参与运算，
 * 也不该被统计成“悬空”——那些脚本来就该空着。
 */
function addressPins(type) {
  if (!addressPinCache.has(type)) {
    const list = pinIndices(type).pins
      .filter((pin) => /^A\d+$/.test(pin.name ?? "") && pin.role === "in")
      .map((pin) => pin.name)
      .sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
    addressPinCache.set(type, list);
  }
  return addressPinCache.get(type);
}

function reverseByte(read, highToLow) {  let value = 0;
  for (let i = 0; i < highToLow.length; i += 1) {
    const level = read(highToLow[i]);
    if (!isLevel(level)) return null;
    value |= level << (7 - i);
  }
  return value;
}

/** 把 8 位寄存器值展开成 Q0..Q7（Q0 是最低位）。 */
function byteOut(prefix, value) {
  const out = {};
  for (let i = 0; i < 8; i += 1) out[`${prefix}${i}`] = bitOf(value, i);
  return out;
}

/* ------------------------------------------------------------------ 器件行为 */

const BEHAVIORS = {
  switch: {
    initState: () => ({ on: 0 }),
    drive: (component) => ({ out: { 0: component.state.on ? HIGH : LOW } }),
  },

  led: {
    initState: () => ({}),
  },

  pulse: {
    initState: () => ({ level: LOW }),
    drive: (component) => ({ out: { 0: component.state.level } }),
  },

  clock: {
    initState: () => ({ level: LOW }),
    drive: (component) => ({ out: { 0: component.state.level } }),
  },

  and: { drive: (component, read, circuit, ctx) => ({ out: { 2: read(0) === HIGH && read(1) === HIGH ? HIGH : LOW } }) },
  or: { drive: (component, read, circuit, ctx) => ({ out: { 2: read(0) === HIGH || read(1) === HIGH ? HIGH : LOW } }) },
  xor: { drive: (component, read, circuit, ctx) => ({ out: { 2: read(0) === HIGH !== (read(1) === HIGH) ? HIGH : LOW } }) },
  nand: { drive: (component, read, circuit, ctx) => ({ out: { 2: read(0) === HIGH && read(1) === HIGH ? LOW : HIGH } }) },
  not: { drive: (component, read, circuit, ctx) => ({ out: { 1: isLevel(read(0)) ? (read(0) === HIGH ? LOW : HIGH) : HIGH_Z } }) },
  // 三态门：控制端为 1 时把数据端送到输出，否则高阻。
  tri: {
    drive: (component, read, circuit, ctx) => {
      const enable = read(1);
      const data = read(0);
      if (enable === HIGH) return { out: { 2: isLevel(data) ? data : HIGH_Z } };
      return { out: { 2: HIGH_Z } };
    },
  },

  /** 74LS181：S3~S0 选功能，M 选算术/逻辑，Cn 低有效。 */
  alu181: {
    drive: (component, read, circuit, ctx) => {
      const a = collectBits(read, ["A0", "A1", "A2", "A3"], ctx);
      const b = collectBits(read, ["B0", "B1", "B2", "B3"], ctx);
      const index = collectBits(read, ["S0", "S1", "S2", "S3"], ctx);
      const m = read("M");
      const cn = read("Cn");
      if (a === null || b === null || index === null || !isLevel(m) || !isLevel(cn)) {
        return { out: { F0: HIGH_Z, F1: HIGH_Z, F2: HIGH_Z, F3: HIGH_Z, "Cn+4": HIGH_Z, "A=B": HIGH_Z } };
      }
      const result = ls181({ a, b, index, m, carryIn: cn === LOW });
      return {
        out: {
          F0: bitOf(result.f, 0),
          F1: bitOf(result.f, 1),
          F2: bitOf(result.f, 2),
          F3: bitOf(result.f, 3),
          "Cn+4": result.carryOut ? LOW : HIGH,
          "A=B": a === b ? HIGH : LOW,
        },
      };
    },
  },

  /** 74LS273：-MR 异步清零，CP 上升沿把 D7~D0 打进去。 */
  register273: {
    initState: () => ({ q: 0 }),
    clockPin: "CP",
    drive: (component, read, circuit, ctx) => {
      const clear = read("-MR") === LOW;
      const q = clear ? 0 : component.state.q;
      const out = byteOut("Q", q);
      return { out: { ...out, "-MR": HIGH_Z }, nextState: clear ? { q: 0 } : null };
    },
    onClock: (component, read, edge, ctx) => {
      if (edge !== "rise") return null;
      if (read("-MR") === LOW) return { q: 0 };
      const d = collectBits(read, ["D0", "D1", "D2", "D3", "D4", "D5", "D6", "D7"], ctx);
      return d === null ? null : { q: d };
    },
  },

  /** 74LS374：-OE 控制输出，CP 上升沿锁存。 */
  register374: {
    initState: () => ({ q: 0 }),
    clockPin: "CP",
    drive: (component, read, circuit, ctx) => {
      if (read("-OE") !== LOW) {
        const out = {};
        for (let i = 0; i < 8; i += 1) out[`Q${i}`] = HIGH_Z;
        return { out };
      }
      return { out: byteOut("Q", component.state.q) };
    },
    onClock: (component, read, edge, ctx) => {
      if (edge !== "rise") return null;
      const d = collectBits(read, ["D0", "D1", "D2", "D3", "D4", "D5", "D6", "D7"], ctx);
      return d === null ? null : { q: d };
    },
  },

  /** 74LS175：四 D 触发器，共用 CP 与 -MR。 */
  ff175: {
    initState: () => ({ q: 0 }),
    clockPin: "CP",
    drive: (component, read, circuit, ctx) => {
      const clear = read("-MR") === LOW;
      const q = clear ? 0 : component.state.q;
      return {
        out: { Q0: bitOf(q, 0), Q1: bitOf(q, 1), Q2: bitOf(q, 2), Q3: bitOf(q, 3), "-Q0": bitOf(q, 0) ? LOW : HIGH },
        nextState: clear ? { q: 0 } : null,
      };
    },
    onClock: (component, read, edge, ctx) => {
      if (edge !== "rise") return null;
      if (read("-MR") === LOW) return { q: 0 };
      const d = collectBits(read, ["D0", "D1", "D2", "D3"], ctx);
      return d === null ? null : { q: d };
    },
  },

  /** 74LS174：六 D 触发器。 */
  ff174: {
    initState: () => ({ q: 0 }),
    clockPin: "CP",
    drive: (component, read, circuit, ctx) => {
      const clear = read("-MR") === LOW;
      const q = clear ? 0 : component.state.q;
      return {
        out: { Q0: bitOf(q, 0), Q1: bitOf(q, 1), Q2: bitOf(q, 2), Q3: bitOf(q, 3), Q4: bitOf(q, 4), Q5: bitOf(q, 5) },
        nextState: clear ? { q: 0 } : null,
      };
    },
    onClock: (component, read, edge, ctx) => {
      if (edge !== "rise") return null;
      if (read("-MR") === LOW) return { q: 0 };
      const d = collectBits(read, ["D0", "D1", "D2", "D3", "D4", "D5"], ctx);
      return d === null ? null : { q: d };
    },
  },

  /** 74LS163：同步 4 位计数器，-CR 清零、-PE 并行装入、CEP/CET 使能计数。 */
  counter163: {
    initState: () => ({ q: 0 }),
    clockPin: "CP",
    drive: (component) => ({ out: { Q0: bitOf(component.state.q, 0), Q1: bitOf(component.state.q, 1), Q2: bitOf(component.state.q, 2), Q3: bitOf(component.state.q, 3), RCO: component.state.q === 15 ? HIGH : LOW } }),
    onClock: (component, read, edge, ctx) => {
      if (edge !== "rise") return null;
      if (read("-CR") === LOW) return { q: 0 };
      if (read("-PE") === LOW) {
        const d = collectBits(read, ["A", "B", "C", "D"], ctx);
        return d === null ? null : { q: d };
      }
      if (read("CEP") === HIGH && read("CET") === HIGH) return { q: (component.state.q + 1) & 0x0f };
      return null;
    },
  },

  /** 74LS139：双 2-4 译码器，输出低有效。 */
  decoder139: {
    drive: (component, read, circuit, ctx) => {
      const out = {};
      for (const half of ["a", "b"]) {
        const enable = read(`-E${half}`) === LOW;
        const a = read(`A0${half}`);
        const b = read(`A1${half}`);
        for (let i = 0; i < 4; i += 1) {
          const selected = enable && isLevel(a) && isLevel(b) && ((b << 1) | a) === i;
          out[`-O${i}${half}`] = selected ? LOW : HIGH;
        }
      }
      return { out };
    },
  },

  /** 74LS245：-E 使能，DIR=1 时 A→B。 */
  transceiver245: {
    drive: (component, read, circuit, ctx) => {
      if (read("-E") !== LOW) {
        const out = {};
        for (let i = 0; i < 8; i += 1) { out[`A${i}`] = HIGH_Z; out[`B${i}`] = HIGH_Z; }
        return { out };
      }
      const forward = read("DIR") !== LOW;
      const side = forward ? "A" : "B";
      const target = forward ? "B" : "A";
      const out = {};
      for (let i = 0; i < 8; i += 1) {
        const level = read(`${side}${i}`);
        out[`${target}${i}`] = isLevel(level) ? level : HIGH_Z;
      }
      return { out };
    },
  },

  /** RAM6116：-CE=0 且 -OE=0 且 -WE=1 读；-WE 下降沿写。 */
  ram6116: {
    initState: () => ({ cells: new Uint8Array(2048) }),
    clockPin: "-WE",
    drive: (component, read, circuit, ctx) => {
      const out = {};
      const readable = read("-CE") === LOW && read("-OE") === LOW && read("-WE") === HIGH;
      if (!readable) {
        for (let i = 0; i < 8; i += 1) out[`IO${i}`] = HIGH_Z;
        return { out };
      }
      const address = collectBits(read, addressPins(component.type), ctx);
      if (address === null) {
        for (let i = 0; i < 8; i += 1) out[`IO${i}`] = HIGH_Z;
        return { out };
      }
      return { out: byteOut("IO", component.state.cells[address & 0x7ff] ?? 0) };
    },
    onClock: (component, read, edge, ctx) => {
      if (edge !== "fall") return null;
      if (read("-CE") !== LOW) return null;
      const address = collectBits(read, addressPins(component.type), ctx);
      const data = collectBits(read, ["IO0", "IO1", "IO2", "IO3", "IO4", "IO5", "IO6", "IO7"], ctx);
      if (address === null || data === null) return null;
      const cells = Uint8Array.from(component.state.cells);
      cells[address & 0x7ff] = data & MASK8;
      return { cells };
    },
  },

  /** 控存 2716：-CE=0 且 -OE=0 时输出 24 位控制字（讲义表 7-2 的格式）。 */
  eprom2716: {
    drive: (component, read, circuit, ctx) => {
      const enabled = read("-CE") === LOW && read("-OE") === LOW;
      const out = {};
      const address = enabled ? collectBits(read, addressPins(component.type), ctx) : null;
      const word = address === null ? 0 : CONTROL_STORE[address & 0x0f] ?? 0;
      for (let i = 0; i < CONTROL_STORE_WIDTH; i += 1) {
        out[`Q${i}`] = address === null ? HIGH_Z : bitOf(word, i);
      }
      return { out };
    },
  },

  /** 节拍发生器：T1~T4 轮流输出一个高电平。 */
  sequeTimer: {
    initState: () => ({ phase: 0, running: false }),
    drive: (component) => {
      const { phase } = component.state;
      return { out: { T1: phase === 0 ? HIGH : LOW, T2: phase === 1 ? HIGH : LOW, T3: phase === 2 ? HIGH : LOW, T4: phase === 3 ? HIGH : LOW } };
    },
  },
};

/* -------------------------------------------------------------------- 求值 */

function resolveDrivers(list) {
  const active = list.filter((entry) => entry.value === LOW || entry.value === HIGH);
  if (!active.length) return HIGH_Z;
  const value = active[0].value;
  return active.some((entry) => entry.value !== value) ? CONFLICT : value;
}

/** 并查集：把同一根线上的所有引脚并成一个网。 */
export function buildNets(circuit) {
  const parent = new Map();
  const busBits = [];
  const find = (key) => {
    let root = key;
    while (parent.get(root) !== root) root = parent.get(root);
    while (parent.get(key) !== root) {
      const next = parent.get(key);
      parent.set(key, root);
      key = next;
    }
    return root;
  };
  const union = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };

  for (const component of circuit.components) {
    const blueprint = blueprintOf(component.type);
    if (!blueprint) continue;
    blueprint.pins.forEach((pin, index) => parent.set(`${component.id}#${index}`, `${component.id}#${index}`));
    if (blueprint.behavior === "bus16") {
      // 同一位在各组端口上是同一根导线。总线自身不驱动，也不会保留上一轮的值。
      const bits = new Map();
      blueprint.pins.forEach((pin, index) => {
        const bit = pin.name.at(-1);
        const key = `${component.id}#${index}`;
        if (bits.has(bit)) union(bits.get(bit), key);
        else bits.set(bit, key);
      });
      busBits.push([...bits.values()]);
    }
  }
  for (const wire of circuit.wires) {
    const a = `${wire.a.comp}#${wire.a.pin}`;
    const b = `${wire.b.comp}#${wire.b.pin}`;
    if (parent.has(a) && parent.has(b)) union(a, b);
  }

  const netOf = new Map();
  const ids = new Map();
  for (const key of parent.keys()) {
    const root = find(key);
    if (!ids.has(root)) ids.set(root, ids.size);
    netOf.set(key, ids.get(root));
  }
  // 反向索引：网号 → 成员引脚键。探针与「这根脚有没有接进网」的界面判断都从这里读，
  // 免得每次给每个引脚再线性扫一遍 netOf。
  const members = new Map();
  for (const [key, net] of netOf) {
    if (!members.has(net)) members.set(net, []);
    members.get(net).push(key);
  }
  return { netOf, members, count: ids.size, busNets: busBits.map(bits => bits.map(key => netOf.get(key))) };
}

/** 电平文本：实验台所有读数（引脚提示、侧栏、观测面板）共用一套说法。 */
export function levelLabel(value) {
  if (value === HIGH) return "高（1）";
  if (value === LOW) return "低（0）";
  if (value === CONFLICT) return "冲突（X）";
  return "悬空（Z）";
}

/**
 * 连接状态分级：悬空 → 已接线但无驱动（死网）→ 接通并有电平。
 * - `wired` 只看导线：有导线且网里还有别的引脚；
 * - `live` 看电气：通电后这个网真的有确定电平。
 * 两者分开表达是有意的：学生接对了但没合电源，应该被认成“接好了”，而不是“没接”。
 */
export function connectionOf(value, wired) {
  if (wired !== true) return "off";
  return isLevel(value) ? "live" : "dead";
}

/**
 * 迭代求值：组合器件（门、181、245、总线）会互相影响，
 * 反复算到稳定为止；振荡电路（如两个非门首尾相接）在 40 轮后停下并保留最后一轮。
 */
export function simulate(circuit, { maxIterations = 40 } = {}) {
  const { netOf, members, count, busNets } = buildNets(circuit);
  let netValues = new Array(count).fill(HIGH_Z);
  const pinIndexByType = new Map();
  const stateUpdates = new Map();
  const ctx = { lenient: true, floating: new Set() };

  const indexFor = (type) => {
    if (!pinIndexByType.has(type)) pinIndexByType.set(type, pinIndices(type));
    return pinIndexByType.get(type);
  };

  let converged = false;
  for (let iteration = 0; iteration < maxIterations; iteration += 1) {
    // 每轮重新统计悬空：迭代早期还有大量未收敛的高阻，那些名字不是真正的“没接线”，
    // 只保留最后一轮（收敛时）的统计，否则界面会把已接好的脚也报成悬空。
    ctx.floating = new Set();
    const drivers = Array.from({ length: count }, () => []);
    // 未合上电源时芯片不工作，导线全是高阻——和真实实验台一致。
    for (const component of circuit.powered ? circuit.components : []) {
      const blueprint = blueprintOf(component.type);
      if (!blueprint) continue;
      const behavior = BEHAVIORS[blueprint.behavior];
      if (!behavior?.drive) continue;
      const { byName } = indexFor(component.type);
      /** 引脚既可能按名字指定（"D0"），也可能按序号指定（单引脚器件 0/1）。 */
      const indexOfPin = (pin) => {
        if (typeof pin === "number") return pin;
        const named = byName.get(pin);
        if (named !== undefined) return named;
        const numeric = Number(pin);
        return Number.isInteger(numeric) ? numeric : undefined;
      };
      const read = (pin) => {
        const index = indexOfPin(pin);
        if (index === undefined) return HIGH_Z;
        const net = netOf.get(`${component.id}#${index}`);
        return net === undefined ? HIGH_Z : netValues[net];
      };
      const produced = behavior.drive(component, read, circuit, ctx) ?? {};
      if (produced.nextState) stateUpdates.set(component.id, produced.nextState);
      for (const [pin, value] of Object.entries(produced.out ?? {})) {
        const index = indexOfPin(pin);
        if (index === undefined) continue;
        const net = netOf.get(`${component.id}#${index}`);
        if (net === undefined) continue;
        drivers[net].push({ value, comp: component.id, pin: index });
      }
    }
    const next = drivers.map((list) => resolveDrivers(list));
    // 延续实验台的读数约定：有设备驱动总线时，未驱动的位读作 0。
    for (const bits of busNets) {
      if (!bits.some(index => next[index] !== HIGH_Z)) continue;
      for (const index of bits) if (next[index] === HIGH_Z) next[index] = LOW;
    }
    const stable = next.every((value, index) => value === netValues[index]);
    netValues = next;
    if (stable) { converged = true; break; }
  }

  const pinValues = new Map();
  const pinWired = new Map();
  const conflicts = [];
  const nets = [];
  for (const component of circuit.components) {
    const blueprint = blueprintOf(component.type);
    if (!blueprint) continue;
    blueprint.pins.forEach((pin, index) => {
      const key = `${component.id}#${index}`;
      const net = netOf.get(key);
      pinValues.set(key, net === undefined ? HIGH_Z : netValues[net]);
      // 网里至少要有两个引脚才算“接上了”：一根悬在画布上的导线不算接线。
      pinWired.set(key, net !== undefined && (members.get(net)?.length ?? 0) >= 2);
    });
  }
  for (let net = 0; net < count; net += 1) {
    if (netValues[net] === CONFLICT) {
      const members = [];
      for (const [key, value] of netOf.entries()) if (value === net) members.push(key);
      conflicts.push({ net, members });
    }
    nets.push(netValues[net]);
  }

  const api = {
    converged,
    netValues: nets,
    /** 参与运算时按 0 处理的悬空引脚（UI 需要提示“这些脚还没接”）。 */
    floating: [...ctx.floating],
    netOf,
    pinValues,
    conflicts,
    pinValue(compId, pin) {
      const component = circuit.components.find((item) => item.id === compId);
      if (!component) return HIGH_Z;
      const index = typeof pin === "number" ? pin : pinIndices(component.type).byName.get(pin);
      if (index === undefined) return HIGH_Z;
      return pinValues.get(`${compId}#${index}`) ?? HIGH_Z;
    },
    /** 这个引脚有没有接进一个真正的网络（网里至少两个引脚）。 */
    pinWired(compId, pin) {
      const component = circuit.components.find((item) => item.id === compId);
      if (!component) return false;
      const index = typeof pin === "number" ? pin : pinIndices(component.type).byName.get(pin);
      if (index === undefined) return false;
      return pinWired.get(`${compId}#${index}`) ?? false;
    },
    /** 引脚的面板状态：off 悬空 / dead 接了线但没电平 / live 接通且有电平。 */
    pinConnection(compId, pin) {
      return connectionOf(api.pinValue(compId, pin), api.pinWired(compId, pin));
    },
    /** 同一个网里还有哪些引脚（"器件#引脚序号"），用于“这根线连到哪”的追问。 */
    netMembers(compId, pin) {
      const component = circuit.components.find((item) => item.id === compId);
      if (!component) return [];
      const index = typeof pin === "number" ? pin : pinIndices(component.type).byName.get(pin);
      if (index === undefined) return [];
      const net = netOf.get(`${compId}#${index}`);
      return net === undefined ? [] : [...(members.get(net) ?? [])];
    },
    byteValue(compId, prefix, count8 = 8) {
      const names = Array.from({ length: count8 }, (unused, i) => `${prefix}${i}`);
      let value = 0;
      for (let i = 0; i < names.length; i += 1) {
        const level = api.pinValue(compId, names[i]);
        if (!isLevel(level)) return null;
        value |= level << i;
      }
      return value;
    },
    stateUpdates,
  };
  return api;
}

/** 把求值过程中产生的状态变化（如 -MR 清零）写回电路。 */
export function applyStateUpdates(circuit, result) {
  if (!result.stateUpdates.size) return circuit;
  let next = circuit;
  for (const [id, patch] of result.stateUpdates.entries()) {
    if (patch && Object.keys(patch).length) next = updateComponentState(next, id, patch);
  }
  return next;
}

/** 求值 + 把异步清零之类的状态变化写回，返回 { circuit, result }。UI 每次操作后调用。 */
export function evaluate(circuit) {
  const first = simulate(circuit);
  const cleaned = applyStateUpdates(circuit, first);
  if (cleaned === circuit) return { circuit, result: first };
  return { circuit: cleaned, result: simulate(cleaned) };
}

/**
 * 一个时钟步：先算一次电平，检测各时序器件时钟脚的跳变，
 * 上升/下降沿触发内部状态更新，然后再算一次。
 * 返回 { circuit, result, edges }。
 */
export function clockStep(circuit) {
  const before = simulate(circuit);
  let next = applyStateUpdates(circuit, before);
  const edges = [];
  const components = next.components.map((component) => {
    const blueprint = blueprintOf(component.type);
    const behavior = blueprint ? BEHAVIORS[blueprint.behavior] : null;
    const clockPin = behavior?.clockPin;
    if (!clockPin) return component;
    const current = before.pinValue(component.id, clockPin);
    const previous = component.clock?.[clockPin] ?? HIGH_Z;
    if (current === previous) return component;
    const edge = previous === LOW && current === HIGH ? "rise" : previous === HIGH && current === LOW ? "fall" : null;
    if (!edge) return { ...component, clock: { ...component.clock, [clockPin]: current } };
    const behavior2 = BEHAVIORS[blueprint.behavior];
    const { byName } = pinIndices(component.type);
    const read = (pin) => {
      let index = typeof pin === "number" ? pin : byName.get(pin);
      if (index === undefined && Number.isInteger(Number(pin))) index = Number(pin);
      if (index === undefined) return HIGH_Z;
      return before.pinValue(component.id, index);
    };
    const edgeCtx = { lenient: true, floating: new Set() };
    const update = behavior2.onClock?.(component, read, edge, edgeCtx);
    edges.push({ id: component.id, type: component.type, pin: clockPin, edge });
    return {
      ...component,
      state: update ? { ...component.state, ...update } : component.state,
      clock: { ...component.clock, [clockPin]: current },
    };
  });
  next = { ...next, components, seq: next.seq + 1 };
  const after = simulate(next);
  return { circuit: applyStateUpdates(next, after), result: after, edges };
}

/* ------------------------------------------------------------------ 便捷操作 */

/** 点开关：翻转电平。 */
export function toggleSwitch(circuit, id) {
  const component = circuit.components.find((item) => item.id === id);
  if (!component || component.type !== "Switch") return circuit;
  return updateComponentState(circuit, id, { on: component.state.on ? 0 : 1 });
}

/** 单脉冲：给一个 0→1→0 的正脉冲（一次按键期间保持高电平，松开回落）。 */
export function firePulse(circuit, id, level) {
  return updateComponentState(circuit, id, { level: level ? HIGH : LOW });
}

/** 连续脉冲：翻转时钟电平。 */
export function toggleClock(circuit, id) {
  const component = circuit.components.find((item) => item.id === id);
  if (!component) return circuit;
  return updateComponentState(circuit, id, { level: component.state.level === HIGH ? LOW : HIGH });
}

/** 节拍发生器走一步（T1→T2→T3→T4）。 */
export function advanceTimer(circuit, id) {
  const component = circuit.components.find((item) => item.id === id);
  if (!component) return circuit;
  return updateComponentState(circuit, id, { phase: ((component.state.phase ?? 0) + 1) % 4 });
}

/** Step 模式：一个 Start 依次触发 T1～T4，最后全部回到低电平。 */
export function runTimerCycle(circuit, id) {
  let step = { circuit, result: null };
  const edges = [];
  for (const phase of [0, 1, 2, 3, -1]) {
    step = clockStep(updateComponentState(step.circuit, id, { phase }));
    edges.push(...step.edges);
  }
  return { ...step, edges };
}

/** 读某个存储器器件的单元内容。 */
export function readCell(circuit, id, address) {
  const component = circuit.components.find((item) => item.id === id);
  if (!component) return null;
  if (component.type === "RAM6116") return component.state.cells?.[address & 0x7ff] ?? 0;
  return null;
}

/** 直接改写存储器内容（“存储器读写”窗口用）。 */
export function writeCell(circuit, id, address, value) {
  const component = circuit.components.find((item) => item.id === id);
  if (!component || component.type !== "RAM6116") return circuit;
  const cells = Uint8Array.from(component.state.cells ?? new Uint8Array(2048));
  cells[address & 0x7ff] = Number(value) & MASK8;
  return updateComponentState(circuit, id, { cells });
}

/** 存储器器件列表（给学生打开读写窗口选择）。 */
export function memoryComponents(circuit) {
  return circuit.components.filter((component) => component.state?.cells);
}

/* ---------------------------------------------------------------- 存档 */

/**
 * 电路存档溯源字段：没有 kind/labId，教师收到的 .json 看不出是哪个实验，
 * 载入时也无法拒绝“放进别的实验”的存档。旧存档缺这两项仍可读入（向后兼容）。
 */
export const CIRCUIT_FILE_KIND = "zcyl-lab-circuit";

/** 电路 → 可 JSON 化的普通对象（存储器内容转成数组）。 */
export function serializeCircuit(circuit) {
  return {
    kind: CIRCUIT_FILE_KIND,
    labId: circuit.labId ?? null,
    powered: Boolean(circuit.powered),
    seq: circuit.seq ?? 0,
    wires: circuit.wires.map((wire) => ({ ...wire })),
    components: circuit.components.map((component) => ({
      id: component.id,
      type: component.type,
      x: component.x,
      y: component.y,
      label: component.label ?? "",
      state: component.state?.cells
        ? { ...component.state, cells: Array.from(component.state.cells) }
        : { ...component.state },
    })),
  };
}

export function deserializeCircuit(data) {
  if (!data || !Array.isArray(data.components)) return null;
  const components = data.components
    .filter((component) => blueprintOf(component.type))
    .map((component) => ({
      id: component.id,
      type: component.type,
      x: Number(component.x) || 0,
      y: Number(component.y) || 0,
      label: component.label ?? "",
      state: component.state?.cells ? { ...component.state, cells: Uint8Array.from(component.state.cells) } : { ...component.state },
      clock: {},
    }));
  return {
    // 旧存档没有 kind/labId，按缺省值读入，不因为少了溯源字段拒收
    ...(data.kind ? { kind: data.kind } : { kind: CIRCUIT_FILE_KIND }),
    ...(data.labId ? { labId: data.labId } : {}),
    powered: Boolean(data.powered),
    seq: Number(data.seq) || components.length,
    components,
    wires: (data.wires ?? []).filter((wire) => wire?.a && wire?.b),
  };
}

export { DEVICE_BLUEPRINTS, blueprintOf };
