import test from "node:test";
import assert from "node:assert/strict";
import {
  HIGH, LOW, HIGH_Z, CONFLICT,
  createCircuit, addComponent, addWire, removeWire, removeComponent,
  simulate, evaluate, clockStep, toggleSwitch, toggleClock, advanceTimer,
  writeCell, pinIndices, blueprintOf,
} from "./engine.js";

/** 加一个器件并返回 [新电路, 器件 id]。 */
function add(circuit, type, x = 0, y = 0) {
  const next = addComponent(circuit, type, x, y);
  return [next, next.components[next.components.length - 1].id];
}

function pinIndex(type, name) {
  if (typeof name === "number") return name;
  const index = pinIndices(type).byName.get(name);
  if (index === undefined) throw new Error(`${type} 没有引脚 ${name}`);
  return index;
}

function wire(circuit, aComp, aType, aPin, bComp, bType, bPin) {
  return addWire(circuit, { comp: aComp, pin: pinIndex(aType, aPin) }, { comp: bComp, pin: pinIndex(bType, bPin) });
}

test("开关直接驱动指示灯", () => {
  let circuit = createCircuit({ powered: true });
  let sw; let led;
  [circuit, sw] = add(circuit, "Switch");
  [circuit, led] = add(circuit, "Led");
  circuit = addWire(circuit, { comp: sw, pin: 0 }, { comp: led, pin: 0 });

  let { result } = evaluate(circuit);
  assert.equal(result.pinValue(led, 0), LOW, "开关默认断开，灯应为低");

  circuit = toggleSwitch(circuit, sw);
  ({ result } = evaluate(circuit));
  assert.equal(result.pinValue(led, 0), HIGH, "合上开关，灯应为高");
});

test("悬空引脚是高阻而不是低电平", () => {
  let circuit = createCircuit({ powered: true });
  let led;
  [circuit, led] = add(circuit, "Led");
  const { result } = evaluate(circuit);
  assert.equal(result.pinValue(led, 0), HIGH_Z);
});

test("两个开关同时接到同一根线：电平一致时为高，不一致时报冲突", () => {
  let circuit = createCircuit({ powered: true });
  let s1; let s2; let led;
  [circuit, s1] = add(circuit, "Switch");
  [circuit, s2] = add(circuit, "Switch");
  [circuit, led] = add(circuit, "Led");
  circuit = addWire(circuit, { comp: s1, pin: 0 }, { comp: s2, pin: 0 });
  circuit = addWire(circuit, { comp: s2, pin: 0 }, { comp: led, pin: 0 });

  let { result } = evaluate(circuit);
  assert.equal(result.pinValue(led, 0), LOW, "两个开关都断开，电平一致");

  circuit = toggleSwitch(circuit, s1);
  ({ result } = evaluate(circuit));
  assert.equal(result.pinValue(led, 0), CONFLICT, "一开一合必须报冲突");
  assert.equal(result.conflicts.length, 1);
});

test("74LS181 做 A+B：开关 → A/B 输入，F 输出到灯", () => {
  let circuit = createCircuit({ powered: true });
  let swA; let swB; let alu; let led;
  [circuit, swA] = add(circuit, "Switch");
  [circuit, swB] = add(circuit, "Switch");
  [circuit, alu] = add(circuit, "74LS181");
  [circuit, led] = add(circuit, "Led");

  // A=1、B=1：A0/A1/A2/A3 与 B0/B1/B2/B3 都接同一个开关即可验算 1+1=2。
  for (const pin of ["A0"]) circuit = wire(circuit, swA, "Switch", 0, alu, "74LS181", pin);
  for (const pin of ["B0"]) circuit = wire(circuit, swB, "Switch", 0, alu, "74LS181", pin);
  // S=1001（A 加 B），M=0，Cn=0 表示有进位输入
  for (const [pin, level] of [["S3", 1], ["S2", 0], ["S1", 0], ["S0", 1], ["M", 0], ["Cn", 1]]) {
    if (level) {
      const [nextCircuit, sw] = add(circuit, "Switch");
      circuit = nextCircuit;
      circuit = toggleSwitch(circuit, sw);
      circuit = wire(circuit, sw, "Switch", 0, alu, "74LS181", pin);
    } else {
      const [nextCircuit, sw] = add(circuit, "Switch");
      circuit = nextCircuit;
      circuit = wire(circuit, sw, "Switch", 0, alu, "74LS181", pin);
    }
  }
  circuit = wire(circuit, alu, "74LS181", "F1", led, "Led", 0);

  circuit = toggleSwitch(circuit, swA);
  circuit = toggleSwitch(circuit, swB);
  const { result } = evaluate(circuit);
  // 1+1 = 2，F1 应为 1
  assert.equal(result.pinValue(alu, "F0"), LOW);
  assert.equal(result.pinValue(alu, "F1"), HIGH);
  assert.equal(result.pinValue(led, 0), HIGH);
});

