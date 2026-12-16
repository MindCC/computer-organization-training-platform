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
  await expect(page.locator(".quest-student-home")).toBeVisible({ timeout: 30000 });
  await clickTopNavItem(page, "讲义实验");
  // 讲义实验入口是顶部导航里的下拉菜单，四个实验以按钮列出（与 verify-lab-chrome 同一路径）
  await page.getByRole("button", { name: "进入运算器组成", exact: true }).click();
  await expect(lab.locator(".ff-canvas")).toBeVisible({ timeout: 20000 });
  await expect(lab.locator(".ff-canvas [data-device-id]").first()).toBeVisible({ timeout: 20000 });
});

check("探针按钮默认开启，并给出接通计数", async () => {
  const toggle = lab.getByRole("button", { name: /引脚探针/ });
  await expect(toggle).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  // 计数在观测面板的探针区（按钮只负责开关），两处口径必须一致
  await lab.getByRole("button", { name: "观测面板" }).click();
  const probe = lab.getByRole("complementary", { name: "观测面板" }).getByRole("region", { name: "引脚探针" });
  await expect(probe).toBeVisible();
  await expect(probe.locator(".ff-probe-counts")).toContainText(/接通 \d+/);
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
  // 三段式：引脚名 · 电平 · 连接状态；缺任何一段学生都判断不了接线对不对
  assert.match(title, /·/, `引脚提示应为三段式，实际：${title}`);
  assert.match(title, /悬空（Z）|高（1）|低（0）|冲突（X）/, `缺电平：${title}`);
  assert.match(title, /没接进网络|接了线/, `缺连接状态：${title}`);
});

check("观测面板列出引脚探针三档数量", async () => {
  const panel = lab.getByRole("complementary", { name: "观测面板" });
  await expect(panel).toBeVisible();
  await expect(panel.getByRole("heading", { name: "引脚探针" })).toBeVisible();
  await expect(panel.locator(".ff-probe-counts")).toContainText(/接通 \d+/);
  await expect(panel.locator(".ff-probe-counts")).toContainText(/已接未通 \d+/);
  await expect(panel.locator(".ff-probe-counts")).toContainText(/悬空 \d+/);
  const rows = panel.locator(".ff-probe-list li");
  assert.ok(await rows.count() > 0, "探针开启时应逐脚列出明细");
});

check("关闭探针后按钮文案变化，再打开恢复", async () => {
  const toggle = lab.getByRole("button", { name: /引脚探针/ });
  const panel = lab.getByRole("complementary", { name: "观测面板" });
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(toggle).toContainText("已关");
  await expect(panel.locator(".ff-probe-list")).toHaveCount(0, { message: "关掉探针后不显示逐脚明细" });
  await expect(panel.locator(".ff-probe-counts")).toContainText(/接通 \d+/, { message: "三档计数仍然保留" });
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(panel.locator(".ff-probe-list li").first()).toBeVisible();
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
  assert.match(file.suggestedFilename(), /^dsvlab-alu-电路-\d{4}-\d{2}-\d{2}\.json$/, `导出文件名应带实验 ID 与日期，实际 ${file.suggestedFilename()}`);
  const stream = await file.createReadStream();
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString("utf8");
  const payload = JSON.parse(text);
  // 存档是平铺结构（kind/labId/components/wires 同级），不是包在 circuit 下的嵌套结构
  assert.equal(payload.kind, "zcyl-lab-circuit", "存档必须带 kind 便于溯源");
  assert.equal(payload.labId, "dsvlab-alu", "存档必须带 labId，载入时才能核对实验");
  assert.ok(Array.isArray(payload.components) && payload.components.length > 0, "存档应包含器件");
  assert.ok(Array.isArray(payload.wires), "存档应包含导线数组");
  assert.equal(typeof payload.powered, "boolean");
});

check("接线指引头部显示“· 接通 N”并说明无电平的线", async () => {
  // 接线指引是工具栏开关，面板在报告栏（CourseWiringGuide），默认关闭；验收要覆盖“开了之后能用”
  const toggle = lab.getByRole("button", { name: "接线向导" });
  await expect(toggle).toBeVisible();
  if (await toggle.getAttribute("aria-pressed") !== "true") await toggle.click();
  const guide = page.getByRole("complementary", { name: "接线向导" });
  await expect(guide).toBeVisible({ timeout: 10000 });
  await expect(guide).toContainText(/已接通 \d+\/\d+/);
  await expect(guide).toContainText(/全部还剩 \d+ 根/);
  await page.screenshot({ path: path.join(artifacts, "wiring-guide.png"), fullPage: false });
  // 关掉后不再占位，画布恢复
  await toggle.click();
  await expect(guide).toHaveCount(0);
});

check("载入接线不继承通电状态，刷新保留本人的实验和草稿", async () => {
  // 讲义参考电路的入口在正式模式叫「示例接线（扣十分）」，自由搭建模式才是「载入讲义参考电路」
  const reference = lab.getByRole("button", { name: "示例接线（扣十分）" })
    .or(lab.getByRole("button", { name: "载入讲义参考电路" })).first();
  await expect(reference).toBeVisible({ timeout: 10000 });
  await reference.click();
  // 已有接线时会先弹确认框，确认后才真正替换
  const confirmDialog = page.getByRole("dialog").filter({ hasText: /载入示例接线|替换|清空/ }).first();
  if (await confirmDialog.count()) { await confirmDialog.getByRole("button").last().click(); }
  await expect(lab.getByRole("button", { name: /合上电源/ })).toBeVisible({ timeout: 15000 });
  await lab.getByRole("button", { name: /合上电源/ }).click();
  await expect(lab.getByRole("button", { name: /电源已合/ })).toBeVisible({ timeout: 10000 });
  const wires = await lab.locator(".react-flow__edge").count();
  assert.ok(wires > 30, `示例接线应有 30 根以上导线，实际 ${wires}`);
  const download = page.waitForEvent("download");
  await lab.getByRole("button", { name: "导出电路文件" }).click();
  const file = await download;
  await lab.locator('input[type=file]').setInputFiles(await file.path());
  // 载入后电源回到关闭：存档是接线备份，不携带通电状态
  await expect(lab.getByRole("button", { name: /合上电源/ })).toBeVisible({ timeout: 15000 });
  await expect(lab.locator(".react-flow__edge")).toHaveCount(wires);
  // 草稿字段：讲义报告的真实可填单元格（没有「实验总结」这个输入框，那是 Word 报告里的章节名）
  const draftCell = page.locator(".cl-report-worksheet input").first();
  await expect(draftCell).toBeVisible({ timeout: 10000 });
  await draftCell.fill("1");
  await page.waitForTimeout(600);
  await page.reload();
  await expect(page.locator(".cl-report-worksheet input").first()).toHaveValue("1", { timeout: 20000 });
  await expect(lab.locator(".react-flow__edge")).toHaveCount(wires);
  // 顶部「实训平台」是分组按钮（只展开二级菜单），切视图要点二级项「实训总览」
  await page.locator(".topbar-nav-primary [aria-controls='nav-menu-training']").click();
  await page.locator("#nav-menu-training").getByRole("button", { name: "实训总览", exact: true }).click();
  // 回实训总览后讲义实验列表在，且工作台已卸载
  await expect(page.locator(".training-course-labs")).toBeVisible({ timeout: 15000 });
  await expect(page.locator(".training-course-labs button").first()).toBeVisible();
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
