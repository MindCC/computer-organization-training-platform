/**
 * 从「实训平台」下拉菜单进入讲义实验页，验证四项实验的工作台、返回和刷新恢复。
 */
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { chromium, expect } from '@playwright/test';
import { gotoApp, fillLoginForm, submitLoginForm } from './lib/qaLogin.mjs';
import { COURSE_LAB_MENU } from './lib/qaCourseLab.mjs';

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
    await page.locator('button[aria-controls="nav-menu-training"]').click();
    const menu = page.locator('#nav-menu-training');
    await expect(menu.getByRole('button')).toHaveText(['实训总览', '讲义实验']);
    await menu.getByRole('button', { name: '讲义实验', exact: true }).click();
    const heading = page.getByRole('heading', { name: '讲义实验', exact: true });
    await expect(heading).toBeVisible();
    await expect(page.locator('.training-course-lab')).toHaveCount(4);
    for (const item of COURSE_LAB_MENU) {
      await expect(page.getByRole('button', { name: `进入${item.menu}`, exact: true })).toBeVisible();
    }
    await page.getByRole('button', { name: `进入${lab.menu}`, exact: true }).click();
    const workbench = page.locator('.course-lab');
    await expect(workbench).toBeVisible({ timeout: 20000 });
    await expect(workbench.locator('.cl-hero h2')).toContainText(lab.hero);
    await expect(workbench.locator('.ff-canvas [data-device-id]').first()).toBeVisible();
    if (index === 0) {
      await page.reload({ waitUntil: 'domcontentloaded' });
      await expect(workbench.locator('.cl-hero h2')).toContainText(lab.hero);
    }
    await page.screenshot({ path: path.join(artifacts, `course-lab-${index + 1}.png`) });
    await page.getByRole('button', { name: '返回讲义实验' }).click();
    await expect(heading).toBeVisible();
    assert.deepEqual(errors, [], `${lab.menu}：页面运行期间出现未捕获异常：${errors.join(' | ')}`);
    console.log(`✓ ${lab.menu} · 进入工作台并返回讲义实验页`);
    await context.close();
  }
  console.log('四个讲义实验入口巡检通过');
} finally {
  await browser.close();
}
