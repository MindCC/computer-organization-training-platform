import assert from "node:assert/strict";
import test from "node:test";
import {
  DUAL_PORT_VERSION, createDualPortState, dualPortCellsUnchanged, dualPortCycle,
  dualPortRead, restoreDualPort, dualPortSnapshot, clampAddress,
  replayDualPort, dualPortRows,
} from "./dualPortMemory.js";

test("双端口同拍各读各的：A 端与 B 端读同一份旧快照的各自地址", () => {
  const state = createDualPortState({ cells: { 0x01: 0x20, 0x02: 0x08 }, addressA: 0x01, addressB: 0x02 });
  const result = dualPortCycle(state);
  assert.equal(result.readA, 0x20);
  assert.equal(result.readB, 0x08);
  assert.equal(result.conflict, false);
  assert.deepEqual(result.state.cells, { 0x01: 0x20, 0x02: 0x08 });
});

test("A 端写入与 B 端同址按约定报冲突；写到另一地址时 B 端读到的是旧快照", () => {
  const state = createDualPortState({ cells: { 0x04: 0x09, 0x02: 0x08 }, addressA: 0x04, addressB: 0x04, weA: 1 });
  const conflicted = dualPortCycle(state, { valueA: 0x2d });
  assert.equal(conflicted.conflict, true, "同址读写按约定报告冲突，不写入");
  assert.equal(conflicted.state.cells[0x04], 0x09);
  const other = createDualPortState({ cells: { 0x04: 0x09, 0x02: 0x08 }, addressA: 0x04, addressB: 0x02, weA: 1 });
  const result = dualPortCycle(other, { valueA: 0x2d });
  assert.equal(result.conflict, false);
  assert.equal(result.readA, 0x09, "A 端读的是写前的旧值");
  assert.equal(result.readB, 0x08);
  assert.equal(result.state.cells[0x04], 0x2d);
  assert.deepEqual(result.state.writes, [{ address: 4, value: 0x2d, cycle: 1 }]);
  const next = dualPortCycle(result.state, { weA: 0, addressA: 0x04, addressB: 0x04 });
  assert.equal(next.readA, 0x2d);
  assert.equal(next.readB, 0x2d);
});

test("同址双写报告冲突且不写入任何一端", () => {
  const state = createDualPortState({ cells: { 0x04: 0x09 }, addressA: 0x04, addressB: 0x04, weA: 1 });
  const before = { ...state.cells };
  const result = dualPortCycle(state, { addressB: 0x04, valueA: 0x2d });
  assert.equal(result.conflict, true);
  assert.match(result.conflictReason, /同一地址同一拍.*冲突/);
  assert.ok(dualPortCellsUnchanged(before, result.state.cells), "冲突后存储器必须保持原状");
  assert.equal(result.state.conflicts, 1);
  assert.equal(result.state.writes.length, 0);
  assert.equal(result.wrote, null);
  assert.equal(result.readA, 0x09);
});

test("B 端只读：写使能只来自 A 端，B 端不会写", () => {
  const state = createDualPortState({ cells: { 0x01: 0x20 }, addressA: 0x01, addressB: 0x01, weA: 1 });
  const result = dualPortCycle(state, { addressB: 0x01, valueA: 0x11 });
  assert.equal(result.conflict, true, "同址时 A 写与 B 读按约定报告冲突");
  const other = createDualPortState({ cells: { 0x01: 0x20 }, addressA: 0x01, addressB: 0x02, weA: 1 });
  const written = dualPortCycle(other, { addressA: 0x01, addressB: 0x02, valueA: 0x11 });
  assert.equal(written.conflict, false);
  assert.equal(written.state.cells[0x01], 0x11);
  assert.equal(written.state.cells[0x02], undefined);
});

test("同址但只读：A、B 都读到同一值，不算冲突", () => {
  const state = createDualPortState({ cells: { 0x03: 0x40 }, addressA: 0x03, addressB: 0x03, weA: 0 });
  const result = dualPortCycle(state, { addressA: 0x03, addressB: 0x03, weA: 0 });
  assert.equal(result.conflict, false);
  assert.equal(result.readA, 0x40);
  assert.equal(result.readB, 0x40);
  assert.equal(result.state.conflicts, 0);
});

test("地址按低 8 位归一，越界与非法输入不抛出", () => {
  assert.equal(clampAddress(0x1ff), 0xff);
  assert.equal(clampAddress(-1), 0xff);
  assert.equal(clampAddress(NaN), 0);
  assert.equal(clampAddress("abc"), 0, "非数值串按 0 处理，不抛出");
  assert.equal(clampAddress("4"), 4);
  const state = createDualPortState({ cells: { 0x02: 0x08 } });
  const result = dualPortRead(state, "B", 0x02);
  assert.deepEqual(result, { port: "B", address: 2, value: 0x08 });
});

test("带版本快照可恢复，旧版（无版本）按 single-port 打开不误认", () => {
  const state = createDualPortState({ cells: { 0x04: 0x09 }, addressA: 0x04, addressB: 0x02, weA: 1 });
  const written = dualPortCycle(state, { valueA: 0x2d }).state;
  const snapshot = dualPortSnapshot(written);
  assert.equal(snapshot.version, DUAL_PORT_VERSION);
  const restored = restoreDualPort(snapshot);
  assert.equal(restored.version, DUAL_PORT_VERSION);
  assert.deepEqual(restored.cells, written.cells);
  assert.deepEqual(restored.writes, written.writes);
  assert.equal(restoreDualPort({ cells: { 0x01: 0x20 } }), null, "旧存档没有双端口版本，按 single-port 处理");
  assert.equal(restoreDualPort(null), null);
});

test("回放动作序列与出表：逐拍行包含两端读值、写入与冲突", () => {
  const actions = [
    { type: "dual-set", addressA: 0x01, addressB: 0x02, weA: 0 },
    { type: "dual-read" },
    { type: "dual-set", addressA: 0x01, addressB: 0x02, weA: 1 },
    { type: "dual-read", valueA: 0x11 },
    { type: "dual-set", addressA: 0x01, addressB: 0x01, weA: 1 },
    { type: "dual-read", valueA: 0x12 },
  ];
  const state = replayDualPort(actions, { 0x01: 0x20, 0x02: 0x08 });
  const rows = dualPortRows(state);
  assert.equal(state.cells[0x01], 0x11);
  assert.equal(rows.length, 3);
  assert.match(rows[0].text, /A 01H→20H · B 02H→08H/);
  assert.match(rows[1].text, /A 写 11H/);
  assert.equal(rows[2].conflict, true);
  assert.match(rows[2].text, /同址冲突，未写入/);
  assert.equal(replayDualPort([{ type: "unknown" }]), null, "未知动作拒绝回放");
});

test("逐拍记录保留两端读值与冲突标记，供出表与回放", () => {
  let state = createDualPortState({ cells: { 0x01: 0x20, 0x02: 0x08 } });
  state = dualPortCycle(state, { addressA: 0x01, addressB: 0x02, weA: 0 }).state;
  state = dualPortCycle(state, { addressA: 0x01, addressB: 0x02, weA: 1, valueA: 0x11 }).state;
  state = dualPortCycle(state, { addressA: 0x01, addressB: 0x01, weA: 1, valueA: 0x12 }).state;
  assert.equal(state.reads.length, 3);
  assert.deepEqual(state.reads.map(row => row.conflict), [false, false, true]);
  assert.deepEqual(state.reads.map(row => row.write), [null, 0x11, null]);
  assert.equal(state.writes.length, 1);
  assert.equal(state.cells[0x01], 0x11);
});
