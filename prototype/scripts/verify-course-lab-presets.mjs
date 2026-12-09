import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import { gotoApp, fillLoginForm, submitLoginForm } from "./lib/qaLogin.mjs";
import { enterCourseLabPage, COURSE_LAB_MENU } from "./lib/qaCourseLab.mjs";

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
    await page.getByRole("button", { name: "自由接线练习" }).click();
    const lab = page.locator(".course-lab");
    await lab.getByRole("button", { name: "载入讲义参考电路" }).click();
    await expect(lab.locator(".ff-node").first()).toBeVisible();
    assert.ok(await lab.locator(".ff-node").count() > 15);
    assert.ok(await lab.locator(".react-flow__edge").count() > 30);
    await expect(lab.getByRole("button", { name: "提交本次实验" })).toHaveCount(0);
    if (index === 1) {
      await lab.getByRole("button", { name: /存储器读写/ }).click();
      const cell = page.locator(".ff-memory-cell").nth(4).locator("input");
      await expect(cell).toHaveValue("09");
      await cell.fill("44");
      await cell.press("Tab");
      await page.locator(".ff-dialog-head button").click();
      await lab.getByRole("button", { name: /存储器读写/ }).click();
      await expect(cell).toHaveValue("44");
      await cell.fill("4G");
      await cell.press("Enter");
      await expect(page.locator(".ff-dialog").getByRole("alert")).toContainText("十六进制数");
      await expect(cell).toHaveValue("44");
      await page.locator(".ff-dialog-head button").click();
      await lab.getByRole("button", { name: /存储器读写/ }).click();
      await expect(cell).toHaveValue("44");
      await expect(page.locator(".ff-dialog").getByRole("alert")).toHaveCount(0);
      await page.locator(".ff-dialog-head button").click();
    }
  }
  assert.deepEqual(errors, []);
  console.log("四份参考电路能载入。6116 合法写入后能读回，非法编辑恢复实际值且重开无残留。");
} finally {
  await browser.close();
}
