import assert from "node:assert/strict";
import test from "node:test";
import { ALU_REPORT_KEYS } from "./courseWorksheet.js";
import { ALU_PROBES, aluFieldKeys, aluProbeReading, aluReportFields, missingAluFields, aluFieldsMatchProbes } from "./aluProbes.js";

const filled = () => Object.fromEntries(ALU_REPORT_KEYS.map(key => [key, "10100101"]));

test("33 个填写项与 ALU_REPORT_KEYS 同长同序，覆盖 16 行 × 2 列 + 减法", () => {
  const fields = aluReportFields();
  assert.equal(fields.length, 33);
  assert.deepEqual(fields.map(field => field.key), ALU_REPORT_KEYS);
  assert.deepEqual(aluFieldKeys(), ALU_REPORT_KEYS);
  assert.equal(fields.filter(field => field.column === "arithmetic").length, 16);
  assert.equal(fields.filter(field => field.column === "logic").length, 16);
  assert.equal(fields.filter(field => field.column === "subtraction").length, 1);
  assert.equal(new Set(fields.map(field => field.key)).size, 33);
});

test("三个探针分别绑定低四位、高四位与进位，同一次实测拼出完整灯态", () => {
  const result = {
    byteValue: (prefix) => prefix === "LED" ? 0x65 : null,
    pinValue: (id) => id === "LEDC" ? 1 : null,
  };
  const reading = aluProbeReading(result);
  assert.deepEqual(reading, { low: "0101", high: "0110", carry: "0", full: "01100101" });
  assert.deepEqual(ALU_PROBES.map(p => p.id), ["low", "high", "carry"]);
  assert.equal(aluProbeReading(null), null);
  assert.equal(aluProbeReading({ byteValue: () => null, pinValue: () => null }), null);
});

test("缺填位置只列空值或位数不足的格子，且不泄漏结果", () => {
  const entries = filled();
  delete entries["alu-0-3"];
  entries["alu-1-7"] = "1010";
  const missing = missingAluFields(entries);
  assert.deepEqual(missing.map(field => field.key), ["alu-0-3", "alu-1-7"]);
  for (const field of missing) {
    assert.ok(!("value" in field) && !("answer" in field), "缺填项不得携带答案字段");
    assert.match(field.label, /算术输出|逻辑输出|减法灯态/);
  }
  assert.equal(missingAluFields(filled()).length, 0);
});

test("提交前检查：缺填优先；填满且与探针一致才通过", () => {
  const entries = filled();
  delete entries["alu-subtraction"];
  const partial = aluFieldsMatchProbes(entries, filled());
  assert.equal(partial.ok, false);
  assert.deepEqual(partial.missing.map(field => field.key), ["alu-subtraction"]);

  assert.equal(aluFieldsMatchProbes(filled(), filled()).ok, true);
  assert.equal(aluFieldsMatchProbes(filled(), null).ok, true, "探针值缺失时只查缺填");
  const wrong = filled();
  wrong["alu-0-0"] = "00000000";
  const mismatch = aluFieldsMatchProbes(wrong, filled());
  assert.equal(mismatch.ok, false);
  assert.deepEqual(mismatch.mismatched.map(field => field.key), ["alu-0-0"]);
});
