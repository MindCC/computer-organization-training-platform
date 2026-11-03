import test from "node:test";
import assert from "node:assert/strict";
import {
  VALUE_ADDED_MODULE_ID,
  VALUE_ADDED_ROUNDS,
  formIdForRound,
  getEvaluationQuestions,
  gradeEvaluationRound,
  getFormBlueprint,
} from "./valueAddedEvaluation.js";

const CORRECT_ANSWERS = {
  A: {
    A1: 1,
    A2: 0,
    A3: 291,
    A4: 15,
    A5: 1,
    A6: 36,
    A7: 57,
    A8: 45,
    A9: 58,
    A10: 69,
  },
  B: {
    B1: 1,
    B2: 2,
    B3: 2874,
    B4: 30,
    B5: 2,
    B6: 54,
    B7: 64,
    B8: 63,
    B9: 76,
    B10: 95,
  },
  T: { T1: 81, T2: 67, T3: 92, T4: 73 },
};

const EQUIVALENT_BLUEPRINT = [
  { section: "概念", points: 10 },
  { section: "概念", points: 10 },
  { section: "规则应用", points: 10 },
  { section: "规则应用", points: 10 },
  { section: "规则应用", points: 10 },
  { section: "规则应用", points: 10 },
  { section: "仿真前预测", points: 10 },
  { section: "仿真前预测", points: 10 },
  { section: "新情境迁移", points: 10 },
  { section: "新情境迁移", points: 10 },
];

test("exports the module identity, rounds, and deterministic AB/BA form mapping", () => {
  assert.equal(VALUE_ADDED_MODULE_ID, "instruction-system");
  assert.deepEqual(VALUE_ADDED_ROUNDS, ["pre", "post", "transfer"]);
  assert.deepEqual(
    VALUE_ADDED_ROUNDS.map((round) => formIdForRound("AB", round)),
    ["A", "B", "T"],
  );
  assert.deepEqual(
    VALUE_ADDED_ROUNDS.map((round) => formIdForRound("BA", round)),
    ["B", "A", "T"],
  );
});

test("form mapping rejects invalid orders and rounds with Chinese 400 errors", () => {
  assertBadRequest(() => formIdForRound("AA", "pre"));
  assertBadRequest(() => formIdForRound("AB", "mid"));
  assertBadRequest(() => formIdForRound(null, "pre"));
});

test("A and B have equivalent 100-point blueprints with documentation-safe rows", () => {
  for (const formId of ["A", "B"]) {
    const blueprint = getFormBlueprint(formId);
    assert.equal(blueprint.length, 10);
    assert.deepEqual(
      blueprint.map((row) => row.id),
      Array.from({ length: 10 }, (_, index) => `${formId}${index + 1}`),
    );
    assert.ok(blueprint.every((row) => row.points === 10));
    assert.equal(blueprint.reduce((sum, row) => sum + row.points, 0), 100);
    assert.deepEqual(
      blueprint.map(({ section, points }) => ({ section, points })),
      EQUIVALENT_BLUEPRINT,
    );
    for (const row of blueprint) {
      assert.deepEqual(Object.keys(row).sort(), ["id", "points", "section"]);
    }
  }

  const formA = getEvaluationQuestions("A");
  const formB = getEvaluationQuestions("B");
  formA.forEach((question, index) => {
    assert.equal(question.type, formB[index].type);
    assert.notEqual(question.stem, formB[index].stem);
  });
});

test("public questions retain the question contract without leaking answers", () => {
  for (const formId of ["A", "B", "T"]) {
    const questions = getEvaluationQuestions(formId);
    assert.equal(questions.length, formId === "T" ? 4 : 10);
    for (const question of questions) {
      assert.equal(Object.hasOwn(question, "answer"), false);
      assert.equal(Object.hasOwn(question, "explanation"), false, "作答期间也不通过解析泄露答案");
      assert.equal(typeof question.id, "string");
      assert.equal(typeof question.section, "string");
      assert.equal(typeof question.stem, "string");
      assert.equal(typeof question.points, "number");
      assert.ok(question.type === "choice" || question.type === "number");
      if (question.type === "choice") {
        assert.ok(Array.isArray(question.options));
        assert.ok(question.options.every((option) => typeof option === "string"));
      }
    }
  }
});

test("public question and blueprint copies cannot mutate later reads", () => {
  const questions = getEvaluationQuestions("A");
  const originalStem = questions[0].stem;
  const originalOption = questions[0].options[0];
  questions[0].stem = "已篡改";
  questions[0].options[0] = "已篡改";
  assert.equal(getEvaluationQuestions("A")[0].stem, originalStem);
  assert.equal(getEvaluationQuestions("A")[0].options[0], originalOption);

  const blueprint = getFormBlueprint("A");
  blueprint[0].points = 0;
  assert.equal(getFormBlueprint("A")[0].points, 10);
});

