import assert from "node:assert/strict";
import test from "node:test";
import { ls181Pair } from "../chips.js";
import { blueprintOf, clockStep, firePulse, updateComponentState } from "./engine.js";
import { courseCanvasPreset, DATAPATH_CONTROL_SWITCHES, PRESET_LAB_IDS, presetFor } from "./presets.js";
import { DATAPATH_ANSWER_KEY } from "../datapathLab.js";
import { applyCourseCanvasAction, courseCanvasMeasurements, courseCanvasProgress, courseCanvasWiringGuide, createCourseCanvas, memoryGuideObservation, replayCourseCanvas } from "./courseCanvas.js";
import { memoryLane, memoryRoute, memorySignal } from "./memoryWiring.js";
import { COURSE_CANVAS_GUIDES, datapathGuideTables, guideDeviceMentions } from "./courseCanvasGuide.js";
import { gradeMemoryCanvas, memoryPracticeError, MEMORY_PRACTICE_TARGET } from "./memoryPractice.js";
import { courseWiringPoints, gradeCourseCanvas } from "./courseCanvasPractice.js";
import { COURSE_LABS } from "../labCatalog.js";
import { LESSONS, observePrediction } from "./coursePredictions.js";

test("每课安排 90 分钟，预测随操作出现，参考答案只在验证后解释", () => {
  for (const { id, estimatedMinutes } of COURSE_LABS) {
    assert.equal(estimatedMinutes, 90);
    assert.equal(LESSONS[id].plan.reduce((sum, [minutes]) => sum + minutes, 0), 90);
    if (id === "dsvlab-memory") continue;
    const probes = COURSE_CANVAS_GUIDES[id].filter(step => step.probe).map(step => step.probe);
    assert.equal(new Set(probes).size, 4);
  }
});

test("教程定位的元件实际存在，数据通路的接线表与逐拍表覆盖讲义步骤", () => {
  for (const id of PRESET_LAB_IDS) {
    const devices = new Set(courseCanvasPreset(id).components.map(device => device.id));
    for (const step of COURSE_CANVAS_GUIDES[id]) {
      assert.ok(step.actions.length && step.check);
      for (const target of step.targets ?? []) assert.ok(devices.has(target), `${id} 的 ${step.title} 定位了不存在的 ${target}`);
      for (const text of [...step.actions, step.check, ...(step.example ? [step.example] : [])]) {
        const parts = guideDeviceMentions(id, text);
        assert.equal(parts.map(part => typeof part === "string" ? part : part.text).join(""), text);
        for (const part of parts) {
          if (typeof part === "string") continue;
          assert.ok(part.ids.every(target => devices.has(target)), `${id} 的 ${part.text}`);
        }
      }
    }
  }
  const { connections, cycles } = datapathGuideTables();
  assert.equal(connections.length, 13);
  assert.ok(connections.every(row => row.targets.length > 0));
  assert.deepEqual(guideDeviceMentions("dsvlab-alu", "点击 DR2 旁的 P2。"), [
    "点击 ", { text: "DR2", ids: ["DR2"] }, " 旁的 ", { text: "P2", ids: ["P2"] }, "。",
  ]);
  assert.equal(cycles.length, 8);
  assert.ok(cycles.every(row => /^[01]{13}$/.test(row.switches)));
  assert.deepEqual(cycles.map(row => row.bus), ["03H", "02H", "08H", "0BH", "17H", "08H", "00H", "0FH"]);
});

