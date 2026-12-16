import { hex8, ls181Pair } from "../chips.js";
import { courseLabOf } from "../labCatalog.js";
import { addressLabel, cpuLabProgress, MICRO_OP_TEXT } from "../cpuLab.js";
import { DATAPATH_ANSWER_KEY, encodeMicro, matchesDatapathControls, MICRO_FIELDS } from "../datapathLab.js";
import {
  addWire, blueprintOf, buildNets, clockStep, deserializeCircuit, firePulse, moveComponent, normalizeWireColor, readCell,
  removeWire, serializeCircuit, setWireColor, runTimerCycle, simulate, toggleSwitch,
} from "./engine.js";
import { courseCanvasPreset, DATAPATH_CONTROL_SWITCHES } from "./presets.js";
import { planWiringOrder } from "./wiringOrder.js";

export const CANVAS_ACTION_LIMIT = 900;
const references = new Map();
const endpointKey = endpoint => `${endpoint.comp}#${endpoint.pin}`;
const wireKey = wire => [endpointKey(wire.a), endpointKey(wire.b)].sort().join(":");
const level = value => value === 0 || value === 1;
const isRise = (edges, id) => edges.some(edge => edge.id === id && edge.edge === "rise");
const targets = [[1, 0x11], [2, 0x12], [3, 0x13]];
const dataByte = result => readBits(result, "LED", 8);

export function readBits(result, prefix, count) {
  let word = 0;
  for (let bit = 0; bit < count; bit++) {
    const value = result.pinValue(prefix + bit, 0);
    if (!level(value)) return null;
    word |= value << bit;
  }
  return word;
}

function referenceFor(labId) {
  if (!references.has(labId)) {
    const circuit = courseCanvasPreset(labId);
    references.set(labId, { circuit, nets: buildNets(circuit).netOf });
  }
  return references.get(labId);
}

export function createCourseCanvas(labId, { reference = false } = {}) {
  const template = referenceFor(labId).circuit;
  const controls = new Set(Object.values(DATAPATH_CONTROL_SWITCHES));
  const baseWires = labId === "dsvlab-datapath" ?
    template.wires.filter(wire => ![wire.a, wire.b].some(end => controls.has(end.comp))) : [];
  const circuit = { ...template, wires: reference ? template.wires : baseWires };
  return {
    labId, circuit, result: simulate(circuit), actions: [], history: [],
    wiringSource: reference ? "reference" : "manual",
    readings: {}, loads: [], writes: [], reads: [], addressPulses: 0, memoryPracticeAfterP2: null, cycles: [], trace: [],
    practiceStart: null, aluPracticeOutput: null,
  };
}

function wiringOf(labId, circuit, nets) {
  const reference = referenceFor(labId);
  const connected = reference.circuit.wires.filter(wire =>
    nets.get(endpointKey(wire.a)) === nets.get(endpointKey(wire.b))).length;
  const shorted = circuit.wires.some(wire =>
    reference.nets.get(endpointKey(wire.a)) !== reference.nets.get(endpointKey(wire.b)));
  return { connected, total: reference.circuit.wires.length, shorted };
}

export function courseCanvasWiringGuide(run) {
  const reference = referenceFor(run.labId);
  const { netOf } = run.result;
  // 待接的线来自参考电路，元件表也用参考电路那份，避免手工接线时少了某个元件。
  const devices = new Map(reference.circuit.components.map(device => [device.id, device]));
  const describe = end => {
    const device = devices.get(end.comp);
    const blueprint = blueprintOf(device.type);
    return { ...end, device: device.label || device.id, pinName: blueprint.pins[end.pin].name || "唯一引脚" };
  };
  const pinName = end => {
    const device = devices.get(end.comp);
    return device ? blueprintOf(device.type).pins[end.pin]?.name ?? "" : "";
  };
  // 按功能分段排好顺序：一段一段接，段内沿引脚编号扫过去，不要按位来回跳。
  const { plan, sections } = planWiringOrder(run.labId, reference.circuit.wires, pinName);
  const missing = plan.filter(({ wire: { a, b } }) => netOf.get(endpointKey(a)) !== netOf.get(endpointKey(b)));
  // 任务化：每段带出目的与原理，界面才能按「任务」而不是「一根线」来引导学生。
  const remaining = sections
    .map(section => ({
      title: section.title,
      count: missing.filter(item => item.section === section.title).length,
      total: section.count,
      goal: section.goal,
      why: section.why,
      devices: section.devices,
    }))
    .filter(section => section.count > 0);
  return {
    missing: missing.map(({ wire: { id, a, b }, section }, index) => ({
      id, a: describe(a), b: describe(b),
      section, position: index + 1, total: missing.length,
    })),
    sections: remaining,
    wrong: run.circuit.wires.filter(({ a, b }) =>
      reference.nets.get(endpointKey(a)) !== reference.nets.get(endpointKey(b))).map(wire => wire.id),
  };
}

