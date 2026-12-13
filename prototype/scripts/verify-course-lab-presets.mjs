import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import { gotoApp, fillLoginForm, submitLoginForm } from "./lib/qaLogin.mjs";
import { enterCourseLabPage, COURSE_LAB_MENU } from "./lib/qaCourseLab.mjs";

/**
 * 讲义操作模式下四份讲义参考电路的载入验收：
 * 点「载入讲义参考电路」应把器件与每一根线都接好；存储器实验的 6116 内容只读查看。
 */
let browser;
try { browser = await chromium.launch({ channel: "msedge", headless: true }); }
catch { browser = await chromium.launch({ headless: true }); }
const page = await browser.newPage({ viewport: { width: 1600, height: 1150 } });
const errors = [];
page.on("pageerror", error => errors.push(error.message));

try {
  await gotoApp(page, process.env.PROTOTYPE_APP_URL ?? "http://127.0.0.1:5173");
  await fillLoginForm(page, { username: "demo2026001", password: "Student123!" });
  await submitLoginForm(page);
  await enterCourseLabPage(page, { expect });
  for (const [index, item] of COURSE_LAB_MENU.entries()) {
    if (index) await page.getByRole("button", { name: "返回课程路线" }).click();
    await page.locator(".lab-course-lab-menu > summary").first().click();
    await page.locator(".lab-course-lab-list button", { hasText: item.menu }).click();
    const lab = page.locator(".course-lab");
    await lab.getByRole("button", { name: "载入讲义参考电路" }).first().click();
    await expect(lab.locator(".ff-node").first()).toBeVisible();
    assert.ok(await lab.locator(".ff-node").count() > 15, `${item.menu}：参考电路器件不足`);
    assert.ok(await lab.locator(".react-flow__edge").count() > 30, `${item.menu}：参考电路导线不足`);
    // 载入后接线指引应一次拉满（页签上直接显示 N/N）
    const tabs = lab.locator(".ff-pane-tabs button");
    const tabText = await tabs.first().innerText();
    const [progress, total] = (tabText.match(/(\d+)\/(\d+)/) ?? []).slice(1).map(Number);
    assert.ok(total > 20, `${item.menu}：指引只有 ${total} 步`);
    assert.equal(progress, total, `${item.menu}：载入参考电路后指引只有 ${progress}/${total}`);
    if (index === 1) {
      // 6116 在讲义操作里由开关/脉冲写入，窗口只读
      await lab.getByRole("button", { name: /查看存储器/ }).click();
      const cells = page.locator(".ff-memory-cell .ff-memory-value.readonly");
      await expect(cells.first()).toBeVisible();
      assert.ok(await cells.count() > 0, "6116 内容应能只读查看");
      assert.match(await cells.first().innerText(), /^[0-9A-F]{2}$/);
      await page.locator(".ff-dialog-head button").click();
    }
  }
  assert.deepEqual(errors, []);
  console.log("四份讲义参考电路都能载入并一次接满指引；6116 内容只读可查。");
} finally {
  await browser.close();
}