test("总电源只改变供电，导线颜色从接线到重放都不改变电路结果", () => {
  for (const labId of PRESET_LAB_IDS) {
    const initial = createCourseCanvas(labId, { reference: true });
    const switches = run => run.circuit.components.filter(device => device.type === 'Switch').map(device => device.state.on);
    const powered = applyCourseCanvasAction(initial, { type: 'power' });
    assert.equal(powered.circuit.powered, true);
    assert.deepEqual(switches(powered), switches(initial));
    assert.deepEqual(switches(applyCourseCanvasAction(powered, { type: 'power' })), switches(initial));
  }

  const labId = 'dsvlab-alu';
  const [wire] = courseCanvasPreset(labId).wires;
  const connect = { type: 'connect', a: wire.a, b: wire.b, color: '蓝色' };
  const initial = applyCourseCanvasAction(createCourseCanvas(labId), connect);
  const [added] = initial.circuit.wires;
  assert.equal(added.color, '蓝色');
  const action = { type: 'wire-color', id: added.id, color: '紫色' };
  const recolored = applyCourseCanvasAction(initial, action);
  assert.equal(replayCourseCanvas(labId, recolored.actions).circuit.wires[0].color, '紫色');
  assert.equal(recolored.result, initial.result);
  assert.deepEqual(courseCanvasProgress(recolored), courseCanvasProgress(initial));
  assert.equal(applyCourseCanvasAction(recolored, { ...action, color: '' }).circuit.wires[0].color, undefined);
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

test("运算预测只认新的有效脉冲和指定的单变量变化", () => {
  const { act, set, bits, current } = board("dsvlab-alu");
  const observe = (id, action) => {
    const before = current();
    act(action);
    return observePrediction(id, before, current(), action, 0);
  };
  set("SWSW", 0);
  bits("SWD", 0x65);
  assert.ok(!observe("latch", { type: "pulse", id: "P1" }));
  bits("SWD", 0xa7);
  assert.match(observe("latch", { type: "pulse", id: "P2" }), /DR1 65H.*DR2 A7H/);
  set("SWSW", 1);
  set("SWALU", 0);
  assert.match(observe("carry", { type: "switch", id: "SWC" }), /01100101.*01100110/);
  assert.ok(!observe("carry", { type: "switch", id: "SWC" }));
  bits("SWS", 9, 4);
  assert.match(observe("mode", { type: "switch", id: "SWM" }), /00001100.*00111101/);
  set("SWM", 0);
  bits("SWS", 6, 4);
  assert.match(observe("subtract", { type: "switch", id: "SWC" }), /10111101.*10111110/);
  act({ type: "power" });
  assert.ok(!observe("subtract", { type: "switch", id: "SWC" }));
});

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

test("6116 对照实验必须实测总线、锁存地址和读出来源，断电、断线和争用不能算完成", () => {
  const { act, set, bits, current } = board("dsvlab-memory");
  const observe = stage => memoryGuideObservation(current(), courseCanvasProgress(current()), stage);
  bits("SWD", 1);
  set("SWE", 0);
  act({ type: "pulse", id: "P2" });
  assert.equal(observe("address").ready, true);
  set("SWE", 1);
  set("SWD4", 1);
  assert.equal(observe("address").observed, false);
  set("SWE", 0);
  assert.equal(observe("address").observed, true);
  set("SWOE", 1);
  set("SWCE", 0);
  assert.match(observe("write").message, /总线 11H.*01H 单元 20H/);
  act({ type: "pulse", id: "P1" });
  assert.match(observe("write").message, /01H 单元 11H/);
  set("SWCE", 1);
  bits("SWD", 1);
  act({ type: "pulse", id: "P2" });
  set("SWE", 1);
  set("SWOE", 0);
  set("SWCE", 0);
  assert.equal(observe("read").ready, true);
  set("SWD0", 0);
  assert.equal(observe("read").observed, true);
  set("SWE", 0);
  assert.equal(observe("read").observed, false);
  assert.match(observe("read").message, /冲突/);
  set("SWE", 1);
  act({ type: "power" });
  assert.equal(observe("read").observed, false);
  act({ type: "power" });
  act({ type: "disconnect", ...current().circuit.wires[0] });
  assert.equal(observe("read").observed, false);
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
  const write = value => {
    set("SWOE", 1);
    set("SWCE", 0);
    bits("SWD", value);
    set("SWE", 0);
    act({ type: "pulse", id: "P1" });
    set("SWCE", 1);
    set("SWE", 1);
  };
  const read = () => {
    set("SWOE", 0);
    set("SWCE", 0);
  };
  const examples = () => {
    for (const [addressValue, value] of [[1, 0x11], [2, 0x12], [3, 0x13]]) {
      address(addressValue);
      write(value);
      address(addressValue);
      read();
    }
  };
  const start = { type: "start-memory-practice" };
  assert.throws(() => act(start), { status: 400 });
  for (let index = 1; index <= 3; index++) {
    address(index);
    write(0x10 + index);
  }
  assert.equal(courseCanvasProgress(current()).passed, false);
  for (let index = 1; index <= 3; index++) {
    address(index);
    read();
  }
  const replayed = replayCourseCanvas("dsvlab-memory", current().actions);
  assert.deepEqual(courseCanvasMeasurements(replayed).reads.map(row => row.value), [17, 18, 19]);
  assert.equal(courseCanvasProgress(replayed).passed, true);
  assert.equal(gradeMemoryCanvas(replayed, courseCanvasProgress(replayed)).total, 60);

  act(start);
  assert.throws(() => act(start), { status: 400 });
  const answers = { bits: "00101101", explanation: "避免开关与 RAM 同时驱动总线", hintLevel: 0 };
  assert.match(memoryPracticeError(current(), answers), /未|还没/);
  address(MEMORY_PRACTICE_TARGET.address);
  write(MEMORY_PRACTICE_TARGET.value);
  read();
  assert.match(memoryPracticeError(current(), answers), /重新选址/);
  address(MEMORY_PRACTICE_TARGET.address);
  read();
  assert.match(memoryPracticeError(current(), { ...answers, bits: "10101101" }), /灯态和实测不同/);
  assert.equal(memoryPracticeError(replayCourseCanvas("dsvlab-memory", current().actions), answers), "");
  assert.equal(courseCanvasProgress(current()).done, 3);
  const grade = input => gradeMemoryCanvas(current(), courseCanvasProgress(current()), input);
  assert.equal(grade({ ...answers, diagnosis: "contention" }).total, 90);
  assert.equal(grade({ ...answers, bits: "10101101", diagnosis: "contention" }).total, 80);
  assert.equal(grade({ ...answers, diagnosis: "address" }).total, 85);

  act({ type: "move", id: "AR", x: 310, y: 221 });
  act({ type: "clear-wires" });
  assert.equal(current().circuit.powered, false);
  assert.equal(current().circuit.wires.length, 0);
  assert.equal(current().memoryPracticeAfterP2, null);
  for (const wire of courseCanvasPreset("dsvlab-memory").wires) act({ type: "connect", a: wire.a, b: wire.b });
  const rebuilt = replayCourseCanvas("dsvlab-memory", current().actions);
  assert.equal(courseCanvasProgress(rebuilt).done, 0);
  assert.equal(gradeMemoryCanvas(rebuilt, courseCanvasProgress(rebuilt)).wiring, 10);
  assert.equal(rebuilt.circuit.components.find(device => device.id === "AR").x, 310);
  act({ type: "power" });
  examples();
  act(start);
  assert.equal(grade({ ...answers, diagnosis: "contention" }).readout, 0);
  address(MEMORY_PRACTICE_TARGET.address);
  write(MEMORY_PRACTICE_TARGET.value);
  address(MEMORY_PRACTICE_TARGET.address);
  read();
  assert.equal(grade({ ...answers, diagnosis: "contention" }).total, 100);
});

test("数据通路在节拍器的 Start 上执行八个真实周期，最后写 00H", () => {
  const { act, set, bits, current } = board("dsvlab-datapath");
  const { table42, table43 } = DATAPATH_ANSWER_KEY;
  for (const [index, row] of [...table42, ...table43].entries()) {
    const value = [3, 2, null, null, 0x17, 8, 0, null][index];
    if (value !== null) bits("SWD", value);
    for (const [key, value] of Object.entries(row.micro)) set(DATAPATH_CONTROL_SWITCHES[key], value);
    const before = current();
    act({ type: "start", id: "T1" });
    const probe = { 1: "address", 2: "operand", 3: "sum", 7: "writeback" }[index];
    if (probe) {
      assert.ok(observePrediction(probe, before, current(), { type: "start" }, 0));
      assert.ok(!observePrediction(probe, current(), current(), { type: "start" }, 0));
      assert.ok(!observePrediction(index === 7 ? "address" : "writeback", before, current(), { type: "start" }, 0));
    }
  }
  const record = courseCanvasMeasurements(current());
  assert.deepEqual(record.cycles.map(cycle => cycle.bus), [3, 2, 8, 11, 0x17, 8, 0, 0x0f]);
  assert.equal(record.cycles[3].dr1After, 0x0b);
  assert.deepEqual(record.datapathTables, [[1, 2, 3, 4], [5, 6, 7, 8]]);
  assert.equal(record.ram[0], 0x0f);
  assert.equal(courseCanvasProgress(current()).passed, true);
  const independentPractice = { bits: "00101010", diagnosis: "lddr2" };
  act({ type: "start-independent-practice" });
  const grade = () => gradeCourseCanvas(current(), courseCanvasProgress(current()), { independentPractice });
  assert.equal(grade().readout, 0);
  bits("SWD", 0x2a);
  for (const [key, value] of Object.entries({ ...table42[0].micro, lddr1: 0, lddr2: 1 })) set(DATAPATH_CONTROL_SWITCHES[key], value);
  act({ type: "start", id: "T1" });
  assert.equal(grade().total, 90);
});

test("CPU 的 74LS175 和 2716 真实电平决定微地址及 24 位控制字", () => {
  const { act, set, bits, current } = board("dsvlab-cpu");
  act({ type: "start", id: "T1" });
  assert.equal(current().trace.length, 0, "CLR 未解除，不应计入时序");
  set("SWMR", 1);
  for (const [opcode, count] of [[0, 6], [1, 7], [2, 5], [3, 4]]) {
    bits("IR", opcode, 3);
    const offset = current().trace.length;
    const probe = ["fetch", "add", "store", "jump"][opcode];
    for (let index = 0; index < count; index++) {
      const before = current();
      act({ type: "start", id: "T1" });
      const actual = observePrediction(probe, before, current(), { type: "start" }, offset);
      if (index === count - 2) {
        assert.match(actual, /03→.*→02/);
        if (opcode === 2) assert.match(actual, /写信号出现在 15/);
        else assert.doesNotMatch(actual, /写信号/);
      }
      else assert.ok(!actual);
      assert.ok(!observePrediction(probe, before, current(), { type: "start" }, before.trace.length));
    }
  }
  const progress = courseCanvasProgress(current());
  assert.deepEqual(progress.errors, []);
  assert.equal(current().trace.length, 22);
  act({ type: "start-independent-practice" });
  const independentPractice = { bits: "14", diagnosis: "dispatch" };
  const grade = () => gradeCourseCanvas(current(), courseCanvasProgress(current()), { independentPractice });
  assert.equal(grade().operation, 0);
  bits("IR", 4, 3);
  for (let index = 0; index < 4; index++) act({ type: "start", id: "T1" });
  assert.equal(grade().total, 90);
});

test("清空示例线后重新手接可恢复接线分，数据通路保留题目预接线", () => {
  for (const labId of PRESET_LAB_IDS) {
    const { act, current } = board(labId);
    assert.equal(courseWiringPoints(current(), courseCanvasProgress(current())), 0);
    act({ type: "clear-wires" });
    const initial = createCourseCanvas(labId);
    assert.deepEqual(current().circuit.wires, initial.circuit.wires);
    assert.equal(courseWiringPoints(current(), courseCanvasProgress(current())), 0);
    const existing = new Set(initial.circuit.wires.map(wire => wire.id));
    for (const wire of courseCanvasPreset(labId).wires) {
      if (!existing.has(wire.id)) act({ type: "connect", a: wire.a, b: wire.b });
    }
    const replayed = replayCourseCanvas(labId, current().actions);
    assert.equal(courseWiringPoints(replayed, courseCanvasProgress(replayed)), 10);
  }
});

test("接线向导只列未接通的引脚并指出误连的导线", () => {
  let run = createCourseCanvas("dsvlab-alu");
  const guide = () => courseCanvasWiringGuide(run);
  const [wire] = guide().missing;
  // 按功能分段后第一根是「数据开关 → 数据三态门」的 A0，不再是先接脉冲。
  assert.equal(wire.a.comp, "SWD0");
  assert.equal(wire.b.comp, "U245S");
  assert.equal(wire.b.pinName, "A0");
  run = applyCourseCanvasAction(run, { type: "connect", a: wire.a, b: wire.b });
  assert.equal(guide().missing.some(item => item.id === wire.id), false);
  assert.deepEqual(guide().wrong, []);
  run = applyCourseCanvasAction(run, { type: "connect", a: wire.a, b: { ...wire.b, comp: "U245A" } });
  assert.deepEqual(guide().wrong, [run.circuit.wires.at(-1).id]);

  const datapath = createCourseCanvas("dsvlab-datapath");
  assert.equal(courseCanvasWiringGuide(datapath).missing.length,
    courseCanvasPreset(datapath.labId).wires.length - datapath.circuit.wires.length);
});

test("接线向导按功能分段排序，不再按位来回跳", () => {
  for (const labId of ["dsvlab-alu", "dsvlab-memory", "dsvlab-datapath", "dsvlab-cpu"]) {
    const guide = courseCanvasWiringGuide(createCourseCanvas(labId));
    // 同一条线只出现一次，且每段连成一片（不交叉）。
    assert.equal(new Set(guide.missing.map(item => item.id)).size, guide.missing.length, labId);
    const seen = new Set();
    let current = "";
    for (const item of guide.missing) {
      if (item.section !== current) {
        assert.equal(seen.has(item.section), false, `${labId} 的「${item.section}」被拆成了两截`);
        seen.add(item.section);
        current = item.section;
      }
    }
    // 没有落进「其它连线」说明未分类的线已经清零。
    assert.equal(guide.missing.some(item => item.section === "其它连线"), false, labId);
    assert.equal(guide.sections.reduce((sum, section) => sum + section.count, 0), guide.missing.length);
    // position 是连续的序号。
    assert.deepEqual(guide.missing.map(item => item.position), guide.missing.map((_, index) => index + 1));
  }
});

test("接线向导段内沿引脚编号递增：A0、A1、A2…", () => {
  const guide = courseCanvasWiringGuide(createCourseCanvas("dsvlab-alu"));
  const firstSection = guide.missing.filter(item => item.section === guide.missing[0].section);
  assert.deepEqual(firstSection.map(item => item.b.pinName).slice(0, 4), ["A0", "A1", "A2", "A3"]);
  // DR1 的 D 端一段接完再换 DR2，而不是 D0 两片、D1 两片地来回跳。
  const toDR = guide.missing.filter(item => /→ DR[12]/.test(item.section));
  const registers = toDR.map(item => item.b.device);
  assert.equal(registers.indexOf("DR1") < registers.lastIndexOf("DR1"), true);
  assert.equal(registers.indexOf("DR2") > registers.lastIndexOf("DR1"), true);
});

test("示例接线本身不计接线分，删掉一根再接回也仍是 0 分", () => {
  let run = applyCourseCanvasAction(createCourseCanvas("dsvlab-alu"), { type: "reference" });
  const [wire] = run.circuit.wires;
  run = applyCourseCanvasAction(run, { type: "disconnect", a: wire.a, b: wire.b });
  run = applyCourseCanvasAction(run, { type: "connect", a: wire.a, b: wire.b });
  assert.equal(run.wiringSource, "reference");
  assert.equal(courseWiringPoints(run, courseCanvasProgress(run)), 0);
});

test("把示例线一根根删光再自己接满，恢复 10 分接线分", () => {
  const preset = courseCanvasPreset("dsvlab-alu");
  let run = applyCourseCanvasAction(createCourseCanvas("dsvlab-alu"), { type: "reference" });
  for (const wire of preset.wires) run = applyCourseCanvasAction(run, { type: "disconnect", a: wire.a, b: wire.b });
  assert.equal(run.circuit.wires.length, 0);
  assert.equal(run.wiringSource, "manual");
  for (const wire of preset.wires) run = applyCourseCanvasAction(run, { type: "connect", a: wire.a, b: wire.b });
  const rebuilt = replayCourseCanvas("dsvlab-alu", run.actions);
  assert.equal(courseCanvasProgress(rebuilt).connected, courseCanvasProgress(rebuilt).total);
  assert.equal(courseWiringPoints(rebuilt, courseCanvasProgress(rebuilt)), 10);
});