test("74LS273 只在 CP 上升沿锁存，-MR 异步清零", () => {
  let circuit = createCircuit({ powered: true });
  let swD; let cp; let mr; let reg;
  [circuit, swD] = add(circuit, "Switch");
  [circuit, cp] = add(circuit, "Switch");
  [circuit, mr] = add(circuit, "Switch");
  [circuit, reg] = add(circuit, "74LS273");
  circuit = wire(circuit, swD, "Switch", 0, reg, "74LS273", "D0");
  circuit = wire(circuit, cp, "Switch", 0, reg, "74LS273", "CP");
  circuit = wire(circuit, mr, "Switch", 0, reg, "74LS273", "-MR");

  circuit = toggleSwitch(circuit, mr);      // -MR=1，正常工作
  circuit = toggleSwitch(circuit, swD);     // D0=1
  let step = clockStep(circuit);
  circuit = step.circuit;
  assert.equal(step.result.pinValue(reg, "Q0"), LOW, "CP 还没上升，Q0 应保持 0");

  circuit = toggleSwitch(circuit, cp);      // CP 0→1，上升沿
  step = clockStep(circuit);
  circuit = step.circuit;
  assert.equal(step.result.pinValue(reg, "Q0"), HIGH, "上升沿应把 D0=1 锁进来");
  assert.ok(step.edges.some((edge) => edge.id === reg && edge.edge === "rise"));

  circuit = toggleSwitch(circuit, mr);      // -MR=0，异步清零
  const { result } = evaluate(circuit);
  assert.equal(result.pinValue(reg, "Q0"), LOW, "异步清零应立刻生效");
});

test("RAM6116：-WE 下降沿写，-OE 低时读出", () => {
  let circuit = createCircuit({ powered: true });
  let ram; let ce; let oe; let we; let swData;
  [circuit, ram] = add(circuit, "RAM6116");
  [circuit, ce] = add(circuit, "Switch");
  [circuit, oe] = add(circuit, "Switch");
  [circuit, we] = add(circuit, "Switch");
  [circuit, swData] = add(circuit, "Switch");

  // 地址全 0；-CE 接 0（合上后仍为 1？开关合上=高，所以需要反相——这里直接用低电平：默认断开=0）
  circuit = wire(circuit, ce, "Switch", 0, ram, "RAM6116", "-CE");   // 断开=0，等于片选有效
  circuit = wire(circuit, we, "Switch", 0, ram, "RAM6116", "-WE");   // 断开=0 表示写

  circuit = toggleSwitch(circuit, swData);   // 数据位 D0=1
  circuit = wire(circuit, swData, "Switch", 0, ram, "RAM6116", "IO0");

  // 初次采样为低电平也不能制造一个下降沿。
  const initialStep = clockStep(circuit);
  assert.ok(!initialStep.edges.some(edge => edge.id === ram));
  assert.equal(initialStep.circuit.components.find(c => c.id === ram).state.cells[0], 0);

  // WE 从 1 回到 0 的真实下降沿写入。
  circuit = toggleSwitch(circuit, we);       // WE=1
  circuit = clockStep(circuit).circuit;
  circuit = toggleSwitch(circuit, we);       // WE=0，下降沿
  const step = clockStep(circuit);
  circuit = step.circuit;
  assert.equal(ram && circuit.components.find((c) => c.id === ram).state.cells[0], 1, "写入了 IO0=1");

  // 读：-OE=0、-WE=1
  circuit = toggleSwitch(circuit, we);       // WE=1
  circuit = wire(circuit, oe, "Switch", 0, ram, "RAM6116", "-OE");  // 断开=0，输出使能
  const { result } = evaluate(circuit);
  assert.equal(result.pinValue(ram, "IO0"), HIGH);
  assert.equal(result.byteValue(ram, "IO"), 1);
});

