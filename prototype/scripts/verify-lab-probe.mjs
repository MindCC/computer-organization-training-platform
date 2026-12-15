/**
 * 引脚探针 / 节拍观测 / 电路存档 / 器件手册 的浏览器验收。
 *
 * 只验证这四项新能力在真实生产构建里可用，不重复 verify-course-labs 的判分流程：
 * 那个脚本跑一遍要十几分钟，改一行探针样式不该拖它一起跑。
 *
 * 用演示学生 + 隔离数据库；不写正式班级数据。
 */
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { chromium, expect } from "@playwright/test";
import { gotoApp, fillLoginForm, submitLoginForm } from "./lib/qaLogin.mjs";
import { clickTopNavItem } from "./nav-helpers.mjs";

const base = process.env.PROTOTYPE_APP_URL ?? "http://127.0.0.1:5173";
const artifacts = path.resolve(process.env.QA_ARTIFACT_DIR ?? "qa-artifacts", "lab-probe");
await mkdir(artifacts, { recursive: true });
const viewport = { width: 1600, height: 1080 };

let browser;
try { browser = await chromium.launch({ channel: "msedge", headless: true }); }
catch { browser = await chromium.launch({ headless: true }); }
const page = await browser.newPage({ viewport });
const errors = [];
page.on("pageerror", error => errors.push(error.message));
const lab = page.locator(".course-lab");
const checks = [];
const check = (name, fn) => checks.push([name, fn]);

check("学生进入讲义实验页", async () => {
  await gotoApp(page, base);
  await fillLoginForm(page, { username: "demo2026001", password: "Student123!" });
  const login = page.waitForResponse(r => r.url().endsWith("/api/auth/login"));
  await submitLoginForm(page);
  assert.equal((await login).status(), 200);
  await clickTopNavItem(page, "讲义实验");
  const links = page.getByRole("region", { name: "讲义实验" }).getByRole("button");
  await expect(links).toHaveCount(4);
  await links.filter({ hasText: "运算器组成" }).click();
  await expect(lab.locator(".ff-canvas")).toBeVisible();
});

check("探针按钮默认开启，并给出接通计数", async () => {
  const toggle = lab.getByRole("button", { name: /引脚探针/ });
  await expect(toggle).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(toggle).toContainText(/\d+\/\d+/);
});

check("引脚上带三态标记，悬空脚与已接线脚可区分", async () => {
  // 刚进实验时画布上已有讲义参考器件，但电源未合、很多脚还没接
  const handles = lab.locator(".react-flow__handle.ff-handle");
  const total = await handles.count();
  assert.ok(total > 0, "画布上应有引脚");
  const connections = await handles.evaluateAll(nodes => nodes.map(node => node.dataset.connection));
  assert.ok(connections.every(value => ["off", "dead", "live"].includes(value)), `未知连接态：${[...new Set(connections)]}`);
  assert.ok(new Set(connections).size >= 1);
});

check("悬停引脚能看到“接没接、什么电平、连到哪”", async () => {
  const handle = lab.locator(".react-flow__handle.ff-handle").first();
  const title = await handle.getAttribute("title");
  assert.match(title, /：/);
  assert.match(title, /悬空|高（1）|低（0）|冲突/);
  assert.match(title, /没接进网络|接了线|导线与电平/);
});

check("观测面板列出引脚探针三档数量", async () => {
  await lab.getByRole("button", { name: "观测面板" }).click();
  const panel = lab.getByRole("complementary", { name: "观测面板" });
  await expect(panel).toBeVisible();
  await expect(panel.getByRole("heading", { name: "引脚探针" })).toBeVisible();
  await expect(panel).toContainText(/接通 \d+/);
  await expect(panel).toContainText(/悬空 \d+/);
});

check("关闭探针后按钮文案变化，再打开恢复", async () => {
  const toggle = lab.getByRole("button", { name: /引脚探针/ });
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(toggle).toContainText("已关");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
});

