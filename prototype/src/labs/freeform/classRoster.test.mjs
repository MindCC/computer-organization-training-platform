import assert from "node:assert/strict";
import test from "node:test";
import {
  validateRosterRows, canCreateClass, resolveActiveClass, classWriteGate, switchClassState,
  protectRosterRows, rosterCsv, CLASS_STATES,
} from "./classRoster.js";

test("重复学号逐行反馈，不影响其它行", () => {
  const report = validateRosterRows([
    { username: "2026001", displayName: "张三" },
    { username: "2026001", displayName: "张三复" },
    { username: "2026002", displayName: "李四" },
    { username: "abc", displayName: "王五" },
    { username: "2026003", displayName: "" },
  ]);
  assert.equal(report.rows.length, 5);
  assert.equal(report.rows[1].ok, false);
  assert.match(report.rows[1].problems.join("；"), /与第 1 行重复/);
  assert.equal(report.rows[2].ok, true);
  assert.equal(report.rows[3].ok, false, "非数字学号被拒");
  assert.equal(report.rows[4].ok, false, "缺姓名被拒");
  assert.equal(report.accepted, 2);
  assert.equal(report.hasFailure, true);
});

test("空班不建档", () => {
  assert.equal(canCreateClass([]).ok, false);
  assert.match(canCreateClass([]).reason, /空班/);
  assert.equal(canCreateClass([{ username: "1" }]).ok, true);
});

test("多班并存必须显式指定；归档班不可选", () => {
  const classes = [
    { id: 1, name: "25人工智能本5", state: CLASS_STATES.active },
    { id: 2, name: "25人工智能本1，2", state: CLASS_STATES.active },
  ];
  assert.equal(resolveActiveClass(classes).ok, false, "两班并存不能自动选");
  assert.equal(resolveActiveClass(classes, 2).class.name, "25人工智能本1，2");
  const archived = [{ id: 3, name: "旧班", state: CLASS_STATES.archived }];
  assert.equal(resolveActiveClass(archived, 3).ok, false);
  assert.equal(resolveActiveClass([], null).ok, false);
});

test("归档后只读但可读历史", () => {
  assert.deepEqual(classWriteGate({ state: CLASS_STATES.archived }), { ok: false, reason: "已归档班级只读，不能新增或修改", readable: true });
  assert.equal(classWriteGate({ state: CLASS_STATES.active }).ok, true);
});

test("切班清空上一班的选择、详情与草稿", () => {
  assert.deepEqual(switchClassState(1, 2), { changed: true, clears: ["selectedStudents", "studentDetail", "taskSelection", "draftSelection"] });
  assert.equal(switchClassState(2, 2).changed, false);
  assert.deepEqual(switchClassState(2, 2).clears, []);
});

test("姓名保护：展示与导出脱敏，数据库真名不受影响", () => {
  const rows = [
    { username: "2026001", displayName: "张晓明" },
    { username: "2026002", displayName: "李明" },
  ];
  const masked = protectRosterRows(rows, { masked: true });
  assert.equal(masked[0].displayName, "张*明");
  assert.equal(masked[1].displayName, "李*");
  assert.equal(rows[0].displayName, "张晓明", "原数组不被改写");
  const csv = rosterCsv(rows, { masked: true });
  assert.match(csv, /张\*明/);
  assert.match(csv, /李\*/);
  assert.ok(!csv.includes("张晓明"));
  const raw = rosterCsv(rows, { masked: false });
  assert.match(raw, /张晓明/);
});