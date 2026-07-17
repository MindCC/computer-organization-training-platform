import test from "node:test";
import assert from "node:assert/strict";

import { ApiError, apiRequest } from "./apiClient.js";
import {
  createLatestRequestGuard,
  createSingleFlight,
  buildTeacherSessionViewModel,
  buildClassroomViewModel,
  clearPendingSubmission,
  pendingSubmissionKey,
  readPendingSubmission,
  shouldAutoRetryPending,
  submitPendingSubmission,
  writePendingSubmission,
} from "./classroomSessionState.js";

const teacherMission = {
  title: "计算机五大部件与数据流",
  stages: [
    { id: "components", title: "认识五大部件", challengeId: "computer-components" },
    { id: "program-flow", title: "观察程序执行", challengeId: "program-flow" },
    { id: "instruction-data", title: "区分指令与数据", challengeId: "instruction-data" },
    { id: "data-flow", title: "完成综合数据流", challengeId: "data-flow" },
  ],
};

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

test("teacher view model exposes a deterministic draft setup state without ranking", () => {
  const viewModel = buildTeacherSessionViewModel({
    selectedSession: { id: 20, title: "数据流课堂", status: "draft", duration_minutes: 45, pass_score: 80, allow_makeup: 1 },
    overview: null,
    report: null,
    lastUpdatedAt: null,
    error: null,
  }, Date.parse("2026-07-17T09:00:00.000Z"));

  assert.equal(viewModel.hasSession, true);
  assert.equal(viewModel.status, "draft");
  assert.equal(viewModel.controls.canStart, true);
  assert.equal(viewModel.controls.canPause, false);
  assert.equal(viewModel.summary.studentCount, 0);
  assert.equal(Object.hasOwn(viewModel, "ranking"), false);
  assert.equal(JSON.stringify(viewModel).includes("rank"), false);
});

test("teacher view model groups live students and derives repeated-error and inactivity alerts", () => {
  const now = Date.parse("2026-07-17T09:20:00.000Z");
  const viewModel = buildTeacherSessionViewModel({
    selectedSession: { id: 21, title: "数据流课堂", status: "live", pass_score: 80 },
    overview: {
      session: { id: 21, title: "数据流课堂", status: "live", pass_score: 80 },
      mission: teacherMission,
      remainingSeconds: 600,
      students: [
        { student_id: 1, display_name: "未开始同学", status: "not_started", current_stage_index: 0, last_activity_at: null, result: null },
        { student_id: 2, display_name: "进行中同学", status: "in_progress", current_stage_index: 1, last_activity_at: "2026-07-17T09:19:00.000Z", result: { stageAttempts: [1, 1, 0, 0], stageScores: [90, null, null, null] } },
        { student_id: 3, display_name: "求助同学", status: "in_progress", current_stage_index: 1, last_activity_at: "2026-07-17T09:05:00.000Z", result: { stageAttempts: [1, 4, 0, 0], stageScores: [90, 40, null, null] } },
        { student_id: 4, display_name: "完成同学", status: "completed", current_stage_index: 4, last_activity_at: "2026-07-17T09:18:00.000Z", result: { stageAttempts: [1, 1, 1, 1], stageScores: [90, 90, 90, 90] } },
      ],
    },
    report: null,
    lastUpdatedAt: "2026-07-17T09:19:45.000Z",
    error: null,
  }, now);

  assert.equal(viewModel.status, "live");
  assert.equal(viewModel.remainingSeconds, 600);
  assert.deepEqual(viewModel.summary, {
    studentCount: 4,
    notStarted: 1,
    inProgress: 1,
    completed: 1,
    needsHelp: 1,
  });
  assert.deepEqual(viewModel.stageBuckets.map(({ id, students, notStarted, inProgress, completed, needsHelp }) => ({ id, students, notStarted, inProgress, completed, needsHelp })), [
    { id: "components", students: 4, notStarted: 1, inProgress: 0, completed: 3, needsHelp: 0 },
    { id: "program-flow", students: 4, notStarted: 1, inProgress: 1, completed: 1, needsHelp: 1 },
    { id: "instruction-data", students: 4, notStarted: 3, inProgress: 0, completed: 1, needsHelp: 0 },
    { id: "data-flow", students: 4, notStarted: 3, inProgress: 0, completed: 1, needsHelp: 0 },
  ]);
  assert.equal(viewModel.stageBuckets.every((stage) => (
    stage.notStarted + stage.inProgress + stage.completed + stage.needsHelp === stage.students
  )), true);
  const needsHelp = viewModel.students.find((student) => student.studentId === 3);
  assert.equal(needsHelp.group, "needs_help");
  assert.equal(needsHelp.repeatedErrorCount, 3);
  assert.equal(needsHelp.inactive, true);
  assert.ok(viewModel.alerts.some((alert) => alert.type === "repeated_error" && alert.studentId === 3));
  assert.ok(viewModel.alerts.some((alert) => alert.type === "inactive" && alert.studentId === 3));
  assert.deepEqual(viewModel.controls, { canStart: false, canPause: true, canResume: false, canEnd: true });
});

