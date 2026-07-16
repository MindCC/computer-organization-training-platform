import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { createServer } from "vite";

const liveSnapshot = (id) => ({
  session: { id, status: "live", remaining_seconds: 500 },
  studentState: { status: "in_progress", current_stage_index: 0 },
  mission: { stages: [{ id: "components", challengeId: "computer-components" }] },
});

async function settle(page) {
  await page.waitForTimeout(75);
}

async function pending(page, type) {
  return page.evaluate((requestType) => window.classroomHarness.requests(requestType), type);
}

test("classroom hooks survive real StrictMode lifecycles and deferred races", { timeout: 60_000 }, async (t) => {
  const vite = await createServer({
    root: process.cwd(),
    logLevel: "error",
    server: { host: "127.0.0.1", port: 0 },
  });
  await vite.listen();
  const address = vite.httpServer.address();
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  try {
    await page.goto(`http://127.0.0.1:${address.port}/scripts/fixtures/classroom-hook-lifecycle.html`);
    await page.waitForFunction(() => window.__harnessReady === true);
    const runCase = async (name, body) => {
      if (process.env.CLASSROOM_HOOK_CASE && !name.includes(process.env.CLASSROOM_HOOK_CASE)) return;
      await t.test(name, body);
    };

    await runCase("StrictMode cleanup replay leaves student loads and teacher callbacks active", async () => {
      await page.evaluate(() => window.classroomHarness.mount({ strict: true, userId: 7, classId: 1 }));
      await page.waitForFunction(() => window.classroomHarness.requests("current").length > 0);
      const current = await pending(page, "current");
      for (const entry of current) {
        await page.evaluate(({ id, value }) => window.classroomHarness.resolve(id, value), {
          id: entry.id,
          value: liveSnapshot(11),
        });
      }
      await settle(page);
      assert.equal((await page.evaluate(() => window.classroomHarness.state())).student.sessionId, 11);

      await page.evaluate(() => window.classroomHarness.selectTeacher({ id: 11, status: "live" }));
      await settle(page);
      assert.equal((await page.evaluate(() => window.classroomHarness.state())).teacher.selectedSessionId, 11);
    });

    await runCase("report requests cannot target a session other than the current selection", async () => {
      await page.evaluate(() => {
        window.classroomHarness.mount({ strict: false, studentEnabled: false, classId: 1 });
      });
      await settle(page);
      await page.evaluate(() => window.classroomHarness.selectTeacher({ id: 12, status: "ended" }));
      await page.evaluate(() => window.classroomHarness.startReport(11));
      await settle(page);
      const reports = await pending(page, "report");
      for (const entry of reports) {
        await page.evaluate((id) => window.classroomHarness.resolve(id, { report: { id: "wrong-report" } }), entry.id);
      }
      await settle(page);
      const state = await page.evaluate(() => window.classroomHarness.state());
      assert.equal(reports.length, 0);
      assert.equal(state.teacher.reportId, null);
    });

    await runCase("class switches isolate controls while filters and same-class selection persist", async () => {
      await page.evaluate(() => window.classroomHarness.mount({ strict: false, studentEnabled: false, classId: 1 }));
      await settle(page);
      await page.evaluate(() => {
        window.classroomHarness.selectTeacher({ id: 11, status: "live" });
        window.classroomHarness.setFilters({ status: "needs_help", query: "Li" });
      });
      await settle(page);
      await page.evaluate(() => window.classroomHarness.rerender({ classId: 2 }));
      await settle(page);
      let state = await page.evaluate(() => window.classroomHarness.state());
      assert.equal(state.teacher.selectedSessionId, null);
      assert.deepEqual(state.teacher.filters, { status: "needs_help", query: "Li" });

      await page.evaluate(() => {
        window.classroomHarness.selectTeacher({ id: 22, status: "live" });
        window.classroomHarness.rerender({ classId: 2 });
      });
      await settle(page);
      state = await page.evaluate(() => window.classroomHarness.state());
      assert.equal(state.teacher.selectedSessionId, 22);
    });

    await runCase("stale report completion cannot overwrite a mutation or clear its loading", async () => {
      await page.evaluate(() => {
        window.classroomHarness.mount({ strict: false, studentEnabled: false, classId: 1 });
      });
      await settle(page);
      await page.evaluate(() => window.classroomHarness.selectTeacher({ id: 11, status: "ended" }));
      await page.evaluate(() => window.classroomHarness.startReport(11));
      await settle(page);
      const reportRequests = await pending(page, "report");
      assert.equal(reportRequests.length, 1);
      const reportRequest = reportRequests[0];
      await page.evaluate(() => {
        window.classroomHarness.startCreate({ durationMinutes: 10 }, "overlap");
      });
      await settle(page);
      const createRequests = await pending(page, "create");
      assert.equal(createRequests.length, 1);
      const createRequest = createRequests[0];

      await page.evaluate((id) => window.classroomHarness.resolve(id, { report: { id: "stale" } }), reportRequest.id);
      await settle(page);
      let state = await page.evaluate(() => window.classroomHarness.state());
      assert.equal(state.teacher.reportId, null);
      assert.equal(state.teacher.loading, true);

      await page.evaluate((id) => window.classroomHarness.resolve(id, { session: { id: 13, status: "draft" } }), createRequest.id);
      await settle(page);
      state = await page.evaluate(() => window.classroomHarness.state());
      assert.equal(state.teacher.loading, false);
      assert.equal(state.teacher.selectedSessionId, 13);
    });

    await runCase("public teacher mutations preserve promise identity, FIFO order, and distinct results", async () => {
      await page.evaluate(() => window.classroomHarness.mount({ strict: false, studentEnabled: false, classId: 1 }));
      await settle(page);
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
      await page.evaluate(() => window.classroomHarness.mount({ strict: false, teacherEnabled: false, userId: 7 }));
      await page.waitForFunction(() => window.classroomHarness.requests("current").length === 1);
      let current = (await pending(page, "current"))[0];
      await page.evaluate(({ id, value }) => window.classroomHarness.resolve(id, value), { id: current.id, value: liveSnapshot(11) });
      await settle(page);

      await page.evaluate(() => window.classroomHarness.startStudentLoad());
      await page.waitForFunction(() => window.classroomHarness.requests("current").length === 1);
      const oldLoad = (await pending(page, "current"))[0];
      await page.evaluate(() => window.classroomHarness.rerender({ userId: 8 }));
      await page.waitForFunction(() => window.classroomHarness.requests("current").length === 2);
      current = (await pending(page, "current")).find((entry) => entry.id !== oldLoad.id);
      await page.evaluate(({ id, value }) => window.classroomHarness.resolve(id, value), { id: oldLoad.id, value: liveSnapshot(77) });
      await page.evaluate(({ id, value }) => window.classroomHarness.resolve(id, value), { id: current.id, value: liveSnapshot(88) });
      await settle(page);
      assert.equal((await page.evaluate(() => window.classroomHarness.state())).student.sessionId, 88);
    });
  } finally {
    await page.close();
    await browser.close();
    await vite.close();
  }
});
