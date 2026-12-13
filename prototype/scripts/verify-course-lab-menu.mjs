/**
 * 讲义四项实验的入口巡检（讲义操作模式）：
 * 依次进入「运算器组成 / 双端口存储器 / 数据通路 / CPU 微程序」四个工作台，确认
 * 器件已按讲义摆在画布上、接线指引默认展开、参考接线入口与报告面板齐全，
 * 学生没做完之前「提交并导出 Word」不可点。
 *
 * 只查入口与工作台装配，不做接线操作——接线与提交由 verify-course-labs.mjs 完整走一遍。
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

    // 只有讲义操作一个模式：不再有「自由接线练习」切换
    await expect(page.getByRole('button', { name: '自由接线练习' })).toHaveCount(0);

    await expect(workbench.locator('.ff-canvas .react-flow')).toHaveCount(1);
    const devices = await workbench.locator('.ff-node').count();
    assert.ok(devices >= 10, `${lab.menu}：讲义器件没有摆上画布，只有 ${devices} 个`);

    // 器件由讲义给出，学生只需要接线与操作
    await expect(workbench.locator('.ff-palette-item')).toHaveCount(0);
    const reference = workbench.getByRole('button', { name: '载入讲义参考电路' });
    await expect(reference.first()).toBeVisible();

    // 接线指引默认展开，逐根给步骤
    const guide = workbench.locator('.ff-guide');
    await expect(guide).toBeVisible();
    const total = Number(await guide.getAttribute('data-guide-total'));
    const progress = Number(await guide.getAttribute('data-guide-progress'));
    assert.ok(total > 20, `${lab.menu}：接线指引只有 ${total} 步`);

    // 报告面板与正式提交
    await expect(workbench.locator('.cl-report-pane')).toBeVisible();
    await expect(workbench.getByRole('button', { name: /提交并导出 Word/ })).toBeDisabled();

    assert.deepEqual(errors, [], `${lab.menu}：页面运行期间出现未捕获异常：${errors.join(' | ')}`);

    await page.screenshot({ path: path.join(artifacts, `course-lab-${index + 1}.png`) });
    console.log(`✓ ${lab.menu.padEnd(16, ' ')} 器件 ${devices} 个 / 指引 ${progress}-${total} 根 / 参考接线 1 / 报告 1`);
    await context.close();
  }
  console.log('四个讲义实验入口巡检通过（讲义操作单入口）');
} finally {
  await browser.close();
}
