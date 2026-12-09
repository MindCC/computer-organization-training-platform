/**
 * 四项课程实验的模型单测。
 *
 * 分层：芯片（位序/低有效/边沿/三态/地址隔离）→ 实验状态机（接线、操作、观测值）。
 * 期望值全部来自讲义原表：实验一 16 组 S 码、表 4-2/4-3、表 7-2 与微程序流程图。
 */
import assert from "node:assert/strict";
import test from "node:test";

import { ALU_FUNCTION_ROWS, bitString, createRam6116, hex8, latch273, ls181, ls181Pair, resolveBus } from "./chips.js";
import { ALU_LAB_WIRES, applyAluLabAction, createAluLabState, observeAluLab, aluLabProgress, aluLabResult } from "./aluLab.js";
import { MEMORY_LAB_INITIAL_RAM, MEMORY_LAB_WIRES, applyMemoryLabAction, createMemoryLabState, memoryLabProgress, memoryLabResult, observeMemoryLab } from "./memoryLab.js";
import { DATAPATH_ANSWER_KEY, DATAPATH_LAB_WIRES, applyDatapathLabAction, createDatapathLabState, datapathLabResult, observeDatapathLab } from "./datapathLab.js";
import { CONTROL_STORE, CPU_LAB_WIRES, EXPECTED_BRANCHES, addressLabel, applyCpuLabAction, cpuLabResult, createCpuLabState, decodeControlWord } from "./cpuLab.js";
import { COURSE_LABS, courseLabById, courseLabOf } from "./labCatalog.js";

/* ------------------------------ 芯片 ------------------------------ */

test("74LS181：16 档算术与逻辑结果按正逻辑功能表区分", () => {
  const a = 0x65;
  const b = 0xa7;
  const arithmetic = [0x65, 0xe7, 0x7d, 0xff, 0xa5, 0x27, 0xbd, 0x3f, 0x8a, 0x0c, 0xa2, 0x24, 0xca, 0x4c, 0xe2, 0x64];
  const logic = [0x9a, 0x18, 0x82, 0, 0xda, 0x58, 0xc2, 0x40, 0xbf, 0x3d, 0xa7, 0x25, 0xff, 0x7d, 0xe7, 0x65];
  for (const [m, outputs] of [arithmetic, logic].entries()) {
    outputs.forEach((expected, index) => assert.equal(ls181Pair({ a, b, index, m }).f, expected, `M=${m} S=${ALU_FUNCTION_ROWS[index].code}`));
  }
});

test("74LS181 级联：所有 8 位减法都正确传播片间借位", () => {
  for (let a = 0; a <= 0xff; a++) {
    for (let b = 0; b <= 0xff; b++) {
      for (const carryIn of [false, true]) {
        const raw = a - b - Number(!carryIn);
        const { f, carryOut } = ls181Pair({ a, b, index: 6, carryIn });
        assert.equal(f, raw & 0xff);
        assert.equal(carryOut, raw >= 0);
      }
    }
  }
});

test("74LS181：逻辑模式与 Cn 无关，且不受片间进位影响", () => {
  for (let index = 0; index < 16; index += 1) {
    const withCarry = ls181({ a: 0xa, b: 0x5, index, m: 1, carryIn: true });
    const without = ls181({ a: 0xa, b: 0x5, index, m: 1, carryIn: false });
    assert.equal(withCarry.f, without.f, `S=${ALU_FUNCTION_ROWS[index].code} 不应受 Cn 影响`);
  }
  assert.equal(ls181({ a: 0xa, b: 0x5, index: 0b0110, m: 1 }).f, 0xa ^ 0x5, "S=0110 逻辑模式为异或");
  assert.equal(ls181({ a: 0xa, b: 0x5, index: 0b1111, m: 1 }).f, 0xa, "S=1111 逻辑模式输出 A");
});