const invalid = () => Object.assign(new Error("元件操作记录无效。"), { status: 400 });

function normalizeAction(circuit, input, labIdOf = null) {
  const { type, id, x, y } = input ?? {};
  if (["reference", "power", "start-memory-practice", "start-independent-practice", "clear-wires"].includes(type)) return { type };
  /**
   * 载入电路存档：只接受“同一实验、同一批器件”的电路，只换接线与器件状态。
   * 器件集合不同会改掉实验结构，直接拒绝——存档是接线备份，不是换实验的入口。
   */
  if (type === "import-circuit") {
    const incoming = input.circuit;
    // 实验归属以 run.labId 为准：circuit 对象本身不带 labId（存档里有，电路里没有）
    if (!incoming || (incoming.labId && incoming.labId !== labIdOf)) throw invalid();
    const known = new Set(circuit.components.map(item => `${item.id}:${item.type}`));
    const incomingKeys = new Set((incoming.components ?? []).map(item => `${item.id}:${item.type}`));
    if (known.size !== incomingKeys.size || incomingKeys.size === 0) throw invalid();
    for (const key of incomingKeys) if (!known.has(key)) throw invalid();
    return { type, circuit: incoming };
  }
  if (type === 'wire-color') {
    if (!circuit.wires.some(wire => wire.id === id) || (input.color !== '' && !normalizeWireColor(input.color))) throw invalid();
    return { type, id, color: input.color };
  }
  if (type === "connect" || type === "disconnect") {
    const pin = end => {
      const device = circuit.components.find(item => item.id === end?.comp);
      if (!device || !Number.isInteger(end.pin) || !blueprintOf(device.type).pins[end.pin]) throw invalid();
      return { comp: device.id, pin: end.pin };
    };
    const color = type === 'connect' ? normalizeWireColor(input.color) : undefined;
    return { type, a: pin(input.a), b: pin(input.b), ...(color ? { color } : {}) };
  }
  const device = circuit.components.find(item => item.id === id);
  if (!device) throw invalid();
  if (type === "move" && [x, y].every(value => Number.isFinite(value) && Math.abs(value) < 20000)) {
    return { type, id, x: Math.round(x), y: Math.round(y) };
  }
  if (type === "switch" && device.type === "Switch") return { type, id };
  if (type === "pulse" && device.type === "SinglePulse") return { type, id };
  if (type === "start" && device.type === "SequeTimer") return { type, id };
  throw invalid();
}

function labelPin(circuit, end) {
  const device = circuit.components.find(item => item.id === end.comp);
  const pin = blueprintOf(device.type).pins[end.pin].name || "信号";
  return `${device.label || device.id}.${pin}`;
}

function switchValue(result, id) {
  return result.pinValue(id, 0);
}

function measureAlu(run, next, edges) {
  const { result } = next;
  const dr1 = result.byteValue("DR1", "Q");
  const dr2 = result.byteValue("DR2", "Q");
  const m = switchValue(result, "SWM");
  const cn = switchValue(result, "SWC");
  const index = readBits(result, "SWS", 4);
  const f = dataByte(result);
  const loads = [...run.loads];
  for (const [register, value] of [["DR1", dr1], ["DR2", dr2]]) {
    if (isRise(edges, register) && value !== null) loads.push({ register, value, source: "数据开关经 74LS245" });
  }
  const readings = { ...run.readings };
  let subtraction = run.subtraction;
  if (dr1 === 0x65 && dr2 === 0xa7 && level(m) && level(cn) && index !== null && f !== null
    && switchValue(result, "SWSW") === 1 && switchValue(result, "SWALU") === 0) {
    const expected = ls181Pair({ a: dr1, b: dr2, m, index, carryIn: cn === 0 });
    const carryOut = switchValue(result, "LEDC") === 0;
    if (f === expected.f && (m === 1 || carryOut === expected.carryOut)) {
      if (m === 1 || cn === 1) readings[`${m}-${index}`] = { index, m, f, carryOut, code: index.toString(2).padStart(4, "0") };
      else if (index === 6) subtraction = f;
    }
  }
  let aluPracticeOutput = run.aluPracticeOutput;
  if (run.practiceStart && dr1 === 0x3f && dr2 === 0x13 && m === 0 && cn === 1 && index === 9 &&
      f === 0x52 && switchValue(result, "SWSW") === 1 && switchValue(result, "SWALU") === 0) {
    const practiceLoads = loads.slice(run.practiceStart.loads);
    if (practiceLoads.some(load => load.register === "DR1" && load.value === dr1) &&
        practiceLoads.some(load => load.register === "DR2" && load.value === dr2)) aluPracticeOutput = f;
  }
  return { ...next, loads, readings, subtraction, aluPracticeOutput };
}

