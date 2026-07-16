import test from "node:test";
import assert from "node:assert/strict";

import { getCircuitChallenge } from "../src/circuit/challengeCircuitModel.js";
import { getClassroomMission } from "../src/shared/classroomMissionDefinitions.js";
import { gradeClassroomEvidence } from "./classroomMissionGrading.js";

const mission = getClassroomMission("computer-data-flow", 1);

function expectClassroomError(code, callback) {
  assert.throws(callback, (error) => {
    assert.equal(error.code, code);
    return true;
  });
}

function resultWithExactBytes(result, bytes = 64 * 1024) {
  const withPadding = { ...result, trace: "" };
  const paddingBytes = bytes - Buffer.byteLength(JSON.stringify(withPadding), "utf8");
  assert.ok(paddingBytes >= 0);
  withPadding.trace = "x".repeat(paddingBytes);
  assert.equal(Buffer.byteLength(JSON.stringify(withPadding), "utf8"), bytes);
  return withPadding;
}

test("participation evidence accepts only completed true", () => {
  for (const completed of [undefined, false, 1, "true", null]) {
    expectClassroomError("INVALID_STAGE_EVIDENCE", () => gradeClassroomEvidence({
      mission,
      stageIndex: 0,
      payload: { result: { completed } },
      progress: {},
    }));
  }

  assert.deepEqual(gradeClassroomEvidence({
    mission,
    stageIndex: 0,
    payload: { result: { completed: true, elapsedMinutes: 3 } },
    progress: {},
  }), {
    ok: true,
    challengeId: "computer-components",
    result: {
      score: 100,
      passed: true,
      errors: [],
      elapsedMinutes: 3,
      completed: true,
    },
  });
});

test("participation elapsed minutes use the public finite 0 through 240 boundary", () => {
  for (const elapsedMinutes of [-1, 240.0001, 1e12, Number.NaN, Number.POSITIVE_INFINITY]) {
    expectClassroomError("INVALID_STAGE_EVIDENCE", () => gradeClassroomEvidence({
      mission,
      stageIndex: 0,
      payload: { result: { completed: true, elapsedMinutes } },
      progress: {},
    }));
  }

  for (const elapsedMinutes of [0, 240]) {
    assert.equal(gradeClassroomEvidence({
      mission,
      stageIndex: 0,
      payload: { result: { completed: true, elapsedMinutes } },
      progress: {},
    }).result.elapsedMinutes, elapsedMinutes);
  }
});

test("circuit evidence rejects more than 256 edges", () => {
  const validEdge = {
    from: { nodeId: "input-a", portId: "out" },
    to: { nodeId: "data-path", portId: "in" },
  };
  expectClassroomError("INVALID_STAGE_EVIDENCE", () => gradeClassroomEvidence({
    mission,
    stageIndex: 3,
    payload: { result: { edges: Array.from({ length: 257 }, () => validEdge) } },
    progress: {},
  }));
});

test("serialized evidence larger than 64 KB is rejected", () => {
  expectClassroomError("SUBMISSION_TOO_LARGE", () => gradeClassroomEvidence({
    mission,
    stageIndex: 0,
    payload: { result: { completed: true, trace: "x".repeat(64 * 1024) } },
    progress: {},
  }));
});

test("the 64 KB limit applies exactly to raw result evidence before canonical grading", () => {
  const exactResult = resultWithExactBytes({
    edges: [],
    score: 100,
    passed: true,
    errors: [{ type: "client-forged" }],
    elapsedMinutes: 4,
  });
  const exact = gradeClassroomEvidence({
    mission,
    stageIndex: 3,
    payload: { challengeId: "ignored-client-value", result: exactResult },
    progress: {},
  });
  assert.equal(exact.ok, true);
  assert.equal(exact.result.passed, false);
  assert.equal("trace" in exact.result, false);

  exactResult.trace += "x";
  expectClassroomError("SUBMISSION_TOO_LARGE", () => gradeClassroomEvidence({
    mission,
    stageIndex: 3,
    payload: { result: exactResult },
    progress: {},
  }));
});

test("bounded circuit evidence is counted once when handed to the authoritative grader", () => {
  const identifier = "x".repeat(50);
  const edge = {
    from: { nodeId: identifier, portId: identifier },
    to: { nodeId: identifier, portId: identifier },
  };
  const payload = {
    result: { edges: Array.from({ length: 140 }, () => edge) },
  };
  assert.ok(Buffer.byteLength(JSON.stringify(payload), "utf8") < 64 * 1024);
  const graded = gradeClassroomEvidence({
    mission,
    stageIndex: 3,
    payload,
    progress: {},
  });
  assert.equal(graded.ok, true);
  assert.equal(graded.result.passed, false);
});

test("malformed circuit edges are rejected before grading", () => {
  const malformedEdges = [
    null,
    {},
    { from: { nodeId: "", portId: "out" }, to: { nodeId: "data-path", portId: "in" } },
    { from: { nodeId: "input-a", portId: "out" }, to: { nodeId: "data-path" } },
    {
      from: { nodeId: "x".repeat(101), portId: "out" },
      to: { nodeId: "data-path", portId: "in" },
    },
  ];

  for (const edge of malformedEdges) {
    expectClassroomError("INVALID_STAGE_EVIDENCE", () => gradeClassroomEvidence({
      mission,
      stageIndex: 3,
      payload: { result: { edges: [edge] } },
      progress: {},
    }));
  }
});

test("normalized circuit evidence is regraded and never trusts client score", () => {
  const model = getCircuitChallenge("data-flow");
  const forgedPass = gradeClassroomEvidence({
    mission,
    stageIndex: 3,
    payload: {
      result: { edges: [], score: 100, passed: true, errors: [], elapsedMinutes: 4 },
    },
    progress: {},
  });
  assert.equal(forgedPass.ok, true);
  assert.equal(forgedPass.result.passed, false);
  assert.notEqual(forgedPass.result.score, 100);

  const forgedFailure = gradeClassroomEvidence({
    mission,
    stageIndex: 3,
    payload: {
      result: { edges: model.requiredEdges, score: 0, passed: false, errors: [], elapsedMinutes: 4 },
    },
    progress: {},
  });
  assert.equal(forgedFailure.ok, true);
  assert.equal(forgedFailure.result.passed, true);
  assert.equal(forgedFailure.result.score, 100);
  assert.deepEqual(forgedFailure.result.circuitEdges, model.requiredEdges.map(({ from, to }) => ({ from, to })));
});
