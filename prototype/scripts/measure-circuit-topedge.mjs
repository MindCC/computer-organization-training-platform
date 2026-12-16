import { chromium, expect } from '@playwright/test';
import { gotoApp, fillLoginForm, submitLoginForm } from './lib/qaLogin.mjs';
import { clickTopNavItem } from './nav-helpers.mjs';
import { openChallengeFromHome } from './lib/qaHome.mjs';

/** 只读测量：闯关实验 1366×768 下画布顶边的构成（诊断 A09 的闯关侧）。 */
const app = process.env.PROTOTYPE_APP_URL ?? 'http://127.0.0.1:5173';
let browser;
try { browser = await chromium.launch({ channel: 'msedge', headless: true }); } catch { browser = await chromium.launch({ headless: true }); }
const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
try {
  await gotoApp(page, app);
  await fillLoginForm(page, { username: 'demo2026001', password: 'Student123!' });
  await submitLoginForm(page);
  await page.locator('.quest-student-home, .project-chapter-board, .mission-route-board').first().waitFor({ state: 'visible', timeout: 30000 });
  await clickTopNavItem(page, '课程首页');
  await openChallengeFromHome(page, '认识数据流');
  await expect(page.locator('.circuit-flow-canvas').first()).toBeVisible({ timeout: 25000 });
  const rows = await page.evaluate(() => {
    const out = [];
    const push = (name, el) => {
      if (!el) return;
      const box = el.getBoundingClientRect();
      out.push(`${name.padEnd(30)} y=${String(Math.round(box.y * 10) / 10).padStart(6)} h=${String(Math.round(box.height * 10) / 10).padStart(6)}`);
    };
    push('topbar', document.querySelector('.topbar'));
    push('lab-experiment-context', document.querySelector('.lab-experiment-context'));
    push('lab-studio-controls', document.querySelector('.lab-studio-controls'));
    { const el = document.querySelector('.lab-studio-controls');
      if (el) {
        const bar = el.querySelector('.lab-studio-actionbar');
        const barHeights = bar ? [...bar.children].map(b => Math.round(b.getBoundingClientRect().height)).join(',') : 'none';
        out.push('   actionbar: wrap=' + (bar ? getComputedStyle(bar).flexWrap : '-')
          + ' w=' + (bar ? Math.round(bar.getBoundingClientRect().width) : '-')
          + ' h=' + (bar ? Math.round(bar.getBoundingClientRect().height) : '-')
          + ' btns=' + barHeights);
        out.push('   controls: wrap=' + getComputedStyle(el).flexWrap + ' dir=' + getComputedStyle(el).flexDirection);
      } }
    push('lab-studio-inputs', document.querySelector('.lab-studio-inputs'));
    push('lab-studio-canvas-shell', document.querySelector('.lab-studio-canvas-shell'));
    push('circuit-flow-toolbar', document.querySelector('.circuit-flow-toolbar'));
    push('circuit-flow-workbench', document.querySelector('.circuit-flow-workbench'));
    push('circuit-flow-canvas-grid', document.querySelector('.circuit-flow-canvas-grid'));
    push('circuit-flow-canvas', document.querySelector('.circuit-flow-canvas'));
    let node = document.querySelector('.circuit-flow-canvas')?.parentElement;
    while (node && node !== document.body) {
      const box = node.getBoundingClientRect(), style = getComputedStyle(node);
      out.push(`↑ ${(String(node.className).split(' ')[0] || node.tagName).padEnd(28)} y=${String(Math.round(box.y * 10) / 10).padStart(6)} h=${String(Math.round(box.height * 10) / 10).padStart(6)} pad=${style.paddingTop} gap=${style.rowGap}`);
      node = node.parentElement;
    }
    return out;
  });
  for (const row of rows) console.log(row);
  await page.screenshot({ path: 'qa-artifacts/measure-circuit-lab.png' });
} finally { await browser.close(); }