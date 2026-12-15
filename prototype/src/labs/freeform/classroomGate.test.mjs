import assert from "node:assert/strict";
import test from "node:test";
import {
  SESSION_STATES, resolveClassSession, crossClassConflict, reconnectPlan,
  withdrawTaskGate, recordPersonalSubmission, separateGroupAndPersonal,
} from "./classroomGate.js";

test("两班交替：只显示当前班的课堂，并报出另一班的进行中课堂", () => {
  const sessions = [
    { classId: 1, state: SESSION_STATES.live },
    { classId: 2, state: SESSION_STATES.paused },
  ];
  const first = resolveClassSession(sessions, 1);
  assert.equal(first.live.classId, 1);
  assert.equal(first.paused, null);
  assert.deepEqual(first.otherClassLive, []);
  const second = resolveClassSession(sessions, 2);
  assert.equal(second.live, null);
  assert.equal(second.paused.classId, 2);
  assert.deepEqual(second.otherClassLive, [1]);
  assert.equal(resolveClassSession(sessions, 3).visible, false);
});

test("跨班并发冲突显式报出，不静默顶替", () => {
  assert.equal(crossClassConflict([{ classId: 1, state: SESSION_STATES.live }]).ok, true);
  const conflict = crossClassConflict([
    { classId: 1, state: SESSION_STATES.live },
    { classId: 2, state: SESSION_STATES.live },
  ]);
  assert.equal(conflict.ok, false);
  assert.deepEqual(conflict.conflict.classIds, [1, 2]);
  assert.match(conflict.conflict.reason, /先结束再发布/);
  assert.equal(crossClassConflict([{ classId: 1, state: SESSION_STATES.ended }]).ok, true);
});

test("暂停后重连：从上次环节继续且不重复计分", () => {
  assert.equal(reconnectPlan({ state: SESSION_STATES.live }, {}).ok, false);
  const plan = reconnectPlan({ state: SESSION_STATES.paused }, { stageIndex: 2, attempts: 3 });
  assert.equal(plan.ok, true);
  assert.equal(plan.resumeFrom, 2);
  assert.equal(plan.keepAttempts, 3);
  assert.equal(plan.reScore, false);
  assert.equal(reconnectPlan({ state: SESSION_STATES.paused }, {}).resumeFrom, 0);
});

test("任务撤回后不能再交旧任务，历史保留", () => {
  assert.equal(withdrawTaskGate({ withdrawn: true }, { state: SESSION_STATES.live }).ok, false);
  assert.equal(withdrawTaskGate({}, { state: SESSION_STATES.ended }).ok, false);
  assert.equal(withdrawTaskGate({}, { state: SESSION_STATES.live }).ok, true);
  assert.equal(withdrawTaskGate({ withdrawn: true }, {}).keepsHistory, true);
});

test("个人补交独立记录，不覆盖小组分工", () => {
  const entry = { studentId: "s1", groupId: "g1", groupScore: 80, groupContribution: "负责接线" };
  const result = recordPersonalSubmission(entry, { answer: "补交说明" });
  assert.equal(result.ok, true);
  assert.equal(result.entry.personalIndependent, true);
  assert.equal(result.entry.groupScore, 80, "补交不改写小组分");
  assert.equal(result.entry.groupContribution, "负责接线");
  assert.equal(result.entry.personalSubmissions.length, 1);
  const view = separateGroupAndPersonal(result.entry);
  assert.equal(view.groupScore, 80);
  assert.deepEqual(view.personalScores, ["补交说明"]);
  assert.equal(view.contribution, "负责接线");
  assert.match(view.combiningRule, /互不覆盖/);
});

test("个人补交缺字段被拒", () => {
  assert.equal(recordPersonalSubmission({}, { answer: "x" }).ok, false);
  assert.equal(recordPersonalSubmission({ studentId: "s1", groupId: "g1" }, { answer: "  " }).ok, false);
});