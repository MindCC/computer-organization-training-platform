import assert from "node:assert/strict";
import test from "node:test";

import * as labState from "./hooks/useLabState.js";

test("overview completion evidence is accepted by classroom grading without changing ordinary fields", () => {
  assert.equal(typeof labState.buildOverviewCompletionResult, "function");
  assert.deepEqual(labState.buildOverviewCompletionResult(8), {
    passed: true,
    errors: [],
    score: 100,
    missing: [],
    completed: true,
    elapsedMinutes: 8,
  });
});
