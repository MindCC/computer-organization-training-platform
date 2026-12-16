import { chromium, expect } from '@playwright/test';
import { gotoApp, fillLoginForm, submitLoginForm } from './lib/qaLogin.mjs';
import { clickTopNavItem } from './nav-helpers.mjs';
import { openChallengeFromHome } from './lib/qaHome.mjs';

/** 一次性测量：1366×768 下讲义/闯关画布的顶边由哪些元素堆出来。 */
const app = process.env.PROTOTYPE_APP_URL ?? 'http://127.0.0.1:5173';
let browser;
try { browser = await chromium.launch({ channel: 'msedge', headless: true }); } catch { browser = await chromium.launch({ headless: true }); }
const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
const report = async label => {
  const rows = await page.evaluate(() => {
    const out = [];
    const push = (name, el) => {
      if (!el) return;
      const box = el.getBoundingClientRect();
      out.push({ name, y: Math.round(box.y * 10) / 10, h: Math.round(box.height * 10) / 10,
        visible: getComputedStyle(el).display !== 'none' && box.height > 0 });
    };
    push('topbar', document.querySelector('.topbar'));
    push('page-shell/main', document.querySelector('main'));
    push('cl-hero/compact-bar', document.querySelector('.cl-hero, .lab-compact-bar'));
    push('cl-workbench-modes', document.querySelector('.cl-workbench-modes'));
    push('ff-toolbar', document.querySelector('.ff-toolbar'));
    push('hero-inner-div', document.querySelector('.cl-hero > div:first-child'));
    push('hero-stats', document.querySelector('.cl-hero-stats'));
    push('lab-studio-context', document.querySelector('.lab-experiment-context'));
    push('cl-workarea/stage', document.querySelector('.cl-workarea, .lab-studio-workspace'));
    push('ff-canvas', document.querySelector('.ff-canvas'));
    push('circuit-flow-canvas', document.querySelector('.circuit-flow-canvas'));
    push('cl-report-pane', document.querySelector('#cl-report-pane'));
    // A09 定位：把画布以上的每一段留白/工具条单独量出来，才看得清要压哪一层。
    const canvas = document.querySelector('.ff-canvas, .circuit-flow-canvas');
    if (canvas) {
      const canvasTop = canvas.getBoundingClientRect().y;
      let node = canvas.parentElement;
      while (node && node !== document.body) {
        push(`↑ ${node.className ? String(node.className).split(' ')[0] : node.tagName.toLowerCase()}`, node);
        const style = getComputedStyle(node);
        out.push({ name: `   padding-top/border/gap`, y: node.getBoundingClientRect().y,
          h: parseFloat(style.paddingTop) + parseFloat(style.borderTopWidth), visible: false });
        node = node.parentElement;
      }
      out.push({ name: 'canvas-top-edge', y: canvasTop, h: 0, visible: true });
    }
    return out;
  });
  console.log('==== ' + label);
  for (const row of rows) console.log(`${row.name.padEnd(24)} y=${String(row.y).padStart(6)} h=${String(row.h).padStart(6)} ${row.visible ? '' : '(hidden)'}`);
};

try {
  await gotoApp(page, app);
  await fillLoginForm(page, { username: 'demo2026001', password: 'Student123!' });
  await submitLoginForm(page);
  await expect(page.locator('.quest-student-home')).toBeVisible({ timeout: 30000 });
  await clickTopNavItem(page, '讲义实验');
  await page.getByRole('button', { name: '进入运算器组成', exact: true }).click();
  await expect(page.locator('.course-lab')).toBeVisible({ timeout: 20000 });
  await expect(page.locator('.ff-canvas [data-device-id]').first()).toBeVisible({ timeout: 20000 });
  await report('讲义实验');
  await page.screenshot({ path: 'qa-artifacts/measure-course-lab.png' });


  // 闯关实验顶边由 scripts/verify-lab-chrome.mjs 断言，这里只量讲义实验。
} finally { await browser.close(); }
