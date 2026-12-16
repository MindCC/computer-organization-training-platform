import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium, expect } from '@playwright/test';
import { gotoApp, fillLoginForm, submitLoginForm } from './lib/qaLogin.mjs';
import { clickTopNavItem } from './nav-helpers.mjs';

const browser = await chromium.launch();
const errors = [];
const desktop = { width: 1366, height: 768 };
console.log('Chromium', browser.version());
try {
  for (const version of ['legacy', 'coa-v1']) {
    const page = await browser.newPage({ viewport: desktop, reducedMotion: 'reduce' });
    page.on('pageerror', error => errors.push(error.message));
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('DOM.enable');
    await cdp.send('CSS.enable');
    async function capture(name, selector) {
      await expect(page.locator(selector).first()).toBeVisible();
      await page.evaluate(async () => {
        document.body.getBoundingClientRect();
        await document.fonts.ready;
      });
      const { root } = await cdp.send('DOM.getDocument');
      const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector });
      const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
      const metrics = await page.locator(selector).first().evaluate(el => {
        const style = getComputedStyle(el);
        return [style.fontFamily, style.fontSize, style.fontWeight, document.documentElement.scrollWidth - innerWidth];
      });
      console.log(version, name, metrics, fonts.map(f => f.familyName));
      assert.equal(fonts.some(f => f.isCustomFont && /975|Yuan|圆体/i.test(f.familyName)),
        version === 'coa-v1', name + ' rendered Chinese font');
      await page.screenshot({ path: path.join(process.env.QA_ARTIFACT_DIR, version + '-' + name + '.png'), animations: 'disabled' });
      assert.ok(metrics[3] <= 1, name + ' horizontal overflow');
      return metrics;
    }
    await gotoApp(page, process.env.PROTOTYPE_APP_URL + '/?ui=' + version);
    await expect(page.locator('html')).toHaveAttribute('data-ui-version', version);
    await page.getByRole('button', { name: '登录', exact: true }).click();
    const login = await capture('login', '.login-form-intro h2');
    await fillLoginForm(page, { username: 'demo2026001', password: 'Student123!' });
    await submitLoginForm(page);
    await expect(page.locator('.course-adventure-map')).toBeVisible();
    const home = await capture('home', '.home-intro h1');
    await page.setViewportSize({ width: 390, height: 844 });
    await capture('mobile', '.home-intro p');
    await page.setViewportSize(desktop);
    await clickTopNavItem(page, '实训平台');
    await expect(page.locator('.training-chapter')).toHaveCount(8);
    const chapter = await capture('training', '.training-chapter-toggle');
    for (const [family] of [login, home, chapter]) {
      assert.equal(family.includes('ChipQuest Rounded'), version === 'coa-v1', family);
    }
    await page.close();
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
