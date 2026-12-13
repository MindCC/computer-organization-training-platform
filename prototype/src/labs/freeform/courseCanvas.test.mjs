import assert from "node:assert/strict";
import test from "node:test";
import { ls181Pair } from "../chips.js";
import { blueprintOf, clockStep, firePulse, updateComponentState } from "./engine.js";
import { courseCanvasPreset, DATAPATH_CONTROL_SWITCHES, PRESET_LAB_IDS, presetFor } from "./presets.js";
import { DATAPATH_ANSWER_KEY } from "../datapathLab.js";
import { applyCourseCanvasAction, courseCanvasMeasurements, courseCanvasProgress, createCourseCanvas, replayCourseCanvas, importCourseWiring } from "./courseCanvas.js";
import { memoryLane, memoryRoute, memorySignal } from "./memoryWiring.js";
import { COURSE_CANVAS_GUIDES, datapathGuideTables } from "./courseCanvasGuide.js";

test("跨机导入四份接线只恢复布局，重新实测后才可提交", () => {
  for (const id of PRESET_LAB_IDS) {
    const layout = courseCanvasPreset(id);
    layout.powered = true;
    layout.components[0].x += 12;
    const run = importCourseWiring(id, layout);
    assert.equal(run.circuit.powered, false);
    assert.equal(run.circuit.components[0].x, layout.components[0].x);
    const progress = courseCanvasProgress(run);
    assert.equal(progress.connected, progress.total);
    assert.equal(progress.done, 0);
    assert.equal(progress.passed, false);
    assert.deepEqual(courseCanvasProgress(replayCourseCanvas(id, run.actions)), progress);
    assert.throws(() => importCourseWiring(id, { ...layout, components: [] }));
  }
});

test("教程定位的元件实际存在，数据通路的接线表与逐拍表覆盖讲义步骤", () => {
  for (const id of PRESET_LAB_IDS) {
    const devices = new Set(courseCanvasPreset(id).components.map(device => device.id));
    for (const step of COURSE_CANVAS_GUIDES[id]) {
      assert.ok(step.do && step.check);
      for (const target of step.targets ?? []) assert.ok(devices.has(target), `${id} 的 ${step.title} 定位了不存在的 ${target}`);
    }
  }
  const { connections, cycles } = datapathGuideTables();
  assert.equal(connections.length, 13);
  assert.ok(connections.every(row => row.targets));
  assert.equal(cycles.length, 8);
  assert.ok(cycles.every(row => /^[01]{13}$/.test(row.switches)));
  assert.deepEqual(cycles.map(row => row.bus), ["03H", "02H", "08H", "0BH", "17H", "08H", "00H", "0FH"]);
});

test("正式参考电路的器件外框不会盖住彼此的引脚和操作按钮", () => {
  for (const id of PRESET_LAB_IDS) {
    const devices = courseCanvasPreset(id).components.map(device => ({ ...device, ...blueprintOf(device.type) }));
    for (const [index, a] of devices.entries()) {
      for (const b of devices.slice(index + 1)) {
        const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
        assert.equal(overlap, false, `${id} 里的 ${a.id} 与 ${b.id} 重叠`);
      }
    }
  }
});

test("运算器正式画布按讲义图分层，芯片位序与接线保持一致", () => {
  const reference = courseCanvasPreset("dsvlab-alu");
  const devices = new Map(reference.components.map(device => [device.id, device]));
  const leftOf = (left, right) => assert.ok(devices.get(left).x < devices.get(right).x, `${left} 应在 ${right} 左边`);
  const above = (top, bottom) => assert.ok(devices.get(top).y < devices.get(bottom).y, `${top} 应在 ${bottom} 上方`);
  for (const alu of ["ALU1", "ALU2"]) {
    above("U245A", alu);
    for (const register of ["DR1", "DR2"]) above(alu, register);
    leftOf(alu, "SWS3");
  }
  above("LED7", "U245A");
  above("DR1", "U245S");
  above("DR2", "U245S");
  above("U245S", "SWD7");
  leftOf("ALU2", "ALU1");
  leftOf("DR1", "DR2");
  leftOf("DR1", "P1");
  leftOf("DR2", "P2");
  for (let bit = 7; bit > 0; bit--) {
    leftOf(`LED${bit}`, `LED${bit - 1}`);
    leftOf(`SWD${bit}`, `SWD${bit - 1}`);
  }
  assert.deepEqual(reference.wires, presetFor("dsvlab-alu").wires);
});

test("6116 参考走线按位使用不同通道，移动器件后切换至普通走线", () => {
  const circuit = courseCanvasPreset("dsvlab-memory");
  const devices = new Map(circuit.components.map(device => [device.id, device]));
  const endpoint = pin => {
    const device = devices.get(pin.comp);
    return { device, name: blueprintOf(device.type).pins[pin.pin].name };
  };
  const point = ({ device, name }) => {
    const spec = blueprintOf(device.type);
    const pin = spec.pins.find(pin => pin.name === name);
    return [device.x + spec.pad + (spec.w - spec.pad * 2) * pin.at, device.y + (pin.side === "bottom" ? spec.h : 0)];
  };
  const channels = new Map();
  for (const { a, b } of circuit.wires) {
    const from = endpoint(a), to = endpoint(b);
    const lane = memoryLane(from, to);
    if (!lane) continue;
    const ends = [point(from), point(to)];
    const { points, junction } = memoryRoute(lane, ...ends);
    assert.deepEqual([points[0], points.at(-1)], ends);
    assert.ok(points.every(([x, y], index) => !index || x === points[index - 1][0] || y === points[index - 1][1]));
    const used = channels.get(lane.channel) ?? new Set();
    used.add(junction?.[1] ?? points[1][1]);
    channels.set(lane.channel, used);
    assert.equal(memoryLane({ ...from, device: { ...from.device, y: from.device.y + 10 } }, to), null);
    assert.equal(memorySignal(from.device.id, from.name).bit, lane.bit);
  }
  assert.equal(channels.size, 6);
  assert.ok([...channels.values()].every(lanes => lanes.size === 8));
});