function measureMemory(run, next, edges) {
  const { circuit, result } = next;
  const address = result.byteValue("AR", "Q");
  const p2 = run.addressPulses + Number(isRise(edges, "AR"));
  let writes = run.writes;
  let reads = run.reads;
  const lastRead = reads.at(-1);
  if (address !== null && ramCells(circuit) !== ramCells(run.circuit)) {
    writes = [...writes, { address, value: readCell(circuit, "RAM1", address), p2 }];
  }
  const value = dataByte(result);
  if (p2 > 0 && address !== null && value !== null && switchValue(result, "SWE") === 1 &&
      switchValue(result, "SWCE") === 0 && switchValue(result, "SWOE") === 0 && lastRead?.p2 !== p2) {
    reads = [...reads, { address, value, p2 }];
  }
  return { ...next, writes, reads, addressPulses: p2 };
}

const reg = (circuit, id) => circuit.components.find(item => item.id === id)?.state.q;
const ramCells = circuit => circuit.components.find(item => item.id === "RAM1")?.state.cells;
const readMicro = result => Object.fromEntries(MICRO_FIELDS.map(({ key }) => [key, switchValue(result, DATAPATH_CONTROL_SWITCHES[key])]));

function measureDatapath(run, next) {
  const { circuit } = next;
  const micro = readMicro(run.result);
  const bus = dataByte(run.result);
  const arBefore = reg(run.circuit, "AR");
  const ramWrite = ramCells(circuit) !== ramCells(run.circuit);
  const busFrom = micro.swBus === 0 ? "SW" : micro.aluBus === 0 ? "ALU" : micro.ce === 0 && micro.we === 0 ? "RAM6116" : "高阻";
  const cycle = {
    index: run.cycles.length + 1, word: encodeMicro(micro), micro, bus, busFrom,
    arBefore, arAfter: reg(circuit, "AR"),
    dr1Before: reg(run.circuit, "DR1"), dr1After: reg(circuit, "DR1"),
    dr2Before: reg(run.circuit, "DR2"), dr2After: reg(circuit, "DR2"),
    ramAddress: arBefore, ramBefore: readCell(run.circuit, "RAM1", arBefore),
    ramAfter: readCell(circuit, "RAM1", arBefore), ramWrite,
  };
  return { ...next, cycles: [...run.cycles, cycle] };
}

function measureCpu(run, next, edges) {
  if (!isRise(edges, "U_uAR") || switchValue(run.result, "SWMR") !== 1) return next;
  const address = run.result.byteValue("U_uAR", "Q", 4);
  const target = next.result.byteValue("U_uAR", "Q", 4);
  const word = readBits(run.result, "LED", 24);
  if (address === null || target === null || word === null) return next;
  const entry = { address, label: addressLabel(address), nextLabel: addressLabel(target), word, microOp: MICRO_OP_TEXT[address],
    opcode: readBits(run.result, "IR", 3) };
  return { ...next, trace: [...run.trace, entry] };
}

