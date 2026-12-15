/**
 * A12 · 交叉章样板课夹具（EDU16 教学机，独立于实验四的微程序控制器模型）。
 *
 * 机器定义：EDU16，16 位字长，8 位地址，十进制地址，字节寻址；本夹具单独标明机器、
 * 指令集、位宽、地址单位与复位状态，避免和实验四（微指令模型）混用。
 *
 * 固定初值：M[16]=5、M[17]=3、M[18]=0、M[19]=0、ACC=0、PC=0。
 * 程序：LOAD 16 / ADD 17 / STORE 18 / HALT
 *   - 正常：指令完成后 ACC 依次 5、8、8，STORE 写 M[18]=8，HALT 停机且无额外写。
 *   - 错写地址：STORE 18 → STORE 19，ACC 正确但 M[18] 未变，M[19] 被写。
 *   - 独立迁移：恢复 STORE 18，改 M[17]=7，期望 M[18]=12。
 */
import { assembleEdu16, createEdu16State, runEdu16, executeInstruction } from "../../cpuSimulator.js";

export const SAMPLE_MACHINE = Object.freeze({
  name: "EDU16",
  wordBits: 16,
  addressBits: 8,
  addressUnit: "byte",
  instructionSet: "LOAD/ADD/STORE/HALT",
  resetState: { pc: 0, acc: 0, memory: { 16: 5, 17: 3, 18: 0, 19: 0 } },
});

export const SAMPLE_SOURCE = "LOAD 16\nADD 17\nSTORE 18\nHALT";
export const SAMPLE_FAULT_SOURCE = "LOAD 16\nADD 17\nSTORE 19\nHALT";

export function createSampleLesson({ source = SAMPLE_SOURCE, memory = {} } = {}) {
  const initialMemory = { ...SAMPLE_MACHINE.resetState.memory, ...memory };
  const program = assembleEdu16(source);
  return createEdu16State({ program, memory: initialMemory, pc: 0, acc: 0 });
}

/** 逐指令执行，返回每条指令完成边界上的 ACC 与内存关键格。 */
export function runSampleInstructions(state, { maxInstructions = 20 } = {}) {
  let current = state;
  const boundaries = [];
  let guard = 0;
  while (!current.halted && !current.trap && guard < maxInstructions) {
    const step = executeInstruction(current);
    current = step.state;
    boundaries.push({
      instructionCount: current.instructionCount,
      acc: current.acc,
      mem18: current.memory[18],
      mem19: current.memory[19],
      pc: current.pc,
      halted: Boolean(current.halted),
      trap: current.trap ?? null,
    });
    guard += 1;
  }
  return { state: current, boundaries };
}

export function runSampleLesson(options = {}) {
  const initial = createSampleLesson(options);
  return { initial, ...runSampleInstructions(initial) };
}

/** 正常样板：③ 条指令后 ACC/ M[18] 的预测答案，提交预测前由界面隐藏。 */
export const SAMPLE_EXPECTED = Object.freeze({
  accAfterThird: 8,
  memory18: 8,
  memory19: 0,
  accSequence: [5, 8, 8],
});

/** 独立迁移：M[17]=7 → 期望 M[18]=12（ACC 依次 5、12、12）。 */
export const SAMPLE_TRANSFER_EXPECTED = Object.freeze({ memory18: 12, accSequence: [5, 12, 12] });

export function sampleLessonCheck(options = {}) {
  const run = runSampleLesson(options);
  const { boundaries, state } = run;
  return {
    machine: SAMPLE_MACHINE,
    boundaries,
    finalState: { acc: state.acc, memory18: state.memory[18], memory19: state.memory[19], halted: state.halted, trap: state.trap ?? null },
    accSequence: boundaries.map(row => row.acc),
    halted: Boolean(state.halted),
  };
}
