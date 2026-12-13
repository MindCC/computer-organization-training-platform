import { blueprintOf, pinIndices, buildNets } from "./engine.js";

/**
 * 四个课程实验的判分规则。
 *
 * 判分口径：不是“和讲义图一模一样”（学生可以用等价接法），而是
 * 1) 电路成立：电源合上、没有短路冲突；
 * 2) 器件齐全：讲义里的核心芯片一片不少（片数有要求）；
 * 3) 关键信号真的接上了：该连的引脚确实并进了某个网，而不是悬空；
 * 4) 关键引脚有确定电平：功能选择、片选、写使能这类控制脚必须被驱动；
 * 5) 电真的跑通：ALU 的输出有电平、存储器里真有写进去的数据、时序器件真被时钟打过。
 * 第 5 条靠工作台上报的操作证据（时钟步、边沿、脉冲、写存储），所以“摆几个器件凑连线数”拿不到分。
 */
const RULES = {
  "dsvlab-alu": {
    title: "运算器组成",
    devices: [
      { type: "74LS181", count: 2, weight: 14, label: "两片 74LS181 运算器" },
      { type: "Switch", count: 4, weight: 6, label: "操作数/功能开关（至少 4 个）" },
      { type: "Led", count: 2, weight: 6, label: "结果显示灯（至少 2 个）" },
    ],
    wired: [
      { type: "74LS181", pins: ["A0", "A1", "A2", "A3"], weight: 10, label: "A0~A3 接入操作数 A" },
      { type: "74LS181", pins: ["B0", "B1", "B2", "B3"], weight: 10, label: "B0~B3 接入操作数 B" },
      { type: "74LS181", pins: ["S0", "S1", "S2", "S3"], weight: 10, label: "S0~S3 接功能选择" },
    ],
    levels: [
      { type: "74LS181", pin: "M", weight: 5, label: "M 有确定电平（算术/逻辑）" },
      { type: "74LS181", pin: "Cn", weight: 5, label: "Cn 有确定电平（进位输入）" },
    ],
    evidence: (probe, activity, ctx) => {
      const alu = probe.first("74LS181");
      const bits = alu ? ["F0", "F1", "F2", "F3"].map((pin) => probe.level(alu.id, pin)) : [];
      const live = bits.filter((value) => value === 0 || value === 1).length;
      const table = ctx?.live?.aluTable ?? null;
      return [
        { weight: 12, ok: live >= 1, message: "74LS181 的 F0~F3 还是悬空——A/B、S0~S3、M、Cn 要全部接上才有输出。" },
        { weight: 8, ok: live === 4, message: `F0~F3 只有 ${live}/4 位有电平。` },
        {
          weight: 8,
          ok: Boolean(alu) && ["F0", "F1", "F2", "F3"].every(pin => probe.fansOutToType(alu.id, pin, ["Led", "74LS245"])),
          message: "请将结果接到指示灯或输出三态门。",
        },
        {
          weight: 12,
          blocking: true,
          ok: Boolean(table?.complete),
          message: `运算结果表还差 ${Math.max(0, 32 - (table?.done ?? 0))} 格：切换 M、S3~S0，点「记录当前」比对理论值。`,
        },
      ];
    },
  },

  "dsvlab-memory": {
    title: "双端口存储器",
    devices: [
      { type: "RAM6116", count: 1, weight: 16, label: "6116 静态存储器" },
      { type: "Switch", count: 4, weight: 6, label: "地址/数据开关（至少 4 个）" },
    ],
    wired: [
      { type: "RAM6116", pins: ["A0", "A1", "A2", "A3", "A4", "A5", "A6", "A7"], weight: 14, label: "A0~A7 接地址" },
      { type: "RAM6116", pins: ["IO0", "IO1", "IO2", "IO3", "IO4", "IO5", "IO6", "IO7"], weight: 12, label: "IO0~IO7 接数据" },
      { type: "RAM6116", pins: ["-CE", "-WE"], weight: 10, label: "-CE / -WE 接控制" },
    ],
    levels: [
      { type: "RAM6116", pin: "-CE", weight: 6, expect: 0, label: "-CE 为低（芯片被选中）" },
      { type: "RAM6116", pin: "-OE", weight: 4, expect: 0, label: "-OE 为低（输出使能）" },
    ],
    evidence: (probe, activity, ctx) => {
      const written = probe.all("RAM6116").reduce((total, component) => (
        total + [...(component.state?.cells ?? [])].filter((value) => value !== 0).length
      ), 0);
      return [
        {
          weight: 16,
          blocking: true,
          ok: Number(activity?.memoryWrites ?? 0) > 0,
          message: "试着按 -WE 时序写入数据，或从存储器窗口尝试修改单元。",
        },
        {
          weight: 8,
          ok: written > 0,
          message: "存储器没有非零单元。",
        },
      ];
    },
  },

  "dsvlab-datapath": {
    title: "数据通路",
    devices: [
      { type: "74LS181", count: 2, weight: 12, label: "两片 74LS181 级联" },
      { type: "74LS273", count: 3, weight: 12, label: "三片 74LS273（DR1/DR2/AR）" },
      { type: "RAM6116", count: 1, weight: 8, label: "6116 存储器" },
      { type: "BUS", count: 1, weight: 8, label: "数据总线" },
    ],
    wired: [
      { type: "74LS181", pins: ["A0", "A1", "A2", "A3"], weight: 8, label: "ALU 的 A 端接总线/寄存器" },
      { type: "74LS181", pins: ["B0", "B1", "B2", "B3"], weight: 8, label: "ALU 的 B 端接总线/寄存器" },
      { type: "74LS273", pins: ["CP"], weight: 10, label: "寄存器的 CP 接时钟（读入时刻）" },
      { type: "RAM6116", pins: ["-CE", "-WE"], weight: 8, label: "6116 的 -CE / -WE 接微命令" },
    ],
    levels: [
      { type: "74LS181", pin: "M", weight: 4, label: "M 有确定电平" },
      { type: "RAM6116", pin: "-CE", weight: 4, label: "-CE 有确定电平" },
    ],
    evidence: (probe, activity) => [
      {
        weight: 12,
        blocking: true,
        ok: Number(activity?.clockSteps ?? 0) > 0,
        message: "还没走过时钟步：数据通路的微命令要靠节拍一拍一拍推进。",
      },
      {
        weight: 6,
        ok: Number(activity?.edges ?? 0) > 0,
        message: "时钟步里没有任何寄存器/存储器发生边沿——时钟线可能没接到 CP。",
      },
      {
        weight: 6,
        ok: probe.all("74LS273").some((component) => Number(component.state?.q ?? 0) > 0),
        message: "三片寄存器都还是 0：先用单脉冲把数据打入 DR1/DR2/AR。",
      },
    ],
  },

  "dsvlab-cpu": {
    title: "CPU 组成",
    devices: [
      { type: "EPROM2716C3", count: 1, weight: 14, label: "控存 2716（24 位）" },
      { type: "74LS273", count: 1, weight: 6, label: "数据/地址寄存器 74LS273" },
      { type: "SequeTimer", count: 1, weight: 6, label: "节拍发生器 T1~T4" },
      { type: "RAM6116", count: 1, weight: 4, label: "6116 存储器" },
    ],
    wired: [
      { type: "EPROM2716C3", pins: ["A0", "A1", "A2", "A3"], weight: 10, label: "控存 A0~A3 接微地址寄存器" },
      { type: "EPROM2716C3", pins: ["-CE", "-OE"], weight: 10, label: "控存 -CE / -OE 接低（常选中）" },
      { type: "EPROM2716C3", pins: ["Q0", "Q1", "Q2", "Q3", "Q4", "Q5", "Q6", "Q7"], weight: 12, label: "控存 Q0~Q7 输出控制字" },
    ],
    levels: [
      { type: "EPROM2716C3", pin: "-CE", weight: 6, expect: 0, label: "控存被选中（-CE=0）" },
      { type: "EPROM2716C3", pin: "-OE", weight: 6, expect: 0, label: "控存输出使能（-OE=0）" },
    ],
    evidence: (probe, activity) => {
      const store = probe.first("EPROM2716C3");
      const driven = store
        ? Array.from({ length: 24 }, (unused, i) => probe.level(store.id, `Q${i}`)).filter((value) => value === 0 || value === 1).length
        : 0;
      return [
        {
          weight: 12,
          blocking: true,
          ok: driven >= 8,
          message: "控存的控制字还没出来：-CE、-OE 要接低，A0~A3 要接到微地址。",
        },
        {
          weight: 8,
          blocking: true,
          ok: Number(activity?.edges ?? 0) > 0,
          message: "还没有时钟步：微地址寄存器要靠时钟上升沿打进下一条微指令。",
        },
      ];
    },
  },
};