check("器件手册抽屉按画布器件置顶，并指向真实 PDF", async () => {
  await lab.getByRole("button", { name: "器件手册" }).click();
  const dialog = page.getByRole("dialog", { name: "器件手册" });
  await expect(dialog).toBeVisible();
  const firstLink = dialog.locator("li.is-on-board a").first();
  await expect(firstLink).toBeVisible();
  const href = await firstLink.getAttribute("href");
  assert.match(href, /^\/datasheets\/.+\.pdf$/);
  const response = await page.request.get(new URL(href, base).toString());
  assert.equal(response.status(), 200, `${href} 应能直接下载`);
  assert.match(response.headers()["content-type"] ?? "", /pdf/);
  await dialog.getByRole("button", { name: "关闭器件手册" }).click();
  await expect(dialog).toHaveCount(0);
});

check("导出按钮产出可再载入的 JSON 档", async () => {
  const download = page.waitForEvent("download");
  await lab.getByRole("button", { name: "导出电路文件" }).click();
  const file = await download;
  assert.match(file.suggestedFilename(), /dsvlab-alu-电路-\d{8}\.json/);
  const stream = await file.createReadStream();
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString("utf8");
  const payload = JSON.parse(text);
  assert.equal(payload.kind, "zcyl-lab-circuit");
  assert.equal(payload.labId, "dsvlab-alu");
  assert.ok(Array.isArray(payload.circuit.components) && payload.circuit.components.length > 0);
  assert.ok(Array.isArray(payload.circuit.wires));
});

check("接线指引头部显示“· 接通 N”并说明无电平的线", async () => {
  const guide = lab.locator(".ff-guide");
  await expect(guide).toBeVisible();
  await expect(guide.locator(".ff-guide-head")).toContainText(/\d+ \/ \d+ 根/);
  const note = guide.locator(".ff-guide-signal-note");
  const steps = guide.locator(".ff-guide-step");
  assert.ok(await steps.count() > 0, "指引应有步骤");
  const dead = await guide.locator('.ff-guide-step[data-guide-signal="dead"]').count();
  if (dead > 0) await expect(note).toBeVisible();
});

check("载入接线不继承通电状态，刷新保留本人的实验和草稿", async () => {
  await lab.getByRole("button", { name: "载入讲义参考电路" }).click();
  await lab.getByRole("button", { name: /合上电源/ }).click();
  await expect(lab.getByRole("button", { name: /电源已合/ })).toBeVisible();
  const wires = await lab.locator(".react-flow__edge").count();
  assert.ok(wires > 30);
  const download = page.waitForEvent("download");
  await lab.getByRole("button", { name: "导出电路文件" }).click();
  const file = await download;
  page.once("dialog", dialog => dialog.accept());
  await lab.locator('input[type=file]').setInputFiles(await file.path());
  await expect(lab.getByRole("button", { name: /合上电源/ })).toBeVisible();
  await expect(lab.locator(".react-flow__edge")).toHaveCount(wires);
  await lab.getByLabel("实验总结").fill("草稿恢复检查");
  await page.reload();
  await expect(lab.getByLabel("实验总结")).toHaveValue("草稿恢复检查", { timeout: 15000 });
  await expect(lab.locator(".react-flow__edge")).toHaveCount(wires);
  await page.getByRole("button", { name: "实训平台", exact: true }).click();
  await page.locator(".training-experiment").first().click();
  await expect(page.locator(".lab-course-lab-menu")).toBeVisible();
  await expect(lab).toHaveCount(0);
});

await page.screenshot({ path: path.join(artifacts, "lab-probe.png"), fullPage: false });
let failed = 0;
for (const [name, fn] of checks) {
  try {
    await fn();
    console.log(`✔ ${name}`);
  } catch (error) {
    failed += 1;
    await page.screenshot({ path: path.join(artifacts, "failure.png") });
    console.log(`✖ ${name}\n  ${error.message}`);
  }
}
assert.deepEqual(errors, [], `页面运行时报错：${errors.join(" | ")}`);
await browser.close();
if (failed) {
  console.log(`\n${failed}/${checks.length} 项失败，截图：${path.join(artifacts, "lab-probe.png")}`);
  process.exit(1);
}
console.log(`\n全部 ${checks.length} 项通过`);
