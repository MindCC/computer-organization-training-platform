import assert from "node:assert/strict";
import test from "node:test";
import { CHALLENGES } from "../../platformLogic.js";
import { HOSTED_DEMOS } from "../../shared/demoNavigation.js";
import { COURSE_LABS } from "../labCatalog.js";
import { HARDWARE_GAME_CASES } from "../../hardwareGame.js";
import { KNOWLEDGE_POINTS } from "../../knowledgePoints.js";
import {
  LESSON_MAP, LESSON_MAP_VERSION, LESSON_TARGET_COUNTS, LESSON_TARGET_HOURS, LESSON_HOUR_PLAN, CATALOGUE_COUNTS,
  validateLessonMap, validateActivityReferences, lessonHours,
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

test("A11 学时口径独立核算：理论 40 学时、实验 8 学时，不能被活动数冒充", () => {
  const audit = validateLessonMap(LESSON_MAP);
  assert.deepEqual(LESSON_TARGET_HOURS, { theory: 40, lab: 8, report: 4 });
  assert.equal(LESSON_HOUR_PLAN.chapters, 8);
  assert.equal(audit.hours.theory, 40, "8 章 × 5 学时 = 40");
  assert.equal(audit.hours.lab, 8, "8 章 × 1 学时 = 8");
  assert.equal(audit.hours.report, 4);
  assert.equal(audit.meetsHourTargets, true);
  assert.equal(audit.meetsActivityTargets, true);

  // 拿活动数当学时是交接文档点名的错误，这里显式断言两者不相等。
  assert.notEqual(audit.counts.theory, audit.hours.theory, "91 个概念不等于 40 学时");
  assert.notEqual(audit.counts.lab, audit.hours.lab, "44 个实验活动不等于 8 学时");

  // 单章显式声明学时后，学时账必须跟着变，而不是仍返回排课默认值。
  const adjusted = {
    ...LESSON_MAP,
    lessons: LESSON_MAP.lessons.map((lesson, index) => {
      if (index !== 0) return lesson;
      let declared = false;
      return {
        ...lesson,
        items: lesson.items.map(item => {
          if (item.category !== "theory" || declared) return item;
          declared = true;
          return { ...item, hours: 2 };
        }),
      };
    }),
  };
  assert.equal(lessonHours(adjusted).theory, 2 + 5 * 7);
  assert.equal(validateLessonMap(adjusted).meetsHourTargets, false, "少排学时后不再达标");

  // 每章只给第一个理论项声明学时：声明值取代该章默认值，未被声明的理论项不再重复计学时。
  const firstTheory = adjusted.lessons[0].items.filter(item => item.category === "theory" && item.hours === 2);
  assert.equal(firstTheory.length, 1, "只在首章第一个理论项上显式声明学时");

  // 非法学时要被记为问题，而不是静默参与求和。
  const broken = {
    ...LESSON_MAP,
    lessons: LESSON_MAP.lessons.map((lesson, index) => {
      if (index !== 0) return lesson;
      let declared = false;
      return {
        ...lesson,
        items: lesson.items.map(item => {
          if (item.category !== "theory" || declared) return item;
          declared = true;
          return { ...item, hours: 0 };
        }),
      };
    }),
  };
  const brokenAudit = validateLessonMap(broken);
  assert.equal(brokenAudit.meetsHourTargets, false);
  assert.ok(brokenAudit.problems.some(problem => /学时非法/.test(problem)));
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