/** 判分探针：把电路 + 求值结果包成一组“这根脚接上了吗、什么电平”的查询。 */
export function createProbe(circuit, result) {
  const { netOf } = buildNets(circuit);
  const members = new Map();
  for (const [key, net] of netOf) {
    if (!members.has(net)) members.set(net, []);
    members.get(net).push(key);
  }
  const byId = new Map(circuit.components.map((component) => [component.id, component]));

  const indexOf = (component, pin) => {
    const target = typeof component === "string" ? byId.get(component) : component;
    if (!target) return undefined;
    if (typeof pin === "number") return pin;
    return pinIndices(target.type).byName.get(pin);
  };
  const netOfPin = (component, pin) => {
    const target = typeof component === "string" ? byId.get(component) : component;
    if (!target) return undefined;
    const index = indexOf(target, pin);
    if (index === undefined) return undefined;
    return netOf.get(`${target.id}#${index}`);
  };

  const api = {
    all(type) {
      return circuit.components.filter((component) => component.type === type);
    },
    first(type) {
      return api.all(type)[0] ?? null;
    },
    /** 引脚是否接进了某个网（网里至少还有另一个引脚）。 */
    connected(component, pin) {
      const net = netOfPin(component, pin);
      if (net === undefined) return false;
      return (members.get(net)?.length ?? 0) >= 2;
    },
    level(component, pin) {
      const target = typeof component === "string" ? byId.get(component) : component;
      if (!target) return "Z";
      return result ? result.pinValue(target.id, pin) : "Z";
    },
    /** 该引脚所在网里有没有指定类型的器件（例：ALU 的 F0 有没有接到 Led）。 */
    fansOutToType(component, pin, types) {
      const net = netOfPin(component, pin);
      if (net === undefined) return false;
      const list = Array.isArray(types) ? types : [types];
      return (members.get(net) ?? []).some((key) => {
        const comp = byId.get(key.split("#")[0]);
        return comp && comp.id !== component.id && list.includes(comp.type);
      });
    },
    component(id) {
      return byId.get(id) ?? null;
    },
  };
  return api;
}

