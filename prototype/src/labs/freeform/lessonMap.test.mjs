import assert from "node:assert/strict";
import test from "node:test";
import { CHALLENGES } from "../../platformLogic.js";
import { HOSTED_DEMOS } from "../../shared/demoNavigation.js";
import { COURSE_LABS } from "../labCatalog.js";
import { HARDWARE_GAME_CASES } from "../../hardwareGame.js";
import { KNOWLEDGE_POINTS } from "../../knowledgePoints.js";
import {
  LESSON_MAP, LESSON_MAP_VERSION, LESSON_TARGET_COUNTS, CATALOGUE_COUNTS, validateLessonMap, validateActivityReferences,
  evidenceTable, validateLearningEvidence, replayEvidence, LEARNING_EVIDENCE_LIMIT,
} from "./lessonMap.js";

const known = [
  ...CHALLENGES.map(item => item.id),
  ...HOSTED_DEMOS.map(item => item.id),
  ...COURSE_LABS.map(item => item.id),
  ...HARDWARE_GAME_CASES.map(item => item.id),
];

test("八章课次映射：无跨课次重复，实验 8 项、报告 4 项与目标口径一致", () => {
  const audit = validateLessonMap(LESSON_MAP);
  assert.deepEqual(audit.problems, [], audit.problems.join("；"));
  assert.equal(LESSON_MAP.version, LESSON_MAP_VERSION);
  assert.equal(audit.lessons, 8);
  assert.equal(audit.counts.lab, CATALOGUE_COUNTS.activities + CATALOGUE_COUNTS.courseLabs, "实验项 = 全课程可进入活动 + 4 个讲义实验");
  assert.equal(audit.counts.report, LESSON_TARGET_COUNTS.report, "报告项应为 4");
  assert.equal(audit.meetsTargets, true);
  assert.ok(audit.counts.theory >= 91, "理论项覆盖全部知识点");
});

test("理论项与知识点一一对应，无遗漏", () => {
  const theory = LESSON_MAP.lessons.flatMap(lesson => lesson.items.filter(item => item.category === "theory"));
  assert.equal(theory.length, KNOWLEDGE_POINTS.length);
  assert.deepEqual(theory.map(item => item.conceptId).sort(), KNOWLEDGE_POINTS.map(point => point.id).sort());
});

test("实验引用可在平台目录回查（含硬件装机关）", () => {
  const check = validateActivityReferences(LESSON_MAP, known);
  assert.deepEqual(check.missing, []);
  const bad = validateActivityReferences(LESSON_MAP, ["computer-components"]);
  assert.ok(bad.missing.length > 0);
  const hardware = LESSON_MAP.lessons.flatMap(lesson => lesson.items).filter(item => item.activityId.startsWith("game-"));
  assert.ok(hardware.length === 6, "6 个装机任务都在实验项里");
});

test("证据表按课次与学生对齐，版本写入每行", () => {
  const table = evidenceTable(LESSON_MAP, [{ id: 7, studentId: "2026001" }]);
  assert.equal(table.length, 8);
  const first = table[0].rows[0];
  assert.equal(first.lessonVersion, LESSON_MAP_VERSION);
  assert.ok(first.concepts.length > 0);
  assert.equal(first.labs.length + first.reports.length > 0, true);
});

test("学习证据最小字段与 8KB 上限；幂等重放冲突可判", () => {
  const record = {
    classId: 1, studentId: "s1", activityId: "concept:concept-alu", lessonVersion: LESSON_MAP_VERSION,
    attemptId: "a1", conceptId: "concept-alu", firstAnswer: "A", modelVersion: "v1",
    input: { a: 1 }, keyCycles: [1], finalResult: "B", explanation: "因为", usedHint: false,
    createdAt: "2026-12-15", idempotencyKey: "k1",
  };
  assert.equal(validateLearningEvidence(record).ok, true);
  assert.equal(validateLearningEvidence({ classId: 1 }).ok, false);
  assert.equal(validateLearningEvidence({ ...record, explanation: "x".repeat(LEARNING_EVIDENCE_LIMIT + 1) }).ok, false);
  assert.deepEqual(replayEvidence(new Map(), record), { ok: true, duplicate: false });
  const stored = new Map([["k1", record]]);
  assert.deepEqual(replayEvidence(stored, record), { ok: true, duplicate: true });
  assert.equal(replayEvidence(stored, { ...record, finalResult: "C" }).ok, false);
});