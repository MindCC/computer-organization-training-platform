import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { gotoApp, fillLoginForm, submitLoginForm } from './lib/qaLogin.mjs';

const app = process.env.PROTOTYPE_URL ?? process.env.PROTOTYPE_APP_URL ?? 'http://127.0.0.1:5173/';

const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  await gotoApp(page, app);
  await fillLoginForm(page, { username: 'demo2026001', password: 'Student123!' });
  await submitLoginForm(page);
  await page.locator('.quest-student-home').waitFor({ state: 'visible', timeout: 30000 });

  await page.locator('button[aria-controls="nav-menu-training"]').click();
  await page.locator('#nav-menu-training').getByRole('button', { name: '实训总览', exact: true }).click();
  await page.getByRole('button', { name: /进入硬件互动装机/ }).first().click();
  await page.locator('.assembly-viewport canvas').waitFor({ state: 'visible', timeout: 30000 });

  const canvas = page.locator('.assembly-viewport canvas').first();
  const container = page.locator('.computer-exploded').first();
  const read = () => container.evaluate(node => node.__cameraState?.() ?? null);
  const waitForCamera = async () => {
    await page.waitForFunction(() => Boolean(document.querySelector('.computer-exploded')?.__cameraState?.()), null, { timeout: 30000 });
    return read();
  };

  const before = await waitForCamera();
  assert.ok(before && Array.isArray(before.position), '3D 场景应暴露相机快照（getCameraState）');

  const box = await canvas.boundingBox();
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  async function drag(button, dx = 40, dy = 20) {
    await page.mouse.move(cx, cy);
    await page.mouse.down({ button });
    await page.mouse.move(cx + dx, cy + dy, { steps: 8 });
    await page.mouse.up({ button });
    await page.waitForTimeout(80);
    return read();
  }

  // 中键拖动：平移，朝向不变
  const middle = await drag('middle');
  // 左键拖动：旋转
  const left = await drag('left');
  // 滚轮：缩放
  await page.mouse.move(cx, cy);
  await page.mouse.wheel(0, 120);
  await page.waitForTimeout(120);
  const zoom = await read();

  const close = (a, b) => a.every((x, i) => Math.abs(x - b[i]) < 1e-9);
  const closeVec = (a, b) => close(a, b);
  assert.ok(!closeVec(before.position, middle.position), 'middle drag moves camera');
  assert.ok(closeVec(before.rotation, middle.rotation), 'middle drag preserves orientation');
  assert.ok(
    closeVec(before.position.map((x, i) => middle.position[i] - x), before.target.map((x, i) => middle.target[i] - x)),
    'camera and target translate equally',
  );
  assert.ok(!closeVec(middle.rotation, left.rotation), 'left drag still rotates');
  assert.ok(!closeVec(left.position, zoom.position), 'wheel still zooms');
  console.log('PASS: middle pans without rotation; left rotates; wheel zooms');
} finally {
  await browser.close();
}