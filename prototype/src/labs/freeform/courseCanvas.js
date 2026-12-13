import { hex8, ls181Pair } from "../chips.js";
import { courseLabOf } from "../labCatalog.js";
import { addressLabel, cpuLabProgress, MICRO_OP_TEXT } from "../cpuLab.js";
import { DATAPATH_ANSWER_KEY, MICRO_FIELDS } from "../datapathLab.js";
import {
  addWire, blueprintOf, buildNets, clockStep, firePulse, moveComponent, readCell, removeWire,
  runTimerCycle, simulate, toggleSwitch,
} from "./engine.js";
import { courseCanvasPreset, DATAPATH_CONTROL_SWITCHES } from "./presets.js";

export const CANVAS_ACTION_LIMIT = 900;
const references = new Map();
const endpointKey = endpoint => `${endpoint.comp}#${endpoint.pin}`;
const wireKey = wire => [endpointKey(wire.a), endpointKey(wire.b)].sort().join(":");
const level = value => value === 0 || value === 1;
const isRise = (edges, id) => edges.some(edge => edge.id === id && edge.edge === "rise");
const targets = [[1, 0x11], [2, 0x12], [3, 0x13]];
const dataByte = result => readBits(result, "LED", 8);

function readBits(result, prefix, count) {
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
    readings: {}, loads: [], writes: [], reads: [], addressPulses: 0, cycles: [], trace: [],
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

const invalid = () => Object.assign(new Error("元件操作记录无效。"), { status: 400 });

function normalizeAction(circuit, input) {
  const { type, id, x, y } = input ?? {};
  if (type === "reference" || type === "power") return { type };
  if (type === "connect" || type === "disconnect") {
    const pin = end => {
      const device = circuit.components.find(item => item.id === end?.comp);
      if (!device || !Number.isInteger(end.pin) || !blueprintOf(device.type).pins[end.pin]) throw invalid();
      return { comp: device.id, pin: end.pin };
    };
    return { type, a: pin(input.a), b: pin(input.b) };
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
  return { ...next, loads, readings, subtraction };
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
const microWord = micro => MICRO_FIELDS.reduce((word, field) => word | (micro[field.key] << field.bit), 0);
const readMicro = result => Object.fromEntries(MICRO_FIELDS.map(({ key }) => [key, switchValue(result, DATAPATH_CONTROL_SWITCHES[key])]));

function measureDatapath(run, next) {
  const { circuit } = next;
  const micro = readMicro(run.result);
  const bus = dataByte(run.result);
  const arBefore = reg(run.circuit, "AR");
  const ramWrite = ramCells(circuit) !== ramCells(run.circuit);
  const busFrom = micro.swBus === 0 ? "SW" : micro.aluBus === 0 ? "ALU" : micro.ce === 0 && micro.we === 0 ? "RAM6116" : "高阻";
  const cycle = {
    index: run.cycles.length + 1, word: microWord(micro), micro, bus, busFrom,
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
  const entry = { address, label: addressLabel(address), nextLabel: addressLabel(target), word, microOp: MICRO_OP_TEXT[address] };
  return { ...next, trace: [...run.trace, entry] };
}

export function applyCourseCanvasAction(run, input) {
  if (run.actions.length >= CANVAS_ACTION_LIMIT && input?.type !== "reference") throw invalid();
  const action = normalizeAction(run.circuit, input);
  const { type, id, a, b, x, y } = action;
  const before = run.circuit;
  let circuit = before;
  let result;
  let edges = [];
  let text;
  if (type === "reference") {
    const reference = createCourseCanvas(run.labId, { reference: true });
    return { ...reference, actions: [action], history: ["载入讲义参考接线，电源关闭。"] };
  }
  if (type === "connect" || type === "disconnect") {
    const wire = before.wires.find(item => wireKey(item) === wireKey(action));
    circuit = type === "connect" ? addWire(before, a, b) : wire ? removeWire(before, wire.id) : before;
    text = `${type === "connect" ? "连接" : "断开"} ${labelPin(before, a)} ↔ ${labelPin(before, b)}`;
  } else if (type === "power") {
    circuit = { ...before, powered: !before.powered };
    text = circuit.powered ? "合上电源" : "断开电源";
  } else if (type === "move") {
    circuit = moveComponent(before, id, x, y);
    return { ...run, circuit, actions: [...run.actions, action] };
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
  if (type === "start") next.lastEdges = edges;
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

// 课堂可以共用接线布局，寄存器、存储器和实测成绩只能由本人的操作产生。
export function importCourseWiring(labId, layout) {
  const base = createCourseCanvas(labId);
  const devices = new Map(layout.components.map(device => [device.id, device]));
  if (devices.size !== base.circuit.components.length || devices.size !== layout.components.length) throw invalid();
  const actions = [];
  for (const { id, type, x, y } of base.circuit.components) {
    const device = devices.get(id);
    if (device?.type !== type) throw invalid();
    if (x !== device.x || y !== device.y) actions.push({ type: "move", id, x: device.x, y: device.y });
  }
  const current = new Set(base.circuit.wires.map(wireKey));
  const wanted = new Set(layout.wires.map(wireKey));
  if (wanted.size !== layout.wires.length) throw invalid();
  for (const wire of base.circuit.wires) {
    if (!wanted.has(wireKey(wire))) actions.push({ type: "disconnect", a: wire.a, b: wire.b });
  }
  for (const wire of layout.wires) {
    if (!current.has(wireKey(wire))) actions.push({ type: "connect", a: wire.a, b: wire.b });
  }
  if (actions.length > CANVAS_ACTION_LIMIT) throw invalid();
  const restored = actions.reduce(applyCourseCanvasAction, base);
  if (restored.circuit.wires.length !== wanted.size) throw invalid();
  return restored;
}

function verifiedDatapathCycles(cycles) {
  const specifications = [
    [DATAPATH_ANSWER_KEY.table42, [3, 2, 8, 11]],
    [DATAPATH_ANSWER_KEY.table43, [0x17, 8, 0, 0x0f]],
  ];
  return specifications.map(([table, buses], section) => {
    let cursor = 0;
    const matched = [];
    for (const [index, row] of table.entries()) {
      const word = microWord(row.micro);
      const found = cycles.findIndex((cycle, candidate) => candidate >= cursor && cycle.word === word && cycle.bus === buses[index]
        && (index !== 3 || (section ? cycle.ramWrite && cycle.ramAddress === 0 && cycle.ramAfter === 0x0f :
          cycle.dr1Before === 3 && cycle.dr2Before === 8 && cycle.dr1After === 0x0b)));
      if (found < 0) return matched;
      matched.push(cycles[found].index);
      cursor = found + 1;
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
    done = verifiedDatapathCycles(run.cycles).filter(indices => indices.length === 4).length;
    if (done === 2 && readCell(circuit, "RAM1", 0) !== 0x0f) done--;
    total = 2;
  } else {
    const cpu = cpuLabProgress({ trace: run.trace, wired: [] });
    done = Number(cpu.inLoop) + Object.values(cpu.branches).filter(Boolean).length;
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
