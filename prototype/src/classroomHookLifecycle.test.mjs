import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import * as classroomState from "./classroomSessionState.js";
import { useClassroomSession } from "./hooks/useClassroomSession.js";
import { useTeacherSession } from "./hooks/useTeacherSession.js";

test("effect setup restores the render scope after StrictMode cleanup replay", () => {
  assert.equal(typeof classroomState.restoreEffectScope, "function");
  const lifecycle = classroomState.createScopeLifecycle();
  const renderScope = lifecycle.enter([true, 7]);
  const scopeRef = { current: renderScope.token };

  scopeRef.current = lifecycle.invalidate();
  assert.equal(scopeRef.current === renderScope.token, false);
  classroomState.restoreEffectScope(scopeRef, renderScope.token);
  assert.equal(scopeRef.current, renderScope.token);
});

test("teacher report scope rejects a requested session different from the selection", () => {
  const mismatched = { classId: 1, sessionId: 11, selectedSessionId: 12 };
  assert.equal(classroomState.teacherRequestScopeMatches(mismatched, mismatched), false);
});

function deferred() {
  let resolve;
  const promise = new Promise((resolvePromise) => { resolve = resolvePromise; });
  return { promise, resolve };
}

function createStorage(entries = []) {
  const values = new Map(entries);
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
    has: (key) => values.has(key),
  };
}

function liveSnapshot({ stageIndex = 0 } = {}) {
  return {
    session: { id: 11, status: "live", remaining_seconds: 500 },
    studentState: { status: "in_progress", current_stage_index: stageIndex },
    mission: { stages: [
      { id: "components", challengeId: "computer-components" },
      { id: "program-flow", challengeId: "program-flow" },
    ] },
  };
}

test("student scope switch synchronously invalidates old work and visible state", () => {
  assert.equal(typeof classroomState.createScopeLifecycle, "function");
  assert.equal(typeof classroomState.scopeClassroomState, "function");
  const lifecycle = classroomState.createScopeLifecycle();
  const apiClient = {};
  const storage = createStorage();
  const first = lifecycle.enter([true, 7, apiClient, storage]);
  const switched = lifecycle.enter([true, 8, apiClient, storage]);
  assert.equal(switched.changed, true);
  assert.equal(lifecycle.isCurrent(first.token), false);
  assert.deepEqual(classroomState.scopeClassroomState({
    snapshot: liveSnapshot(), loading: true, isSubmitting: true,
    loadError: new Error("old"), lastUpdatedAt: "old",
  }, first.token, switched.token), {
    snapshot: null, loading: false, isSubmitting: false,
    loadError: null, lastUpdatedAt: null,
  });
});

test("ended snapshots detach pending refs while stage changes attach current persisted work", () => {
  assert.equal(typeof classroomState.reconcilePendingSubmission, "function");
  const oldKey = "classroom:pending:7:11:components";
  const newKey = "classroom:pending:7:11:program-flow";
  const request = { clientSubmissionId: "pending-1", payload: {} };
  const nextRequest = { clientSubmissionId: "pending-2", payload: {} };
  const storage = createStorage([[oldKey, JSON.stringify(request)], [newKey, JSON.stringify(nextRequest)]]);
  const ended = liveSnapshot();
  ended.session.status = "ended";
  assert.deepEqual(classroomState.reconcilePendingSubmission({
    snapshot: ended, userId: 7, storage, activeKey: oldKey, activeRequest: request,
  }), { key: null, request: null });
  assert.deepEqual(classroomState.reconcilePendingSubmission({
    snapshot: liveSnapshot({ stageIndex: 1 }), userId: 7, storage,
    activeKey: oldKey, activeRequest: request,
  }), { key: newKey, request: nextRequest });
  assert.equal(storage.has(oldKey), true);
});

test("retry validation requires current enabled user session stage and submit state", () => {
  assert.equal(typeof classroomState.canRetryPendingSubmission, "function");
  const eligible = {
    enabled: true,
    snapshot: liveSnapshot(),
    userId: 7,
    key: "classroom:pending:7:11:components",
    request: { clientSubmissionId: "pending-1", payload: {} },
  };
  assert.equal(classroomState.canRetryPendingSubmission(eligible), true);
  assert.equal(classroomState.canRetryPendingSubmission({
    ...eligible, snapshot: liveSnapshot({ stageIndex: 1 }),
  }), false);
  const ended = liveSnapshot();
  ended.session.status = "ended";
  assert.equal(classroomState.canRetryPendingSubmission({ ...eligible, snapshot: ended }), false);
  assert.equal(classroomState.canRetryPendingSubmission({ ...eligible, enabled: false }), false);
});

