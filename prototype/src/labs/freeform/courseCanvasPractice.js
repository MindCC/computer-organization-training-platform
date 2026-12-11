import { bitString, hex8 } from "../chips.js";
import { ALU_REPORT_KEYS } from "./courseWorksheet.js";
import {
  MEMORY_PRACTICE_HINTS, MEMORY_PRACTICE_OPTIONS, MEMORY_PRACTICE_QUESTION, MEMORY_PRACTICE_TARGET, gradeMemoryCanvas,
  measuredMemoryPracticeRead, memoryPracticeError,
} from "./memoryPractice.js";

export const EMPTY_PRACTICE = Object.freeze({ bits: "", explanation: "", diagnosis: "", hintLevel: 0, checked: false });

export const COURSE_CANVAS_PRACTICE = {
  "dsvlab-alu": {
    title: "换一组数据做加法",
    task: "把 3FH 存入 DR1，把 13H 存入 DR2。求这两个数的和，不加额外进位，再从 F7 到 F0 读灯。",
    field: "实测灯态（F7 到 F0）", digits: 8,
    devices: [["DR1", "DR1"], ["DR2", "DR2"], ["P1", "P1"], ["P2", "P2"], ["SWALU", "ALU-BUS"]],
    hints: ["先确认两个寄存器都显示了题目给定的值，再把总线交给运算器。", "在运算器功能表中找到 A+B 一行，再确认 M 和 Cn 的方向。"],
    question: "如果数据开关和 ALU 同时向总线输出不同电平，读灯前该怎么处理？",
    options: [["clock", "再点一次 P1"], ["isolate", "关闭数据开关的总线输出，保留 ALU 输出"], ["reverse", "把灯的位序倒过来读"]],
    correct: "isolate",
  },
  "dsvlab-memory": {
    title: "写入新地址并读回",
    task: `在当前画布把 ${hex8(MEMORY_PRACTICE_TARGET.value)}H 写入 ${hex8(MEMORY_PRACTICE_TARGET.address)}H，重新选址后从数据灯读回。`,
    field: "实测灯态（D7 到 D0）", digits: 8,
    devices: [["AR", "地址寄存器"], ["P1", "P1"], ["P2", "P2"], ["SWE", "SW-BUS"]],
    hints: MEMORY_PRACTICE_HINTS, question: MEMORY_PRACTICE_QUESTION,
    options: MEMORY_PRACTICE_OPTIONS.map(({ id, label }) => [id, label]), correct: "contention",
  },
  "dsvlab-datapath": {
    title: "用一个周期把数据送入 DR2",
    task: "从数据开关把 2AH 送入 DR2，点击 Start 执行一个周期。保持 DR1、AR 和存储器的内容，按 D7 到 D0 记录本拍数据。",
    field: "本拍灯态（D7 到 D0）", digits: 8,
    devices: [["DR2", "DR2"], ["SWDR2", "LDDR2"], ["SWEN_S", "数据开关使能"], ["T1", "Start"]],
    hints: ["先找这一拍的数据来源和唯一需要改动的寄存器。", "让数据开关驱动总线，只让 DR2 锁存，把 6116 和运算器留在本拍的数据通路之外。"],
    question: "数据开关已经把值送到总线，点 Start 后 DR2 仍是旧值。应先核对哪个控制信号？",
    options: [["ldar", "LDAR"], ["lddr2", "LDDR2"], ["cn", "Cn"]],
    correct: "lddr2",
  },
  "dsvlab-cpu": {
    title: "观察保留操作码的分支",
    task: "在微地址 03，用 IR7～IR5 输入保留编码 100，逐拍点 Start，观察分支入口并继续走回 02。",
    field: "实测分支入口（两位八进制）", digits: 2, octal: true,
    devices: [["U_uAR", "微地址寄存器"], ["IR2", "IR7"], ["IR1", "IR6"], ["IR0", "IR5"], ["T1", "Start"]],
    hints: ["先让微地址走到 03，再改变判别电路的三个输入位。", "看从 03 到哪里，而后继续单步，直到微地址回到 02。"],
    question: "为什么改变 IR7～IR5 会影响从 03 出发的分支？",
    options: [["clock", "开关改变了节拍器的速度"], ["clear", "开关把微地址寄存器清零"], ["dispatch", "判别电路在该步使用操作码选择后继地址"]],
    correct: "dispatch",
  },
};

function practiceReadout(run) {
  if (!run.practiceStart) return null;
  if (run.labId === "dsvlab-memory") {
    const read = measuredMemoryPracticeRead(run);
    return read ? bitString(read.value) : null;
  }
  if (run.labId === "dsvlab-alu") return run.aluPracticeOutput == null ? null : bitString(run.aluPracticeOutput);
  if (run.labId === "dsvlab-datapath") {
    const cycle = run.cycles.slice(run.practiceStart.cycles).find(row =>
      row.busFrom === "SW" && row.bus === 0x2a && row.dr2After === 0x2a &&
      row.dr1After === row.dr1Before && row.arAfter === row.arBefore &&
      row.micro.lddr2 === 1 && row.micro.lddr1 === 0 && row.micro.ldar === 0 && !row.ramWrite);
    return cycle ? bitString(cycle.bus) : null;
  }
  const trace = run.trace.slice(run.practiceStart.trace);
  const step = trace.find((row, index) => row.label === "03" && row.opcode === 0b100 && row.nextLabel === "14" &&
    trace[index + 1]?.label === "14" && trace[index + 1]?.nextLabel === "15" &&
    trace[index + 2]?.label === "15" && trace[index + 2]?.nextLabel === "02");
  return step?.nextLabel ?? null;
}

export function coursePracticeError(run, answers) {
  if (run.labId === "dsvlab-memory") return memoryPracticeError(run, answers);
  const task = COURSE_CANVAS_PRACTICE[run.labId];
  if (answers.bits.length !== task.digits) return `请填写 ${task.digits} 位实测结果。`;
  const readout = practiceReadout(run);
  if (readout === null) return "还没核对到本题要求的独立操作记录。";
  return answers.bits === readout ? "" : "填写的结果和本次画布实测不同。";
}

export function courseWiringPoints(run, progress) {
  return run.wiringSource === "manual" && progress.connected === progress.total &&
    !progress.shorted && !run.result.conflicts.length ? 10 : 0;
}

export function gradeCourseCanvas(run, progress, answers) {
  if (run.labId === "dsvlab-memory") return gradeMemoryCanvas(run, progress, answers.memoryPractice);
  const practice = answers.independentPractice ?? {};
  const task = COURSE_CANVAS_PRACTICE[run.labId];
  const wiring = courseWiringPoints(run, progress);
  const measured = practiceReadout(run);
  const operation = measured !== null ? 15 : 0;
  const readout = measured !== null && practice.bits === measured ? 10 : 0;
  const diagnosis = run.practiceStart && practice.diagnosis === task.correct ? 5 : 0;
  const independent = operation + readout + diagnosis;
  let example = 60;
  let table;
  if (run.labId === "dsvlab-alu") {
    const expected = Object.fromEntries(Object.entries(run.readings).map(([key, row]) => [`alu-${key}`, bitString(row.f)]));
    expected["alu-subtraction"] = bitString(run.subtraction);
    const correct = ALU_REPORT_KEYS.filter(key => answers.tableEntries?.[key] === expected[key]).length;
    table = { correct, total: ALU_REPORT_KEYS.length, points: Math.round(correct * 30 / ALU_REPORT_KEYS.length) };
    example = 30 + table.points;
  }
  return { total: wiring + example + independent, wiring, example, independent, operation, readout, diagnosis, ...(table ? { table } : {}) };
}
