import assert from "node:assert/strict";
import test from "node:test";
import {
  SAMPLE_MACHINE, SAMPLE_EXPECTED, SAMPLE_TRANSFER_EXPECTED,
  createSampleLesson, runSampleLesson, runSampleInstructions, sampleLessonCheck,
} from "./sampleLesson.js";

test("样板课机器定义单独标明，不与实验四微指令模型混用", () => {
  assert.equal(SAMPLE_MACHINE.name, "EDU16");
  assert.equal(SAMPLE_MACHINE.wordBits, 16);
  assert.equal(SAMPLE_MACHINE.addressBits, 8);
  assert.equal(SAMPLE_MACHINE.addressUnit, "byte");
  assert.equal(SAMPLE_MACHINE.instructionSet, "LOAD/ADD/STORE/HALT");
  assert.deepEqual(SAMPLE_MACHINE.resetState.memory, { 16: 5, 17: 3, 18: 0, 19: 0 });
});

test("正常样板：指令完成边界 ACC 依次 5、8、8，M[18]=8，HALT 后无额外写", () => {
  const run = runSampleLesson();
  assert.deepEqual(run.boundaries.slice(0, 3).map(row => row.acc), SAMPLE_EXPECTED.accSequence);
  assert.equal(run.state.memory[18], SAMPLE_EXPECTED.memory18);
  assert.equal(run.state.memory[19], 0);
  assert.equal(run.state.halted, true);
  const instructionCount = run.state.instructionCount;
  const halted = run.state;
  // HALT 之后继续执行不得再写内存或再完成指令
  const again = runSampleInstructions(halted);
  assert.equal(again.state.instructionCount, instructionCount);
  assert.equal(again.state.memory[18], 8);
  assert.equal(again.boundaries.length, 0);
});

test("错写地址：STORE 19，ACC 正确但 M[18] 未变，M[19] 被写", () => {
  const fault = runSampleLesson({ source: "LOAD 16\nADD 17\nSTORE 19\nHALT" });
  assert.deepEqual(fault.boundaries.slice(0, 3).map(row => row.acc), [5, 8, 8], "ACC 仍正确");
  assert.equal(fault.state.memory[18], 0, "M[18] 未被写");
  assert.equal(fault.state.memory[19], 8, "写入去了 M[19]");
  assert.equal(fault.state.halted, true);
  // 回退到写前重跑得到同一结果：从初始状态重新运行
  const rerun = runSampleLesson({ source: "LOAD 16\nADD 17\nSTORE 19\nHALT" });
  assert.equal(rerun.state.memory[18], 0);
  assert.equal(rerun.state.memory[19], 8);
});

test("独立迁移：改 M[17]=7，期望 M[18]=12，ACC 依次 5、12、12", () => {
  const transfer = runSampleLesson({ memory: { 17: 7 } });
  assert.deepEqual(transfer.boundaries.slice(0, 3).map(row => row.acc), SAMPLE_TRANSFER_EXPECTED.accSequence);
  assert.equal(transfer.state.memory[18], SAMPLE_TRANSFER_EXPECTED.memory18);
});

test("逐条指令可单独推进，边界与整体运行一致；初始状态不被污染", () => {
  const initial = createSampleLesson();
  const before = { memory18: initial.memory[18], acc: initial.acc, pc: initial.pc };
  const run = runSampleLesson();
  assert.equal(initial.memory[18], 0, "createSampleLesson 返回的初始状态不被运行改写");
  assert.equal(initial.acc, 0);
  assert.equal(before.memory18, 0);
  const one = runSampleInstructions(createSampleLesson());
  assert.deepEqual(one.boundaries.map(row => row.acc), run.boundaries.map(row => row.acc));
  const check = sampleLessonCheck();
  assert.equal(check.halted, true);
  assert.equal(check.finalState.memory18, 8);
  assert.equal(check.finalState.trap, null);
});
