import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";
import { createServer } from "vite";

test("student classroom UI keeps route context and guarded actions explicit", { timeout: 60_000 }, async (t) => {
  const vite = await createServer({ root: process.cwd(), logLevel: "error", server: { host: "127.0.0.1", port: 0 } });
  await vite.listen();
  const address = vite.httpServer.address();
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  try {
    await page.goto("http://127.0.0.1:" + address.port + "/scripts/fixtures/classroom-student-ui.html");
    await page.waitForFunction(() => window.__fixtureReady === true);

    await t.test("ended snapshot leaves an ordinary lab workspace visible", async () => {
      await page.evaluate(() => { window.classroomStudentUi.reset(); window.classroomStudentUi.renderLab({ mode: false, status: "ended" }); });
      await page.locator(".lab-studio-grid").waitFor({ state: "visible", timeout: 2_000 });
      assert.equal(await page.locator(".mission-settlement").count(), 0);
    });

    await t.test("explicit classroom lab mode shows ended settlement with distinct exits", async () => {
      await page.evaluate(() => { window.classroomStudentUi.reset(); window.classroomStudentUi.renderLab({ mode: true, status: "ended" }); });
      await page.locator(".mission-settlement").waitFor({ state: "visible" });
      await page.getByRole("button", { name: "再优化一次" }).click();
      assert.deepEqual(await page.evaluate(() => window.classroomStudentUi.calls.practice), ["and-gate"]);
      assert.equal(await page.evaluate(() => window.classroomStudentUi.calls.returnHome), 0);
      await page.evaluate(() => { window.classroomStudentUi.reset(); window.classroomStudentUi.renderLab({ mode: true, status: "ended" }); });
      await page.getByRole("button", { name: "返回课程路线" }).click();
      assert.equal(await page.evaluate(() => window.classroomStudentUi.calls.returnHome), 1);
      assert.deepEqual(await page.evaluate(() => window.classroomStudentUi.calls.practice), []);
    });

    await t.test("paused submit and run controls reject keyboard activation while editing remains available", async () => {
      await page.evaluate(() => { window.classroomStudentUi.reset(); window.classroomStudentUi.renderLab({ mode: true, status: "paused" }); });
      const submit = page.getByRole("button", { name: "提交检测" });
      await submit.waitFor({ state: "visible" });
      assert.equal(await submit.isDisabled(), true);
      await submit.press("Enter");
      await submit.press("Space");
      assert.equal(await page.evaluate(() => window.classroomStudentUi.calls.result), 0);
      assert.equal(await page.getByRole("button", { name: "单步执行" }).isDisabled(), true);
      assert.equal(await page.getByRole("button", { name: "自动运行" }).isDisabled(), true);
      const edit = page.getByRole("button", { name: "填入参考结构" });
      assert.equal(await edit.isDisabled(), false);
      await edit.click();
      await page.locator(".circuit-flow-status").getByText(/参考结构/).waitFor({ state: "visible" });
    });

    await t.test("not-started React Flow submit is disabled and keyboard guarded", async () => {
      await page.evaluate(() => {
        window.classroomStudentUi.reset();
        window.classroomStudentUi.renderLab({ mode: true, status: "live", studentStatus: "not_started" });
      });
      const submit = page.locator(".circuit-flow-actions .primary-button");
      await submit.waitFor({ state: "visible" });
      assert.equal(await submit.isDisabled(), true);
      await submit.press("Enter");
      await submit.press("Space");
      assert.equal(await page.evaluate(() => window.classroomStudentUi.calls.result), 0);
    });

    await t.test("not-started 3D main and static fallback completion stay disabled and guarded", async () => {
      await page.evaluate(() => {
        window.classroomStudentUi.reset();
        window.classroomStudentUi.renderLab({ forceFallback: true, kind: "overview", mode: true, status: "live", studentStatus: "not_started" });
      });
      const fallbackComplete = page.locator(".computer-exploded-fallback .primary-button");
      await fallbackComplete.waitFor({ state: "visible" });
      assert.equal(await fallbackComplete.isDisabled(), true);
      await fallbackComplete.press("Enter");
      await fallbackComplete.press("Space");
      await page.locator(".exploded-topbar button").nth(1).click();
      for (let step = 1; step < 8; step += 1) {
        await page.locator(".exploded-stepbar button").last().click();
      }
      const mainComplete = page.locator(".exploded-stepbar .complete");
      assert.equal(await mainComplete.isDisabled(), true);
      await mainComplete.press("Enter");
      await mainComplete.press("Space");
      assert.equal(await page.evaluate(() => window.classroomStudentUi.calls.result), 0);
    });

    await t.test("not-started legacy submit is disabled and keyboard guarded", async () => {
      const pageErrors = [];
      const capturePageError = (error) => pageErrors.push(error.message);
      page.on("pageerror", capturePageError);
      await page.evaluate(() => {
        window.classroomStudentUi.reset();
        window.classroomStudentUi.renderLab({ kind: "legacy", mode: true, status: "live", studentStatus: "not_started" });
      });
      const submit = page.locator(".lab-actions .primary-button");
      await page.waitForTimeout(100);
      assert.deepEqual(pageErrors, []);
      await submit.waitFor({ state: "visible", timeout: 2_000 });
      assert.equal(await submit.isDisabled(), true);
      await submit.press("Enter");
      await submit.press("Space");
      assert.equal(await page.evaluate(() => window.classroomStudentUi.calls.result), 0);
      page.off("pageerror", capturePageError);
    });

    await t.test("enter waits for success before classroom navigation and failure stays home", async () => {
      await page.evaluate(() => { window.classroomStudentUi.reset(); window.classroomStudentUi.renderHome({ enter: "pending" }); });
      await page.getByRole("button", { name: "进入课堂任务" }).click();
      assert.deepEqual(await page.evaluate(() => window.classroomStudentUi.calls.navigate), []);
      await page.evaluate(() => window.classroomStudentUi.enterResolve());
      await page.waitForFunction(() => window.classroomStudentUi.calls.navigate.length === 1);
      assert.deepEqual(await page.evaluate(() => window.classroomStudentUi.calls.navigate), [["classroom", "and-gate"]]);

      await page.evaluate(() => { window.classroomStudentUi.reset(); window.classroomStudentUi.renderHome({ enter: "reject" }); });
      await page.getByRole("button", { name: "进入课堂任务" }).click();
      await page.waitForTimeout(50);
      assert.deepEqual(await page.evaluate(() => window.classroomStudentUi.calls.navigate), []);
      await page.evaluate(() => { window.classroomStudentUi.reset(); window.classroomStudentUi.renderHome({ enter: "null" }); });
      await page.locator(".classroom-primary-action").click();
      await page.waitForTimeout(50);
      assert.deepEqual(await page.evaluate(() => window.classroomStudentUi.calls.navigate), []);

    });

    await t.test("continue enters classroom stage directly", async () => {
      await page.evaluate(() => { window.classroomStudentUi.reset(); window.classroomStudentUi.renderHome({ studentStatus: "in_progress" }); });
      await page.getByRole("button", { name: "继续当前阶段" }).click();
      assert.deepEqual(await page.evaluate(() => window.classroomStudentUi.calls.navigate), [["classroom", "and-gate"]]);
    });
  } finally {
    await browser.close();
    await vite.close();
  }
});

test("classroom CSS instrument and responsive contracts are exact", async () => {
  const css = await readFile(new URL("./classroom.css", import.meta.url), "utf8");
  assert.match(css, /--classroom-instrument:\s*#102a46/);
  assert.match(css, /--classroom-instrument-ink:\s*#eff9ff/);
  assert.match(css, /--classroom-data:\s*var\(--teal\)/);
  assert.match(css, /--classroom-address:\s*var\(--blue\)/);
  assert.match(css, /--classroom-control:\s*var\(--gold\)/);
  assert.match(css, /--classroom-power:\s*var\(--danger\)/);
  assert.match(css, /\.mission-home\s*{[^}]*min-height:\s*calc\(100vh - 96px\)/s);
  assert.match(css, /@media\s*\(max-width:\s*1324px\)[\s\S]*?\.classroom-lab-grid[\s\S]*?grid-template-columns:\s*1fr/);
  assert.match(css, /@media\s*\(max-width:\s*1180px\)/);
  assert.match(css, /\.mission-pause-overlay\s*{[^}]*pointer-events:\s*none/s);
});
