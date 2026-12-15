import assert from "node:assert/strict";
import test from "node:test";
import {
  DATAPATH_FAULT_SAMPLES, datapathCycleColumns, locateFirstDatapathDifference,
  registrySnapshot, evaluateDatapathFaultSamples,
} from "./datapathCycles.js";

const cycle = (micro, patch = {}) => ({
  index: patch.index ?? 1, micro, busFrom: patch.busFrom ?? "SW", bus: patch.bus ?? 2,
  dr1Before: patch.dr1Before ?? 0, dr1After: patch.dr1After ?? 0,
  dr2Before: patch.dr2Before ?? 0, dr2After: patch.dr2After ?? 0,
  arBefore: patch.arBefore ?? 0, arAfter: patch.arAfter ?? 0,
  ramWrite: patch.ramWrite ?? false, ramAfter: patch.ramAfter ?? 0,
});

test("逐拍列：控制开关→总线驱动→锁存结果，同拍多源标冲突", () => {
  const col = datapathCycleColumns(cycle({ swBus: 0, aluBus: 1, ce: 1, we: 0, lddr1: 1, lddr2: 0, ldar: 0 }, { dr1After: 3 }));
  assert.deepEqual(col.drivers, ["SW"]);
  assert.equal(col.conflict, false);
  assert.equal(col.busFrom, "SW");
  assert.equal(col.latched.DR1, 3);
  assert.equal(col.latched.DR2, null);
  const clash = datapathCycleColumns(cycle({ swBus: 0, aluBus: 0, ce: 1, we: 0 }));
  assert.deepEqual(clash.drivers, ["SW", "ALU"]);
  assert.equal(clash.conflict, true);
  assert.equal(clash.busFrom, "冲突");
  assert.equal(datapathCycleColumns(null).index, null);
});

test("缺使能：目的寄存器前后相同，列里不出现锁存值", () => {
  const missing = cycle({ swBus: 0, aluBus: 1, lddr1: 0, lddr2: 0, ldar: 0 }, { dr1Before: 3, dr1After: 3 });
  const col = datapathCycleColumns(missing);
  assert.equal(col.latched.DR1, null);
  assert.equal(col.latched.DR2, null);
  assert.equal(col.latched.AR, null);
  assert.deepEqual(registrySnapshot(missing).dr1, [3, 3]);
});

test("第一处差异定位：按期望列逐拍对照，返回首个不一致拍", () => {
  const cycles = [
    cycle({ swBus: 0, aluBus: 1, lddr1: 0, lddr2: 0 }, { index: 1, bus: 3, dr1After: 3 }),
    cycle({ swBus: 0, aluBus: 1, lddr1: 0, lddr2: 1 }, { index: 2, bus: 2, dr2After: 8 }),
    cycle({ swBus: 1, aluBus: 0, ce: 1, we: 0, lddr1: 1 }, { index: 3, busFrom: "ALU", bus: 11, dr1After: 11 }),
  ];
  const expected = [
    { busFrom: "SW", busValue: 3, dr1After: 3 },
    { busFrom: "SW", busValue: 2, dr2After: 2 },
  ];
  const found = locateFirstDatapathDifference(cycles, expected);
  assert.equal(found.complete, false);
  assert.equal(found.index, 2);
  assert.match(found.problems.join("；"), /DR2 应为 2/);
  assert.equal(locateFirstDatapathDifference(cycles, []).complete, true);
  assert.equal(locateFirstDatapathDifference(cycles, [null, null, null]).complete, true);
  assert.equal(locateFirstDatapathDifference(cycles, [null, null, null, { busFrom: "SW" }]).index, 4, "拍数不够也算第一处差异");
});

test("三类故障样例单独标记，可对实际逐拍判定且不混入主证据", () => {
  assert.deepEqual(DATAPATH_FAULT_SAMPLES.map(item => item.id), ["missing-enable", "two-drivers", "no-write-gate"]);
  const held = cycle({ swBus: 0, aluBus: 1, lddr1: 0, ce: 1, we: 0 }, { dr1Before: 3, dr1After: 3 });
  const clash = cycle({ swBus: 0, aluBus: 0, ce: 1, we: 0 });
  const readGate = cycle({ ce: 0, we: 0, aluBus: 0, swBus: 1, ramWrite: false });
  const result = evaluateDatapathFaultSamples([held, clash, readGate]);
  assert.equal(result["missing-enable"].found, true);
  assert.equal(result["two-drivers"].found, true);
  assert.equal(result["no-write-gate"].found, true);
  assert.match(result["no-write-gate"].note, /未写入/);
  const empty = evaluateDatapathFaultSamples([]);
  assert.equal(empty["missing-enable"].found, false);
});