test("画布上 P1、P2 打入 65H、A7H 后，实际的两片 181 级联读数符合功能表", () => {
  let run = clockStep(presetFor("dsvlab-alu"));
  const toggle = (id, on) => { run = clockStep(updateComponentState(run.circuit, id, { on })); };
  const data = (prefix, value, count) => {
    for (let bit = 0; bit < count; bit += 1) toggle(prefix + bit, (value >> bit) & 1);
  };
  const pulse = id => {
    run = clockStep(firePulse(run.circuit, id, true));
    run = clockStep(firePulse(run.circuit, id, false));
  };
  toggle("SWSW", 0);
  data("SWD", 0x65, 8);
  pulse("P1");
  data("SWD", 0xa7, 8);
  pulse("P2");
  toggle("SWSW", 1);
  toggle("SWALU", 0);
  for (const m of [0, 1]) {
    toggle("SWM", m);
    for (let select = 0; select < 16; select += 1) {
      data("SWS", select, 4);
      const value = Array.from({ length: 8 }, (_, bit) => run.result.pinValue(`LED${bit}`, 0))
        .reduce((byte, level, bit) => byte | (level << bit), 0);
      assert.equal(value, ls181Pair({ a: 0x65, b: 0xa7, index: select, m }).f, `M=${m} S=${select}`);
    }
  }
});

function board(labId) {
  let run = createCourseCanvas(labId);
  const act = step => { run = applyCourseCanvasAction(run, step); };
  const set = (id, on) => { if (run.circuit.components.find(device => device.id === id).state.on !== on) act({ type: "switch", id }); };
  const bits = (prefix, value, count = 8) => {
    for (let index = 0; index < count; index++) set(prefix + index, (value >> index) & 1);
  };
  act({ type: "reference" });
  act({ type: "power" });
  return { act, set, bits, current: () => run };
}

test("断开画布上的 P1→DR1 后脉冲无效，重新接引脚后锁存恢复", () => {
  const { act, set, bits, current } = board("dsvlab-alu");
  const wire = current().circuit.wires.find(({ a, b }) => a.comp === "P1" && b.comp === "DR1");
  act({ ...wire, type: "disconnect" });
  set("SWSW", 0);
  bits("SWD", 0x65);
  act({ type: "pulse", id: "P1" });
  assert.equal(courseCanvasMeasurements(current()).dr1, 0);
  act({ ...wire, type: "connect" });
  act({ type: "pulse", id: "P1" });
  assert.equal(courseCanvasMeasurements(current()).dr1, 0x65);
});

test("6116 正式实验从 P2 选址与 P1 边沿取证，提交必须含独立读回", () => {
  const { act, set, bits, current } = board("dsvlab-memory");
  const address = value => {
    set("SWCE", 1);
    set("SWE", 0);
    bits("SWD", value);
    act({ type: "pulse", id: "P2" });
    set("SWE", 1);
  };
  for (let index = 1; index <= 3; index++) {
    address(index);
    set("SWOE", 1);
    set("SWCE", 0);
    bits("SWD", 0x10 + index);
    set("SWE", 0);
    act({ type: "pulse", id: "P1" });
    set("SWCE", 1);
    set("SWE", 1);
  }
  assert.equal(courseCanvasProgress(current()).passed, false);
  for (let index = 1; index <= 3; index++) {
    address(index);
    set("SWOE", 0);
    set("SWCE", 0);
  }
  const replayed = replayCourseCanvas("dsvlab-memory", current().actions);
  assert.deepEqual(courseCanvasMeasurements(replayed).reads.map(row => row.value), [17, 18, 19]);
  assert.equal(courseCanvasProgress(replayed).passed, true);
});

test("数据通路在节拍器的 Start 上执行八个真实周期，最后写 00H", () => {
  const { act, set, bits, current } = board("dsvlab-datapath");
  const { table42, table43 } = DATAPATH_ANSWER_KEY;
  for (const [index, row] of [...table42, ...table43].entries()) {
    const value = [3, 2, null, null, 0x17, 8, 0, null][index];
    if (value !== null) bits("SWD", value);
    for (const [key, value] of Object.entries(row.micro)) set(DATAPATH_CONTROL_SWITCHES[key], value);
    act({ type: "start", id: "T1" });
  }
  const record = courseCanvasMeasurements(current());
  assert.deepEqual(record.cycles.map(cycle => cycle.bus), [3, 2, 8, 11, 0x17, 8, 0, 0x0f]);
  assert.equal(record.cycles[3].dr1After, 0x0b);
  assert.deepEqual(record.datapathTables, [[1, 2, 3, 4], [5, 6, 7, 8]]);
  assert.equal(record.ram[0], 0x0f);
  assert.equal(courseCanvasProgress(current()).passed, true);
});

test("CPU 的 74LS175 和 2716 真实电平决定微地址及 24 位控制字", () => {
  const { act, set, bits, current } = board("dsvlab-cpu");
  act({ type: "start", id: "T1" });
  assert.equal(current().trace.length, 0, "CLR 未解除，不应计入时序");
  set("SWMR", 1);
  for (const [opcode, count] of [[0, 6], [1, 7], [2, 5], [3, 4]]) {
    bits("IR", opcode, 3);
    for (let index = 0; index < count; index++) act({ type: "start", id: "T1" });
  }
  const progress = courseCanvasProgress(current());
  assert.deepEqual(progress.errors, []);
  assert.equal(current().trace.length, 22);
});