test("74LS181 级联：65H + A7H = 10CH，8 位结果 0CH 且进位有效", () => {
  const sum = ls181Pair({ a: 0x65, b: 0xa7, index: 0b1001, m: 0, carryIn: false });
  assert.equal(sum.f, 0x0c);
  assert.equal(sum.carryOut, true, "高位 181 的 Cn+4 应指示进位");
  assert.equal(sum.low.carryOut, false, "低四位 5+7 未产生进位");
});

test("74LS181 级联：片间进位会把低位进位送进高位", () => {
  // F5H + 1BH：低位 5+B=10H 产生进位，高位 0F+01+1=11H。
  const sum = ls181Pair({ a: 0xf5, b: 0x1b, index: 0b1001, m: 0, carryIn: false });
  assert.equal(sum.f, 0x10);
  assert.equal(sum.carryOut, true, "0FH+01H+1 溢出 4 位，高位也要进位");
  assert.equal(sum.low.carryOut, true);
});

test("74LS273：只有 CP 上升沿才打入，~MR=0 异步清零", () => {
  assert.equal(latch273({ q: 0x11, d: 0x42, clear: false, risingEdge: false }), 0x11);
  assert.equal(latch273({ q: 0x11, d: 0x42, clear: false, risingEdge: true }), 0x42);
  assert.equal(latch273({ q: 0x11, d: 0x42, clear: true, risingEdge: true }), 0x00);
});

test("74LS245 三态归并：无人驱动为高阻，两个不同电平为冲突", () => {
  assert.deepEqual(resolveBus([]).value, null);
  assert.deepEqual(resolveBus([{ id: "SW", value: 0x12, enabled: false }]).value, null);
  assert.equal(resolveBus([{ id: "SW", value: 0x12, enabled: true }]).value, 0x12);
  const conflict = resolveBus([
    { id: "RAM", value: 0x12, enabled: true },
    { id: "SW", value: 0x13, enabled: true },
  ]);
  assert.equal(conflict.conflict, true);
});

test("6116：2K 容量、地址隔离、初始映像只影响指定单元", () => {
  const ram = createRam6116({ 0x02: 0x08 });
  assert.equal(ram.size, 2048);
  assert.equal(ram.read(0x02), 0x08);
  assert.equal(ram.read(0x102), 0x00, "未写入的高位地址应为 0");
  ram.write(0x102, 0x5a);
  assert.equal(ram.read(0x102), 0x5a);
  assert.equal(ram.read(0x02), 0x08, "同名低 11 位不影响");
  assert.equal(hex8(0x0c), "0C");
  assert.equal(bitString(0x0c), "00001100");
});

/* ------------------------------ 实验一 ------------------------------ */

function wireEverything(wires, apply, state) {
  return wires.reduce((acc, wire) => apply(acc, { type: "wire", id: wire.id }).state, state);
}

function aluStep(state, action) {
  return applyAluLabAction(state, action).state;
}

function loadedAluLab() {
  let state = wireEverything(ALU_LAB_WIRES, applyAluLabAction, createAluLabState());
  state = aluStep(state, { type: "power" });
  state = aluStep(state, { type: "control", key: "swBus", value: 0 });
  state = aluStep(state, { type: "switches", value: 0x65 });
  state = aluStep(state, { type: "pulse", name: "P1" });
  state = aluStep(state, { type: "switches", value: 0xa7 });
  state = aluStep(state, { type: "pulse", name: "P2" });
  return state;
}

test("实验一：P1/P2 分别锁存 DR1=65H、DR2=A7H，改开关不影响已锁存值", () => {
  let state = loadedAluLab();
  assert.equal(state.dr1, 0x65);
  assert.equal(state.dr2, 0xa7);
  state = aluStep(state, { type: "switches", value: 0x00 });
  assert.equal(state.dr1, 0x65, "只动开关、不再发脉冲时 DR1 应保持");
  assert.equal(state.dr2, 0xa7, "只动开关、不再发脉冲时 DR2 应保持");
});