export function applyCourseCanvasAction(run, input) {
  if (run.actions.length >= CANVAS_ACTION_LIMIT) throw invalid();
  const action = normalizeAction(run.circuit, input, run.labId ?? null);
  const { type, id, a, b, x, y, color } = action;
  const before = run.circuit;
  let circuit = before;
  let result;
  let edges = [];
  let text;
  if (type === "reference") {
    const reference = createCourseCanvas(run.labId, { reference: true });
    return { ...reference, actions: [action], history: ["载入讲义参考接线，电源关闭。"] };
  }
  /**
   * 载入电路存档：保留学生自己的元件位置，换成存档里的接线与器件状态，电源一律回到关闭。
   * 存档带 actions 时一并恢复，报告与回放才能看到真实操作序列。
   */
  if (type === "import-circuit") {
    const positions = new Map(before.components.map(({ id: deviceId, x: px, y: py }) => [deviceId, { x: px, y: py }]));
    const imported = {
      ...action.circuit,
      powered: false,
      components: action.circuit.components.map(device => ({
        ...device,
        state: { ...device.state },
        ...positions.get(device.id),
      })),
    };
    const restored = deserializeCircuit(serializeCircuit(imported)) ?? imported;
    return {
      ...run,
      circuit: restored,
      result: simulate(restored),
      actions: [...run.actions, action],
      history: [`载入电路存档：${restored.components.length} 个器件、${restored.wires.length} 根导线。`, ...run.history].slice(0, 40),
      wiringSource: "manual",
    };
  }
  function resetWiring(history) {
    const reset = createCourseCanvas(run.labId);
    const positions = new Map(before.components.map(({ id, x, y }) => [id, { x, y }]));
    const circuit = { ...reset.circuit, components: reset.circuit.components.map(device => ({ ...device, ...positions.get(device.id) })) };
    return { ...reset, circuit, result: simulate(circuit), actions: [...run.actions, action], history: [history] };
  }
  if (type === "clear-wires") return resetWiring("清空导线，开始自行接线。");
  if (type === "start-memory-practice" || type === "start-independent-practice") {
    if ((type === "start-memory-practice" && run.labId !== "dsvlab-memory") || run.practiceStart || !courseCanvasProgress(run).passed) throw invalid();
    return { ...run, practiceStart: { loads: run.loads.length, cycles: run.cycles.length, trace: run.trace.length },
      memoryPracticeAfterP2: run.labId === "dsvlab-memory" ? run.addressPulses : null, actions: [...run.actions, action] };
  }
  if (type === "connect" || type === "disconnect") {
    const wire = before.wires.find(item => wireKey(item) === wireKey(action));
    circuit = type === "connect" ? addWire(before, a, b, color) : wire ? removeWire(before, wire.id) : before;
    if (type === "disconnect" && wire && run.wiringSource === "reference") {
      const prewired = new Set(createCourseCanvas(run.labId).circuit.wires.map(wireKey));
      if (circuit.wires.every(item => prewired.has(wireKey(item)))) {
        return resetWiring("已拆除示例接线，清除旧实测。自行接齐后重新实测。");
      }
    }
    text = `${type === "connect" ? "连接" : "断开"} ${labelPin(before, a)} ↔ ${labelPin(before, b)}`;
  } else if (type === "power") {
    circuit = { ...before, powered: !before.powered };
    text = circuit.powered ? "合上电源" : "断开电源";
  } else if (type === "move") {
    circuit = moveComponent(before, id, x, y);
    return { ...run, circuit, actions: [...run.actions, action] };
  } else if (type === 'wire-color') {
    return { ...run, circuit: setWireColor(before, id, color), actions: [...run.actions, action] };
  } else if (type === "switch") {
    circuit = toggleSwitch(before, id);
    const device = circuit.components.find(item => item.id === id);
    text = `${device.label || id} = ${device.state.on}`;
  } else if (type === "pulse") {
    const rise = clockStep(firePulse(before, id, true));
    ({ circuit, result } = clockStep(firePulse(rise.circuit, id, false)));
    edges = rise.edges;
    text = `${before.components.find(item => item.id === id).label}发出单脉冲`;
  } else {
    ({ circuit, result, edges } = runTimerCycle(before, id));
    text = "点击画布上的 Start，T1～T4 走一周期";
  }
  if (!result) ({ circuit, result } = clockStep(circuit));
  let next = { ...run, circuit, result, actions: [...run.actions, action], history: [...run.history, text] };
  const wiring = wiringOf(run.labId, circuit, result.netOf);
  if (!circuit.powered || !result.converged || result.conflicts.length || wiring.shorted || wiring.connected !== wiring.total) return next;
  if (run.labId === "dsvlab-alu") next = measureAlu(run, next, edges);
  if (run.labId === "dsvlab-memory") next = measureMemory(run, next, edges);
  if (type === "start" && run.labId === "dsvlab-datapath") next = measureDatapath(run, next);
  if (type === "start" && run.labId === "dsvlab-cpu") next = measureCpu(run, next, edges);
  return next;
}