test("teacher class scope hides old controls and report scope follows selection", () => {
  assert.equal(typeof classroomState.scopeTeacherSessionState, "function");
  assert.equal(typeof classroomState.teacherRequestScopeMatches, "function");
  const oldState = {
    selectedSession: { id: 11 }, overview: { session: { id: 11 } },
    report: {}, loading: true, error: new Error("old"), lastUpdatedAt: "old",
  };
  assert.deepEqual(classroomState.scopeTeacherSessionState(oldState, 1, 2), {
    selectedSession: null, overview: null, report: null, loading: false,
    error: null, lastUpdatedAt: null,
  });
  assert.equal(classroomState.scopeTeacherSessionState(oldState, 1, 1), oldState);
  const scope = { classId: 1, sessionId: 11, selectedSessionId: 11 };
  assert.equal(classroomState.teacherRequestScopeMatches(scope, scope), true);
  assert.equal(classroomState.teacherRequestScopeMatches(scope, {
    classId: 1, sessionId: 12, selectedSessionId: 12,
  }), false);
});

test("teacher mutation queue coalesces identical keys and FIFO-runs distinct work", async () => {
  assert.equal(typeof classroomState.createKeyedMutationQueue, "function");
  const queue = classroomState.createKeyedMutationQueue();
  const gate = deferred();
  const calls = [];
  const first = queue.run("create:1:10", async () => {
    calls.push("create-10");
    return gate.promise;
  });
  const identical = queue.run("create:1:10", async () => "wrong");
  const second = queue.run("create:1:20", async () => {
    calls.push("create-20");
    return "second";
  });
  const third = queue.run("pause:11", async () => {
    calls.push("pause-11");
    return "third";
  });
  assert.equal(first, identical);
  assert.notEqual(first, second);
  assert.notEqual(second, third);
  await Promise.resolve();
  assert.deepEqual(calls, ["create-10"]);
  gate.resolve("first");
  assert.equal(await identical, "first");
  assert.equal(await second, "second");
  assert.equal(await third, "third");
  assert.deepEqual(calls, ["create-10", "create-20", "pause-11"]);
});

test("teacher mutation queue preserves non-adjacent repeated operations", async () => {
  const queue = classroomState.createKeyedMutationQueue();
  const firstGate = deferred();
  const calls = [];
  const firstPause = queue.run("pause:11", async () => {
    calls.push("pause:first");
    return firstGate.promise;
  });
  const resume = queue.run("resume:11", async () => {
    calls.push("resume");
    return "resumed";
  });
  const finalPause = queue.run("pause:11", async () => {
    calls.push("pause:final");
    return "paused";
  });

  assert.notEqual(firstPause, resume);
  assert.notEqual(firstPause, finalPause);
  await Promise.resolve();
  assert.deepEqual(calls, ["pause:first"]);
  firstGate.resolve("first-paused");
  assert.equal(await firstPause, "first-paused");
  assert.equal(await resume, "resumed");
  assert.equal(await finalPause, "paused");
  assert.deepEqual(calls, ["pause:first", "resume", "pause:final"]);
});

test("both hooks have a thin server-render wiring path without new dependencies", () => {
  function Harness() {
    const apiClient = {};
    const student = useClassroomSession({ userId: null, enabled: false, apiClient, storage: null });
    const teacher = useTeacherSession({ classId: null, enabled: false, apiClient });
    return React.createElement("output", null, JSON.stringify({
      snapshot: student.snapshot,
      selectedSession: teacher.selectedSession,
    }));
  }
  const html = renderToStaticMarkup(React.createElement(Harness));
  assert.match(html, /&quot;snapshot&quot;:null/);
  assert.match(html, /&quot;selectedSession&quot;:null/);
});

test("deferred report completion cannot overwrite a newer selection or clear its loading", async () => {
  const requestGuard = classroomState.createLatestRequestGuard();
  const gate = deferred();
  let selectedSessionId = 11;
  let report = null;
  let loading = true;
  const token = requestGuard.begin();
  const expectedScope = { classId: 1, sessionId: 11, selectedSessionId: 11 };
  const flight = gate.promise.then((result) => {
    const currentScope = { classId: 1, sessionId: 11, selectedSessionId };
    if (requestGuard.isCurrent(token)
      && classroomState.teacherRequestScopeMatches(expectedScope, currentScope)) {
      report = result;
      loading = false;
    }
  });

  selectedSessionId = 12;
  requestGuard.invalidate();
  gate.resolve({ id: "old-report" });
  await flight;
  assert.equal(report, null);
  assert.equal(loading, true);
});

test("deferred student load cannot commit after an enabled user switch", async () => {
  const lifecycle = classroomState.createScopeLifecycle();
  const first = lifecycle.enter([true, 7]);
  const gate = deferred();
  let snapshot = null;
  const flight = gate.promise.then((result) => {
    if (lifecycle.isCurrent(first.token)) snapshot = result;
  });

  lifecycle.enter([true, 8]);
  gate.resolve(liveSnapshot());
  await flight;
  assert.equal(snapshot, null);
});
