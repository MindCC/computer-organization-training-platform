/**
 * 接线指引：把「讲义参考电路」里的每一根线，拆成学生可以照着接的一步。
 *
 * 数据全部从参考电路推导，不另写一份导线表——否则指引文案和实际接法早晚对不上。
 * 学生无论走「按指引摆放器件」还是自己从器件栏拖，指引都能跟上：
 * 通过类型 + 标号把参考器件映射到画布器件，再按引脚对比较进度。
 */
import { blueprintOf } from "./devices.js";

/** 器件在“接线先后”里的位置：越小越先接。开关/脉冲是源头，灯是终点。 */
const STAGE = {
  Switch: 1, SinglePulse: 1, SequeTimer: 1, ContinuousPulse: 1,
  IR: 1,
  NOTgate: 2, ANDgate: 2, ORgate: 2, NANDgate: 2, XORgate: 2, Triplegate: 2,
  "74LS245": 4,
  "74LS273": 5, "74LS374": 5, "74LS175": 5, "74LS174": 5, "74LS163": 5, "74LS139": 5,
  "74LS181": 6,
  EPROM2716C3: 7, EPROM2716C4: 7,
  BUS: 8,
  RAM6116: 9,
  Led: 10,
};

const TYPE_TITLE = {
  "74LS181": "74LS181 运算器",
  "74LS245": "74LS245 三态门",
  "74LS273": "74LS273 寄存器",
  "74LS374": "74LS374 寄存器",
  "74LS175": "74LS175 微地址寄存器",
  "74LS174": "74LS174 寄存器",
  "74LS163": "74LS163 计数器",
  "74LS139": "74LS139 译码器",
  RAM6116: "6116 存储器",
  EPROM2716C3: "控存 2716（24 位）",
  EPROM2716C4: "控存 2716（32 位）",
  BUS: "数据总线",
  Switch: "开关",
  Led: "指示灯",
  SinglePulse: "单脉冲",
  ContinuousPulse: "连续脉冲",
  SequeTimer: "节拍发生器",
  NOTgate: "反相器",
  ANDgate: "与门",
  ORgate: "或门",
  NANDgate: "与非门",
  XORgate: "异或门",
  Triplegate: "三态门",
};

/**
 * 每个实验的接线顺序。每项是「器件类型对」，类型对按接线先后排：
 * 先把开关/脉冲/片选这类控制脚接完，再拉数据、地址，最后接输出灯。
 * 参考电路里出现、但这里没列的类型对会自动落到最后的「其它连线」，由单测盯着。
 */
const PAIR_ORDER = {
  "dsvlab-alu": [
    ["Switch", "74LS245"], ["Switch", "74LS273"], ["Switch", "74LS181"],
    ["SinglePulse", "74LS273"],
    ["74LS245", "74LS273"], ["74LS273", "74LS181"], ["74LS181", "74LS181"],
    ["74LS245", "74LS181"],
    ["74LS245", "Led"], ["74LS181", "Led"],
  ],
  "dsvlab-memory": [
    ["Switch", "74LS273"], ["Switch", "74LS245"], ["Switch", "RAM6116"], ["Switch", "ANDgate"],
    ["SinglePulse", "ANDgate"], ["SinglePulse", "NOTgate"],
    ["ANDgate", "NOTgate"], ["ANDgate", "74LS273"], ["NOTgate", "RAM6116"],
    ["74LS245", "74LS273"], ["74LS245", "RAM6116"], ["74LS273", "RAM6116"],
    ["74LS245", "Led"], ["74LS273", "Led"],
  ],
  "dsvlab-datapath": [
    ["Switch", "74LS273"], ["Switch", "74LS245"], ["Switch", "74LS181"], ["Switch", "RAM6116"],
    ["Switch", "ANDgate"], ["Switch", "NANDgate"],
    ["SequeTimer", "ANDgate"], ["SequeTimer", "NANDgate"], ["SinglePulse", "NOTgate"],
    ["ANDgate", "74LS273"], ["NANDgate", "RAM6116"], ["NOTgate", "RAM6116"],
    ["74LS245", "74LS273"], ["74LS273", "74LS181"], ["74LS181", "74LS181"], ["74LS245", "74LS181"],
    ["74LS273", "BUS"], ["74LS245", "BUS"], ["74LS273", "RAM6116"], ["BUS", "RAM6116"],
    ["BUS", "Led"],
  ],
  "dsvlab-cpu": [
    ["Switch", "74LS175"], ["Switch", "74LS273"], ["Switch", "EPROM2716C3"], ["Switch", "RAM6116"],
    ["Switch", "ANDgate"], ["ANDgate", "EPROM2716C3"], ["ANDgate", "ORgate"],
    ["ORgate", "EPROM2716C3"], ["ORgate", "74LS175"], ["74LS175", "EPROM2716C3"],
    ["SinglePulse", "74LS175"], ["SequeTimer", "74LS175"], ["SequeTimer", "74LS273"],
    ["74LS273", "RAM6116"],
    ["EPROM2716C3", "Led"],
  ],
};