export function replayCourseCanvas(labId, actions) {
  if (!courseLabOf(labId) || !Array.isArray(actions) || actions.length > CANVAS_ACTION_LIMIT) throw invalid();
  return actions.reduce(applyCourseCanvasAction, createCourseCanvas(labId));
}

// 每拍同时核对微命令、总线来源和锁存结果。相同的差值不能证明操作数正确。
const datapathChecks = [
  [DATAPATH_ANSWER_KEY.table42, [
    c => c.busFrom === "SW" && c.bus === 3 && c.dr1After === 3,
    c => c.busFrom === "SW" && c.bus === 2 && c.arAfter === 2 && c.dr1After === 3,
    c => c.busFrom === "RAM6116" && c.arBefore === 2 && c.bus === 8 && c.dr2After === 8 && c.dr1After === 3,
    c => c.busFrom === "ALU" && c.dr1Before === 3 && c.dr2Before === 8 && c.bus === 11 && c.dr1After === 11,
  ]],
  [DATAPATH_ANSWER_KEY.table43, [
    c => c.busFrom === "SW" && c.bus === 0x17 && c.dr1After === 0x17,
    c => c.busFrom === "SW" && c.bus === 8 && c.dr2After === 8 && c.dr1After === 0x17,
    c => c.busFrom === "SW" && c.bus === 0 && c.arAfter === 0 && c.dr1After === 0x17 && c.dr2After === 8,
    c => c.busFrom === "ALU" && c.dr1Before === 0x17 && c.dr2Before === 8 &&
      c.bus === 0x0f && c.ramWrite && c.ramAddress === 0 && c.ramAfter === 0x0f,
  ]],
].map(([rows, checks]) => rows.map(({ micro }, i) => ({ micro, check: checks[i] })));

function verifiedDatapathCycles(cycles) {
  return datapathChecks.map(table => {
    const matched = [];
    for (const cycle of cycles) {
      const index = table.findIndex(row => matchesDatapathControls(cycle.word, row.micro) && row.check(cycle));
      if (index < 0 || index > matched.length) continue;
      // 重做中间一拍时，更新这拍及其后续记录。完成后保留讲义结果，独立练习另计。
      matched.splice(index, matched.length - index, cycle.index);
      if (matched.length === table.length) break;
    }
    return matched;
  });
}

export function courseCanvasProgress(run) {
  const { labId, circuit, result } = run;
  const wiring = wiringOf(labId, circuit, result.netOf);
  const errors = [];
  const missing = wiring.total - wiring.connected;
  if (missing) errors.push(`参考电路还有 ${missing} 项引脚连通要求未达到。`);
  if (wiring.shorted || result.conflicts.length) errors.push("有不应连通的信号或总线争用，请检查导线。");
  if (!circuit.powered) errors.push("请合上实验电源。");
  let done, total;
  if (labId === "dsvlab-alu") {
    done = Object.keys(run.readings).length + Number(run.subtraction === 0xbe);
    total = 33;
  } else if (labId === "dsvlab-memory") {
    done = targets.filter(([address, value]) => {
      const write = run.writes.findLast(entry => entry.address === address);
      return write?.value === value && readCell(circuit, "RAM1", address) === value &&
        run.reads.some(read => read.address === address && read.value === value && read.p2 > write.p2);
    }).length;
    total = targets.length;
  } else if (labId === "dsvlab-datapath") {
    const tables = verifiedDatapathCycles(run.cycles);
    done = tables.filter(indices => indices.length === 4).length;
    if (tables[1].length === 4 && readCell(circuit, "RAM1", 0) !== 0x0f) {
      done--;
      errors.push("00H 单元已被改写，请重新执行表 4-3。");
    }
    if (run.cycles.length) tables.forEach((indices, i) => {
      if (indices.length < 4) errors.push(`表 4-${i + 2} 待核对第 ${indices.length + 1} 拍的开关、操作数和接收器件。`);
    });
    total = 2;
  } else {
    const cpu = cpuLabProgress({ trace: run.trace, wired: [] });
    done = Number(cpu.inLoop) + Object.values(cpu.branches).filter(Boolean).length;
    if (done < 4 && run.trace.length) {
      const pending = Object.entries({ 取指: cpu.inLoop, ...cpu.branches }).filter(([, ok]) => !ok);
      errors.push(`待验证：${pending.map(([name]) => name).join("、")}。每个分支走回 02 即可。`);
    }
    total = 4;
  }
  if (done !== total) errors.push(`本实验有效实测 ${done}/${total}，按讲义在画布元件上完成剩余步骤。`);
  return { ...wiring, done, totalMeasurements: total, errors, passed: errors.length === 0 };
}