test("实验一：~MR=0 时脉冲打不进寄存器", () => {
  let state = wireEverything(ALU_LAB_WIRES, applyAluLabAction, createAluLabState());
  state = aluStep(state, { type: "power" });
  state = aluStep(state, { type: "control", key: "mr", value: 0 });
  state = aluStep(state, { type: "control", key: "swBus", value: 0 });
  state = aluStep(state, { type: "switches", value: 0x65 });
  const { state: after, feedback } = applyAluLabAction(state, { type: "pulse", name: "P1" });
  assert.equal(after.dr1, 0);
  assert.equal(feedback.tone, "warn");
});

test("实验一：按讲义读回 DR1 与 DR2，并记录 16 组 S 码两种模式", () => {
  let state = loadedAluLab();
  state = aluStep(state, { type: "control", key: "swBus", value: 1 });
  state = aluStep(state, { type: "control", key: "aluBus", value: 0 });
  assert.equal(observeAluLab(state).hex, "65", "S=0000 M=0 读 DR1");

  state = aluStep(state, { type: "control", key: "m", value: 1 });
  state = aluStep(state, { type: "control", key: "sIndex", value: 10 });
  assert.equal(observeAluLab(state).hex, "A7", "S=1010 M=1 读 DR2");

  state = aluStep(state, { type: "control", key: "m", value: 0 });
  for (let index = 0; index < 16; index += 1) {
    state = aluStep(state, { type: "control", key: "sIndex", value: index });
    state = aluStep(state, { type: "control", key: "cn", value: 1 });
  }
  for (let index = 0; index < 16; index += 1) {
    state = aluStep(state, { type: "control", key: "m", value: 1 });
    state = aluStep(state, { type: "control", key: "sIndex", value: index });
  }
  const progress = aluLabProgress(state);
  assert.equal(progress.measured, 32);
  assert.equal(progress.readbackDr1, true);
  assert.equal(progress.readbackDr2, true);
  assert.equal(aluLabResult(state).passed, true);
});

test("实验一：A+B 在总线上是 0CH，进位指示灯同时有效", () => {
  let state = loadedAluLab();
  state = aluStep(state, { type: "control", key: "swBus", value: 1 });
  state = aluStep(state, { type: "control", key: "aluBus", value: 0 });
  state = aluStep(state, { type: "control", key: "sIndex", value: 0b1001 });
  const view = observeAluLab(state);
  assert.equal(view.hex, "0C");
  assert.equal(view.alu.carryOut, true);
});

/* ------------------------------ 实验二 ------------------------------ */

function memoryStep(state, action) {
  return applyMemoryLabAction(state, action).state;
}

function memoryReady() {
  let state = wireEverything(MEMORY_LAB_WIRES, applyMemoryLabAction, createMemoryLabState());
  return memoryStep(state, { type: "power" });
}

function memoryWrite(state, address, value) {
  let next = memoryStep(state, { type: "control", key: "swBus", value: 0 });
  next = memoryStep(next, { type: "switches", value: address });
  next = memoryStep(next, { type: "pulse", name: "P2" });
  next = memoryStep(next, { type: "control", key: "swBus", value: 1 });
  next = memoryStep(next, { type: "control", key: "ce", value: 0 });
  next = memoryStep(next, { type: "control", key: "we", value: 0 });
  next = memoryStep(next, { type: "control", key: "swBus", value: 0 });
  next = memoryStep(next, { type: "switches", value });
  next = memoryStep(next, { type: "pulse", name: "P1" });
  next = memoryStep(next, { type: "control", key: "ce", value: 1 });
  return memoryStep(next, { type: "control", key: "swBus", value: 1 });
}

function memoryRead(state, address) {
  let next = memoryStep(state, { type: "control", key: "ce", value: 1 });
  next = memoryStep(next, { type: "control", key: "swBus", value: 0 });
  next = memoryStep(next, { type: "switches", value: address });
  next = memoryStep(next, { type: "pulse", name: "P2" });
  next = memoryStep(next, { type: "control", key: "swBus", value: 1 });
  next = memoryStep(next, { type: "control", key: "ce", value: 0 });
  next = memoryStep(next, { type: "control", key: "we", value: 1 });
  return next;
}

