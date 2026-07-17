import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { createServer } from "vite";

import { withResourceStack } from "../scripts/classroom-hook-test-runtime.mjs";
const liveSnapshot = (id) => ({
  session: { id, status: "live", remaining_seconds: 500 },
  studentState: { status: "in_progress", current_stage_index: 0 },
  mission: { stages: [{ id: "components", challengeId: "computer-components" }] },
});


async function pending(page, type) {
  return page.evaluate((requestType) => window.classroomHarness.requests(requestType), type);
}

async function mountHarness(page, props) {
  const revision = await page.evaluate((options) => window.classroomHarness.mount(options), props);
  await page.waitForFunction((expected) => (
    window.classroomHarness.state().revision === expected
  ), revision);
  return revision;
}

async function rerenderHarness(page, patch) {
  const revision = await page.evaluate((options) => window.classroomHarness.rerender(options), patch);
  await page.waitForFunction((expected) => window.classroomHarness.state().revision === expected, revision);
  return revision;
}

test("classroom hooks survive real StrictMode lifecycles and deferred races", { timeout: 60_000 }, async (t) => withResourceStack(async (register) => {
  const vite = register(await createServer({
    root: process.cwd(),
    logLevel: "error",
    server: { host: "127.0.0.1", port: 0 },
  }), (resource) => resource.close());
  await vite.listen();
  const address = vite.httpServer.address();
  const browser = register(await chromium.launch({ headless: true }), (resource) => resource.close());
  const page = register(await browser.newPage(), (resource) => resource.close());
    await page.goto(`http://127.0.0.1:${address.port}/scripts/fixtures/classroom-hook-lifecycle.html`);
    await page.waitForFunction(() => window.__harnessReady === true);
    const runCase = async (name, body) => {
      if (process.env.CLASSROOM_HOOK_CASE && !name.includes(process.env.CLASSROOM_HOOK_CASE)) return;
      await page.evaluate(() => window.classroomHarness.reset());
      await t.test(name, body);
    };

    await runCase("harness isolation can leave unresolved work in one case", async () => {
      await mountHarness(page, { strict: false, teacherEnabled: false, userId: 7 });
      await page.waitForFunction(() => window.classroomHarness.requests("current").length === 1);
      await page.evaluate(() => window.localStorage.setItem("harness-isolation", "dirty"));
    });

    await runCase("harness isolation resets requests and storage before the next case", async () => {
      assert.equal((await pending(page)).length, 0);
      assert.equal(await page.evaluate(() => window.localStorage.length), 0);
      await mountHarness(page, { strict: false, teacherEnabled: false, userId: 7 });
      await page.waitForFunction(() => window.classroomHarness.requests("current").length === 1);
    });

    await runCase("StrictMode cleanup replay leaves student loads and teacher callbacks active", async () => {
      await mountHarness(page, { strict: true, userId: 7, classId: 1 });
      await page.waitForFunction(() => window.classroomHarness.requests("current").length > 0);
      const current = await pending(page, "current");
      for (const entry of current) {
        await page.evaluate(({ id, value }) => window.classroomHarness.resolve(id, value), {
          id: entry.id,
          value: liveSnapshot(11),
        });
      }
      await page.waitForFunction(() => window.classroomHarness.state().student.sessionId === 11);

      await page.evaluate(() => window.classroomHarness.selectTeacher({ id: 11, status: "live" }));
      await page.waitForFunction(() => window.classroomHarness.state().teacher.selectedSessionId === 11);
    });

    await runCase("report requests cannot target a session other than the current selection", async () => {
      await mountHarness(page, { strict: false, studentEnabled: false, classId: 1 });
      await page.evaluate(() => window.classroomHarness.selectTeacher({ id: 12, status: "ended" }));
      await page.waitForFunction(() => window.classroomHarness.state().teacher.selectedSessionId === 12);
      await page.evaluate(() => window.classroomHarness.startReport(11));
      await page.waitForFunction(() => window.__teacherResults.report?.ok === true);
      const reports = await pending(page, "report");
      const state = await page.evaluate(() => window.classroomHarness.state());
      assert.equal(reports.length, 0);
      assert.equal(state.teacher.reportId, null);
    });

    await runCase("class switches isolate controls while filters and same-class selection persist", async () => {
      await mountHarness(page, { strict: false, studentEnabled: false, classId: 1 });
      await page.evaluate(() => {
        window.classroomHarness.selectTeacher({ id: 11, status: "live" });
        window.classroomHarness.setFilters({ status: "needs_help", query: "Li" });
      });
      await page.waitForFunction(() => {
        const state = window.classroomHarness.state().teacher;
        return state.selectedSessionId === 11
          && state.filters.status === "needs_help"
          && state.filters.query === "Li";
      });
      await rerenderHarness(page, { classId: 2 });
      let state = await page.evaluate(() => window.classroomHarness.state());
      assert.equal(state.teacher.selectedSessionId, null);
      assert.deepEqual(state.teacher.filters, { status: "needs_help", query: "Li" });

      await page.evaluate(() => window.classroomHarness.selectTeacher({ id: 22, status: "live" }));
      await rerenderHarness(page, { classId: 2 });
      await page.waitForFunction(() => window.classroomHarness.state().teacher.selectedSessionId === 22);
      state = await page.evaluate(() => window.classroomHarness.state());
      assert.equal(state.teacher.selectedSessionId, 22);
    });

    await runCase("teacher discovery survives view disable and a fresh hook recovers the current session", async () => {
      await mountHarness(page, { strict: false, studentEnabled: false, teacherEnabled: true, classId: 7 });
      await page.waitForFunction(() => window.classroomHarness.requests("teacher-current").length === 1);
      let discovery = (await pending(page, "teacher-current"))[0];
      assert.deepEqual(discovery.args, [7]);
      await page.evaluate((id) => window.classroomHarness.resolve(id, { session: { id: 71, status: "paused", title: "恢复课堂" } }), discovery.id);
      await page.waitForFunction(() => window.classroomHarness.requests("overview").length === 1);
      let overview = (await pending(page, "overview"))[0];
      await page.evaluate((id) => window.classroomHarness.resolve(id, { session: { id: 71, status: "paused", title: "恢复课堂" }, mission: { stages: [] }, remainingSeconds: 300, students: [] }), overview.id);
      await page.waitForFunction(() => window.classroomHarness.state().teacher.selectedSessionId === 71);

      await rerenderHarness(page, { teacherEnabled: false });
      assert.equal((await page.evaluate(() => window.classroomHarness.state().teacher.selectedSessionId)), 71);
      await rerenderHarness(page, { teacherEnabled: true });
      assert.equal((await page.evaluate(() => window.classroomHarness.state().teacher.selectedSessionId)), 71);
      const lingeringOverviews = await pending(page, "overview");
      for (const entry of lingeringOverviews) {
        await page.evaluate((id) => window.classroomHarness.resolve(id, {
          session: { id: 71, status: "paused", title: "??????" },
          mission: { stages: [] }, remainingSeconds: 300, students: [],
        }), entry.id);
      }
      await page.waitForFunction(() => window.classroomHarness.requests("overview").length === 0);
      await rerenderHarness(page, { teacherEnabled: false });


      await mountHarness(page, { strict: false, studentEnabled: false, teacherEnabled: true, classId: 7 });
      await page.waitForFunction(() => window.classroomHarness.requests("teacher-current").length === 1);
      discovery = (await pending(page, "teacher-current"))[0];
      await page.evaluate((id) => window.classroomHarness.resolve(id, { session: { id: 71, status: "live", title: "恢复课堂" } }), discovery.id);
      await page.waitForFunction(() => window.classroomHarness.requests("overview").length === 1);
      overview = (await pending(page, "overview"))[0];
      await page.evaluate((id) => window.classroomHarness.resolve(id, { session: { id: 71, status: "live", title: "恢复课堂" }, mission: { stages: [] }, remainingSeconds: 250, students: [] }), overview.id);
      await page.waitForFunction(() => window.classroomHarness.state().teacher.selectedSessionId === 71);
    });

    await runCase("ended overview loads the report automatically and manual refresh retries a failed report", async () => {
      await mountHarness(page, { strict: false, studentEnabled: false, teacherEnabled: true, classId: 1 });
      await page.waitForFunction(() => window.classroomHarness.requests("teacher-current").length === 1);
      const discovery = (await pending(page, "teacher-current"))[0];
      await page.evaluate((id) => window.classroomHarness.resolve(id, { session: { id: 11, status: "live" } }), discovery.id);
      await page.waitForFunction(() => window.classroomHarness.requests("overview").length === 1);
      let overview = (await pending(page, "overview"))[0];
      await page.evaluate((id) => window.classroomHarness.resolve(id, { session: { id: 11, status: "ended" }, mission: { stages: [] }, remainingSeconds: 0, students: [] }), overview.id);
      await page.waitForFunction(() => window.classroomHarness.requests("report").length === 1);
      let report = (await pending(page, "report"))[0];
      await page.evaluate((id) => window.classroomHarness.reject(id, { message: "report unavailable", code: "BUSY", retryable: true }), report.id);
      await page.waitForFunction(() => window.classroomHarness.state().teacher.selectedSessionStatus === "ended" && window.classroomHarness.state().teacher.loading === false);
      assert.equal((await page.evaluate(() => window.classroomHarness.state().teacher.reportId)), null);

      await page.evaluate(() => { window.classroomHarness.startTeacherRefresh(11, "ended-retry"); });
      await page.waitForFunction(() => window.classroomHarness.requests("overview").length === 1);
      overview = (await pending(page, "overview"))[0];
      await page.evaluate((id) => window.classroomHarness.resolve(id, { session: { id: 11, status: "ended" }, mission: { stages: [] }, remainingSeconds: 0, students: [] }), overview.id);
      await page.waitForFunction(() => window.classroomHarness.requests("report").length === 1);
      report = (await pending(page, "report"))[0];
      await page.evaluate((id) => window.classroomHarness.resolve(id, { report: { id: "frozen-11" } }), report.id);
      await page.waitForFunction(() => window.classroomHarness.state().teacher.reportId === "frozen-11");
    });

    await runCase("teacher work serializes a report before a later mutation without losing the commit", async () => {
      await mountHarness(page, { strict: false, studentEnabled: false, classId: 1 });
      await page.evaluate(() => window.classroomHarness.selectTeacher({ id: 11, status: "ended" }));
      await page.waitForFunction(() => window.classroomHarness.state().teacher.selectedSessionId === 11);
      await page.evaluate(() => { window.classroomHarness.startReport(11); });
      await page.waitForFunction(() => window.classroomHarness.requests("report").length === 1);
      const reportRequest = (await pending(page, "report"))[0];

      await page.evaluate(() => {
        window.classroomHarness.startCreate({ durationMinutes: 10 }, "overlap");
      });
      assert.equal((await pending(page, "create")).length, 0);

      await page.evaluate((id) => window.classroomHarness.resolve(id, { report: { id: "earlier-report" } }), reportRequest.id);
      await page.waitForFunction(() => (
        window.classroomHarness.requests("create").length === 1
        && window.classroomHarness.state().teacher.loading === true
      ));
      const createRequest = (await pending(page, "create"))[0];

      await page.evaluate((id) => window.classroomHarness.resolve(id, { session: { id: 13, status: "draft" } }), createRequest.id);
      await page.waitForFunction(() => {
        const state = window.classroomHarness.state().teacher;
        return window.__mutationResults.overlap?.ok === true
          && state.loading === false
          && state.selectedSessionId === 13
          && state.reportId === null;
      });
    });

    await runCase("public teacher mutations preserve promise identity, FIFO order, and distinct results", async () => {
      await mountHarness(page, { strict: false, studentEnabled: false, classId: 1 });
      await page.evaluate(() => {
        window.classroomHarness.compareCreates(
          { durationMinutes: 10, passScore: 80 },
          { durationMinutes: 20, passScore: 80 },
        );
      });
      await page.waitForFunction(() => window.classroomHarness.requests("create").length === 1);
      assert.equal(await page.evaluate(() => window.__mutationPromiseIdentity), true);
      assert.equal(await page.evaluate(() => window.__mutationDistinctIdentity), true);
      let createRequest = (await pending(page, "create"))[0];
      await page.evaluate((id) => window.classroomHarness.resolve(id, { session: { id: 101, status: "draft" } }), createRequest.id);
      await page.waitForFunction(() => window.classroomHarness.requests("create").length === 1);
      createRequest = (await pending(page, "create"))[0];
      await page.evaluate((id) => window.classroomHarness.resolve(id, { session: { id: 102, status: "draft" } }), createRequest.id);
      await page.waitForFunction(() => window.__mutationResults?.distinct);
      const results = await page.evaluate(() => window.__mutationResults);
      assert.deepEqual(results.first, { ok: true, sessionId: 101 });
      assert.deepEqual(results.identical, { ok: true, sessionId: 101 });
      assert.deepEqual(results.distinct, { ok: true, sessionId: 102 });
    });

    await runCase("student user switches reject stale deferred loads", async () => {
      await mountHarness(page, { strict: false, teacherEnabled: false, userId: 7 });
      await page.waitForFunction(() => window.classroomHarness.requests("current").length === 1);
      let current = (await pending(page, "current"))[0];
      await page.evaluate(({ id, value }) => window.classroomHarness.resolve(id, value), { id: current.id, value: liveSnapshot(11) });
      await page.waitForFunction(() => window.classroomHarness.state().student.sessionId === 11);

      await page.evaluate(() => window.classroomHarness.startStudentLoad());
      await page.waitForFunction(() => window.classroomHarness.requests("current").length === 1);
      const oldLoad = (await pending(page, "current"))[0];
      await rerenderHarness(page, { userId: 8 });
      await page.waitForFunction(() => window.classroomHarness.requests("current").length === 2);
      current = (await pending(page, "current")).find((entry) => entry.id !== oldLoad.id);
      await page.evaluate(({ id, value }) => window.classroomHarness.resolve(id, value), { id: oldLoad.id, value: liveSnapshot(77) });
      await page.evaluate(({ id, value }) => window.classroomHarness.resolve(id, value), { id: current.id, value: liveSnapshot(88) });
      await page.waitForFunction(() => window.classroomHarness.state().student.sessionId === 88);
    });

    await runCase("student submissions share only retry identity and preserve active pending ownership", async () => {
      await mountHarness(page, { strict: false, teacherEnabled: false, userId: 7 });
      await page.waitForFunction(() => window.classroomHarness.requests("current").length === 1);
      const current = (await pending(page, "current"))[0];
      await page.evaluate(({ id, value }) => window.classroomHarness.resolve(id, value), {
        id: current.id,
        value: liveSnapshot(11),
      });
      await page.waitForFunction(() => window.classroomHarness.state().student.sessionId === 11);

      await page.evaluate(() => {
        window.classroomHarness.compareStudentSubmissions(
          { challengeId: "computer-components", result: { completed: true, answer: "first" } },
          { challengeId: "computer-components", result: { completed: true, answer: "second" } },
        );
      });
      await page.waitForFunction(() => window.classroomHarness.requests("submit").length === 1);
      const submitRequest = (await pending(page, "submit"))[0];
      const firstSubmissionId = submitRequest.args[0].clientSubmissionId;
      assert.equal(await page.evaluate(() => window.__studentRetryPromiseIdentity), true);
      assert.equal(await page.evaluate(() => window.__studentDistinctPromiseIdentity), true);
      await page.waitForFunction((submissionId) => (
        window.classroomHarness.state().student.pending === submissionId
      ), firstSubmissionId);

      const storedPending = await page.evaluate(() => JSON.parse(
        window.localStorage.getItem("classroom:pending:7:11:components"),
      ));
      assert.equal(storedPending.clientSubmissionId, firstSubmissionId);
      assert.equal(storedPending.payload.result.answer, "first");

      await page.evaluate((id) => window.classroomHarness.resolve(id, { marker: "first-result" }), submitRequest.id);
      await page.waitForFunction(() => (
        window.__studentResults.first
        && window.__studentResults.retry
        && window.__studentResults.distinct
      ));
      const results = await page.evaluate(() => window.__studentResults);
      assert.deepEqual(results.first, { ok: true, marker: "first-result" });
      assert.deepEqual(results.retry, { ok: true, marker: "first-result" });
      assert.deepEqual(results.distinct, {
        ok: false,
        code: "CLASSROOM_SUBMISSION_BUSY",
        retryable: false,
      });
    });

    await runCase("persisted unresolved reload replays the same student submission UUID", async () => {
      await mountHarness(page, { strict: false, teacherEnabled: false, userId: 7 });
      await page.waitForFunction(() => window.classroomHarness.requests("current").length === 1);
      let current = (await pending(page, "current"))[0];
      await page.evaluate(({ id, value }) => window.classroomHarness.resolve(id, value), {
        id: current.id,
        value: liveSnapshot(11),
      });
      await page.waitForFunction(() => window.classroomHarness.state().student.sessionId === 11);

      await page.evaluate(() => { window.classroomHarness.startStudentSubmit({ answer: "before-reload" }, "before-reload"); });
      await page.waitForFunction(() => window.classroomHarness.requests("submit").length === 1);
      const initialRequest = (await pending(page, "submit"))[0];
      const initialSubmissionId = initialRequest.args[0].clientSubmissionId;
      const storedBeforeReload = await page.evaluate(() => JSON.parse(
        window.localStorage.getItem("classroom:pending:7:11:components"),
      ));

      await page.reload();
      await page.waitForFunction(() => window.__harnessReady === true);
      await mountHarness(page, { strict: false, teacherEnabled: false, userId: 7 });
      await page.waitForFunction(() => window.classroomHarness.requests("current").length === 1);
      current = (await pending(page, "current"))[0];
      await page.evaluate(({ id, value }) => window.classroomHarness.resolve(id, value), {
        id: current.id,
        value: liveSnapshot(11),
      });
      await page.waitForFunction((submissionId) => (
        window.classroomHarness.state().student.pending === submissionId
      ), initialSubmissionId);

      await page.evaluate(() => { window.classroomHarness.startStudentRetry("after-reload"); });
      const replayed = await pending(page, "submit");
      assert.equal(storedBeforeReload.replayable, true);
      assert.equal(replayed.length, 1);
      assert.equal(replayed[0].args[0].clientSubmissionId, initialSubmissionId);
      await page.evaluate((id) => window.classroomHarness.resolve(id, { marker: "after-reload" }), replayed[0].id);
      await page.waitForFunction(() => window.__studentResults["after-reload"]?.ok === true);
    });

    await runCase("legacy retained student submissions without a marker remain replayable", async () => {
      const legacySubmissionId = "legacy-unresolved-submission";
      await page.evaluate((submissionId) => window.localStorage.setItem(
        "classroom:pending:7:11:components",
        JSON.stringify({
          clientSubmissionId: submissionId,
          payload: { answer: "legacy" },
        }),
      ), legacySubmissionId);
      await mountHarness(page, { strict: false, teacherEnabled: false, userId: 7 });
      await page.waitForFunction(() => window.classroomHarness.requests("current").length === 1);
      const current = (await pending(page, "current"))[0];
      await page.evaluate(({ id, value }) => window.classroomHarness.resolve(id, value), {
        id: current.id,
        value: liveSnapshot(11),
      });
      await page.waitForFunction((submissionId) => (
        window.classroomHarness.state().student.pending === submissionId
      ), legacySubmissionId);

      await page.evaluate(() => { window.classroomHarness.startStudentRetry("legacy-retry"); });
      const replayed = await pending(page, "submit");
      assert.equal(replayed.length, 1);
      assert.equal(replayed[0].args[0].clientSubmissionId, legacySubmissionId);
      await page.evaluate((id) => window.classroomHarness.resolve(id, { marker: "legacy-replayed" }), replayed[0].id);
      await page.waitForFunction(() => window.__studentResults["legacy-retry"]?.ok === true);
    });
    await runCase("terminal student failures cannot be replayed manually", async () => {
      await mountHarness(page, { strict: false, teacherEnabled: false, userId: 7 });
      await page.evaluate(() => window.localStorage.clear());
      await page.waitForFunction(() => window.classroomHarness.requests("current").length === 1);
      const current = (await pending(page, "current"))[0];
      await page.evaluate(({ id, value }) => window.classroomHarness.resolve(id, value), {
        id: current.id,
        value: liveSnapshot(11),
      });
      await page.waitForFunction(() => window.classroomHarness.state().student.sessionId === 11);

      await page.evaluate(() => { window.classroomHarness.startStudentSubmit({ answer: "terminal" }, "terminal"); });
      await page.waitForFunction(() => window.classroomHarness.requests("submit").length === 1);
      const submitRequest = (await pending(page, "submit"))[0];
      await page.evaluate((id) => window.classroomHarness.reject(id, {
        name: "ApiError",
        message: "session ended",
        code: "SESSION_ENDED",
        retryable: false,
        status: 409,
      }), submitRequest.id);
      await page.waitForFunction(() => window.__studentResults.terminal?.ok === false);

      await page.evaluate(() => { window.classroomHarness.startStudentRetry("terminal-retry"); });
      const replayed = await pending(page, "submit");
      assert.equal(replayed.length, 0);
      const stored = await page.evaluate(() => JSON.parse(
        window.localStorage.getItem("classroom:pending:7:11:components"),
      ));
      assert.equal(stored.clientSubmissionId, submitRequest.args[0].clientSubmissionId);
    });

    await runCase("ordinary submits cannot transparently reuse a terminal pending request", async () => {
      await mountHarness(page, { strict: false, teacherEnabled: false, userId: 7 });
      await page.evaluate(() => window.localStorage.clear());
      await page.waitForFunction(() => window.classroomHarness.requests("current").length === 1);
      const current = (await pending(page, "current"))[0];
      await page.evaluate(({ id, value }) => window.classroomHarness.resolve(id, value), {
        id: current.id,
        value: liveSnapshot(11),
      });
      await page.waitForFunction(() => window.classroomHarness.state().student.sessionId === 11);

      await page.evaluate(() => { window.classroomHarness.startStudentSubmit({ answer: "terminal" }, "terminal"); });
      await page.waitForFunction(() => window.classroomHarness.requests("submit").length === 1);
      const submitRequest = (await pending(page, "submit"))[0];
      const terminalSubmissionId = submitRequest.args[0].clientSubmissionId;
      await page.evaluate((id) => window.classroomHarness.reject(id, {
        name: "ApiError",
        message: "session ended",
        code: "SESSION_ENDED",
        retryable: false,
        status: 409,
      }), submitRequest.id);
      await page.waitForFunction(() => window.__studentResults.terminal?.ok === false);

      await page.evaluate(() => {
        window.classroomHarness.startStudentSubmit({ answer: "later" }, "later");
      });
      const replayed = await pending(page, "submit");
      assert.equal(replayed.length, 0);
      await page.waitForFunction(() => window.__studentResults.later);
      const result = await page.evaluate(() => window.__studentResults.later);
      assert.deepEqual(result, { ok: false, code: "SESSION_ENDED", retryable: false });
      const stored = await page.evaluate(() => JSON.parse(
        window.localStorage.getItem("classroom:pending:7:11:components"),
      ));
      assert.equal(stored.clientSubmissionId, terminalSubmissionId);
    });

    await runCase("network and explicitly retryable student failures replay the retained request", async () => {
      await mountHarness(page, { strict: false, teacherEnabled: false, userId: 7 });
      await page.evaluate(() => window.localStorage.clear());
      await page.waitForFunction(() => window.classroomHarness.requests("current").length === 1);
      const current = (await pending(page, "current"))[0];
      await page.evaluate(({ id, value }) => window.classroomHarness.resolve(id, value), {
        id: current.id,
        value: liveSnapshot(11),
      });
      await page.waitForFunction(() => window.classroomHarness.state().student.sessionId === 11);

      await page.evaluate(() => { window.classroomHarness.startStudentSubmit({ answer: "network" }, "network"); });
      await page.waitForFunction(() => window.classroomHarness.requests("submit").length === 1);
      let submitRequest = (await pending(page, "submit"))[0];
      const networkSubmissionId = submitRequest.args[0].clientSubmissionId;
      await page.evaluate((id) => window.classroomHarness.reject(id, {
        name: "TypeError",
        message: "Failed to fetch",
      }), submitRequest.id);
      await page.waitForFunction(() => window.__studentResults.network?.ok === false);
      await page.evaluate(() => { window.classroomHarness.startStudentRetry("network-retry"); });
      await page.waitForFunction(() => window.classroomHarness.requests("submit").length === 1);
      submitRequest = (await pending(page, "submit"))[0];
      assert.equal(submitRequest.args[0].clientSubmissionId, networkSubmissionId);
      await page.evaluate((id) => window.classroomHarness.resolve(id, { marker: "network-replayed" }), submitRequest.id);
      await page.waitForFunction(() => window.__studentResults["network-retry"]?.ok === true);

      await page.evaluate(() => { window.classroomHarness.startStudentSubmit({ answer: "retryable" }, "retryable"); });
      await page.waitForFunction(() => window.classroomHarness.requests("submit").length === 1);
      submitRequest = (await pending(page, "submit"))[0];
      const retryableSubmissionId = submitRequest.args[0].clientSubmissionId;
      await page.evaluate((id) => window.classroomHarness.reject(id, {
        name: "ApiError",
        message: "busy",
        code: "BUSY",
        retryable: true,
        status: 503,
      }), submitRequest.id);
      await page.waitForFunction(() => window.__studentResults.retryable?.ok === false);
      await page.evaluate(() => { window.classroomHarness.startStudentRetry("retryable-retry"); });
      await page.waitForFunction(() => window.classroomHarness.requests("submit").length === 1);
      submitRequest = (await pending(page, "submit"))[0];
      assert.equal(submitRequest.args[0].clientSubmissionId, retryableSubmissionId);
      await page.evaluate((id) => window.classroomHarness.resolve(id, { marker: "retryable-replayed" }), submitRequest.id);
      await page.waitForFunction(() => window.__studentResults["retryable-retry"]?.ok === true);
    });



    await runCase("teacher pause resume pause controls preserve all three FIFO operations", async () => {
      await mountHarness(page, { strict: false, studentEnabled: false, classId: 1 });
      await page.evaluate(() => window.classroomHarness.selectTeacher({ id: 11, status: "ended" }));
      await page.waitForFunction(() => window.classroomHarness.state().teacher.selectedSessionId === 11);

      await page.evaluate(() => {
        window.classroomHarness.startControl("pause", 11, "first-pause");
        window.classroomHarness.startControl("resume", 11, "resume");
        window.classroomHarness.startControl("pause", 11, "final-pause");
      });
      await page.waitForFunction(() => window.classroomHarness.requests("pause").length === 1);
      assert.equal((await pending(page, "resume")).length, 0);
      let pauseRequest = (await pending(page, "pause"))[0];
      await page.evaluate((id) => window.classroomHarness.resolve(id, {
        session: { id: 11, status: "paused" },
      }), pauseRequest.id);

      await page.waitForFunction(() => window.classroomHarness.requests("resume").length === 1);
      const resumeRequest = (await pending(page, "resume"))[0];
      await page.evaluate((id) => window.classroomHarness.resolve(id, {
        session: { id: 11, status: "live" },
      }), resumeRequest.id);
      await page.waitForFunction(() => window.__teacherResults.resume?.ok === true);

      const finalPauseRequests = await pending(page, "pause");
      assert.equal(finalPauseRequests.length, 1);
      pauseRequest = finalPauseRequests[0];
      await page.evaluate((id) => window.classroomHarness.resolve(id, {
        session: { id: 11, status: "paused" },
      }), pauseRequest.id);
      await page.waitForFunction(() => window.__teacherResults["final-pause"]?.ok === true);
      const state = await page.evaluate(() => window.classroomHarness.state().teacher);
      assert.equal(state.selectedSessionStatus, "paused");
    });
    await runCase("teacher report ownership survives a newer public overview refresh", async () => {
      await mountHarness(page, { strict: false, studentEnabled: false, classId: 1 });
      await page.evaluate(() => window.classroomHarness.selectTeacher({ id: 11, status: "ended" }));
      await page.waitForFunction(() => window.classroomHarness.state().teacher.selectedSessionId === 11);
      const reportIds = await page.evaluate(() => (
        window.classroomHarness.requests("report").map(({ id }) => id)
      ));
      await page.evaluate(() => { window.classroomHarness.startReport(11, "overlap-report"); });
      await page.waitForFunction((ids) => (
        window.classroomHarness.requests("report").some(({ id }) => !ids.includes(id))
      ), reportIds);
      const reportRequest = (await pending(page, "report")).find(({ id }) => !reportIds.includes(id));

      const overviewIds = await page.evaluate(() => (
        window.classroomHarness.requests("overview").map(({ id }) => id)
      ));
      await page.evaluate(() => { window.classroomHarness.startTeacherRefresh(11, "overlap-overview"); });
      await page.waitForFunction((ids) => (
        window.classroomHarness.requests("overview").some(({ id }) => !ids.includes(id))
      ), overviewIds);
      const overviewRequest = (await pending(page, "overview")).find(({ id }) => !overviewIds.includes(id));
      await page.evaluate((id) => window.classroomHarness.resolve(id, {
        session: { id: 11, status: "ended" },
        updatedAt: "2026-07-17T00:00:00.000Z",
      }), overviewRequest.id);
      await page.waitForFunction(() => window.__teacherResults["overlap-overview"]?.ok === true);
      const loadingWhileReportPending = await page.evaluate(() => window.classroomHarness.state().teacher.loading);

      await page.evaluate((id) => window.classroomHarness.resolve(id, {
        report: { id: "overlap-report" },
      }), reportRequest.id);
      await page.waitForFunction(() => window.__teacherResults["overlap-report"]?.ok === true);
      const state = await page.evaluate(() => window.classroomHarness.state().teacher);
      assert.equal(loadingWhileReportPending, true);
      assert.equal(state.loading, false);
      assert.equal(state.reportId, "overlap-report");
    });

    await runCase("teacher reports wait behind control and create work", async () => {
      await mountHarness(page, { strict: false, studentEnabled: false, classId: 1 });
      await page.evaluate(() => window.classroomHarness.selectTeacher({ id: 11, status: "live" }));
      await page.waitForFunction(() => window.classroomHarness.state().teacher.selectedSessionId === 11);

      await page.evaluate(() => {
        window.classroomHarness.startControl("pause", 11, "pause");
      });
      await page.waitForFunction(() => window.classroomHarness.requests("pause").length === 1);
      await page.evaluate(() => { window.classroomHarness.startReport(11, "after-control"); });
      assert.equal((await pending(page, "report")).length, 0);

      const pauseRequest = (await pending(page, "pause"))[0];
      await page.evaluate((id) => window.classroomHarness.resolve(id, {
        session: { id: 11, status: "paused" },
      }), pauseRequest.id);
      await page.waitForFunction(() => window.classroomHarness.requests("report").length === 1);
      const reportRequest = (await pending(page, "report"))[0];
      await page.evaluate((id) => window.classroomHarness.resolve(id, {
        report: { id: "after-control" },
      }), reportRequest.id);
      await page.waitForFunction(() => window.__teacherResults["after-control"]?.ok === true);

      await page.evaluate(() => {
        window.classroomHarness.startCreate({ durationMinutes: 10 }, "serialized-create");
      });
      await page.waitForFunction(() => window.classroomHarness.requests("create").length === 1);
      await page.evaluate(() => { window.classroomHarness.startReport(11, "after-create"); });
      assert.equal((await pending(page, "report")).length, 0);

      const createRequest = (await pending(page, "create"))[0];
      await page.evaluate((id) => window.classroomHarness.resolve(id, {
        session: { id: 13, status: "draft" },
      }), createRequest.id);
      await page.waitForFunction(() => window.__teacherResults["after-create"]?.ok === true);
      assert.equal((await pending(page, "report")).length, 0);
      const state = await page.evaluate(() => window.classroomHarness.state());
      assert.equal(state.teacher.selectedSessionId, 13);
      assert.equal(state.teacher.reportId, null);
    });
}));
