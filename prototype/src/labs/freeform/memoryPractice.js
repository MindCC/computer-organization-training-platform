import { readCell } from "./engine.js";

export const MEMORY_PRACTICE_TARGET = Object.freeze({ address: 0x04, value: 0x2d });
export const MEMORY_PRACTICE_QUESTION = "读回时把 SW-BUS 留在 0，开关和 6116 如果在同一根线上输出不同电平，会怎么样？";
export const MEMORY_PRACTICE_OPTIONS = [
  { id: "address", label: "AR 会自动换到下一个地址" },
  { id: "contention", label: "总线发生冲突，数据灯的读数无效" },
  { id: "unchanged", label: "6116 的读数始终有效" },
];
export const MEMORY_PRACTICE_HINTS = [
  "看看 AR 是否记住了目标地址。再想想此时是谁在驱动数据灯。",
  "先用 P2 选址，再用 P1 写入。写完以后，用 P2 重新选址，再让 6116 驱动数据灯。",
];
export function measuredMemoryPracticeRead(run) {
  if (run.labId !== "dsvlab-memory" || run.memoryPracticeAfterP2 == null) return null;
  const { address, value } = MEMORY_PRACTICE_TARGET;
  const write = run.writes.findLast(entry => entry.address === address && entry.p2 > run.memoryPracticeAfterP2);
  if (write?.value !== value || readCell(run.circuit, "RAM1", address) !== value) return null;
  return run.reads.find(entry => entry.address === address && entry.p2 > write.p2 && entry.value === value) ?? null;
}

export function memoryPracticeError(run, answers) {
  if (run.memoryPracticeAfterP2 == null) return "请先完成示例，再开始独立练习。";
  if (!/^[01]{8}$/.test(answers?.bits ?? "")) return "请按 D7 到 D0 填入 8 位灯态。";
  const read = measuredMemoryPracticeRead(run);
  if (!read) return "还没核对到本题的写入和重新选址读回记录。";
  if (answers.bits !== read.value.toString(2).padStart(8, "0")) return "填写的灯态和实测不同，请再看一遍数据灯。";
  return "";
}

export function gradeMemoryCanvas(run, progress, answers = {}) {
  const wiring = run.wiringSource === "manual" && progress.connected === progress.total &&
    !progress.shorted && !run.result.conflicts.length ? 10 : 0;
  const example = 20 * progress.done;
  const read = measuredMemoryPracticeRead(run);
  const operation = read ? 15 : 0;
  const readout = read && answers.bits === read.value.toString(2).padStart(8, "0") ? 10 : 0;
  const diagnosis = run.memoryPracticeAfterP2 != null && answers.diagnosis === "contention" ? 5 : 0;
  const independent = operation + readout + diagnosis;
  return { total: wiring + example + independent, wiring, example, independent, operation, readout, diagnosis };
}