test("实验二：写入 01H/02H/03H 后重新选址独立读回", () => {
  let state = memoryReady();
  state = memoryWrite(state, 0x01, 0x11);
  state = memoryWrite(state, 0x02, 0x12);
  state = memoryWrite(state, 0x03, 0x13);
  assert.equal(observeMemoryLab(memoryRead(state, 0x01)).hex, "11");
  state = memoryRead(state, 0x01);
  assert.equal(observeMemoryLab(memoryRead(state, 0x02)).hex, "12");
  state = memoryRead(state, 0x02);
  state = memoryRead(state, 0x03);
  assert.equal(observeMemoryLab(state).hex, "13");
  assert.equal(memoryLabProgress(state).done, 3);
  assert.equal(memoryLabResult(state).passed, true);
});

test("实验二：锁存地址后改开关但不发 P2，AR 保持原值", () => {
  let state = memoryReady();
  state = memoryStep(state, { type: "control", key: "swBus", value: 0 });
  state = memoryStep(state, { type: "switches", value: 0x02 });
  state = memoryStep(state, { type: "pulse", name: "P2" });
  assert.equal(state.ar, 0x02);
  state = memoryStep(state, { type: "switches", value: 0x03 });
  assert.equal(state.ar, 0x02, "没有 P2 上升沿，AR 不应变化");
});

test("实验二：禁止片选时写脉冲不改变存储器", () => {
  let state = memoryReady();
  state = memoryStep(state, { type: "control", key: "swBus", value: 0 });
  state = memoryStep(state, { type: "switches", value: 0x02 });
  state = memoryStep(state, { type: "pulse", name: "P2" });
  const before = state.ram[0x02] ?? 0;
  state = memoryStep(state, { type: "switches", value: 0x99 });
  state = memoryStep(state, { type: "control", key: "ce", value: 1 });
  state = memoryStep(state, { type: "control", key: "we", value: 0 });
  const { state: after, feedback } = applyMemoryLabAction(state, { type: "pulse", name: "P1" });
  assert.equal(after.ram[0x02] ?? 0, before);
  assert.equal(feedback.tone, "error");
});

test("实验二：初始映像不污染实验三", () => {
  const memory = createMemoryLabState();
  const datapath = createDatapathLabState();
  assert.equal(memory.ram[0x02], MEMORY_LAB_INITIAL_RAM[0x02]);
  const next = memoryWrite(memoryReady(), 0x02, 0x55);
  assert.equal(next.ram[0x02], 0x55);
  assert.equal(datapath.ram[0x02], 0x08, "实验三用自己的初始映像");
});

/* ------------------------------ 实验三 ------------------------------ */

function datapathStep(state, action) {
  return applyDatapathLabAction(state, action).state;
}

function datapathCycle(state, micro, sw) {
  let next = state;
  if (sw !== undefined) next = datapathStep(next, { type: "switches", value: sw });
  next = datapathStep(next, { type: "applyMicro", micro });
  return datapathStep(next, { type: "start" });
}

function datapathReady() {
  const state = wireEverything(DATAPATH_LAB_WIRES, applyDatapathLabAction, createDatapathLabState());
  return datapathStep(state, { type: "power" });
}

test("实验三：表 4-2 加法经过总线实际写回 DR1", () => {
  const [, , , add] = DATAPATH_ANSWER_KEY.table42;
  let state = datapathReady();
  state = datapathCycle(state, DATAPATH_ANSWER_KEY.table42[0].micro, 0x03);
  state = datapathCycle(state, DATAPATH_ANSWER_KEY.table42[1].micro, 0x02);
  state = datapathCycle(state, DATAPATH_ANSWER_KEY.table42[2].micro);
  state = datapathCycle(state, DATAPATH_ANSWER_KEY.table42[3].micro);
  assert.equal(state.dr1, 0x0b);
  assert.equal(state.dr2, 0x08, "操作数 B 从本实验 RAM[02H] 实际读出");
  assert.equal(state.ar, 0x02);
  assert.equal(state.cycles.at(-1).bus, 0x0b);
  assert.equal(add.micro.lddr1, 1);
});

