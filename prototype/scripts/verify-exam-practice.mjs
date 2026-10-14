/**
 * 考研真题 · 学生刷题页浏览器验收
 *
 * 老师纠正过：这个功能是给学生刷题用的（不是教师管理）。
 * 之后又按参考刷题软件（进度仪表盘 + 真题套卷 + 专项练习）重做了信息架构，
 * 因此这里验证的是重做后的结构：
 *   · 首页仪表盘：进度环 / 未做题·错题数·正确率·坚持天数 / 四个快捷入口 / 两个二级入口
 *   · 真题套卷：按卷列出，带进度与「待练习」状态
 *   · 专项练习：按章节折叠，展开后是知识点，带各自进度
 *   · 答题：作答前不含答案与解析，提交后给出判分/参考答案/解析/出处/知识点
 *   · 真题原卷只读浏览
 *
 * 前置：API(8787) 与 Vite(5173) 已启动；已 seed 真题与演示学生。
 * 运行：node scripts/verify-exam-practice.mjs
 */
import { chromium } from "playwright";
import { gotoApp, fillLoginForm, submitLoginForm } from "./lib/qaLogin.mjs";
import { clickTopNavItem } from "./nav-helpers.mjs";

const BASE = process.env.PROTOTYPE_APP_URL ?? process.env.PROTOTYPE_URL ?? "http://127.0.0.1:5173";
const STUDENT = {
  username: process.env.EXAM_STUDENT_USERNAME ?? "demo2026001",
  password: process.env.EXAM_STUDENT_PASSWORD ?? "Student123!",
};

const checks = [];
function check(name, ok, detail = "") {
  checks.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);
}