test("independently calculated correct answers score 100 on both A and B", () => {
  for (const formId of ["A", "B"]) {
    const graded = gradeEvaluationRound(formId, CORRECT_ANSWERS[formId]);
    assert.equal(graded.score, 100);
    assert.equal(graded.totalScore, 100);
    assert.ok(Number.isInteger(graded.score));
    assert.deepEqual(graded.normalizedAnswers, CORRECT_ANSWERS[formId]);
    assert.equal(graded.results.length, 10);
    for (const result of graded.results) {
      assert.equal(result.correct, true);
      assert.equal(result.earned, result.points);
      assert.equal(result.studentAnswer, CORRECT_ANSWERS[formId][result.questionId]);
      assert.equal(typeof result.explanation, "string");
    }
  }
});

test("the four-question transfer form scores 100 and has 25 points per question", () => {
  const blueprint = getFormBlueprint("T");
  assert.equal(blueprint.length, 4);
  assert.ok(blueprint.every((row) => row.points === 25));
  assert.equal(blueprint.reduce((sum, row) => sum + row.points, 0), 100);

  const graded = gradeEvaluationRound("T", CORRECT_ANSWERS.T);
  assert.equal(graded.score, 100);
  assert.equal(graded.totalScore, 100);
  assert.ok(graded.results.every((result) => result.correct && result.earned === 25));
});

test("valid but wrong choice indexes and numeric answers earn zero for their questions", () => {
  for (const [formId, questionId, wrongAnswer] of [
    ["A", "A1", 0],
    ["A", "A6", 35],
    ["B", "B2", 0],
    ["B", "B7", 63],
  ]) {
    const graded = gradeEvaluationRound(formId, {
      ...CORRECT_ANSWERS[formId],
      [questionId]: wrongAnswer,
    });
    const result = graded.results.find((item) => item.questionId === questionId);
    assert.equal(graded.score, 90);
    assert.equal(result.correct, false);
    assert.equal(result.earned, 0);
    assert.equal(result.points, 10);
    assert.equal(result.studentAnswer, wrongAnswer);
  }
});

test("numeric grading applies an inclusive 1e-9 tolerance", () => {
  for (const [answer, expectedScore] of [
    [36 + 5e-10, 100],
    [36 + 1e-9, 100],
    [36 + 2e-9, 90],
  ]) {
    const graded = gradeEvaluationRound("A", { ...CORRECT_ANSWERS.A, A6: answer });
    assert.equal(graded.score, expectedScore);
  }
});

test("string inputs are normalized to numbers before strict choice-index grading", () => {
  const graded = gradeEvaluationRound("A", {
    ...CORRECT_ANSWERS.A,
    A1: "1",
    A6: " 36 ",
  });
  assert.equal(graded.score, 100);
  assert.equal(graded.normalizedAnswers.A1, 1);
  assert.equal(graded.normalizedAnswers.A6, 36);
  assert.equal(graded.results[0].studentAnswer, 1);
});

test("missing answers and unknown question ids are rejected", () => {
  const missing = { ...CORRECT_ANSWERS.A };
  delete missing.A8;
  assertBadRequest(() => gradeEvaluationRound("A", missing));
  assertBadRequest(() => gradeEvaluationRound("A", {
    ...CORRECT_ANSWERS.A,
    UNKNOWN: 1,
  }));
});

test("non-finite numbers, malformed values, and illegal choice indexes are rejected", () => {
  for (const value of [Number.NaN, Number.POSITIVE_INFINITY, "not-a-number", "", null]) {
    assertBadRequest(() => gradeEvaluationRound("A", { ...CORRECT_ANSWERS.A, A6: value }));
  }
  for (const value of [-1, 4, 1.5, Number.NaN, "not-an-index"]) {
    assertBadRequest(() => gradeEvaluationRound("A", { ...CORRECT_ANSWERS.A, A1: value }));
  }
  assertBadRequest(() => gradeEvaluationRound("A", null));
  assertBadRequest(() => gradeEvaluationRound("A", []));
});

test("all form-dependent APIs reject invalid form ids with Chinese 400 errors", () => {
  assertBadRequest(() => getEvaluationQuestions("X"));
  assertBadRequest(() => getFormBlueprint(""));
  assertBadRequest(() => gradeEvaluationRound(null, {}));
});

function assertBadRequest(action) {
  assert.throws(action, (error) => {
    assert.equal(error.status, 400);
    assert.equal(typeof error.message, "string");
    assert.match(error.message, /[\u3400-\u9fff]/);
    return true;
  });
}
