import assert from "node:assert/strict";
import test from "node:test";

import { COURSE_LABS } from "../labCatalog.js";
import { addComponent, addWire, clockStep, createCircuit, evaluate, firePulse, readCell, toggleSwitch, writeCell } from "./engine.js";
import { gradeFreeform, createProbe } from "./grading.js";
import { presetFor, PRESET_LAB_IDS } from "./presets.js";

const labOf = (id) => COURSE_LABS.find((lab) => lab.id === id);

function live(circuit, activity) {
  const settled = evaluate(circuit);
  return { ...settled, activity };
}

test("四个实验都配了判分规则", () => {
  for (const lab of COURSE_LABS) {
    const grade = gradeFreeform(lab, { circuit: createCircuit(), result: null, activity: {} });
    assert.notEqual(grade.rule, undefined, `${lab.id} 缺判分规则`);
    assert.ok(Array.isArray(grade.details), `${lab.id} 应给出分项明细`);
  }
});

test("空画布得 0 分且不通过", () => {
  const grade = gradeFreeform(labOf("dsvlab-alu"), { circuit: createCircuit(), result: null, activity: {} });
  assert.equal(grade.score, 0);
  assert.equal(grade.passed, false);
});

test("参考电路上电无短路，预置器件和存储值不会冒充一次写入或时钟操作", () => {
  assert.deepEqual(PRESET_LAB_IDS, ["dsvlab-alu", "dsvlab-memory", "dsvlab-datapath", "dsvlab-cpu"]);
  for (const lab of COURSE_LABS) {
    const run = live(presetFor(lab.id), {});
    const grade = gradeFreeform(lab, run);
    assert.equal(run.result.conflicts.length, 0, `${lab.id} 参考电路不应有短路冲突`);
    assert.equal(grade.passed, false, `${lab.id} 还未操作`);
  }
});

test("运算器：结果表没做完不能提交（阻断项）", () => {
  const lab = labOf("dsvlab-alu");
  const { circuit, result } = live(presetFor("dsvlab-alu"), { switches: 4 });
  const noTable = gradeFreeform(lab, { circuit, result, activity: { switches: 4 } });
  assert.equal(noTable.passed, false, "没记录运算结果表不该通过");
  assert.ok(noTable.details.some((detail) => detail.blocking && !detail.ok && detail.message.includes("运算结果表")));
  const withTable = gradeFreeform(lab, { circuit, result, activity: { switches: 4 }, aluTable: { done: 32, complete: true, recorded: {} } });
  assert.equal(withTable.passed, true);
});

test("参考电路每次都新建，学生改动不会污染模板", () => {
  const first = presetFor("dsvlab-alu");
  const second = presetFor("dsvlab-alu");
  assert.notEqual(first, second);
  const changed = toggleSwitch(first, "SWD0");
  assert.equal(first.wires.length, second.wires.length);
  assert.notDeepEqual(changed.components, second.components);
});

test("凑器件凑连线拿不到分：没合电源、线乱接", () => {
  let circuit = createCircuit({ powered: false });
  circuit = addComponent(circuit, "74LS181", 0, 0, { id: "U1" });
  circuit = addComponent(circuit, "Switch", 0, 0, { id: "S1" });
  circuit = addComponent(circuit, "Led", 0, 0, { id: "L1" });
  for (let i = 0; i < 14; i += 1) circuit = addWire(circuit, { comp: "S1", pin: 0 }, { comp: "U1", pin: i });
  const grade = gradeFreeform(labOf("dsvlab-alu"), live(circuit, { switches: 3 }));
  assert.ok(grade.score < 60, `不该靠乱接线拿到高分，实得 ${grade.score}`);
  assert.equal(grade.passed, false);
});

test("运算器：关键脚接全才算，缺 S0~S3 不给接线分", () => {
  const full = presetFor("dsvlab-alu");
  const broken = { ...full, wires: full.wires.filter((wire) => !wire.a.comp.startsWith("SWS")) };
  const graded = gradeFreeform(labOf("dsvlab-alu"), live(broken, {}));
  const fullGraded = gradeFreeform(labOf("dsvlab-alu"), live(full, {}));
  assert.ok(graded.score < fullGraded.score, "缺功能选择线时分数应更低");
  assert.ok(graded.details.some((detail) => !detail.ok && detail.label.includes("S0~S3")), "应指出 S0~S3 没接全");
});

