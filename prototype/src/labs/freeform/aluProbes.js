import { ALU_FUNCTION_ROWS, bitString, hex8, ls181Pair } from "../chips.js";
import { ALU_REPORT_KEYS } from "./courseWorksheet.js";

/**
 * A14 · 实验一实测绑定、逐探针读数与提交前缺填检查。
 *
 * 三个探针分别从同一次实测取数：
 *   低四位 F3～F0、高四位 F7～F4、进位 Cn+4（低有效）。
 * 同时给出 C（无符号进位/借位）与 V（有符号溢出）两个标志，供学生分栏核对。
 */

export const ALU_PROBES = Object.freeze([
  { id: "low", label: "低四位探针", pins: ["LED0", "LED1", "LED2", "LED3"], hint: "F3～F0：从 F3 到 F0 的顺序读灯。" },
  { id: "high", label: "高四位探针", pins: ["LED4", "LED5", "LED6", "LED7"], hint: "F7～F4：从 F7 到 F4 的顺序读灯。" },
  { id: "carry", label: "进位探针", pins: ["LEDC"], hint: "Cn+4：低有效进位输出，灯灭=有进位。" },
]);

/** 把一次实测读数拆成三个探针值；缺位时返回 null。 */
export function aluProbeReading(result) {
  const value = result?.byteValue?.("LED", 8);
  if (value == null || !Number.isFinite(value)) return null;
  const carry = result?.pinValue?.("LEDC", 0);
  const carryBit = carry === 0 ? 1 : carry === 1 ? 0 : null;
  return {
    low: (value & 0x0f).toString(2).padStart(4, "0"),
    high: ((value >> 4) & 0x0f).toString(2).padStart(4, "0"),
    carry: carryBit == null ? null : String(carryBit),
    full: value.toString(2).padStart(8, "0"),
    hex: `0x${value.toString(16).toUpperCase().padStart(2, "0")}`,
  };
}

/** 逐探针读数：每个探针独立给值，便于学生分三次核对，而不是只看整字节。 */
export function aluProbeReadings(result) {
  const reading = aluProbeReading(result);
  if (!reading) return ALU_PROBES.map(probe => ({ ...probe, value: null, text: "尚未取到实测" }));
  return ALU_PROBES.map(probe => {
    if (probe.id === "low") return { ...probe, value: reading.low, text: `F3～F0 = ${reading.low}` };
    if (probe.id === "high") return { ...probe, value: reading.high, text: `F7～F4 = ${reading.high}` };
    return { ...probe, value: reading.carry, text: reading.carry == null ? "Cn+4 未取到" : `Cn+4 = ${reading.carry}（${reading.carry === "1" ? "有进位" : "无进位"}）` };
  });
}

/** C 与 V 分栏：C 看无符号进位/借位，V 看有符号溢出，两者不能互相替代。 */
export function aluFlags({ dr1, dr2, m = 0, index = 0, carryIn = true, carryOut = null } = {}) {
  if (![dr1, dr2].every(value => Number.isInteger(value))) return null;
  const result = ls181Pair({ a: dr1, b: dr2, m, index, carryIn });
  const signA = (dr1 & 0x80) !== 0;
  const signB = (dr2 & 0x80) !== 0;
  const signR = (result.f & 0x80) !== 0;
  const subtracting = m === 0 && index === 6;
  const unsignedCarry = carryOut == null ? (dr1 + dr2 > 0xff) : carryOut;
  // 有符号溢出：同号相加得异号；减法为被减数与结果的符号不同且减数与被减数异号
  const overflow = subtracting
    ? (signA !== signB) && (signR !== signA)
    : (signA === signB) && (signR !== signA);
  return {
    c: unsignedCarry,
    v: overflow,
    cText: `C=${unsignedCarry ? 1 : 0}（${subtracting ? "无符号借位" : "无符号进位"}）`,
    vText: `V=${overflow ? 1 : 0}（${overflow ? "有符号溢出" : "无符号溢出" }）`,
    f: result.f,
    fText: bitString(result.f),
    hex: hex8(result.f),
  };
}

/** 33 个填写项的清单：与 ALU_REPORT_KEYS 一一对应。 */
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

/** 以同一台 181 级联复算一组读数。 */
export function aluProbeExpectation(reading, machine = "logic") {
  if (!reading) return null;
  return ls181Pair({
    a: reading.dr1, b: reading.dr2,
    m: machine === "logic" ? 1 : 0,
    index: reading.index, carryIn: reading.carryIn,
  });
}

export { ALU_REPORT_KEYS };