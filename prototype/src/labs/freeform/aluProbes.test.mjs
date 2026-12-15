import assert from "node:assert/strict";
import test from "node:test";
import { ALU_REPORT_KEYS } from "./courseWorksheet.js";
import {
  ALU_PROBES, aluProbeReading, aluProbeReadings, aluFlags,
  aluFieldKeys, aluReportFields, missingAluFields, aluFieldsMatchProbes,
} from "./aluProbes.js";

const filled = () => Object.fromEntries(ALU_REPORT_KEYS.map(key => [key, "10100101"]));
const result = (value, carry = 1) => ({
  byteValue: prefix => prefix === "LED" ? value : null,
  pinValue: id => id === "LEDC" ? carry : null,
});

test("33 个填写项与 ALU_REPORT_KEYS 同长同序", () => {
  const fields = aluReportFields();
  assert.equal(fields.length, 33);
  assert.deepEqual(fields.map(field => field.key), ALU_REPORT_KEYS);
  assert.deepEqual(aluFieldKeys(), ALU_REPORT_KEYS);
  assert.equal(fields.filter(f => f.column === "arithmetic").length, 16);
  assert.equal(fields.filter(f => f.column === "logic").length, 16);
  assert.equal(fields.filter(f => f.column === "subtraction").length, 1);
});

test("三探针各自独立取数：低四位、高四位、进位", () => {
  assert.deepEqual(ALU_PROBES.map(p => p.id), ["low", "high", "carry"]);
  const reading = aluProbeReading(result(0x65, 1));
  assert.deepEqual({ low: reading.low, high: reading.high, carry: reading.carry }, { low: "0101", high: "0110", carry: "0" });
  const probes = aluProbeReadings(result(0x65, 1));
  assert.equal(probes.length, 3);
  assert.match(probes[0].text, /F3～F0 = 0101/);
  assert.match(probes[1].text, /F7～F4 = 0110/);
  assert.match(probes[2].text, /Cn\+4 = 0（无进位）/);
  assert.deepEqual(aluProbeReadings(null).map(p => p.value), [null, null, null]);
});

test("C 与 V 分栏：进位与有符号溢出互不替代", () => {
  // 65H - A7H：无符号需借位（C=0），补码运算超出有符号范围（V=1）
  const sub = aluFlags({ dr1: 0x65, dr2: 0xa7, m: 0, index: 6, carryIn: true, carryOut: false });
  assert.equal(sub.c, false);
  assert.match(sub.cText, /无符号借位/);
  assert.equal(sub.v, true, "65H−A7H 有符号溢出");
  assert.equal(sub.hex, "BE");
  // 正数相加不溢出
  const add = aluFlags({ dr1: 0x10, dr2: 0x20, m: 0, index: 9, carryIn: true, carryOut: false });
  assert.equal(add.v, false);
  assert.equal(add.c, false);
  assert.equal(aluFlags({ dr1: null, dr2: 1 }), null);
});

test("缺填只给位置与标签，不泄漏结果", () => {
  const entries = filled();
  delete entries["alu-0-3"];
  entries["alu-1-7"] = "1010";
  const missing = missingAluFields(entries);
  assert.deepEqual(missing.map(f => f.key), ["alu-0-3", "alu-1-7"]);
  for (const field of missing) assert.ok(!("value" in field) && !("answer" in field));
  assert.equal(missingAluFields(filled()).length, 0);
});

test("提交前检查：缺填优先，填满后才比对探针", () => {
  const entries = filled();
  delete entries["alu-subtraction"];
  assert.deepEqual(aluFieldsMatchProbes(entries, filled()).missing.map(f => f.key), ["alu-subtraction"]);
  assert.equal(aluFieldsMatchProbes(filled(), filled()).ok, true);
  assert.equal(aluFieldsMatchProbes(filled(), null).ok, true);
  const wrong = { ...filled(), "alu-0-0": "00000000" };
  assert.deepEqual(aluFieldsMatchProbes(wrong, filled()).mismatched.map(f => f.key), ["alu-0-0"]);
});