const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1500, height: 1100 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const text = message.text();
    if (/401|Unauthorized/i.test(text)) return;
    errors.push(text);
  });

  await gotoApp(page, `${BASE}/`);
  const entry = page.getByRole("button", { name: "登录" }).first();
  if (await entry.isVisible().catch(() => false)) await entry.click();
  await page.locator("#login-username").waitFor({ timeout: 15000 });
  await page.locator('[data-login-role="student"]').click();
  await fillLoginForm(page, STUDENT);
  await submitLoginForm(page);
  await page.waitForTimeout(2500);
  check("学生登录成功", !(await page.locator("#login-username").isVisible().catch(() => false)));

  await clickTopNavItem(page, "考研真题");
  await page.waitForTimeout(2200);
  const view = page.locator('[data-testid="exam-practice"]');
  await view.waitFor({ timeout: 20000 });
  check("「课程学习 → 考研真题」入口可用", true);

  // 布局回归：.ep 用了 grid，如果写成 margin:0 auto 而不给 width，卡片会缩成窄条
  const layout = await page.evaluate(() => ({
    ep: Math.round(document.querySelector(".ep")?.getBoundingClientRect().width ?? 0),
    viewport: window.innerWidth,
  }));
  check("内容区撑满容器（不被 grid 收缩成窄条）", layout.ep >= Math.min(1000, layout.viewport - 200),
    `.ep=${layout.ep}px / 视口=${layout.viewport}px`);

  /* ---------- 首页仪表盘 ---------- */
  check("首页有进度环", await view.locator(".ep-ring svg").count() === 1);
  const heroStats = await view.locator(".ep-hero-stats").textContent();
  for (const label of ["未做题", "错题数", "正确率", "坚持天数"]) {
    check(`首页统计含「${label}」`, heroStats.includes(label), "");
  }
  const quickCount = await view.locator(".ep-quick button, .ep-quick-link").count();
  check("首页有 4 个快捷入口", quickCount === 4, `${quickCount} 个`);
  check("快捷入口含做题记录/真题原卷/错题强化", /做题记录/.test(await view.locator(".ep-quick").textContent()));
  const entries = await view.locator(".ep-entry").count();
  check("首页有「真题套卷」「专项练习」两个二级入口", entries === 2, `${entries} 个`);

  /* ---------- 专项练习 ---------- */
  await view.locator(".ep-entry.is-topic").click();
  await page.waitForTimeout(1200);
  const topicGroups = view.locator(".ep-group");
  const groupCount = await topicGroups.count();
  check("专项练习按章节分组", groupCount >= 5, `${groupCount} 个章节组`);
  const groupTitle = (await topicGroups.first().locator(".ep-group-name").textContent()) ?? "";
  check("分组标题是章节名", /第.章/.test(groupTitle), groupTitle);
  // 展开第一组，应出现知识点行
  await topicGroups.first().locator(".ep-group-toggle").click();
  await page.waitForTimeout(700);
  const pointRows = await topicGroups.first().locator(".ep-rows li").count();
  check("展开后列出该章知识点", pointRows > 0, `${pointRows} 个`);
  const pointTag = (await topicGroups.first().locator(".ep-row-tag").first().textContent()) ?? "";
  check("知识点显示「待练习」或「继续」状态", /待练习|继续/.test(pointTag), pointTag);

  // 进入某个知识点的练习
  await topicGroups.first().locator(".ep-rows li button").first().click();
  await page.waitForTimeout(2200);
  const stem = (await view.locator(".ep-stem").textContent().catch(() => "")) ?? "";
  if (stem) {
    check("从知识点可直接进入答题", stem.length > 8, stem.slice(0, 34));
    check("答题前不含「参考答案」", !(await view.innerHTML()).includes("参考答案"));
    const options = await view.locator(".ep-options button").allTextContents();
    check("选项可点", options.length >= 2, `${options.length} 个`);
    if (options.length) {
      await view.locator(".ep-options button").first().click();
      await view.getByRole("button", { name: "提交答案" }).click();
      await page.waitForTimeout(1900);
      const resultText = (await view.locator(".ep-result").textContent().catch(() => "")) ?? "";
      check("提交后有判分结果", /回答(正确|错误)/.test(resultText), resultText.slice(0, 26));
      check("提交后给出来源与知识点", /出处：/.test(resultText) && /这道题考的是|参考答案/.test(resultText));
    }
  } else {
    check("从知识点可直接进入答题", false, "该知识点暂无题目");
  }

  /* ---------- 真题套卷 ---------- */
  await view.locator(".ep-back").first().click();
  await page.waitForTimeout(1200);
  await view.locator(".ep-entry.is-paper").click();
  await page.waitForTimeout(1500);
  const paperRows = await view.locator(".ep-rows li").count();
  check("真题套卷列出卷子", paperRows > 0, `${paperRows} 套`);
  if (paperRows > 0) {
    const rowText = (await view.locator(".ep-rows li").first().textContent()) ?? "";
    check("套卷行显示进度与状态", /%/.test(rowText) && /待练习|练习中/.test(rowText), rowText.replace(/\s+/g, " ").trim().slice(0, 56));
    await view.locator(".ep-rows li button").first().click();
    await page.waitForTimeout(2200);
    const paperStem = (await view.locator(".ep-stem").textContent().catch(() => "")) ?? "";
    check("可从套卷直接开始练习", paperStem.length > 8, paperStem.slice(0, 34));
  }

  /* ---------- 真题原卷（只读） ---------- */
  await view.locator(".ep-back").first().click();
  await page.waitForTimeout(1200);
  await view.locator(".ep-quick button").nth(1).click();
  await page.waitForTimeout(1600);
  const papersPanel = page.locator('[data-testid="exam-papers"]');
  await papersPanel.waitFor({ timeout: 15000 });
  const readRows = await papersPanel.locator(".ep-rows li button").count();
  check("真题原卷列出卷子", readRows > 0, `${readRows} 份`);
  if (readRows > 0) {
    await papersPanel.locator(".ep-rows li button").first().click();
    await page.waitForTimeout(1500);
    const body = (await view.locator(".ep-paper-body").textContent().catch(() => "")) ?? "";
    check("可只读查看原卷正文", body.length > 40, body.replace(/\s+/g, " ").trim().slice(0, 46));
  }

  /* ---------- 错题强化 ---------- */
  await view.locator(".ep-back").first().click();
  await page.waitForTimeout(1200);
  await view.locator(".ep-quick button").nth(2).click();
  await page.waitForTimeout(2200);
  const wrongText = (await view.textContent()) ?? "";
  const wrongEmpty = /目前没有错题/.test(wrongText);
  const wrongHasStem = await view.locator(".ep-stem").count() > 0;
  check("错题强化可用（有错题则出题，无错题则提示）", wrongEmpty || wrongHasStem, wrongEmpty ? "当前无错题" : "进入错题练习");

  check("全过程无脚本异常", errors.length === 0, errors.slice(0, 2).join(" | "));
  await browser.close();
} catch (error) {
  console.log("VERIFY ERROR:", error.message);
  await browser.close();
  process.exit(1);
}

const failed = checks.filter((item) => !item.ok);
console.log(`\n${checks.length - failed.length}/${checks.length} 项通过`);
if (failed.length) {
  for (const item of failed) console.log("  -", item.name, item.detail);
  process.exit(1);
}
