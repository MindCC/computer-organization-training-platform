import test from "node:test";
import assert from "node:assert/strict";

import { ApiError, apiRequest } from "./apiClient.js";
import {
  createLatestRequestGuard,
  createSingleFlight,
  buildClassroomViewModel,
  clearPendingSubmission,
  pendingSubmissionKey,
  readPendingSubmission,
  shouldAutoRetryPending,
  submitPendingSubmission,
  writePendingSubmission,
} from "./classroomSessionState.js";

function createStorage() {
  const values = new Map();
  return {
    getItem(key) {
      return values.has(key) ? values.get(key) : null;
    },
    setItem(key, value) {
      values.set(key, String(value));
    },
    removeItem(key) {
      values.delete(key);
    },
    has(key) {
      return values.has(key);
    },
  };
}

function jsonResponse(body, { status = 200 } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => "application/json" },
    json: async () => body,
  };
}

test("ApiError preserves structured server error fields", async () => {
  const error = new ApiError({
    status: 409,
    code: "SESSION_PAUSED",
    message: "教师已暂停课堂",
    retryable: true,
  });

  assert.equal(error.name, "ApiError");
  assert.equal(error.message, "教师已暂停课堂");
  assert.equal(error.status, 409);
  assert.equal(error.code, "SESSION_PAUSED");
  assert.equal(error.retryable, true);

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => jsonResponse({
    error: {
      code: "STAGE_MISMATCH",
      message: "课堂阶段不匹配",
      retryable: false,
    },
  }, { status: 409 });
  try {
    await assert.rejects(apiRequest("/structured-error"), (caught) => {
      assert.ok(caught instanceof ApiError);
      assert.equal(caught.status, 409);
      assert.equal(caught.code, "STAGE_MISMATCH");
      assert.equal(caught.retryable, false);
      return true;
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("apiRequest keeps legacy error bodies readable", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => jsonResponse({ error: "旧版错误信息" }, { status: 400 });
  try {
    await assert.rejects(apiRequest("/legacy-error"), /旧版错误信息/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("pending keys isolate users, sessions, and stages", () => {
  const base = { userId: 7, sessionId: 11, stageId: "components" };
  const keys = new Set([
    pendingSubmissionKey(base),
    pendingSubmissionKey({ ...base, userId: 8 }),
    pendingSubmissionKey({ ...base, sessionId: 12 }),
    pendingSubmissionKey({ ...base, stageId: "program-flow" }),
  ]);

  assert.equal(pendingSubmissionKey(base), "classroom:pending:7:11:components");
  assert.equal(keys.size, 4);
});

test("malformed pending storage is removed during recovery", () => {
  const storage = createStorage();
  const key = "classroom:pending:7:11:components";
  storage.setItem(key, "{not-json");

  assert.equal(readPendingSubmission(storage, key), null);
  assert.equal(storage.has(key), false);
});

test("pending submission keeps the exact request after failure", async () => {
  const storage = createStorage();
  const key = "classroom:pending:7:11:components";
  const request = {
    clientSubmissionId: "submission-1",
    payload: { challengeId: "computer-components", result: { completed: true } },
  };
  const failure = new TypeError("offline");
  let submitted;

  await assert.rejects(
    submitPendingSubmission({
      storage,
      key,
      request,
      submit: async (pending) => {
        submitted = pending;
        throw failure;
      },
    }),
    failure,
  );

  assert.equal(submitted, request);
  assert.deepEqual(readPendingSubmission(storage, key), request);
});

test("pending submission reuses stored request and clears only after success", async () => {
  const storage = createStorage();
  const key = "classroom:pending:7:11:components";
  const stored = {
    clientSubmissionId: "submission-existing",
    payload: { challengeId: "computer-components", result: { completed: true } },
  };
  writePendingSubmission(storage, key, stored);

  const result = await submitPendingSubmission({
    storage,
    key,
    request: {
      clientSubmissionId: "submission-new",
      payload: { challengeId: "ignored" },
    },
    submit: async (pending) => {
      assert.deepEqual(pending, stored);
      assert.deepEqual(readPendingSubmission(storage, key), stored);
      return { accepted: true };
    },
  });

  assert.deepEqual(result, { accepted: true });
  assert.equal(readPendingSubmission(storage, key), null);

  writePendingSubmission(storage, key, stored);
  clearPendingSubmission(storage, key);
  assert.equal(readPendingSubmission(storage, key), null);
});

test("classroom view model handles no current session", () => {
  assert.deepEqual(buildClassroomViewModel({ session: null }), {
    hasSession: false,
    session: null,
    mission: null,
    studentState: null,
    status: "none",
    currentStageIndex: null,
    currentStage: null,
    remainingSeconds: 0,
    canEnter: false,
    canRun: false,
    canSubmit: false,
    preserveCanvas: false,
    settlement: null,
  });
});

test("paused classroom disables run and submit while preserving the canvas", () => {
  const viewModel = buildClassroomViewModel({
    session: {
      id: 11,
      status: "paused",
      duration_minutes: 45,
      accumulated_active_seconds: 600,
      remaining_seconds: 321,
    },
    remainingSeconds: 2_100,
    studentState: {
      status: "in_progress",
      current_stage_index: 1,
      result: { stageScores: [100] },
    },
    mission: {
      stages: [
        { id: "components", challengeId: "computer-components", title: "认识部件" },
        { id: "program-flow", challengeId: "program-flow", title: "程序流" },
      ],
    },
  });

  assert.equal(viewModel.status, "paused");
  assert.equal(viewModel.currentStage.id, "program-flow");
  assert.equal(viewModel.remainingSeconds, 321);
  assert.equal(viewModel.canRun, false);
  assert.equal(viewModel.canSubmit, false);
  assert.equal(viewModel.preserveCanvas, true);
  assert.equal(viewModel.settlement, null);
});

test("classroom view model maps the current mission stage to its title and challenge", () => {
  const viewModel = buildClassroomViewModel({
    session: { id: 11, status: "live", remaining_seconds: 420 },
    studentState: { status: "in_progress", current_stage_index: 1 },
    mission: {
      title: "\u8ba1\u7b97\u673a\u4e94\u5927\u90e8\u4ef6\u4e0e\u6570\u636e\u6d41",
      stages: [
        { id: "components", challengeId: "computer-components", title: "\u8ba4\u8bc6\u4e94\u5927\u90e8\u4ef6" },
        { id: "program-flow", challengeId: "program-flow", title: "\u89c2\u5bdf\u7a0b\u5e8f\u6267\u884c" },
      ],
    },
  });

  assert.deepEqual(viewModel.currentMission, {
    title: "\u8ba1\u7b97\u673a\u4e94\u5927\u90e8\u4ef6\u4e0e\u6570\u636e\u6d41",
    stageTitle: "\u89c2\u5bdf\u7a0b\u5e8f\u6267\u884c",
    challengeId: "program-flow",
  });
});

test("classroom remaining time never becomes negative", () => {
  const viewModel = buildClassroomViewModel({
    session: { id: 11, status: "live", remaining_seconds: -18 },
    studentState: { status: "in_progress", current_stage_index: 0 },
    mission: { stages: [{ id: "components", challengeId: "computer-components", title: "\u8ba4\u8bc6\u4e94\u5927\u90e8\u4ef6" }] },
  });

  assert.equal(viewModel.remainingSeconds, 0);
});

test("locked classroom route stages expose textual prerequisites", () => {
  const viewModel = buildClassroomViewModel({
    session: { id: 11, status: "live", remaining_seconds: 420 },
    studentState: { status: "in_progress", current_stage_index: 1 },
    mission: {
      title: "\u8ba1\u7b97\u673a\u4e94\u5927\u90e8\u4ef6\u4e0e\u6570\u636e\u6d41",
      stages: [
        { id: "components", challengeId: "computer-components", title: "\u8ba4\u8bc6\u4e94\u5927\u90e8\u4ef6" },
        { id: "program-flow", challengeId: "program-flow", title: "\u89c2\u5bdf\u7a0b\u5e8f\u6267\u884c" },
        { id: "instruction-data", challengeId: "instruction-data", title: "\u533a\u5206\u6307\u4ee4\u4e0e\u6570\u636e" },
      ],
    },
  });

  assert.deepEqual(viewModel.routeStages.map(({ status, prerequisite }) => ({ status, prerequisite })), [
    { status: "completed", prerequisite: null },
    { status: "current", prerequisite: null },
    { status: "locked", prerequisite: "\u5b8c\u6210\u201c\u89c2\u5bdf\u7a0b\u5e8f\u6267\u884c\u201d\u540e\u89e3\u9501" },
  ]);
});

test("ended classroom exposes only the frozen student settlement", () => {
  const frozenResult = { status: "completed", stars: 2, badges: ["部件识别者"] };
  const viewModel = buildClassroomViewModel({
    session: {
      id: 11,
      status: "ended",
      duration_minutes: 45,
      accumulated_active_seconds: 9_999,
    },
    studentState: {
      status: "completed",
      current_stage_index: 4,
      result: frozenResult,
    },
    mission: { stages: [{ id: "components", challengeId: "computer-components" }] },
  });

  assert.equal(viewModel.status, "ended");
  assert.equal(viewModel.remainingSeconds, 0);
  assert.equal(viewModel.currentStage, null);
  assert.equal(viewModel.canEnter, false);
  assert.equal(viewModel.canRun, false);
  assert.equal(viewModel.canSubmit, false);
  assert.equal(viewModel.preserveCanvas, false);
  assert.equal(viewModel.settlement, frozenResult);
});

test("automatic retry stops for terminal classroom errors even when retryable", () => {
  const terminalCodes = ["SESSION_PAUSED", "SESSION_ENDED", "STAGE_MISMATCH"];
  for (const code of terminalCodes) {
    const error = new ApiError({
      status: 409,
      code,
      message: code,
      retryable: true,
    });
    assert.equal(shouldAutoRetryPending(error), false);
  }
  assert.equal(shouldAutoRetryPending(new TypeError("offline")), true);
  assert.equal(shouldAutoRetryPending(new ApiError({ status: 503, code: "BUSY", message: "busy", retryable: true })), true);
});

test("automatic retry rejects structured non-retryable errors", () => {
  const error = new ApiError({
    status: 403,
    code: "NOT_CLASS_MEMBER",
    message: "not a class member",
    retryable: false,
  });
  assert.equal(shouldAutoRetryPending(error), false);
  assert.equal(shouldAutoRetryPending(new Error("legacy failure")), false);
});

test("latest request guard invalidates an older read when a mutation begins", () => {
  const guard = createLatestRequestGuard();
  const readToken = guard.begin();
  assert.equal(guard.isCurrent(readToken), true);
  const mutationToken = guard.begin();
  assert.equal(guard.isCurrent(readToken), false);
  assert.equal(guard.isCurrent(mutationToken), true);
  guard.invalidate();
  assert.equal(guard.isCurrent(mutationToken), false);
});

test("single flight coalesces overlapping mutations", async () => {
  const singleFlight = createSingleFlight();
  let calls = 0;
  let resolveFirst;
  const first = singleFlight.run(() => {
    calls += 1;
    return new Promise((resolve) => {
      resolveFirst = resolve;
    });
  });
  const second = singleFlight.run(() => {
    calls += 1;
    throw new Error("must not run");
  });
  assert.equal(first, second);
  assert.equal(calls, 0);
  await Promise.resolve();
  assert.equal(calls, 1);
  resolveFirst("ok");
  assert.equal(await second, "ok");
});