/**
 * 自由接线判分：按分项权重累计，全部检查项的总权重归一化到 100。
 * @param {object} lab 课程实验（COURSE_LABS 条目）
 * @param {object} live { circuit, result, activity }
 */
export function gradeFreeform(lab, live) {
  const circuit = live?.circuit;
  const result = live?.result;
  const activity = live?.activity ?? {};
  const rule = RULES[lab?.id];
  if (!rule) return { passed: false, score: 0, errors: ["这个实验还没有配置判分规则。"], details: [] };
  if (!circuit) return { passed: false, score: 0, errors: ["画布还没有内容，先从左侧拖一个器件进来。"], details: [], rule };

  const probe = createProbe(circuit, result);
  const details = [];
  const errors = [];
  let earned = 0;
  let total = 0;
  let blockingMiss = 0;

  const record = (weight, ok, label, message, { blocking = false } = {}) => {
    total += weight;
    if (ok) earned += weight;
    else if (blocking) blockingMiss += 1;
    details.push({ label, ok, weight, blocking, message: ok ? "" : message });
    if (!ok && message) errors.push(message);
  };

  record(8, circuit.powered, "合上电源", "还没合上电源，导线和灯泡都不会有反应。");
  record(10, (result?.conflicts?.length ?? 0) === 0, "无短路冲突", `有 ${result?.conflicts?.length ?? 0} 处短路冲突：同一个信号被两个器件同时驱动。`);

  if (circuit.components.length === 0) {
    return { passed: false, score: 0, errors: [...errors, "画布上还没有器件。"], details, rule };
  }

  for (const need of rule.devices) {
    const found = probe.all(need.type).length;
    record(
      need.weight,
      found >= need.count,
      `器件：${need.label}`,
      found === 0
        ? `还缺核心器件：${blueprintOf(need.type)?.name ?? need.type}。`
        : `${need.label} 只有 ${found} 个，讲义要求 ${need.count} 个。`,
    );
  }

  for (const group of rule.wired) {
    const targets = group.type === "74LS273" ? probe.all("74LS273").slice(0, 3) : probe.all(group.type).slice(0, Math.max(1, group.type === "74LS181" ? 2 : 1));
    const pins = group.pins;
    let hits = 0;
    let slots = 0;
    for (const component of targets) {
      for (const pin of pins) {
        slots += 1;
        if (probe.connected(component, pin)) hits += 1;
      }
    }
    const ok = slots > 0 && hits === slots;
    record(group.weight, ok, `接线：${group.label}`, `${group.label}：接上了 ${hits}/${slots} 个引脚。`);
  }

  for (const item of rule.levels) {
    const component = probe.first(item.type);
    if (!component) {
      record(item.weight, false, item.label, `${blueprintOf(item.type)?.name ?? item.type} 还没放到画布上。`);
      continue;
    }
    const value = probe.level(component, item.pin);
    const isLevel = value === 0 || value === 1;
    const ok = isLevel && (item.expect === undefined || value === item.expect);
    record(item.weight, ok, item.label, `${item.label.replace(/（.*?）/g, "")}：当前是 ${isLevel ? value : "悬空"}。`);
  }

  for (const item of rule.evidence(probe, activity, { circuit, live }) ?? []) {
    record(item.weight, item.ok, item.ok ? "实测证据" : item.message, item.message, { blocking: item.blocking === true });
  }

  const score = total > 0 ? Math.round((earned / total) * 100) : 0;
  const passed = score >= 85 && blockingMiss === 0 && circuit.powered && (result?.conflicts?.length ?? 0) === 0;

  return {
    passed,
    score,
    errors: passed ? [] : [...errors].slice(0, 6),
    details,
    rule,
  };
}

export { RULES as LAB_RULES };