const FALLBACK_TITLE = "其它连线";

function stageOf(type) {
  return STAGE[type] ?? 6.5;
}

function titleOf(type) {
  return TYPE_TITLE[type] ?? type;
}

/** 单引脚器件（开关/灯/脉冲）没有引脚名，只报到器件为止。 */
function pinNameOf(type, pin) {
  const blueprint = blueprintOf(type);
  return blueprint.pins[pin]?.name ?? "";
}

function endpointOf(components, end) {
  const device = components.get(end.comp);
  if (!device) return { comp: end.comp, pin: end.pin, type: "?", label: end.comp, pinName: "" };
  return {
    comp: device.id,
    pin: end.pin,
    type: device.type,
    label: device.label || device.id,
    pinName: pinNameOf(device.type, end.pin),
    pinIndex: end.pin,
  };
}

/** 引脚对的无向键：a 接 b 和 b 接 a 在电路里是同一根线。 */
export function wirePairKey(a, b) {
  const one = `${a.comp}#${a.pin}`;
  const two = `${b.comp}#${b.pin}`;
  return one < two ? `${one}|${two}` : `${two}|${one}`;
}

/** 器件名 + 引脚名，用于「把 A 的 X 接到 B 的 Y」。 */
export function endpointText(end) {
  return end.pinName ? `${end.label} · ${end.pinName}` : end.label;
}

/** 参考器件 → 画布器件：先认 id，再认「同类型 + 同标号」，最后按同类型出现顺序配对。 */
export function mapReferenceDevices(reference, circuit) {
  const mapping = new Map();
  const used = new Set();
  const pool = circuit.components;
  const byLabel = new Map();
  const byType = new Map();
  for (const device of pool) {
    const labelKey = `${device.type}|${device.label ?? ""}`;
    if (!byLabel.has(labelKey)) byLabel.set(labelKey, []);
    byLabel.get(labelKey).push(device);
    if (!byType.has(device.type)) byType.set(device.type, []);
    byType.get(device.type).push(device);
  }
  // 1) id 完全一致
  for (const device of reference.components) {
    const same = pool.find(item => item.id === device.id && item.type === device.type);
    if (same) { mapping.set(device.id, same.id); used.add(same.id); }
  }
  // 2) 同类型 + 同标号
  for (const device of reference.components) {
    if (mapping.has(device.id)) continue;
    const candidates = byLabel.get(`${device.type}|${device.label ?? ""}`) ?? [];
    const free = candidates.find(item => !used.has(item.id));
    if (free) { mapping.set(device.id, free.id); used.add(free.id); }
  }
  // 3) 同类型按顺序
  for (const device of reference.components) {
    if (mapping.has(device.id)) continue;
    const free = (byType.get(device.type) ?? []).find(item => !used.has(item.id));
    if (free) { mapping.set(device.id, free.id); used.add(free.id); }
  }
  return mapping;
}

/**
 * 参考电路 → 接线指引。
 * 返回 { steps, groups, components, total }，steps 按接线顺序排好。
 */
