/**
 * A17 · 实验四（微程序控制器）逐拍索引：微地址、控制字、寄存器与存储写。
 *
 * 为每一拍建立可定位索引：选中表行时可联动到画布上的器件；CPU 原有 24 位控制字
 * 服务端比对保持不变（这里只做前端索引与展示，不参与判分）。
 */
import { addressLabel, decodeControlWord, MICRO_OP_TEXT } from "../cpuLab.js";

/** 由 trace 行推导控制字里各字段的含义（24 位：高 5 位微地址、Q4 判别位、低 24 位控存）。 */

/** 控制字位解码：~CE=0 且 WE=1 才是写（与服务端 decodeControlWord 同一口径）。 */
export function decodeRamWrite(word) {
  if (word == null || !Number.isFinite(Number(word))) return false;
  const decoded = decodeControlWord(Number(word));
  return decoded.ramSelected && decoded.we === 1;
}

export function decodeRamRead(word) {
  if (word == null || !Number.isFinite(Number(word))) return false;
  const decoded = decodeControlWord(Number(word));
  return decoded.ramSelected && decoded.we === 0;
}

/** 一次汇总本拍谁驱动总线、谁被锁存，供表行展开显示。 */
export function summarizeControls(word) {
  if (word == null || !Number.isFinite(Number(word))) return null;
  const decoded = decodeControlWord(Number(word));
  return {
    ramSelected: decoded.ramSelected,
    ramWrite: decoded.ramWrite,
    ramRead: decoded.ramRead,
    loads: decoded.loads,
    aluDrives: decoded.aluDrives,
    swDrives: decoded.swDrives,
    pcLoad: decoded.pcLoad,
    pcIncrement: decoded.pcIncrement,
    branch: decoded.branch,
  };
}

export function cpuTraceIndex(trace = []) {
  return trace.map((row, index) => ({
    index: index + 1,
    microAddress: row.address,
    label: row.label,
    nextLabel: row.nextLabel,
    word: row.word,
    wordBits: Number(row.word).toString(2).padStart(24, "0"),
    microOp: row.microOp ?? MICRO_OP_TEXT[row.address] ?? null,
    opcode: row.opcode ?? null,
    // 存储写：直接按控制字位解码（~CE=0 且 WE=1），不再依赖文案匹配
    ramWrite: decodeRamWrite(row.word),
    ramRead: decodeRamRead(row.word),
    controls: summarizeControls(row.word),
    registers: {
      pc: row.pc ?? null,
      ir: row.ir ?? null,
      acc: row.acc ?? null,
    },
    targets: ["U_uAR", "U_CTRL", "LED0", "T1"],
  }));
}

/** 从表行到画布器件的联动目标：按行内的微地址与控制字定位对应器件。 */
export function cpuTraceRowFocus(row) {
  if (!row) return [];
  const targets = new Set(["U_uAR"]);
  if (row.word != null) targets.add("U_CTRL");
  if (row.label) targets.add("T1");
  return [...targets];
}

/** 校验一条控制字是否与实测一致（24 位），用于报告/表格核对；不替代服务端比对。 */
export function cpuControlWordMatches(actual, expected) {
  if (actual == null || expected == null) return false;
  const a = Number(actual);
  const e = typeof expected === "string" ? parseInt(expected, 2) : Number(expected);
  return Number.isFinite(a) && Number.isFinite(e) && (a & 0xffffff) === (e & 0xffffff);
}

/** 写入地址可核：从 trace 行里找出存储写拍的地址与写入值（若可用）。 */
export function cpuTraceWrites(trace = []) {
  return cpuTraceIndex(trace).filter(row => row.ramWrite).map(row => ({
    index: row.index, microAddress: row.label,
    address: row.microAddress ?? null,
    word: row.wordBits,
  }));
}

export function cpuTraceSearch(trace = [], addressLabelText) {
  const index = cpuTraceIndex(trace);
  return index.filter(row => row.label === addressLabelText || row.microAddress === addressLabelText);
}

export { addressLabel };
