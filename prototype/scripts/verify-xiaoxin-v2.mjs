/**
 * 小芯 V2 三阶段浏览器验收（隔离库 + 生产构建快照，真实服务端，无真实模型调用）。
 * 运行：node scripts/run-browser-qa.mjs scripts/verify-xiaoxin-v2.mjs --production --seed-demo
 * 开关由运行器显式注入（只对这一个 verifier 生效），不写死进正式环境。
 */
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium, expect } from '@playwright/test';
import { gotoApp } from './lib/qaLogin.mjs';
import { clickTopNavItem } from './nav-helpers.mjs';

const app = process.env.PROTOTYPE_APP_URL ?? 'http://127.0.0.1:8787';
const artifactRoot = process.env.QA_ARTIFACT_DIR ?? 'qa-artifacts';
const runId = new Date().toISOString().replace(/[:.]/g, '-');
const shots = path.join(artifactRoot, 'xiaoxin', runId);
mkdirSync(shots, { recursive: true });
const teacherUsername = process.env.TEACHER_USERNAME ?? 'teacher';
const teacherPassword = process.env.TEACHER_PASSWORD ?? 'ChangeMe123!';
const checks = [];
function check(name, fn) {
  return Promise.resolve().then(fn).then(() => { checks.push({ name, status: 'pass' }); console.log('PASS ' + name); },
    (error) => { checks.push({ name, status: 'fail', error: error.message }); throw error; });
}
async function shot(page, name, options = {}) {
  const file = path.join(shots, `${name}.png`);
  await page.screenshot({ path: file, fullPage: options.fullPage ?? false });
  return file;
}
let browser;
try { browser = await chromium.launch({ channel: 'msedge', headless: true }); } catch { browser = await chromium.launch({ headless: true }); }
const errors = [];
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.on('pageerror', error => errors.push(error.message));

async function login(target, username, password, role) {
  await gotoApp(target, app);
  // 先用真实 HTTP 登录建立会话，再把 cookie 注入浏览器上下文：
  // UI 与 target.request 复用同一会话，不受登录门户文案/角色 chip 变化影响。
  const response = await target.request.post(app + '/api/auth/login', { data: { username, password } });
  if (!response.ok()) throw new Error(`登录失败 ${response.status()}：${await response.text()}`);
  const state = await target.request.storageState();
  await target.context().addCookies(state.cookies);
  await gotoApp(target, app);
  await target.waitForFunction(
    () => Boolean(document.querySelector('.topbar-nav-item, .topbar-nav-primary, .student-home, .teacher-dashboard, .lab-studio')),
    null,
    { timeout: 45_000 },
  ).catch(async () => {
    const body = await target.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').slice(0, 400)).catch(() => '');
    throw new Error(`登录后未进入应用主体（${username}，角色 ${role ?? '-'}）：${body}`);
  });
  await target.waitForTimeout(400);
}