export function buildWiringGuide(reference, labId) {
  if (!reference) return null;
  const components = new Map(reference.components.map(device => [device.id, device]));
  const plans = PAIR_ORDER[labId] ?? [];
  const planIndex = new Map(plans.map((pair, index) => [pair.join(">"), index]));

  const steps = reference.wires.map((wire, order) => {
    const first = endpointOf(components, wire.a);
    const second = endpointOf(components, wire.b);
    const [from, to] = stageOf(first.type) <= stageOf(second.type) ? [first, second] : [second, first];
    const pairKey = `${from.type}>${to.type}`;
    // 同一阶段的两个器件（例如与门↔非门）先后顺序取决于导线两端谁写在前，
    // 所以计划表正反两个方向都要认，否则同一组会被拆成两处、还可能落进「其它连线」。
    let planned = planIndex.get(pairKey);
    if (planned === undefined) planned = planIndex.get([...pairKey.split(">")].reverse().join(">"));
    const planKey = planned === undefined ? pairKey : plans[planned].join(">");
    return {
      id: wire.id ?? `${order}`,
      order,
      key: wirePairKey(wire.a, wire.b),
      pairKey: planKey,
      from,
      to,
      text: `${endpointText(from)} ⟷ ${endpointText(to)}`,
      groupRank: planned === undefined ? 900 + stageOf(from.type) : planned,
      groupTitle: planned === undefined ? FALLBACK_TITLE : `${titleOf(from.type)} ↔ ${titleOf(to.type)}`,
    };
  });

  steps.sort((a, b) => a.groupRank - b.groupRank || a.order - b.order);

  const groups = [];
  for (const step of steps) {
    const last = groups.at(-1);
    if (last && last.rank === step.groupRank && last.pairKey === step.pairKey) last.steps.push(step);
    else groups.push({ id: `${step.groupRank}-${step.pairKey}`, rank: step.groupRank, pairKey: step.pairKey, title: step.groupTitle, steps: [step] });
  }
  groups.forEach((group, index) => { group.index = index + 1; group.steps.forEach(step => { step.groupId = group.id; }); });

  // 器件清单：按类型汇总，标号列出来方便对照
  const needed = new Map();
  for (const device of reference.components) {
    if (!needed.has(device.type)) needed.set(device.type, { type: device.type, title: titleOf(device.type), labels: [] });
    needed.get(device.type).labels.push(device.label || device.id);
  }

  return {
    labId,
    reference,
    steps,
    groups,
    total: steps.length,
    components: [...needed.values()],
    unplanned: steps.filter(step => step.groupRank >= 900).length,
  };
}

/** 把参考器件编号的线，翻译成画布上的引脚对键。 */
export function mappedKeyOf(step, mapping) {
  const a = { comp: mapping.get(step.from.comp) ?? step.from.comp, pin: step.from.pin };
  const b = { comp: mapping.get(step.to.comp) ?? step.to.comp, pin: step.to.pin };
  return wirePairKey(a, b);
}

/** 当前进度：接好哪几根、下一根接什么、还缺哪些器件。 */
export function guideProgress(guide, circuit) {
  if (!guide || !circuit) {
    return { done: new Set(), count: 0, total: guide?.total ?? 0, next: guide?.steps?.[0] ?? null, complete: false, mapping: new Map(), missing: [], mappedKey: () => "" };
  }
  const mapping = mapReferenceDevices(guide.reference, circuit);
  const have = new Set(circuit.wires.map(wire => wirePairKey(wire.a, wire.b)));
  const done = new Set();
  let next = null;
  for (const step of guide.steps) {
    if (have.has(mappedKeyOf(step, mapping))) done.add(step.id);
    else if (!next) next = step;
  }
  // 器件清单：按类型比较数量，缺的排在前面
  const owned = new Map();
  for (const device of circuit.components) owned.set(device.type, (owned.get(device.type) ?? 0) + 1);
  const missing = [];
  for (const need of guide.components) {
    const shortage = need.labels.length - (owned.get(need.type) ?? 0);
    if (shortage > 0) missing.push({ ...need, have: owned.get(need.type) ?? 0, shortage });
    owned.set(need.type, (owned.get(need.type) ?? 0) - need.labels.length);
  }
  return {
    done,
    count: done.size,
    total: guide.total,
    next,
    complete: done.size === guide.total,
    mapping,
    missing,
    mappedKey: step => mappedKeyOf(step, mapping),
  };
}

/**
 * 每一根线“接上了没有信号”的状态：`live` 有电平、`dead` 接了但没有驱动、`off` 还没接。
 *
 * 为什么不能只看 done：导线接对了但没合电源、或者上游器件还没接完时，
 * 学生看到的现象和“接错了”一模一样。把这两种情况分开说，
 * 才不会让人一遍遍拆掉本来正确的线。
 */
export function stepSignals(guide, progress, result) {
  const signals = new Map();
  if (!guide || !progress || !result) return signals;
  const mapping = progress.mapping;
  const levelOf = (end) => {
    const comp = mapping.get(end.comp) ?? end.comp;
    return result.pinValue(comp, end.pin);
  };
  const wiredOf = (end) => {
    const comp = mapping.get(end.comp) ?? end.comp;
    return result.pinWired(comp, end.pin);
  };
  for (const step of guide.steps) {
    if (!progress.done.has(step.id)) { signals.set(step.id, "off"); continue; }
    // 一根线的两端必须都真的进了同一个网，才算“接通”；只有一端有电平说明接法还没成型
    const attached = wiredOf(step.from) && wiredOf(step.to);
    const live = [levelOf(step.from), levelOf(step.to)].some(value => value === 0 || value === 1);
    signals.set(step.id, attached && live ? "live" : "dead");
  }
  return signals;
}