test("实验三：表 4-3 的 C-D 真正写回 00H=0FH", () => {
  const add = DATAPATH_ANSWER_KEY.table42;
  const sub = DATAPATH_ANSWER_KEY.table43;
  let state = datapathReady();
  // 先把 A+B 走完，再走 C-D，两个任务都完成才算通过。
  state = datapathCycle(state, add[0].micro, 0x03);
  state = datapathCycle(state, add[1].micro, 0x02);
  state = datapathCycle(state, add[2].micro);
  state = datapathCycle(state, add[3].micro);
  state = datapathCycle(state, sub[0].micro, 0x17);
  state = datapathCycle(state, sub[1].micro, 0x08);
  state = datapathCycle(state, sub[2].micro, 0x00);
  state = datapathCycle(state, sub[3].micro);
  assert.equal(state.ram[0x00], 0x0f);
  assert.equal(datapathLabResult(state).passed, true);
});

test("实验三：总线结果正确但没使能写入时，界面与导出能区分两者", () => {
  const table = DATAPATH_ANSWER_KEY.table43;
  let state = datapathReady();
  state = datapathCycle(state, table[0].micro, 0x17);
  state = datapathCycle(state, table[1].micro, 0x08);
  state = datapathCycle(state, table[2].micro, 0x00);
  // 故意把 WE 留在 0（读），只让 ALU 驱动总线。
  const noWrite = { ...table[3].micro, we: 0, ce: 1 };
  state = datapathCycle(state, noWrite);
  assert.equal(observeDatapathLab(state).hex, "0F", "总线上确实出现了正确结果");
  assert.equal(state.ram[0x00] ?? 0, 0x00, "但目标单元没有被写");
  const result = datapathLabResult(state);
  assert.equal(result.passed, false);
  assert.ok(result.structure.errors.some((error) => error.type === "减法未写回"));
});

/* ------------------------------ 实验四 ------------------------------ */

function cpuStep(state, action) {
  return applyCpuLabAction(state, action).state;
}

function cpuReady() {
  const state = wireEverything(CPU_LAB_WIRES, applyCpuLabAction, createCpuLabState());
  return cpuStep(state, { type: "power" });
}

function runCpu({ ir = 0, sw = 0x10, steps = 6 } = {}) {
  let state = cpuReady();
  state = cpuStep(state, { type: "switches", value: sw });
  state = cpuStep(state, { type: "clr", value: 1 });
  state = cpuStep(state, { type: "ir", value: ir });
  const labels = [addressLabel(state.uaddr)];
  for (let index = 0; index < steps; index += 1) {
    state = cpuStep(state, { type: "start" });
    labels.push(addressLabel(state.uaddr));
  }
  return { state, labels };
}

test("实验四：控存 15 个控制字与表 7-2 位序一致", () => {
  assert.equal(CONTROL_STORE.length, 15);
  const nop = decodeControlWord(CONTROL_STORE[0]);
  assert.equal(nop.wordText, "0x0681E1");
  assert.equal(nop.microAddress, 1, "00 号的后继微地址是 01");
  assert.deepEqual(
    [nop.s3, nop.s2, nop.s1, nop.s0, nop.m, nop.cn, nop.ce, nop.we, nop.load],
    [0, 0, 0, 0, 0, 1, 1, 0, 1],
    "00 号前 9 位应与表 7-2 第 00 行一致",
  );
  const read = decodeControlWord(CONTROL_STORE[3]);
  assert.equal(read.ramRead, true, "03 号 ~CE=0、WE=0 是读");
  const write = decodeControlWord(CONTROL_STORE[13]);
  assert.equal(write.ramWrite, true, "15 号 ~CE=0、WE=1 是写");
  assert.equal(write.r0Drives, true, "15 号由 R0 驱动总线");
});