test("teacher view model keeps overview visible when refresh fails and marks it stale", () => {
  const now = Date.parse("2026-07-17T09:25:00.000Z");
  const viewModel = buildTeacherSessionViewModel({
    selectedSession: { id: 21, title: "数据流课堂", status: "paused" },
    overview: {
      session: { id: 21, title: "数据流课堂", status: "paused" },
      mission: teacherMission,
      remainingSeconds: 480,
      students: [{ student_id: 1, display_name: "保留同学", status: "in_progress", current_stage_index: 2, last_activity_at: "2026-07-17T09:20:00.000Z", result: {} }],
    },
    report: null,
    lastUpdatedAt: "2026-07-17T09:20:00.000Z",
    error: new Error("网络不可用"),
  }, now);

  assert.equal(viewModel.status, "paused");
  assert.equal(viewModel.isStale, true);
  assert.equal(viewModel.staleMessage, "刷新失败，正在显示最后一次课堂数据：网络不可用");
  assert.equal(viewModel.students[0].displayName, "保留同学");
  assert.deepEqual(viewModel.controls, { canStart: false, canPause: false, canResume: true, canEnd: true });
});

test("teacher inactivity begins at exactly fifteen minutes using the real updated_at field", () => {
  const now = Date.parse("2026-07-17T09:20:00.000Z");
  const makeViewModel = (updatedAt) => buildTeacherSessionViewModel({
    selectedSession: { id: 21, status: "live" },
    overview: {
      session: { id: 21, status: "live" },
      mission: teacherMission,
      remainingSeconds: 600,
      students: [{
        student_id: 7,
        display_name: "边界同学",
        status: "in_progress",
        current_stage_index: 1,
        updated_at: updatedAt,
        result: { stageAttempts: [1, 1, 0, 0] },
      }],
    },
    lastUpdatedAt: "2026-07-17T09:20:00.000Z",
  }, now);

  const fourteenFiftyNine = makeViewModel("2026-07-17T09:05:01.000Z");
  assert.equal(fourteenFiftyNine.students[0].inactive, false);
  assert.equal(fourteenFiftyNine.alerts.some((alert) => alert.type === "inactive"), false);

  const fifteenMinutes = makeViewModel("2026-07-17T09:05:00.000Z");
  assert.equal(fifteenMinutes.students[0].lastActivityAt, "2026-07-17T09:05:00.000Z");
  assert.equal(fifteenMinutes.students[0].inactive, true);
  assert.equal(fifteenMinutes.alerts.some((alert) => alert.type === "inactive"), true);
});

test("teacher control response status overrides a retained live overview", () => {
  const base = {
    overview: {
      session: { id: 21, title: "数据流课堂", status: "live" },
      mission: teacherMission,
      remainingSeconds: 300,
      students: [],
    },
    lastUpdatedAt: "2026-07-17T09:20:00.000Z",
  };
  const paused = buildTeacherSessionViewModel({
    ...base,
    selectedSession: { id: 21, title: "数据流课堂", status: "paused" },
  }, Date.parse("2026-07-17T09:20:00.000Z"));
  assert.equal(paused.status, "paused");
  assert.deepEqual(paused.controls, { canStart: false, canPause: false, canResume: true, canEnd: true });

  const frozen = {
    title: "数据流课堂", studentCount: 0, completedStudents: 0, averageScore: 0,
    starDistribution: { 0: 0, 1: 0, 2: 0, 3: 0 }, stages: [], students: [],
  };
  const ended = buildTeacherSessionViewModel({
    ...base,
    selectedSession: { id: 21, title: "数据流课堂", status: "ended" },
    report: frozen,
  }, Date.parse("2026-07-17T09:20:00.000Z"));
  assert.equal(ended.status, "ended");
  assert.equal(ended.endedReport.title, "数据流课堂");
  assert.deepEqual(ended.controls, { canStart: false, canPause: false, canResume: false, canEnd: false });
});

test("teacher view model exposes only frozen ended report fields and real weak spots", () => {
  const report = {
    sessionId: 21,
    title: "数据流课堂",
    endedAt: "2026-07-17T09:30:00.000Z",
    activeSeconds: 1200,
    studentCount: 2,
    completedStudents: 1,
    averageScore: 76,
    starDistribution: { 0: 1, 1: 0, 2: 1, 3: 0 },
    stages: [
      { id: "components", challengeId: "computer-components", passedStudents: 2 },
      { id: "program-flow", challengeId: "program-flow", passedStudents: 1 },
      { id: "instruction-data", challengeId: "instruction-data", passedStudents: 0 },
      { id: "data-flow", challengeId: "data-flow", passedStudents: 0 },
    ],
    students: [
      { studentId: 1, displayName: "完成同学", status: "completed", stars: 2, currentStageIndex: 4, result: { average: 90 } },
      { studentId: 2, displayName: "未完成同学", status: "in_progress", stars: 0, currentStageIndex: 2, result: { average: 62 } },
    ],
  };
  const viewModel = buildTeacherSessionViewModel({
    selectedSession: { id: 21, title: "数据流课堂", status: "ended" },
    overview: null,
    report,
    lastUpdatedAt: "2026-07-17T09:30:00.000Z",
    error: null,
  });

  assert.equal(viewModel.status, "ended");
  assert.equal(viewModel.endedReport.averageScore, 76);
  assert.deepEqual(viewModel.endedReport.starDistribution, [
    { stars: 0, students: 1 }, { stars: 1, students: 0 }, { stars: 2, students: 1 }, { stars: 3, students: 0 },
  ]);
  assert.deepEqual(viewModel.endedReport.weakSpots.map((stage) => stage.id), ["instruction-data", "data-flow", "program-flow", "components"]);
  assert.equal(viewModel.endedReport.students[1].displayName, "未完成同学");
  assert.deepEqual(viewModel.controls, { canStart: false, canPause: false, canResume: false, canEnd: false });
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