export function courseCanvasMeasurements(run) {
  const { circuit, result } = run;
  const pins = circuit.wires.map(wire => ({
    from: labelPin(circuit, wire.a), to: labelPin(circuit, wire.b), level: result.pinValue(wire.a.comp, wire.a.pin),
  }));
  const ram = Object.fromEntries([...(ramCells(circuit) ?? [])].map((value, address) => [address, value]).filter(([, value]) => value));
  return {
    actualWires: pins, dr1: result.byteValue("DR1", "Q"), dr2: result.byteValue("DR2", "Q"),
    ar: result.byteValue("AR", "Q"), uaddr: result.byteValue("U_uAR", "Q", 4),
    readings: run.readings, loads: run.loads, subtraction: run.subtraction, writes: run.writes, reads: run.reads, ram,
    cycles: run.cycles, datapathTables: run.labId === "dsvlab-datapath" ? verifiedDatapathCycles(run.cycles) : undefined, trace: run.trace,
    readback: { dr1: run.readings["0-0"]?.f === 0x65, dr2: run.readings["1-10"]?.f === 0xa7 },
  };
}

export function canvasBusText(run) {
  const word = dataByte(run.result);
  return word === null ? "高阻或冲突" : `${hex8(word)}H`;
}

// 教程只观察当前信号。写入、重新选址及读出证据仍由 measureMemory 采集。
export function memoryGuideObservation(run, progress, stage) {
  const { circuit, result } = run;
  const wait = message => ({ ready: false, observed: false, message });
  if (progress.shorted || progress.connected !== progress.total) return wait("先按接线向导检查线路。");
  if (!circuit.powered) return wait("合上总电源后再观察。");
  if (!result.converged || result.conflicts.length) return wait("信号冲突或不稳定。先将 CE 拨回 1，再检查总线来源。");
  const address = result.byteValue("AR", "Q");
  const bus = dataByte(result);
  if (stage === "read" && address !== 1 && run.reads.some(read => read.address === 1 && read.value === 0x11)) return null;
  const cell = readCell(circuit, "RAM1", 1);
  const switchesDriving = switchValue(result, "SWE") === 0 && switchValue(result, "DIR") === 1;
  const selected = switchValue(result, "SWCE") === 0;
  if (address !== 1 || !run.addressPulses) return wait("先用 P2 锁存 01H，观察 AR 和地址灯 A0。");
  if (stage === "write") {
    const state = `AR 01H · 总线 ${bus === null ? "高阻" : hex8(bus) + "H"} · 01H 单元 ${hex8(cell)}H。`;
    const last = run.writes.findLast(write => write.address === 1);
    if (last?.value === 0x11 && cell === 0x11) return wait(state + " 已记录 P1 写入。关掉开关输出后，再看单元的内容。");
    return wait(state + " 对比点 P1 前后，哪个数发生了变化？");
  }
  if (stage === "address") {
    if (selected || !switchesDriving || ![1, 0x11].includes(bus)) {
      return wait("保持 CE=1、SW-BUS=0，让开关把 01H 送到总线。");
    }
    return { pulse: run.addressPulses, ready: bus === 1, observed: bus === 0x11, message: `总线 ${hex8(bus)}H · AR 01H。` };
  }
  const write = run.writes.findLast(entry => entry.address === 1);
  if (!write || write.value !== 0x11 || run.addressPulses <= write.p2) return wait("写好 01H 单元后，再用 P2 选一次 01H。");
  if (switchValue(result, "SWE") !== 1 || !selected || switchValue(result, "SWOE") !== 0 || bus !== cell) {
    return wait("先释放开关侧总线，再让 6116 读出 01H 单元。");
  }
  const sw0 = switchValue(result, "SWD0");
  return { pulse: run.addressPulses, ready: sw0 === 1, observed: sw0 === 0, message: `SW0=${sw0} · D0=${result.pinValue("LED0", 0)} · 总线 ${hex8(bus)}H。` };
}
