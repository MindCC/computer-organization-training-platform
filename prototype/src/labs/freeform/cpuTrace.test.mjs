import assert from "node:assert/strict";
import test from "node:test";
import {
  cpuTraceIndex, cpuTraceRowFocus, cpuControlWordMatches, cpuTraceWrites, cpuTraceSearch,
} from "./cpuTrace.js";

// 控制字位：17=~CE, 16=WE。写拍必须 ~CE=0 且 WE=1；读拍 ~CE=0 且 WE=0。
function controlWord({ ce = 1, we = 0, loads = 0 } = {}) {
  let word = 0;
  word |= (ce & 1) << 17;
  word |= (we & 1) << 16;
  word |= loads;
  return word;
}

const trace = [
  { address: 1, label: "01", nextLabel: "02", word: controlWord({ ce: 0, we: 0 }), microOp: "取指", opcode: 0 },
  { address: 6, label: "06", nextLabel: "07", word: controlWord({ ce: 0, we: 1 }), microOp: "写存储", opcode: 2 },
  { address: 7, label: "07", nextLabel: "10", word: controlWord({ ce: 1, we: 0 }), microOp: "取指", opcode: 2 },
];

test("逐拍索引：微地址、24 位控制字、后继与读写标记", () => {
  const rows = cpuTraceIndex(trace);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].index, 1);
  assert.equal(rows[0].label, "01");
  assert.equal(rows[0].wordBits.length, 24);
  assert.equal(rows[1].ramWrite, true, "~CE=0 且 WE=1 的拍被标记为写");
  assert.equal(rows[0].ramWrite, false, "~CE=0 且 WE=0 是读，不是写");
  assert.equal(rows[0].ramRead, true);
  assert.equal(rows[2].ramSelected, undefined);
  assert.deepEqual(rows[0].targets, ["U_uAR", "U_CTRL", "LED0", "T1"]);
  assert.deepEqual(cpuTraceIndex([]), []);
});

test("行联动目标：微地址与控制字器件可定位", () => {
  const rows = cpuTraceIndex(trace);
  assert.deepEqual(cpuTraceRowFocus(rows[0]), ["U_uAR", "U_CTRL", "T1"]);
  assert.deepEqual(cpuTraceRowFocus(null), []);
  assert.deepEqual(cpuTraceRowFocus({ label: "", word: null }), ["U_uAR"]);
});

test("控制字 24 位比对：字面量一致才算相同", () => {
  assert.equal(cpuControlWordMatches(0b101000001111000000000001, "101000001111000000000001"), true);
  assert.equal(cpuControlWordMatches(0b101000001111000000000001, 0b101000001111000000000001), true);
  assert.equal(cpuControlWordMatches(0b101000001111000000000001, "101000001111000000000000"), false);
  assert.equal(cpuControlWordMatches(null, "0"), false);
  assert.equal(cpuControlWordMatches(undefined, undefined), false);
});

test("写入地址可核：只返回存储写拍", () => {
  const writes = cpuTraceWrites(trace);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].microAddress, "06");
  assert.equal(writes[0].word, controlWord({ ce: 0, we: 1 }).toString(2).padStart(24, "0"));
});

test("按微地址检索 trace 行", () => {
  assert.equal(cpuTraceSearch(trace, "07").length, 1);
  assert.equal(cpuTraceSearch(trace, "06")[0].label, "06");
  assert.equal(cpuTraceSearch(trace, "99").length, 0);
});
