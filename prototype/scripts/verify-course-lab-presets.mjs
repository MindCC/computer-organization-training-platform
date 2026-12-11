import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import { gotoApp, fillLoginForm, submitLoginForm } from "./lib/qaLogin.mjs";
import { enterCourseLabPage, COURSE_LAB_MENU } from "./lib/qaCourseLab.mjs";

/**
 * 讲义操作模式下四份讲义参考接线的验收：
 * 点「示例接线」应把讲义要求的导线一次接好（器件已由讲义摆好），
 * 存储器实验的 6116 内容在窗口里只读可查。
 *
 * 学生端只有讲义操作一条路（自由接线练习已移除），所以这里不再切换模式。
 */
let browser;
try { browser = await chromium.launch({ channel: "msedge", headless: true }); }
catch { browser = await chromium.launch({ headless: true }); }
const page = await browser.newPage({ viewport: { width: 1600, height: 1150 } });
const errors = [];
page.on("pageerror", error => errors.push(error.message));

async function loadReference(lab) {
  await lab.getByRole("button", { name: /示例接线/ }).first().click();
  // 已有导线时工作台会先弹确认框（会替换当前接线）
  const accept = page.locator("dialog[open]").getByRole("button", { name: "载入示例接线" });
  if (await accept.count()) await accept.first().click();
  await expect(lab.locator(".ff-node").first()).toBeVisible();
}

try {
  await gotoApp(page, process.env.PROTOTYPE_APP_URL ?? "http://127.0.0.1:5173");
  await fillLoginForm(page, { username: "demo2026001", password: "Student123!" });
  await submitLoginForm(page);
  await enterCourseLabPage(page, { expect });
  for (const [index, item] of COURSE_LAB_MENU.entries()) {
    if (index === 0) {
      await enterCourseLabPage(page, { expect });
      await page.locator(".lab-course-lab-menu > summary").first().click();
      await page.locator(".lab-course-lab-list button", { hasText: item.menu }).click();
    } else {
      // 讲义实验的实验页返回的是「讲义实验」清单页，从清单里换下一个实验
      await page.getByRole("button", { name: /返回讲义实验|返回课程路线/ }).click();
      await page.locator(".training-course-lab").nth(index).click();
    }
    const lab = page.locator(".course-lab");
    assert.equal(await page.getByRole("button", { name: "自由接线练习" }).count(), 0,
      `${item.menu}：学生端不应再有自由接线练习`);
    await loadReference(lab);
    assert.ok(await lab.locator(".ff-node").count() > 15, `${item.menu}：讲义器件不足`);
    assert.ok(await lab.locator(".react-flow__edge").count() > 10, `${item.menu}：示例接线后导线不足`);
    if (index === 1) {
      await lab.getByRole("button", { name: /查看存储器/ }).click();
      const dialog = page.getByRole("dialog", { name: "存储器芯片读写" });
      await expect(dialog).toBeVisible();
      assert.ok(await dialog.locator(".ff-memory-cell").count() > 0, "6116 内容应能查看");
      await page.locator(".ff-dialog-head button").first().click();
    }
  }
  assert.deepEqual(errors, []);
  console.log("四份讲义参考接线都能一键载入；6116 内容只读可查；学生端只剩讲义操作。");
} finally {
  await browser.close();
}
