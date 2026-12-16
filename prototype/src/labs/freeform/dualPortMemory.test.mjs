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

test("A 端写入、B 端同址只读：正常写入，B 端同拍读到写前旧值", () => {
  const state = createDualPortState({ cells: { 0x04: 0x09, 0x02: 0x08 }, addressA: 0x04, addressB: 0x04, weA: 1 });
  const conflicted = dualPortCycle(state, { valueA: 0x2d });
  assert.equal(conflicted.conflict, false, "B 端同址只读不构成双写冲突");
  assert.equal(conflicted.state.cells[0x04], 0x2d, "A 端写入生效");
  assert.equal(conflicted.readB, 0x09, "B 端同拍读到写前旧值");
  const other = createDualPortState({ cells: { 0x04: 0x09, 0x02: 0x08 }, addressA: 0x04, addressB: 0x02, weA: 1 });
  const result = dualPortCycle(other, { valueA: 0x2d });
  assert.equal(result.conflict, false);
  assert.equal(result.readA, 0x09, "A 端读的是写前的旧值");
  assert.equal(result.readB, 0x08);
  assert.equal(result.state.cells[0x04], 0x2d);
  assert.deepEqual(result.state.writes, [{ port: "A", address: 4, value: 0x2d, cycle: 1 }], "写入记录标出端口号");
  const next = dualPortCycle(result.state, { weA: 0, addressA: 0x04, addressB: 0x04 });
  assert.equal(next.readA, 0x2d);
  assert.equal(next.readB, 0x2d);
});

test("同址双写且值不同：报告冲突，两端都不写，保留旧值", () => {
  const state = createDualPortState({ cells: { 0x04: 0x09 }, addressA: 0x04, addressB: 0x04, weA: 1, weB: 1 });
  const before = { ...state.cells };
  const result = dualPortCycle(state, { addressB: 0x04, valueA: 0x2d, valueB: 0x31 });
  assert.equal(result.conflict, true);
  assert.match(result.conflictReason, /同一地址 04H 被两端同拍写入不同值/);
  assert.ok(dualPortCellsUnchanged(before, result.state.cells), "冲突后存储器必须保持原状");
  assert.equal(result.state.conflicts, 1);
  assert.equal(result.state.writes.length, 0);
  assert.equal(result.wrote, null);
  assert.equal(result.wroteB, null);
  assert.equal(result.readA, 0x09);
  assert.equal(result.readB, 0x09, "两端同拍都读到写前旧值");
  // 冲突之后仍可正常写入，不会被永久锁死
  const recovered = dualPortCycle(result.state, { weB: 0, valueA: 0x77 });
  assert.equal(recovered.conflict, false);
  assert.equal(recovered.state.cells[0x04], 0x77);
});

test("同址双写且值相同：结果确定，按一次写入处理，不谎报冲突", () => {
  const state = createDualPortState({ cells: { 0x04: 0x09 }, addressA: 0x04, addressB: 0x04, weA: 1, weB: 1 });
  const result = dualPortCycle(state, { valueA: 0x2d, valueB: 0x2d });
  assert.equal(result.conflict, false, "两端写同一个值不构成冲突");
  assert.equal(result.state.cells[0x04], 0x2d);
  assert.equal(result.state.writes.length, 1, "只记一次实际写入");
  assert.equal(result.state.writes[0].port, "A");
});

test("B 端可写：写使能与写入值独立生效", () => {
  const state = createDualPortState({ cells: { 0x01: 0x20 }, addressA: 0x01, addressB: 0x02, weA: 0, weB: 1 });
  const result = dualPortCycle(state, { addressA: 0x01, addressB: 0x02, valueB: 0x55 });
  assert.equal(result.conflict, false);
  assert.equal(result.state.cells[0x02], 0x55, "B 端写入生效");
  assert.equal(result.state.cells[0x01], 0x20, "A 端只读不改存储器");
  assert.equal(result.wrote, null);
  assert.deepEqual(result.wroteB, { port: "B", address: 0x02, value: 0x55 });
  assert.deepEqual(result.state.writes, [{ port: "B", address: 0x02, value: 0x55, cycle: 1 }]);
  // 两端写不同地址时同拍各写各的
  const both = dualPortCycle(result.state, { addressA: 0x01, addressB: 0x03, weA: 1, weB: 1, valueA: 0x31, valueB: 0x77 });
  assert.equal(both.conflict, false);
  assert.equal(both.state.cells[0x01], 0x31);
  assert.equal(both.state.cells[0x03], 0x77);
  assert.equal(both.state.writes.length, 3, "两次写入都记账");
});

test("端口的读写能力：两端 canWrite 均为 true", async () => {
  const { DUAL_PORT_PORTS } = await import("./dualPortMemory.js");
  assert.equal(DUAL_PORT_PORTS.A.canWrite, true);
  assert.equal(DUAL_PORT_PORTS.B.canWrite, true, "B 端可写才演示得出同址双写");
  assert.equal(DUAL_PORT_PORTS.B.canRead, true);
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
    { type: "dual-set", addressA: 0x01, addressB: 0x01, weA: 1, weB: 1 },
    { type: "dual-read", valueA: 0x12, valueB: 0x34 },
  ];
  const state = replayDualPort(actions, { 0x01: 0x20, 0x02: 0x08 });
  const rows = dualPortRows(state);
  assert.equal(state.cells[0x01], 0x11, "同址双写冲突不写入，仍是上一拍的 11H");
  assert.equal(rows.length, 3);
  assert.match(rows[0].text, /A 01H→20H · B 02H→08H/);
  assert.match(rows[1].text, /A 写 11H/);
  assert.equal(rows[2].conflict, true);
  assert.match(rows[2].text, /同址双写冲突，保留旧值/);
  assert.equal(replayDualPort([{ type: "unknown" }]), null, "未知动作拒绝回放");
});

test("逐拍记录保留两端读值与冲突标记，供出表与回放", () => {
  let state = createDualPortState({ cells: { 0x01: 0x20, 0x02: 0x08 } });
  state = dualPortCycle(state, { addressA: 0x01, addressB: 0x02, weA: 0 }).state;
  state = dualPortCycle(state, { addressA: 0x01, addressB: 0x02, weA: 1, valueA: 0x11 }).state;
  state = dualPortCycle(state, { addressA: 0x01, addressB: 0x01, weA: 1, weB: 1, valueA: 0x12, valueB: 0x34 }).state;
  assert.equal(state.reads.length, 3);
  assert.deepEqual(state.reads.map(row => row.conflict), [false, false, true]);
  assert.deepEqual(state.reads.map(row => row.write), [null, 0x11, null]);
  assert.equal(state.writes.length, 1);
  assert.equal(state.cells[0x01], 0x11);
});
