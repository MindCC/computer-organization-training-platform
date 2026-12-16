import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";
import { gotoApp, fillLoginForm, submitLoginForm } from "./lib/qaLogin.mjs";
import { clickTopNavItem } from "./nav-helpers.mjs";

const app = process.env.PROTOTYPE_APP_URL ?? "http://127.0.0.1:5173";
const artifacts = process.env.QA_ARTIFACT_DIR ?? "qa-artifacts";
await mkdir(artifacts, { recursive: true });
let browser;
try { browser = await chromium.launch({ channel: "msedge", headless: true }); } catch { browser = await chromium.launch({ headless: true }); }
const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));

try {
  await gotoApp(page, app);
  await fillLoginForm(page, { username: "demo2026001", password: "Student123!" });
  await submitLoginForm(page);
  await expect(page.locator(".quest-student-home")).toBeVisible({ timeout: 30_000 });

  // A15 只在实验二出现：从「实训平台」的「讲义实验」列表进入存储器实验
  await page.locator('button[aria-controls="nav-menu-training"]').click();
  await page.locator('#nav-menu-training').getByRole('button', { name: '讲义实验', exact: true }).click();
  await page.getByRole('button', { name: '进入双端口存储器', exact: true }).click();
  const workbench = page.locator(".course-lab");
  await expect(workbench).toBeVisible({ timeout: 20_000 });
  const openButton = workbench.getByRole("button", { name: "双端口模式", exact: true });
  await expect(openButton).toBeVisible();
  await openButton.click();
  const panel = page.getByRole("region", { name: "双端口存储器教学模式" });
  await expect(panel).toBeVisible();

  const run = panel.getByRole("button", { name: "执行一拍", exact: true });
  // ① 同拍两端各读各的：A 读 01H→20H，B 读 02H→08H
  await panel.getByLabel("A 端地址").fill("1");
  await panel.getByLabel("B 端地址").fill("2");
  await run.click();
  await expect(panel.locator(".dual-port-message")).toContainText("A 端读 01H = 20H");
  await expect(panel.locator(".dual-port-message")).toContainText("B 端读 02H = 08H");

  // ② A 端写（写到 01H，B 端读 02H）：写入生效并记入逐拍表
  await panel.getByLabel("A 端写使能").check();
  await panel.getByLabel("A 写入值").fill("11");
  await run.click();
  await expect(panel.locator(".dual-port-message")).toContainText("A 端把 11H 写入 01H");
  await expect(panel.locator(".dual-port-table tbody tr")).toHaveCount(2);

  // ③ B 端可写：B 写 03H 生效，A 端同拍只读
  await panel.getByLabel("A 端写使能").uncheck();
  await panel.getByLabel("B 端写使能").check();
  await panel.getByLabel("B 端地址").fill("3");
  await panel.getByLabel("B 写入值").fill("55");
  await run.click();
  await expect(panel.locator(".dual-port-message")).toContainText("B 端把 55H 写入 03H");
  await expect(panel.locator(".dual-port-table tbody tr").last()).toContainText("55H");

  // ④ 同址双写（A15 核心场景）：值不同 → 冲突、两端都不写、保留旧值
  await panel.getByLabel("A 端地址").fill("1");
  await panel.getByLabel("B 端地址").fill("1");
  await panel.getByLabel("A 端写使能").check();
  await panel.getByLabel("B 端写使能").check();
  await panel.getByLabel("A 写入值").fill("12");
  await panel.getByLabel("B 写入值").fill("34");
  await run.click();
  await expect(panel.locator(".dual-port-message")).toContainText("被两端同拍写入不同值");
  await expect(panel.locator(".dual-port-message")).toContainText("保留旧值 11H");
  await expect(panel.locator(".dual-port-table tbody tr").last()).toContainText("冲突·保留旧值");
  await expect(panel.locator(".dual-port-readout")).toContainText("冲突次数 1");
  // 冲突后存储器没被改：单读一次仍是 11H
  await panel.getByLabel("A 端写使能").uncheck();
  await panel.getByLabel("B 端写使能").uncheck();
  await run.click();
  await expect(panel.locator(".dual-port-message")).toContainText("A 端读 01H = 11H");

  // ⑤ 同址双写且值相同：不谎报冲突
  await panel.getByRole("button", { name: "同址双写", exact: true }).click();
  await panel.getByLabel("B 写入值").fill("12");
  await run.click();
  await expect(panel.locator(".dual-port-message")).not.toContainText("冲突");

  await page.screenshot({ path: `${artifacts}/lab-dual-port.png`, fullPage: false });

  // 返回单端口实验：旧 6116 实验仍在
  await panel.getByRole("button", { name: "返回单端口实验", exact: true }).click();
  await expect(panel).toHaveCount(0);
  await expect(workbench.locator(".ff-canvas [data-device-id]").first()).toBeVisible({ timeout: 20_000 });

  // 390 宽可读、无横向溢出
  await page.setViewportSize({ width: 390, height: 844 });
  await openButton.click();
  await expect(page.getByRole("region", { name: "双端口存储器教学模式" })).toBeVisible();
  const overflow = await page.evaluate(() => ({
    doc: document.documentElement.scrollWidth,
    win: innerWidth,
    panel: document.querySelector(".dual-port-panel")?.scrollWidth,
    panelClient: document.querySelector(".dual-port-panel")?.clientWidth,
    offenders: [...document.querySelectorAll("*")]
      .filter(el => el.getBoundingClientRect().right > innerWidth + 1)
      .slice(0, 5)
      .map(el => `${el.tagName}.${String(el.className)}:${Math.round(el.getBoundingClientRect().right)}`),
  }));
  assert.ok(overflow.doc <= overflow.win + 1, "双端口面板在 390 宽不横向溢出 " + JSON.stringify(overflow));
  assert.deepEqual(errors, []);
  console.log("PASS: A15 双端口教学模式——同拍两端读、A/B 两端各自写入生效、同址双写值不同报冲突保留旧值、值相同不谎报、返回单端口实验、390 宽可读");
} finally {
  await browser.close();
}
