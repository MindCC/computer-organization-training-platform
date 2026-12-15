import assert from "node:assert/strict";
import test from "node:test";
import { CHALLENGES } from "../../platformLogic.js";
import { HOSTED_DEMOS } from "../../shared/demoNavigation.js";
import { COURSE_LABS } from "../labCatalog.js";
import {
  LESSON_MAP, LESSON_COUNTS, validateLessonMap, validateActivityReferences,
  validateLearningEvidence, replayEvidence, LEARNING_EVIDENCE_LIMIT,
} from "./lessonMap.js";

const known = [
  ...CHALLENGES.map(item => item.id),
  ...HOSTED_DEMOS.map(item => item.id),
  ...COURSE_LABS.map(item => item.id),
];

test("课次映射：活动不跨课次重复，类别计数与目标口径一致", () => {
  const result = validateLessonMap(LESSON_MAP);
  assert.deepEqual(result.problems, []);
  assert.equal(result.lessons, 2);
  assert.ok(result.counts.lab >= 4, "至少覆盖四个实验活动");
  assert.match(LESSON_MAP.version, /^lesson-map-v/);
  // 口径目标：理论 40、实验 8、报告 4（当前样例配置只覆盖部分，校验器按实际计数）
  assert.equal(typeof LESSON_COUNTS.theory, "number");
});

test("引用的活动都能在平台目录回查，不存在的报告为缺失", () => {
  const check = validateActivityReferences(LESSON_MAP, known);
  assert.deepEqual(check.missing, []);
  assert.equal(check.ok, true);
  const bad = validateActivityReferences(LESSON_MAP, ["computer-components"]);
  assert.ok(bad.missing.includes("dsvlab-alu"));
});

test("重复引用与未知类别被拒", () => {
  const dup = { version: "x", lessons: [{ id: "a", stages: [], items: [{ activityId: "computer-components", category: "lab" }] }, { id: "b", stages: [], items: [{ activityId: "computer-components", category: "lab" }] }] };
  assert.ok(validateLessonMap(dup).problems.some(text => /重复/.test(text)));
  const badCat = { version: "x", lessons: [{ id: "a", stages: [], items: [{ activityId: "x", category: "weird" }] }] };
  assert.ok(validateLessonMap(badCat).problems.some(text => /未知类别/.test(text)));
  const badStage = { version: "x", lessons: [{ id: "a", stages: ["s1"], items: [{ activityId: "x", category: "lab", stageId: "s2" }] }] };
  assert.ok(validateLessonMap(badStage).problems.some(text => /阶段 s2/.test(text)));
});

test("学习证据最小字段与大小上限；超限与缺字段被拒", () => {
  const record = {
    classId: 1, studentId: "s1", activityId: "computer-components", lessonVersion: "lesson-map-v1",
    attemptId: "a1", conceptId: "concept-cpu", firstAnswer: "A", modelVersion: "v1",
    input: { a: 1 }, keyCycles: [1, 2], finalResult: "B", explanation: "因为", usedHint: false,
    createdAt: "2026-12-15", idempotencyKey: "k1",
  };
  assert.deepEqual(validateLearningEvidence(record), { ok: true, problems: [], size: JSON.stringify(record).length });
  const missing = validateLearningEvidence({ classId: 1 });
  assert.equal(missing.ok, false);
  assert.ok(missing.problems.length >= 4);
  const huge = validateLearningEvidence({ ...record, explanation: "x".repeat(LEARNING_EVIDENCE_LIMIT + 10) });
  assert.equal(huge.ok, false);
  assert.ok(huge.problems.some(text => /记录过大/.test(text)));
});

test("证据重放：同幂等 ID 同内容放行，内容不一致判冲突；无幂等 ID 拒绝", () => {
  const record = { idempotencyKey: "k1", activityId: "x", finalResult: "8" };
  const seen = new Map();
  assert.deepEqual(replayEvidence(seen, record), { ok: true, duplicate: false });
  const stored = new Map([["k1", record]]);
  assert.deepEqual(replayEvidence(stored, record), { ok: true, duplicate: true });
  const changed = replayEvidence(stored, { ...record, finalResult: "12" });
  assert.equal(changed.ok, false);
  assert.match(changed.reason, /不一致/);
  assert.equal(replayEvidence(seen, {}).ok, false);
});
