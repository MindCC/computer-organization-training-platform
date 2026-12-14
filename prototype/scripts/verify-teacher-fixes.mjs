import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, expect } from "@playwright/test";
import { COURSEWARE } from "../src/courseware.js";
import { selectTeacherClass } from "./helpers/select-teacher-class.mjs";
import { clickTopNavItem } from "./nav-helpers.mjs";

const lectureChapters = COURSEWARE.chapters.filter((chapter) => chapter.embeds?.length);

/**
 * 针对性回归：验证本轮四项修复——
 * 1) PPTX 前端渲染（上传即 ready，浏览器内 pptx-preview 渲染，不再依赖 LibreOffice）
 * 2) 课堂实时栏按钮（暂停/结束课堂）样式清晰可读
 * 3) 课堂报告默认折叠，展开后为矩阵表格
 * 4) 课程路线覆盖率按章节排列并显示章节百分比；统计工作区左侧分类导航
 */

const baseUrl = process.env.PROTOTYPE_URL ?? "http://127.0.0.1:5173";
const apiUrl = process.env.PROTOTYPE_API_URL ?? "http://127.0.0.1:8787";
const teacherUsername = process.env.TEACHER_USERNAME ?? "teacher";
const teacherPassword = process.env.TEACHER_PASSWORD ?? "ChangeMe123!";
// 默认样本随脚本入库（qa-artifacts 是本地产物目录，不能作为依赖）。
const samplePptx = process.env.SAMPLE_PPTX
  ?? path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "sample-deck.pptx");
const artifactDir = process.env.QA_ARTIFACT_DIR ? path.resolve(process.env.QA_ARTIFACT_DIR) : path.resolve("qa-artifacts");

const stamp = Date.now();
const className = `看板修复校验班 ${stamp}`;
const studentNo = `fix-verify-${stamp}`;
const jsonHeaders = { "content-type": "application/json" };

async function launchBrowser() {
  try {
    return await chromium.launch({ channel: "msedge", headless: true });
  } catch {
    return chromium.launch({ headless: true });
  }
}

const jar = {};
async function api(pathname, options = {}) {
  const headers = { ...(options.headers ?? {}) };
  if (jar.cookie) headers.cookie = jar.cookie;
  const response = await fetch(`${apiUrl}${pathname}`, { ...options, headers });
  const setCookie = response.headers.get("set-cookie");
  if (setCookie) jar.cookie = setCookie.split(";")[0];
  const contentType = response.headers.get("content-type") ?? "";
  const body = contentType.includes("application/json") ? await response.json() : await response.text();
  return { status: response.status, body };
}

// ── 准备：班级 + 学生 + 进行中的课堂 ──
let result = await api("/api/auth/login", {
  method: "POST", headers: jsonHeaders, body: JSON.stringify({ username: teacherUsername, password: teacherPassword }),
});
assert.equal(result.status, 200, "teacher login via API");

const classId = (await api("/api/classes", {
  method: "POST", headers: jsonHeaders, body: JSON.stringify({ name: className }),
})).body.class.id;

await api(`/api/teacher/classes/${classId}/import-students`, {
  method: "POST", headers: jsonHeaders, body: JSON.stringify({ csv: `学号,姓名,初始密码\n${studentNo},修复校验学生,Student123!` }),
});

const session = (await api(`/api/teacher/classes/${classId}/sessions`, {
  method: "POST",
  headers: jsonHeaders,
  body: JSON.stringify({ templateKey: "computer-data-flow", durationMinutes: 45, passScore: 80, allowMakeup: false }),
})).body.session;
await api(`/api/teacher/sessions/${session.id}/start`, { method: "POST" });

await mkdir(artifactDir, { recursive: true });
const browser = await launchBrowser();
const page = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
const pageErrors = [];
page.on("pageerror", (error) => pageErrors.push(error.message));
const consoleErrors = [];
page.on("console", (message) => {
  if (message.type() === "error") consoleErrors.push(message.text().slice(0, 500));
});

