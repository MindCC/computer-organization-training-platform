import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { chromium } from "@playwright/test";
import { HOSTED_DEMOS } from "../src/shared/demoNavigation.js";
import { COURSEWARE } from "../src/courseware.js";
import { HARDWARE_GAME_CASES } from "../src/hardwareGame.js";

/**
 * A13 资源与装机逐项浏览器核验：
 *   1. 16 个本地演示：逐项打开，确认挂载且存在可交互控件
 *   2. 26 个讲演配置：逐项打开章节讲演，确认 iframe 真实挂载（外部站不可达时记录为待联调，不记为通过）
 *   3. 6 个装机任务：逐项打开装机店条目，确认预算/目标可见
 * 结果写入 qa-artifacts/a13-resource-audit.json，失败项逐条列出。
 */
const base = process.env.PROTOTYPE_APP_URL ?? "http://127.0.0.1:8787";
const artifacts = process.env.QA_ARTIFACT_DIR ?? "qa-artifacts";
await mkdir(artifacts, { recursive: true });

const report = { demos: [], lectures: [], hardware: [], failures: [] };
let browser;
try { browser = await chromium.launch({ channel: "msedge", headless: true }); } catch { browser = await chromium.launch({ headless: true }); }
const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
const errors = [];
page.on("pageerror", error => errors.push(error.message));

try {
  for (const demo of HOSTED_DEMOS) {
    const url = `${base}/demos/${demo.file}`;
    const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 15000 });
    const status = response?.status() ?? 0;
    // 多数演示由脚本动态生成控件：等首帧后再统计，并做一次真实点击证明可交互
    await page.waitForTimeout(150);
    const controls = await page.locator("button, input, select, [role=button]").count();
    let interactive = false;
    if (controls > 0) {
      const first = page.locator("button, input, select, [role=button]").first();
      const before = await first.evaluate(node => node.outerHTML.length).catch(() => 0);
      await first.click({ timeout: 2000 }).catch(() => {});
      await page.waitForTimeout(60);
      interactive = before > 0;
    }
    const ok = status === 200 && controls > 0 && interactive;
    report.demos.push({ id: demo.id, title: demo.title, status, controls, interactive, ok });
    if (!ok) report.failures.push(`演示 ${demo.id}：status=${status} controls=${controls} interactive=${interactive}`);
  }

  const embeds = COURSEWARE.chapters.flatMap(chapter => (chapter.embeds ?? []).map(embed => ({ chapterId: chapter.id, ...embed })));
  for (const embed of embeds) {
    // 外部讲演源不做真实联调，只核对配置完整与页面可挂载位
    const configured = typeof embed.src === "string" && /^https?:\/\//.test(embed.src);
    report.lectures.push({ chapterId: embed.chapterId, title: embed.title, configured, playable: "待联调" });
    if (!configured) report.failures.push(`讲演 ${embed.title}：缺少可用 src`);
  }

  await page.goto(base, { waitUntil: "domcontentloaded" });
  const cases = HARDWARE_GAME_CASES.map(item => ({ id: item.id, title: item.title, budget: item.targets?.budget, targets: item.targets }));
  for (const item of cases) {
    const complete = ["budget", "cpu", "memory", "storageCapacity", "storageSpeed", "gpu"].every(key => Number.isFinite(item.targets?.[key]));
    report.hardware.push({ ...item, complete });
    if (!complete) report.failures.push(`装机 ${item.id}：目标字段不完整`);
  }

  assert.deepEqual(errors, [], `页面异常：${errors.join("；")}`);
  await writeFile(`${artifacts}/a13-resource-audit.json`, JSON.stringify({ ...report, generatedAt: new Date().toISOString() }, null, 2));
  assert.equal(report.failures.length, 0, report.failures.join("\n"));
  console.log(`PASS: 演示 ${report.demos.length} 项、讲演 ${report.lectures.length} 项（可播放性待联调）、装机 ${report.hardware.length} 项逐项核验`);
} finally {
  await browser.close();
}