test("实验四：CLR=0 时微地址停在 00，解除后开始取指", () => {
  let state = cpuReady();
  state = cpuStep(state, { type: "switches", value: 0x10 });
  const blocked = applyCpuLabAction(state, { type: "start" });
  assert.equal(blocked.state.uaddr, 0);
  assert.equal(blocked.feedback.tone, "warn");
  state = cpuStep(state, { type: "clr", value: 1 });
  state = cpuStep(state, { type: "start" });
  assert.equal(state.uaddr, 1, "00 号 NOP 之后进 01");
});

test("实验四：IR7～IR5=000 的连续运行是 02→03→10→02", () => {
  const { labels } = runCpu({ ir: 0, steps: 7 });
  assert.deepEqual(labels, ["00", "01", "02", "03", "10", "02", "03", "10"]);
});

test("实验四：ADD、STA、JMP 三个分支的轨迹与流程图一致", () => {
  for (const [name, ir] of [["ADD", 1], ["STA", 2], ["JMP", 3]]) {
    const { labels } = runCpu({ ir, steps: 10 });
    const expect = EXPECTED_BRANCHES[name];
    const joined = labels.join(" ");
    assert.ok(joined.includes(expect.join(" ")), `${name} 应出现 ${expect.join("→")}，实际 ${joined}`);
  }
});

test("实验四：JMP 分支把转移地址装入 PC", () => {
  let state = cpuReady();
  state = cpuStep(state, { type: "switches", value: 0x14 });
  state = cpuStep(state, { type: "clr", value: 1 });
  state = cpuStep(state, { type: "ir", value: 3 });
  for (let index = 0; index < 6; index += 1) state = cpuStep(state, { type: "start" });
  // 14H 是 JMP，操作数 15H 存 10H：13→16 之后 PC 应回到 10H。
  assert.equal(state.pc, 0x10);
});

test("实验四：ADD 分支把 RAM[1FH] 加到 R0", () => {
  let state = cpuReady();
  state = cpuStep(state, { type: "switches", value: 0x10 });
  state = cpuStep(state, { type: "clr", value: 1 });
  state = cpuStep(state, { type: "ir", value: 1 });
  for (let index = 0; index < 9; index += 1) state = cpuStep(state, { type: "start" });
  assert.equal(state.r0, 0x07, "R0(0) + RAM[1FH](07) = 07");
});

/* ------------------------------ 目录 ------------------------------ */

test("四项实验在目录里都有稳定标识、导线表与报告小节", () => {
  assert.equal(COURSE_LABS.length, 4);
  const ids = new Set(COURSE_LABS.map((lab) => lab.id));
  assert.deepEqual([...ids], ["dsvlab-alu", "dsvlab-memory", "dsvlab-datapath", "dsvlab-cpu"]);
  for (const lab of COURSE_LABS) {
    assert.ok(lab.reportId && lab.reportTitle, `${lab.id} 缺少报告标识`);
    assert.ok(lab.wires.length > 0, `${lab.id} 缺少导线表`);
    assert.ok(lab.help.length >= 3, `${lab.id} 缺少操作提示`);
    const initial = lab.createInitial();
    const view = lab.observe(initial);
    assert.equal(view.powered, false, `${lab.id} 初始应未通电`);
    assert.equal(lab.wires.every((wire) => wire.id && wire.from && wire.to), true);
    assert.equal(typeof lab.applyAction(initial, { type: "power" }).state, "object");
    assert.equal(typeof lab.progress(initial), "object");
    assert.equal(typeof lab.result(initial), "object");
  }
  assert.equal(courseLabOf("dsvlab-memory").reportId, "exp2-memory");
  assert.equal(courseLabById("exp4-cpu").id, "dsvlab-cpu");
  assert.equal(courseLabOf("memory-address"), null);
});