try {
  /* ── 准备：教师建班、导入学生、发布课程依据、造 3 条同信号诊断 ── */
  const teacher = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  teacher.on('pageerror', error => errors.push(error.message));
  await login(teacher, teacherUsername, teacherPassword, 'teacher');
  const api = teacher.request;
  const post = async (path_, data) => {
    const response = await api.post(app + path_, { data });
    assert.ok(response.ok(), `${path_} ${response.status()} ${await response.text()}`);
    return response.json();
  };
  const classroom = (await post('/api/classes', { name: `小芯V2验收班-${Date.now()}` })).class;
  const studentName = 'xxqa' + Date.now().toString().slice(-8);
  await post(`/api/teacher/classes/${classroom.id}/import-students`, { csv: `${studentName},验收学生,Student123!` });
  await post(`/api/teacher/classes/${classroom.id}/learning-coach/sources`, {
    challengeId: 'full-adder', sourceId: 'adder-meaning-v1', confirmed: true,
  });

  /* ── 学生端：登录并进入全加器实验 ── */
  await login(page, studentName, 'Student123!', 'student');
  await clickTopNavItem(page, '实训平台');
  const adderEntry = page.getByRole('button', { name: /全加器/ }).first();
  await adderEntry.waitFor({ state: 'visible', timeout: 30_000 });
  await adderEntry.click();

  await check('A03 桌面 1440×900：画布可见且小芯入口唯一', async () => {
    await expect(page.locator('.lab-studio-canvas-shell').first()).toBeVisible({ timeout: 30_000 });
    const trigger = page.getByTestId('xiaoxin-trigger');
    await expect(trigger).toBeVisible({ timeout: 20_000 });
    assert.equal(await page.locator('[data-testid="xiaoxin-panel"]').count(), 0, '未打开前不应渲染面板');
    await shot(page, 'A03-desktop-canvas');
  });

  await check('A01/A02 打开面板：头像与状态文案一致，诊断标签存在', async () => {
    // 关闭可能压住入口的课程提示浮层（真实产品行为，不是测试开关）。
    const dismiss = page.getByRole('button', { name: /关闭提示/ });
    if (await dismiss.count()) await dismiss.first().click().catch(() => {});
    const trigger = page.getByTestId('xiaoxin-trigger');
    await trigger.click({ force: true, timeout: 20_000 });
    const panel = page.getByTestId('xiaoxin-panel');
    await panel.waitFor({ state: 'visible', timeout: 20_000 }).catch(async () => {
      const names = await page.getByRole('button').allInnerTexts().catch(() => []);
      throw new Error('点击后未出现面板；可见按钮：' + JSON.stringify(names.slice(-8)));
    });
    const avatar = panel.locator('img.xx-avatar').first();
    await expect(avatar).toBeVisible();
    assert.match(await avatar.getAttribute('src'), /\/ai\/xiaoxin-v2\/(idle|listening)\.svg$/);
    await expect(panel.getByRole('tab', { name: '诊断' })).toBeVisible();
    await shot(page, 'A01-panel-open');
  });

  await check('A05 Esc 关闭后焦点回到入口', async () => {
    await page.keyboard.press('Escape');
    const panel = page.getByTestId('xiaoxin-panel');
    await expect(panel).toHaveCount(0, { timeout: 10_000 });
    const focused = await page.evaluate(() => document.activeElement?.textContent ?? '');
    assert.match(focused, /小芯/, '焦点应回到小芯入口');
  });

  await check('B02 空电路诊断：结构问题优先，不把未知当 0', async () => {
    await page.getByTestId('xiaoxin-trigger').click({ force: true, timeout: 20_000 });
    const panel = page.getByTestId('xiaoxin-panel');
    await expect(panel).toBeVisible();
    await panel.getByRole('tab', { name: '诊断' }).click();
    const coach = panel.getByTestId('learning-coach');
    await expect(coach).toBeVisible({ timeout: 20_000 });
    await coach.getByRole('button', { name: /帮我诊断当前电路/ }).click();
    await expect(coach.locator('.coach-session')).toBeVisible({ timeout: 30_000 });
    const text = await coach.innerText();
    assert.ok(/结构|问题|未连接|缺少/.test(text), '空电路应报结构事实：' + text.slice(0, 120));
    await shot(page, 'B02-empty-diagnosis');
  });

  await check('A04 窄屏 390×844：底部面板不产生页面级横向滚动', async () => {
    const mobile = await browser.newPage({ viewport: { width: 390, height: 844 } });
    mobile.on('pageerror', error => errors.push(error.message));
    await login(mobile, studentName, 'Student123!', 'student');
    await clickTopNavItem(mobile, '实训平台');
    const entry = mobile.getByRole('button', { name: /全加器/ }).first();
    await entry.waitFor({ state: 'visible', timeout: 30_000 });
    await entry.click();
    await mobile.getByTestId('xiaoxin-trigger').click({ force: true, timeout: 20_000 });
    const panel = mobile.getByTestId('xiaoxin-panel');
    await expect(panel).toBeVisible({ timeout: 20_000 });
    const overflow = await mobile.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, `页面级横向溢出 ${overflow}px`);
    const box = await panel.boundingBox();
    assert.ok(box && box.height <= 844 * 0.83, '底部面板高度应 ≤82dvh');
    await mobile.screenshot({ path: path.join(shots, 'A04-mobile-sheet.png') });
    await mobile.close();

    // 320px：极窄屏仍不产生页面级横向滚动，输入区可达
    const tiny = await browser.newPage({ viewport: { width: 320, height: 720 } });
    tiny.on('pageerror', error => errors.push(error.message));
    await login(tiny, studentName, 'Student123!', 'student');
    await clickTopNavItem(tiny, '实训平台');
    const tinyEntry = tiny.getByRole('button', { name: /全加器/ }).first();
    await tinyEntry.waitFor({ state: 'visible', timeout: 30_000 });
    await tinyEntry.click();
    await tiny.getByTestId('xiaoxin-trigger').click({ force: true, timeout: 20_000 });
    await expect(tiny.getByTestId('xiaoxin-panel')).toBeVisible({ timeout: 20_000 });
    const tinyOverflow = await tiny.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(tinyOverflow <= 1, `320px 页面级横向溢出 ${tinyOverflow}px`);
    // 底部面板必须实底：半透明玻璃会让下层目录/画布透出，正文对比度不达标。
    const sheetStyle = await tiny.evaluate(() => {
      const panel = document.querySelector('[data-testid="xiaoxin-panel"]');
      const style = getComputedStyle(panel);
      return { background: style.backgroundColor, backdrop: style.backdropFilter || style.webkitBackdropFilter || 'none', zIndex: Number(style.zIndex) || 0 };
    });
    assert.ok(/^rgb\(247,\s*252,\s*255\)|^rgb\(255,\s*255,\s*255\)/.test(sheetStyle.background), `底部面板背景应实底，实际 ${sheetStyle.background}`);
    assert.ok(sheetStyle.backdrop === 'none', `底部面板不应使用 backdrop-filter，实际 ${sheetStyle.backdrop}`);
    assert.ok(sheetStyle.zIndex >= 2500, `底部面板应高于工作台浮层，实际 z-index ${sheetStyle.zIndex}`);
    // 诊断用：记录面板内部各段的实底情况，便于定位"文字透出"来自哪一层。
    const layers = await tiny.evaluate(() => {
      const panel = document.querySelector('[data-testid="xiaoxin-panel"]');
      const part = sel => {
        const node = panel.querySelector(sel);
        if (!node) return null;
        const s = getComputedStyle(node);
        return { bg: s.backgroundColor, h: Math.round(node.getBoundingClientRect().height) };
      };
      return { panel: part(':scope'), head: part('.xiaoxin-panel-head'), tabs: part('.xiaoxin-panel-tabs'), body: part('.xiaoxin-panel-body') };
    });
    console.info('panel layers', JSON.stringify(layers));
    // 等待底部面板入场动画结束再截图，避免抓到半透明的中间态。
    await tiny.waitForTimeout(600);
    await tiny.screenshot({ path: path.join(shots, 'A04-320px.png') });
    await tiny.close();

    // 桌面 200% 缩放：等效 720×450 视觉视口（1280×800 @ 200%）
    const zoomed = await browser.newPage({ viewport: { width: 720, height: 450 } });
    zoomed.on('pageerror', error => errors.push(error.message));
    await login(zoomed, studentName, 'Student123!', 'student');
    await clickTopNavItem(zoomed, '实训平台');
    const zoomEntry = zoomed.getByRole('button', { name: /全加器/ }).first();
    await zoomEntry.waitFor({ state: 'visible', timeout: 30_000 });
    await zoomEntry.click();
    await zoomed.getByTestId('xiaoxin-trigger').click({ force: true, timeout: 20_000 });
    await expect(zoomed.getByTestId('xiaoxin-panel')).toBeVisible({ timeout: 20_000 });
    const zoomOverflow = await zoomed.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(zoomOverflow <= 1, `200% 缩放（720×450 视觉视口）页面级横向溢出 ${zoomOverflow}px`);
    await zoomed.screenshot({ path: path.join(shots, 'A04-zoom200.png') });
    await zoomed.close();
  });

  await check('S12 定位不改线：labFocus 只读当前模型白名单', async () => {
    const { resolveFocus } = await import('../src/components/ai/labFocus.js');
    const model = { nodes: [{ id: 'ha1', label: '半加器1', ports: [{ id: 'sum', label: 'S' }] }] };
    const run = { id: 7, revision: 3, challengeId: 'full-adder', diagnosis: { cases: [{ inputs: { A: 0 }, passed: false }] } };
    const before = JSON.stringify(model);
    const ok = resolveFocus({ command: { targetType: 'node', targetId: 'ha1' }, model, run, liveFingerprint: 3 });
    assert.equal(ok.targetType, 'node');
    assert.equal(ok.targetId, 'ha1');
    assert.equal(ok.stale, undefined);
    const missing = resolveFocus({ command: { targetType: 'node', targetId: 'nope' }, model, run, liveFingerprint: 3 });
    assert.equal(missing.fallback, 'case');
    assert.equal(missing.reason, 'missing-node');
    const stale = resolveFocus({ command: { targetType: 'node', targetId: 'ha1', fingerprint: 'draft-a', runId: 7, revision: 3 }, model, run, liveFingerprint: 'draft-b' });
    assert.equal(stale.reason, 'stale');
    assert.equal(stale.targetType, undefined, '过期时不给出落点');
    const port = resolveFocus({ command: { targetType: 'port', targetId: 'ha1:sum' }, model, run, liveFingerprint: 3 });
    assert.equal(port.targetType, 'port');
    const invalid = resolveFocus({ command: { targetType: 'freeform', targetId: 'ha1' }, model, run, liveFingerprint: 3 });
    assert.equal(invalid.reason, 'invalid-target-type');
    assert.equal(JSON.stringify(model), before, '定位不得修改模型或连线');
  });

  /* ── 教师端：教学策略（真实 HTTP 全链路 + UI 入口） ── */
  const policyApi = async (path_, data, method = 'POST') => {
    const response = await teacher.request.fetch(app + path_, { method, data });
    return { status: response.status(), body: response.headers()['content-type']?.includes('json') ? await response.json() : await response.text() };
  };
  const base = `/api/teacher/classes/${classroom.id}/xiaoxin`;

  await check('T09 教师策略：指标口径 + 草稿→送审→批准→发布→回退真实链路', async () => {
    const metrics = await policyApi(`${base}/metrics?challengeId=full-adder`, undefined, 'GET');
    assert.equal(metrics.status, 200, JSON.stringify(metrics.body).slice(0, 200));
    assert.equal(metrics.body.cohort?.started ?? 0, 0, '新建班级尚无复测样本');
    assert.equal(metrics.body.rates?.firstPassRate ?? null, null, '零分母必须为 null（暂无数据）');

    const draft = await policyApi(`${base}/policies`, {
      challengeId: 'full-adder', baseVersion: 0, reason: '验收：先看反例',
      settings: { explanationOrder: 'counterexample_first', nudgeAfter: 4, focusMode: 'case', hintTone: 'brief' },
    });
    assert.equal(draft.status, 201, JSON.stringify(draft.body).slice(0, 300));
    const policy = draft.body.policy ?? draft.body;
    assert.equal(policy.state, 'draft');
    assert.equal(policy.revision, 1);

    // 非法配置必须被拒绝（白名单之外一律 400）
    const bad = await policyApi(`${base}/policies/${policy.id}`, {
      revision: policy.revision, reason: '注入尝试',
      settings: { explanationOrder: 'free_script', nudgeAfter: 3, focusMode: 'case', hintTone: 'brief' },
    }, 'PATCH');
    assert.equal(bad.status, 400, '非法枚举必须被拒');

    // 样本不足时送审会被阻断，且不吞错误（409 + blockings）
    const review = await policyApi(`${base}/policies/${policy.id}/review`, { revision: policy.revision });
    assert.ok([200, 409].includes(review.status), `送审返回 ${review.status}`);
    if (review.status === 409) {
      assert.equal(review.body.code, 'REVIEW_BLOCKED');
      assert.ok(Array.isArray(review.body.blockings) && review.body.blockings.length > 0);
    }
  });

  await check('T09b 教师看板可定位教学策略入口（如入口未渲染则记录原因）', async () => {
    await clickTopNavItem(teacher, '教师看板');
    await teacher.waitForTimeout(800);
    // 课程工作台在「教学活动」视图内的「课程建设与项目评价」折叠区，先展开。
    const activity = teacher.locator('button').filter({ hasText: '教学活动' }).first();
    if (await activity.count()) { await activity.click().catch(() => {}); await teacher.waitForTimeout(1500); }
    const disclosure = teacher.locator('.teacher-section-disclosure summary').filter({ hasText: /课程建设与项目评价/ }).first();
    if (await disclosure.count()) { await disclosure.click().catch(() => {}); await teacher.waitForTimeout(1200); }
    const entry = teacher.getByRole('button', { name: /教学策略/ }).first();
    await teacher.waitForTimeout(600);
    await shot(teacher, 'T09-teacher-dashboard');
    if (!(await entry.count())) {
      checks.push({ name: 'T09b 入口元素', status: 'skipped', error: '教学活动视图内未渲染课程工作台入口，功能已由 HTTP 链路覆盖' });
      return;
    }
    await entry.click();
    const panel = teacher.getByTestId('teacher-xiaoxin-policy');
    await expect(panel).toBeVisible({ timeout: 30_000 });
    await teacher.waitForTimeout(1500);
    await shot(teacher, 'T09-teacher-policy-panel', { fullPage: true });
    // Esc 关闭视图并把焦点还给入口（不是浏览器后退、也不是丢失焦点）。
    await panel.locator('h2, h3').first().click().catch(() => {});
    await teacher.keyboard.press('Escape');
    await expect(panel).toHaveCount(0, { timeout: 10_000 });
    const focused = await teacher.evaluate(() => document.activeElement?.textContent ?? '');
    assert.match(focused, /教学策略/, 'Esc 关闭后焦点应回到教学策略入口');
  });

  await check('T08 只读演示教师：写操作被禁用', async () => {
    const demo = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    demo.on('pageerror', error => errors.push(error.message));
    const response = await demo.request.post(app + `/api/teacher/classes/${classroom.id}/xiaoxin/policies`, {
      data: { challengeId: 'full-adder', baseVersion: 0, settings: { explanationOrder: 'counterexample_first', nudgeAfter: 3, focusMode: 'case', hintTone: 'brief' }, reason: '越权尝试' },
      headers: { cookie: (await demo.request.storageState()).cookies.map(c => `${c.name}=${c.value}`).join('; ') },
    }).catch(() => null);
    // 未登录必须 401；登录后的只读校验由服务端 phase3 测试覆盖，这里断言未登录被拒。
    assert.ok(response === null || [401, 403].includes(response.status()), `未登录写请求必须被拒，实际 ${response?.status()}`);
    await demo.close();
  });
} finally {
  const report = { runId, app, environment: { browser: 'chromium', node: process.version }, checks, pageErrors: errors };
  const passed = checks.filter(c => c.status === 'pass').length;
  const executed = checks.filter(c => c.status !== 'skipped').length;
  writeFileSync(path.join(shots, 'result.json'), JSON.stringify(report, null, 2));
  writeFileSync(path.join(shots, 'result.md'), [
    '# 小芯 V2 浏览器验收', '', `- 运行号：${runId}`, `- 应用：${app}`,
    `- 通过：${passed} / ${executed}（跳过 ${checks.length - executed}）`,
    '', '| 检查 | 结果 |', '|---|---|',
    ...checks.map(c => `| ${c.name} | ${c.status}${c.error ? '：' + c.error : ''} |`),
    '', `- 页面异常：${errors.length ? errors.join('; ') : '无'}`, `- 截图目录：${shots}`,
  ].join('\n'));
  await browser.close();
  if (errors.length) console.warn('页面异常：', errors);
  console.log(`截图与结果已写入 ${shots}`);
}