import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";
import { createServer } from "vite";

test("teacher command center exposes bounded setup, controls, stale data and student triage", { timeout: 60_000 }, async (t) => {
  const vite = await createServer({ root: process.cwd(), logLevel: "error", server: { host: "127.0.0.1", port: 0 } });
  await vite.listen();
  const address = vite.httpServer.address();
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  try {
    await page.goto(`http://127.0.0.1:${address.port}/scripts/fixtures/classroom-teacher-ui.html`);
    await page.waitForFunction(() => window.__fixtureReady === true);

    await t.test("setup sends only the fixed mission and bounded values", async () => {
      await page.evaluate(() => { window.classroomTeacherUi.reset(); window.classroomTeacherUi.renderSetup(); });
      const duration = page.getByLabel("课堂时长（分钟）");
      const score = page.getByLabel("及格分数");
      assert.equal(await duration.getAttribute("min"), "10");
      assert.equal(await duration.getAttribute("max"), "180");
      assert.equal(await duration.getAttribute("step"), "1");
      assert.equal(await score.getAttribute("min"), "60");
      assert.equal(await score.getAttribute("max"), "100");
      await duration.fill("45"); await score.fill("80");
      await page.getByLabel("允许课后补做").check();
      await page.getByRole("button", { name: "创建课堂场次" }).click();
      assert.deepEqual(await page.evaluate(() => window.classroomTeacherUi.calls.create), [{ templateKey: "computer-data-flow", durationMinutes: 45, passScore: 80, allowMakeup: true }]);
    });

    await t.test("live controls are grouped and end requires the named irreversible confirmation", async () => {
      await page.evaluate(() => { window.classroomTeacherUi.reset(); window.classroomTeacherUi.renderLive(); });
      await page.getByText("剩余 10:00").waitFor({ state: "visible" });
      assert.equal(await page.getByText("剩余 10:00").isVisible(), true);
      assert.equal(await page.getByRole("button", { name: "暂停课堂" }).isEnabled(), true);
      const dialogs = [];
      page.once("dialog", async (dialog) => { dialogs.push(dialog.message()); await dialog.dismiss(); });
      await page.getByRole("button", { name: "结束课堂" }).click();
      assert.match(dialogs[0], /数据流课堂/);
      assert.match(dialogs[0], /结束后不可恢复/);
      assert.equal(await page.evaluate(() => window.classroomTeacherUi.calls.end), 0);
      page.once("dialog", async (dialog) => { dialogs.push(dialog.message()); await dialog.accept(); });
      await page.getByRole("button", { name: "结束课堂" }).click();
      assert.equal(await page.evaluate(() => window.classroomTeacherUi.calls.end), 1);
    });

    await t.test("stale warning retains the queue", async () => {
      await page.evaluate(() => window.classroomTeacherUi.renderLive({ isStale: true, staleMessage: "刷新失败，正在显示最后一次课堂数据：网络不可用" }));
      await page.getByRole("status").filter({ hasText: "网络不可用" }).waitFor({ state: "visible" });
      assert.equal(await page.getByRole("status").filter({ hasText: "网络不可用" }).isVisible(), true);
      assert.equal(await page.getByText("进行中同学").isVisible(), true);
    });

    await t.test("filters and in-context detail expose honest unavailable fields without ranking", async () => {
      await page.evaluate(() => window.classroomTeacherUi.renderLive());
      await page.getByLabel("帮助状态").selectOption("needs_help");
      assert.equal(await page.getByRole("button", { name: "查看求助同学课堂详情" }).isVisible(), true);
      assert.equal(await page.getByText("进行中同学").count(), 0);
      await page.getByRole("button", { name: /查看求助同学课堂详情/ }).click();
      const panel = page.getByRole("complementary", { name: "求助同学课堂详情" });
      assert.equal(await panel.isVisible(), true);
      assert.equal(await panel.getByText("事件轨迹").isVisible(), true);
      assert.equal(await panel.getByText("暂无", { exact: true }).count(), 4);
      assert.equal(await page.getByText(/排名|排行榜|名次/).count(), 0);
      assert.deepEqual(await page.evaluate(() => {
        const commandCenter = document.querySelector(".teacher-command-center");
        return {
          documentFits: document.documentElement.scrollWidth <= document.documentElement.clientWidth,
          commandCenterFits: commandCenter.scrollWidth <= commandCenter.clientWidth,
        };
      }), { documentFits: true, commandCenterFits: true });
    });

    await t.test("selected class inserts the classroom command region before the general student table", async () => {
      await page.evaluate(() => window.classroomTeacherUi.renderStudio());
      const region = page.locator(".teacher-classroom-region");
      await region.waitFor({ state: "visible" });
      assert.equal(await region.getByRole("button", { name: "创建课堂场次" }).isVisible(), true);
      const precedesGeneralTable = await page.evaluate(() => {
        const classroom = document.querySelector(".teacher-classroom-region");
        const generalTable = document.querySelector(".teacher-general-student-panel");
        return Boolean(classroom && generalTable && (classroom.compareDocumentPosition(generalTable) & Node.DOCUMENT_POSITION_FOLLOWING));
      });
      assert.equal(precedesGeneralTable, true);
    });

    await t.test("1366 integration layout stays within the viewport after opening student detail", async () => {
      await page.evaluate(() => window.classroomTeacherUi.renderStudio(true));
      await page.getByLabel("帮助状态").selectOption("needs_help");
      await page.getByRole("button", { name: "查看求助同学课堂详情" }).click();
      assert.deepEqual(await page.evaluate(() => {
        const commandCenter = document.querySelector(".teacher-command-center");
        return {
          documentFits: document.documentElement.scrollWidth <= document.documentElement.clientWidth,
          commandCenterFits: commandCenter.scrollWidth <= commandCenter.clientWidth,
        };
      }), { documentFits: true, commandCenterFits: true });
    });
    await t.test("ended report offers a bounded manual retry while the frozen report is unavailable", async () => {
      await page.evaluate(() => { window.classroomTeacherUi.reset(); window.classroomTeacherUi.renderLive({ status: "ended", endedReport: null }); });
      const retry = page.getByRole("button", { name: "\u91cd\u65b0\u52a0\u8f7d\u62a5\u544a" });
      await retry.waitFor({ state: "visible" });
      await retry.click();
      assert.equal(await page.evaluate(() => window.classroomTeacherUi.calls.report), 1);
    });


    await t.test("ended report renders frozen distribution and real weak spots", async () => {
      await page.evaluate(() => window.classroomTeacherUi.renderReport());
      assert.equal(await page.getByRole("heading", { name: "课堂冻结报告" }).isVisible(), true);
      assert.equal(await page.getByText("平均分 76").isVisible(), true);
      assert.equal(await page.getByText("instruction-data").isVisible(), true);
      assert.equal(await page.getByText("完成同学").isVisible(), true);
    });
  } finally {
    await browser.close(); await vite.close();
  }
});
test("teacher command center CSS keeps the 1366 command layout and accessibility contracts", async () => {
  const css = await readFile(new URL("./classroom.css", import.meta.url), "utf8");
  assert.match(css, /\.teacher-command-content\s*{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s+248px/s);
  assert.match(css, /\.teacher-alert-rail\s*{[^}]*grid-column:\s*2/s);
  assert.match(css, /\.teacher-command-center\s+button[^}]*min-height:\s*40px/s);
  assert.match(css, /@media\s*\(max-width:\s*1180px\)[\s\S]*?\.teacher-command-content[\s\S]*?grid-template-columns:\s*1fr/);
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*?\.teacher-command-center/);
});