test("存储器：没写过数据不通过，写了才通过", () => {
  const lab = labOf("dsvlab-memory");
  const empty = presetFor("dsvlab-memory");
  const cleared = {
    ...empty,
    components: empty.components.map((component) => (
      component.id === "RAM1" ? { ...component, state: { cells: new Uint8Array(2048) } } : component
    )),
  };
  const before = gradeFreeform(lab, live(cleared, {}));
  assert.equal(before.passed, false, "空存储器不该通过");
  assert.ok(before.details.some((detail) => !detail.ok && detail.label.includes("写入")));

  const written = writeCell(cleared, "RAM1", 0x01, 0x5a);
  const after = gradeFreeform(lab, live(written, { memoryWrites: 1 }));
  assert.equal(after.passed, true);
  assert.ok(after.score > before.score);
});

test("数据通路：没有时钟步就没有时序证据", () => {
  const lab = labOf("dsvlab-datapath");
  const idle = gradeFreeform(lab, live(presetFor("dsvlab-datapath"), {}));
  assert.equal(idle.details.some((detail) => detail.ok && detail.label.includes("时钟步")), false);
  const stepped = gradeFreeform(lab, live(presetFor("dsvlab-datapath"), { clockSteps: 3, edges: 3 }));
  assert.ok(stepped.score > idle.score, "走过时钟步后分数应上升");
});

test("微程序：控存没被选中时控制字出不来", () => {
  const lab = labOf("dsvlab-cpu");
  const preset = presetFor("dsvlab-cpu");
  const disabled = toggleSwitch(preset, "SWCE"); // -CE/-OE 抬成高电平 → 控存不输出
  const grade = gradeFreeform(lab, live(disabled, { clockSteps: 1, edges: 1 }));
  assert.equal(grade.passed, false);
  assert.ok(grade.details.some((detail) => !detail.ok && detail.message.includes("控制字")));
});

test("探针能看出引脚接没接、接到了什么器件", () => {
  const preset = presetFor("dsvlab-alu");
  const { circuit, result } = live(preset, {});
  const probe = createProbe(circuit, result);
  const alu = probe.first("74LS181");
  assert.equal(probe.connected(alu, "A0"), true);
  assert.equal(probe.fansOutToType(alu, "F0", "74LS245"), true);
  assert.equal(probe.connected(alu, "GND"), false);
  assert.equal(probe.level("ALU1", "M"), 0);
});

test("6116 参考电路用 P2 选址、P1 写入，再独立读回 01H～03H，无总线争用", () => {
  let run = clockStep(presetFor("dsvlab-memory"));
  const toggle = id => { run = clockStep(toggleSwitch(run.circuit, id)); };
  const setSwitch = (id, value) => {
    const component = run.circuit.components.find(item => item.id === id);
    if (Number(component.state.on) !== value) toggle(id);
  };
  const data = value => {
    for (let bit = 0; bit < 8; bit++) setSwitch(`SWD${bit}`, (value >> bit) & 1);
  };
  const pulse = id => {
    run = clockStep(firePulse(run.circuit, id, 1));
    const during = run;
    run = clockStep(firePulse(run.circuit, id, 0));
    return during;
  };
  const samples = [[1, 0x11], [2, 0x12], [3, 0x13]];
  function selectAddress(address) {
    setSwitch("SWCE", 1);
    setSwitch("SWOE", 1);
    setSwitch("SWE", 0);
    data(address);
    pulse("P2");
  }
  for (const [address, value] of samples) {
    selectAddress(address);
    data(value);
    setSwitch("SWCE", 0);
    const writing = pulse("P1");
    assert.equal(writing.result.pinValue("RAM1", "-WE"), 0);
    assert.equal(writing.result.conflicts.length, 0);
    assert.equal(readCell(run.circuit, "RAM1", address), value);
  }
  for (const [address, value] of samples) {
    selectAddress(address);
    setSwitch("SWE", 1);
    setSwitch("SWOE", 0);
    setSwitch("SWCE", 0);
    assert.equal(run.result.conflicts.length, 0);
    const lights = Array.from({ length: 8 }, (_, bit) => run.result.pinValue(`LED${bit}`, 0));
    assert.deepEqual(lights, Array.from({ length: 8 }, (_, bit) => (value >> bit) & 1));
  }
});

test("数据通路首次采样不写 RAM，P1 按下拉低 -WE 且没有总线争用", () => {
  let run = clockStep(presetFor("dsvlab-datapath"));
  assert.equal(readCell(run.circuit, "RAM1", 0), 0);
  assert.equal(readCell(run.circuit, "RAM1", 2), 8);
  assert.equal(run.result.pinValue("RAM1", "-WE"), 1);
  for (const id of ["SWEN_S", "SWCE"]) run = clockStep(toggleSwitch(run.circuit, id));
  run = clockStep(firePulse(run.circuit, "P1", 1));
  assert.equal(run.result.pinValue("RAM1", "-WE"), 0);
  assert.equal(run.result.conflicts.length, 0);
  assert.equal(readCell(run.circuit, "RAM1", 0), 5);
});
