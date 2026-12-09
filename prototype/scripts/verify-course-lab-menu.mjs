/**
 * 讲义四项实验的入口巡检：
 * 分别以学生身份进入「运算器组成 / 双端口存储器 / 数据通路 / CPU 微程序」四个工作台，
 * 确认每个都能挂上自由接线画布、器件栏里有该实验的核心器件、工具栏与参考接线入口齐全。
 *
 * 只查入口与工作台装配，不做接线操作——接线、存储器窗口、Word 报告、提交由
 * verify-course-labs.mjs 完整走一遍。
 */
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { chromium, expect } from '@playwright/test';
import { gotoApp, fillLoginForm, submitLoginForm } from './lib/qaLogin.mjs';
import { assertCourseLabMenu, COURSE_LAB_MENU, enterCourseLabPage } from './lib/qaCourseLab.mjs';

const artifacts = process.env.QA_ARTIFACT_DIR ?? 'qa-artifacts';
await mkdir(artifacts, { recursive: true });

let browser;
try { browser = await chromium.launch({ channel: 'msedge', headless: true }); }
catch { browser = await chromium.launch({ headless: true }); }

try {
  for (let index = 0; index < COURSE_LAB_MENU.length; index += 1) {
    const lab = COURSE_LAB_MENU[index];
    const context = await browser.newContext({ viewport: { width: 1500, height: 950 } });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));

    await gotoApp(page, process.env.PROTOTYPE_APP_URL ?? 'http://127.0.0.1:5173');
    await fillLoginForm(page, {
      username: process.env.QA_STUDENT ?? 'demo2026001',
      password: process.env.QA_PASSWORD ?? 'Student123!',
    });
    await submitLoginForm(page);
    await enterCourseLabPage(page, { expect });
    await assertCourseLabMenu(page, { expect, assert });

    await page.locator('.lab-course-lab-list button', { hasText: lab.menu }).click();
    const workbench = page.locator('.course-lab');
    await expect(workbench).toBeVisible({ timeout: 20000 });
    await expect(workbench.locator('.cl-hero h2')).toContainText(lab.hero);
    await expect(workbench.getByRole('button', { name: '提交本次实验' })).toBeDisabled();
    await expect(workbench.locator('.ff-canvas [data-device-id]').first()).toBeVisible();
    await expect(workbench.locator('.cl-console')).toHaveCount(0);
    await page.getByRole('button', { name: '自由接线练习' }).click();

    const palette = workbench.locator('.ff-palette-item');
    await expect(palette.filter({ hasText: lab.device }).first()).toBeVisible();
    const paletteCount = await palette.count();
    const toolbarCount = await workbench.locator('.ff-toolbar button').count();
    const canvas = await workbench.locator('.ff-canvas .react-flow').count();
    const guide = await workbench.locator('.cl-guide-toggle').count();
    const submit = await workbench.getByRole('button', { name: '提交本次实验' }).count();
    const report = await workbench.getByRole('button', { name: '下载练习记录' }).count();

    assert.ok(paletteCount >= 20, `${lab.menu}：器件栏只有 ${paletteCount} 项`);
    assert.ok(toolbarCount >= 8, `${lab.menu}：工具栏只有 ${toolbarCount} 个按钮`);
    assert.equal(canvas, 1, `${lab.menu}：画布没有挂上`);
    assert.equal(guide, 1, `${lab.menu}：缺少讲义参考接线入口`);
    assert.equal(submit, 0, `${lab.menu}：自由练习不应出现正式提交按钮`);
    assert.equal(report, 1, `${lab.menu}：缺少练习记录按钮`);
    assert.deepEqual(errors, [], `${lab.menu}：页面运行期间出现未捕获异常：${errors.join(' | ')}`);

    await page.screenshot({ path: path.join(artifacts, `course-lab-${index + 1}.png`) });
    console.log(`✓ ${lab.menu.padEnd(16, ' ')} 器件 ${paletteCount} 项 / 工具栏 ${toolbarCount} 按钮 / 画布 1 / 参考接线 1 / 报告 1`);
    await context.close();
  }
  console.log('四个讲义实验入口巡检通过');
} finally {
  await browser.close();
}
