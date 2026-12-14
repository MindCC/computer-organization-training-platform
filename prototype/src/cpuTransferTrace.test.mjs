import test from "node:test";
import assert from "node:assert/strict";
import { assembleEdu16, createEdu16State, stepMicro } from "./cpuSimulator.js";

/**
 * 取程序里第 index 条指令（0 基）的 execute 阶段 trace。
 * 逐步推进；每遇到 write-back 视为一条指令结束，再进入下一条。
 */
function executeTraceOf(program, index = 0, setup = {}) {
  let state = createEdu16State({ program: assembleEdu16(program), ...setup });
  let finished = 0;
  for (let guard = 0; guard < 400; guard += 1) {
    const step = stepMicro(state);
    state = step.state;
    if (step.trace?.phase === "execute" && finished === index) {
      return { trace: step.trace, state };
    }
    if (step.trace?.phase === "write-back") finished += 1;
  }
  throw new Error("未到达目标指令的 execute 阶段");
}

test("A04-1 LOAD 的 execute 传送应为 MDR→ACC，而不是笼统的 ALU 通路", () => {
  const { trace } = executeTraceOf("LOAD 16", 0, { memory: { 16: 9 } });
  assert.deepEqual(trace.activeTransfers, ["MDR→ACC"]);
  assert.ok(!trace.activeTransfers.includes("MDR/ACC→ALU"), "LOAD 不经过 ALU");
});

test("A04-2 ADD 的 execute 传送应包含 ACC、MDR 进 ALU 再回 ACC", () => {
  const { trace } = executeTraceOf("LOAD 16\nADD 17", 1, { memory: { 16: 6, 17: 1 } });
  assert.deepEqual(trace.activeTransfers, ["ACC→ALU", "MDR→ALU", "ALU→ACC"]);
});

test("A04-3 STORE 的 execute 传送应为 ACC→M[MAR]", () => {
  const { trace, state } = executeTraceOf("LOAD 16\nSTORE 18", 1, { memory: { 16: 5 } });
  assert.deepEqual(trace.activeTransfers, ["ACC→M(MAR)"]);
  assert.equal(state.memory[18], 5, "写入仍然发生");
});

test("A04-4 HALT 的 execute 不发送算术传送", () => {
  const { trace, state } = executeTraceOf("HALT", 0);
  assert.deepEqual(trace.activeTransfers, []);
  assert.equal(state.halted, true);
});

test("A04-5 跳转只在真正采用时写 PC；未采用不记传送", () => {
  const taken = executeTraceOf("LOAD 16\nJMP 32", 1, { memory: { 16: 1 } });
  assert.deepEqual(taken.trace.activeTransfers, ["IR.address→PC"]);

  // ACC 非 0：JZ 不采用，PC 不应被改写，也不产生传送
  const notTaken = executeTraceOf("LOAD 16\nJZ 32", 1, { memory: { 16: 1 } });
  assert.deepEqual(notTaken.trace.activeTransfers, []);
});

test("A04-6 取值与操作数阶段仍保留真实传送", () => {
  const state = createEdu16State({ program: assembleEdu16("LOAD 16\nHALT"), memory: { 16: 9 } });
  const fetch = stepMicro(state);
  assert.deepEqual(fetch.trace.activeTransfers, ["PC→MAR"]);
  const read = stepMicro(fetch.state);
  assert.deepEqual(read.trace.activeTransfers, ["M(MAR)→MDR"]);
});