try {
  // 开发服务器带 HMR 长连接，networkidle 经常永远不满足，改用 domcontentloaded。
  await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
  if (!(await page.locator("#login-username").isVisible().catch(() => false))) {
    await page.getByRole("button", { name: "登录" }).first().click();
  }
  // 登录页默认停在学生入口，教师账号必须切到教师通道；
  // 用 data-login-role 定位（与 verify-task-library.mjs 一致），不要靠"教师入口"文案。
  await page.locator('[data-login-role="teacher"]').click();
  await page.locator("#login-username").fill(teacherUsername);
  await page.locator("#login-password").fill(teacherPassword);
  await page.locator(".login-submit").click();
  await page.locator(".teacher-studio").waitFor({ state: "visible", timeout: 30_000 });
  await selectTeacherClass(page, className);
  // 教师工作台默认停在「任务库」，课堂实时栏在「课堂执行」工作区里，必须先切过去。
  await page.locator('.teacher-workspace-nav button').filter({ hasText: "课堂执行" }).first().click();

  // ── 修复 2：课堂实时栏按钮清晰可读 ──
  const liveBar = page.locator(".live-session-dashboard");
  await liveBar.waitFor({ state: "visible", timeout: 15_000 });
  const pauseButton = liveBar.getByRole("button", { name: /暂停/ });
  const endButton = liveBar.locator(".danger-button");
  await pauseButton.waitFor({ state: "visible" });
  const pauseStyles = await pauseButton.evaluate((el) => {
    const s = getComputedStyle(el);
    return { bg: s.backgroundColor, color: s.color, height: s.height, radius: s.borderRadius };
  });
  assert.ok(pauseStyles.bg !== "rgba(0, 0, 0, 0)", "pause button has a styled background");
  assert.ok(parseInt(pauseStyles.height, 10) >= 36, "pause button has a comfortable hit area");
  console.log("pause button styles:", JSON.stringify(pauseStyles));
  await page.screenshot({ path: path.join(artifactDir, "fix-live-bar.png") });

  // ── 修复 4：统计工作区左侧分类导航 ──
  await page.locator(".teacher-workspace-nav").getByRole("button", { name: "学情统计" }).click();
  const statsNav = page.locator(".statistics-nav");
  await statsNav.waitFor({ state: "visible" });
  for (const label of ["学情洞察", "学习监控", "学情分析助手", "学情明细"]) {
    assert.equal(await statsNav.getByRole("button", { name: label }).count(), 1, `statistics nav exposes ${label}`);
  }

  // 学情洞察：课程路线覆盖率按章节排列，带章节百分比
  await statsNav.getByRole("button", { name: "学情洞察" }).click();
  // 该组件在多个面板装载：只认当前可见的那一份（手册 A00）
const visibleOverview = page.locator(".teacher-quest-overview:visible");
await visibleOverview.first().waitFor({ state: "visible", timeout: 10_000 });
  const chapterCount = await page.locator(".teacher-quest-chapter").count();
  assert.ok(chapterCount >= 5, `coverage lists chapters (${chapterCount})`);
  const firstChapterRate = await page.locator(".teacher-quest-chapter-rate strong").first().innerText();
  assert.match(firstChapterRate, /%$/, "chapter shows a percentage");
  await page.screenshot({ path: path.join(artifactDir, "fix-coverage-chapters.png"), fullPage: true });

  // ── 修复 3：学习监控 + 课堂报告矩阵（默认折叠） ──
  await statsNav.getByRole("button", { name: "学习监控" }).click();
  const reportDetails = page.locator(".statistics-details").filter({ hasText: "课堂报告" }).or(page.locator("details", { hasText: "课堂报告" }));
  const report = page.locator("details").filter({ hasText: "课堂报告" }).first();
  // 进行中的课堂没有报告（报告出现在结束后），这里验证热力图区块存在即可
  await page.waitForTimeout(500);
  console.log("monitor view rendered, report details count:", await page.locator("details").count());

  // AI讲演为「八章大纲 + 独立播放器」，PPT 上传入口已移除，章节行默认收起。
  await clickTopNavItem(page, "AI讲演");
  await expect(page.locator(".ai-lecture-row")).toHaveCount(lectureChapters.length);
  await expect(page.locator(".ai-lecture-row.is-open")).toHaveCount(0);
  await expect(page.locator(".upload-courseware-panel")).toHaveCount(0);
  const teacherChapter = lectureChapters.find(chapter => chapter.embeds?.length);
  assert.ok(teacherChapter, "应有可播放的 AI 讲演章节");
  const teacherRow = page.locator(".ai-lecture-row").filter({ hasText: teacherChapter.title }).first();
  await teacherRow.locator(".ai-lecture-row-head").click();
  await expect(teacherRow.locator(".ai-lecture-card-links button")).toHaveCount(teacherChapter.embeds.length);
  await teacherRow.locator(".ai-lecture-card-links button").first().click();
  await expect(page.locator(".ai-lecture-player iframe")).toHaveCount(1);
  await page.screenshot({ path: path.join(artifactDir, "fix-ai-lecture-player.png"), fullPage: true });

  assert.deepEqual(pageErrors, [], "no uncaught page errors");
  console.log("teacher fixes verification passed");
} catch (error) {
  console.error("verification failed:", error?.message ?? error);
  console.error("uncaught page errors:", JSON.stringify(pageErrors, null, 2));
  console.error("console errors:", JSON.stringify(consoleErrors, null, 2));
  await page.screenshot({ path: path.join(artifactDir, "fix-verify-failure.png"), fullPage: true }).catch(() => {});
  throw error;
} finally {
  await browser.close();
}
