import test from "node:test";
import assert from "node:assert/strict";
import { deriveStudentHomeTask, STUDENT_HOME_TASK_PRIORITIES } from "./studentHomeTask.js";

const groups = [
  { id: "ch1", items: [
    { id: "computer-components", title: "认识计算机五大部件", description: "五大部件", status: "completed", attempts: 1, estimatedMinutes: 5 },
    { id: "program-flow", title: "观察程序执行", description: "程序执行", status: "in-progress", attempts: 0, estimatedMinutes: 6 },
    { id: "instruction-data", title: "区分指令与数据", description: "指令与数据", status: "available", attempts: 0, estimatedMinutes: 8 },
  ] },
  { id: "ch2", items: [
    { id: "and-gate", title: "与门电路", description: "与门", status: "in-progress", attempts: 2, estimatedMinutes: 7 },
    { id: "machine-number", title: "机器数表示", description: "机器数", status: "locked", attempts: 0, estimatedMinutes: 9 },
  ] },
];

test("active classroom outranks resume, due and exploration", () => {
  const task = deriveStudentHomeTask({
    classroomViewModel: { active: true, ended: false, studentStatus: "in_progress", title: "第 3 次课", sessionId: "s1", stageIndex: 1, mission: { stages: [{ id: "a" }, { id: "b" }, { id: "c" }] }, currentStage: { title: "与门实验" } },
    routeGroups: groups,
    progress: { "and-gate": { status: "in-progress", attempts: 2 } },
    projects: [{ id: "p1", title: "项目", milestones: [{ id: "m1", title: "里程碑" }] }],
  });
  assert.equal(task.kind, "classroom");
  assert.equal(task.priority, STUDENT_HOME_TASK_PRIORITIES.classroom);
  assert.equal(task.meta, "已完成 1 / 3 个环节");
  assert.equal(task.actionLabel, "继续课堂");
  assert.deepEqual(task.target, { type: "classroom", sessionId: "s1" });
});

const idleGroups = [
  { id: "ch1", items: [
    { id: "program-flow", title: "观察程序执行", description: "程序执行", status: "in-progress", attempts: 0, estimatedMinutes: 6 },
    { id: "instruction-data", title: "区分指令与数据", description: "指令与数据", status: "available", attempts: 0, estimatedMinutes: 8 },
  ] },
];

test("ended or completed classroom falls through, and classroom without stages reports no fake progress", () => {
  const ended = deriveStudentHomeTask({ classroomViewModel: { active: true, ended: true, studentStatus: "completed" }, routeGroups: idleGroups, progress: {} });
  assert.equal(ended.kind, "explore");
  const fresh = deriveStudentHomeTask({ classroomViewModel: { active: true, ended: false, studentStatus: "not_started", title: "新课", mission: { stages: [] } }, routeGroups: [] });
  assert.equal(fresh.kind, "classroom");
  assert.equal(fresh.meta, "");
  assert.equal(fresh.actionLabel, "进入课堂");
});

test("resume requires real attempts and skips the platform's untouched in-progress default", () => {
  const task = deriveStudentHomeTask({ routeGroups: groups, progress: {
    "program-flow": { status: "in-progress", attempts: 0 },
    "and-gate": { status: "in-progress", attempts: 2 },
  } });
  assert.equal(task.kind, "resume");
  assert.equal(task.title, "与门电路");
  assert.equal(task.meta, "已尝试 2 次");
  assert.deepEqual(task.target, { type: "challenge", id: "and-gate" });
});

test("due submissions follow pending assignments and unsubmitted project milestones", () => {
  const fromAssignment = deriveStudentHomeTask({ routeGroups: [], assignments: [{ id: "a1", title: "第三章作业", status: "pending", dueAt: "2026-12-20" }] });
  assert.equal(fromAssignment.kind, "due");
  assert.equal(fromAssignment.label, "待交作业");
  assert.equal(fromAssignment.meta, "截止 2026-12-20");
  const fromProject = deriveStudentHomeTask({
    routeGroups: [],
    projects: [
      { id: "p1", title: "小组项目", submissions: [{ milestoneId: "m1", status: "reviewed" }, { milestoneId: "m2", status: "submitted" }], milestones: [{ id: "m1", title: "一" }, { id: "m2", title: "二" }] },
      { id: "p2", title: "第二章项目", submissions: [], milestones: [{ id: "m3", title: "阶段成果", dueAt: "2026-12-18" }] },
    ],
  });
  assert.equal(fromProject.kind, "due");
  assert.equal(fromProject.label, "待交项目");
  assert.equal(fromProject.title, "阶段成果");
  assert.equal(fromProject.description, "第二章项目");
});

test("free exploration selects the first available item, and completion shows only real counts", () => {
  const explore = deriveStudentHomeTask({ routeGroups: idleGroups, progress: {} });
  assert.equal(explore.kind, "explore");
  assert.equal(explore.label, "自由探索");
  assert.equal(explore.title, "观察程序执行");
  assert.equal(explore.meta, "约 6 分钟");
  assert.deepEqual(explore.target, { type: "challenge", id: "program-flow" });

  const completedGroups = [{ id: "ch1", items: [
    { id: "a", title: "A", status: "completed" },
    { id: "b", title: "B", status: "completed" },
  ] }];
  const done = deriveStudentHomeTask({ routeGroups: completedGroups, progress: {} });
  assert.equal(done.kind, "explore");
  assert.equal(done.meta, "2 / 2 个关卡已完成");
  assert.equal(done.target, null);
});

test("no course items and no tasks yields null instead of invented progress", () => {
  assert.equal(deriveStudentHomeTask(), null);
  assert.equal(deriveStudentHomeTask({ routeGroups: [], progress: {}, classroomViewModel: { active: false } }), null);
});
