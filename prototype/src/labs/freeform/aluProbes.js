import { ALU_FUNCTION_ROWS, ls181Pair } from "../chips.js";
import { ALU_REPORT_KEYS } from "./courseWorksheet.js";

/**
 * A14 · 实验一（运算器组成）实测绑定与提交前缺填检查。
 *
 * 同一组读数由三个探针共同绑定到同一次实测：
 *   - 低四位：F3～F0
 *   - 高四位：F7～F4
 *   - 进位：Cn+4（低有效进位输出）
 * 核对 33 个填写项：16 行 × 2 列（算术/逻辑）+ 减法 1 格。
 * 注意：缺填检查不返回运算结果，不在独立题阶段泄漏答案。
 */

export const ALU_PROBES = Object.freeze([
  { id: "low", label: "低四位探针", pins: ["LED0", "LED1", "LED2", "LED3"] },
  { id: "high", label: "高四位探针", pins: ["LED4", "LED5", "LED6", "LED7"] },
  { id: "carry", label: "进位探针", pins: ["LEDC"] },
]);

/** 把一次实测读数拆成三个探针值；缺位时返回 null。 */
export function aluProbeReading(result) {
  const value = result?.byteValue?.("LED", 8);
  if (value == null || !Number.isFinite(value)) return null;
  const carry = result?.pinValue?.("LEDC", 0);
  return {
    low: (value & 0x0f).toString(2).padStart(4, "0"),
    high: ((value >> 4) & 0x0f).toString(2).padStart(4, "0"),
    carry: carry === 0 ? "1" : carry === 1 ? "0" : null,
    full: value.toString(2).padStart(8, "0"),
  };
}

/** 33 个填写项的清单：与 ALU_REPORT_KEYS 一一对应，标签来自同一行定义。 */
export function aluReportFields() {
  return [
    ...ALU_FUNCTION_ROWS.flatMap((row, index) => [
      { key: `alu-0-${index}`, row: row.code, column: "arithmetic", label: `${row.code} 算术输出` },
      { key: `alu-1-${index}`, row: row.code, column: "logic", label: `${row.code} 逻辑输出` },
    ]),
    { key: "alu-subtraction", row: "65H−A7H", column: "subtraction", label: "减法灯态" },
  ];
}

/** 缺填位置：只返回清单里尚未填或位数不足的格子，不返回任何结果。 */
export function missingAluFields(entries = {}) {
  return aluReportFields().filter(field => !/^[01]{8}$/.test(entries[field.key] ?? ""));
}

/** 缺填清单必须与 ALU_REPORT_KEYS 同长同序（防止两处各写一份 33 项清单漂移）。 */
export function aluFieldKeys() {
  return aluReportFields().map(field => field.key);
}

/** 提交前检查：缺填优先，其次对照探针读数（探针值为空时只查缺填）。 */
export function aluFieldsMatchProbes(entries = {}, expected = null) {
  const missing = missingAluFields(entries);
  if (missing.length) return { ok: false, missing, mismatched: [] };
  if (!expected) return { ok: true, missing: [], mismatched: [] };
  const mismatched = aluReportFields().filter(field => entries[field.key] !== expected[field.key]);
  return { ok: mismatched.length === 0, missing: [], mismatched };
}

/** 以同一台 181 级联复算一组读数，供探针/表格核对。 */
export function aluProbeExpectation(reading, machine = "logic") {
  if (!reading) return null;
  return ls181Pair({
    a: reading.dr1, b: reading.dr2,
    m: machine === "logic" ? 1 : 0,
    index: reading.index, carryIn: reading.carryIn,
  });
}

export { ALU_REPORT_KEYS };