test("总线：任意一段被驱动就广播到全部 16 段", () => {
  let circuit = createCircuit({ powered: true });
  let bus; let sw;
  [circuit, bus] = add(circuit, "BUS");
  [circuit, sw] = add(circuit, "Switch");
  // A 组 A0 接开关
  circuit = wire(circuit, sw, "Switch", 0, bus, "BUS", "A0");
  circuit = toggleSwitch(circuit, sw);

  const { result } = evaluate(circuit);
  assert.equal(result.pinValue(bus, "A0"), HIGH);
  assert.equal(result.pinValue(bus, "P0"), HIGH, "P 组也应读到同一个字节");
  assert.equal(result.pinValue(bus, "A1"), LOW);
});

test("节拍发生器 T1~T4 轮流为高", () => {
  let circuit = createCircuit({ powered: true });
  let timer;
  [circuit, timer] = add(circuit, "SequeTimer");
  let { result } = evaluate(circuit);
  assert.equal(result.pinValue(timer, "T1"), HIGH);

  circuit = advanceTimer(circuit, timer);
  ({ result } = evaluate(circuit));
  assert.equal(result.pinValue(timer, "T2"), HIGH);
  assert.equal(result.pinValue(timer, "T1"), LOW);
});

test("删除器件会连带删除它的线，且不影响其他连接", () => {
  let circuit = createCircuit({ powered: true });
  let s1; let led;
  [circuit, s1] = add(circuit, "Switch");
  [circuit, led] = add(circuit, "Led");
  circuit = addWire(circuit, { comp: s1, pin: 0 }, { comp: led, pin: 0 });
  assert.equal(circuit.wires.length, 1);
  circuit = removeComponent(circuit, s1);
  assert.equal(circuit.wires.length, 0);
  assert.equal(simulate(circuit).pinValue(led, 0), HIGH_Z);
});

test("删除单根线只断开这一根", () => {
  let circuit = createCircuit({ powered: true });
  let s1; let led; let led2;
  [circuit, s1] = add(circuit, "Switch");
  [circuit, led] = add(circuit, "Led");
  [circuit, led2] = add(circuit, "Led");
  circuit = addWire(circuit, { comp: s1, pin: 0 }, { comp: led, pin: 0 });
  circuit = addWire(circuit, { comp: led, pin: 0 }, { comp: led2, pin: 0 });
  circuit = removeWire(circuit, circuit.wires[0].id);
  const { result } = evaluate(circuit);
  assert.equal(result.pinValue(led, 0), HIGH_Z);
  assert.equal(result.pinValue(led2, 0), HIGH_Z);
});

test("器件引脚表与讲义一致：181 有 24 脚、6116 有 24 脚、总线 128 脚", () => {
  assert.equal(blueprintOf("74LS181").pins.length, 24);
  assert.equal(blueprintOf("RAM6116").pins.length, 24);
  assert.equal(blueprintOf("BUS").pins.length, 128);
  assert.equal(blueprintOf("74LS181").pins[0].name, "A3");
  assert.equal(blueprintOf("74LS181").pins[0].side, "bottom");
});
