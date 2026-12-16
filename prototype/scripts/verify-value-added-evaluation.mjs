import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdir } from 'node:fs/promises';
import { chromium, expect } from '@playwright/test';
import { gotoApp, fillLoginForm, submitLoginForm, completeFirstLoginPasswordChange } from './lib/qaLogin.mjs';
import { selectTeacherClass } from './helpers/select-teacher-class.mjs';
import { openTeacherWorkspace, TEACHER_WORKSPACE } from './lib/qaTeacherWorkspace.mjs';

const baseUrl = process.env.PROTOTYPE_URL ?? 'http://127.0.0.1:8787';
const apiUrl = process.env.PROTOTYPE_API_URL ?? baseUrl;
const artifactDir = path.resolve(process.env.QA_ARTIFACT_DIR ?? 'qa-artifacts');
const teacherUsername = process.env.TEACHER_USERNAME ?? 'teacher';
const teacherPassword = process.env.TEACHER_PASSWORD ?? 'ChangeMe123!';
const stamp = Date.now(), className = `第5章增值评价班 ${stamp}`, studentNo = `va-${stamp}`;
const jsonHeaders = { 'content-type': 'application/json' };
const CORRECT = {
  A1: 1, A2: 0, A3: 291, A4: 15, A5: 1, A6: 36, A7: 57, A8: 45, A9: 58, A10: 69,
  B1: 1, B2: 2, B3: 2874, B4: 30, B5: 2, B6: 54, B7: 64, B8: 63, B9: 76, B10: 95,
  T1: 81, T2: 67, T3: 92, T4: 73,
};
const jar = {};
async function api(pathname, options = {}) {
  const headers = { ...(options.headers ?? {}) };
  if (jar.cookie) headers.cookie = jar.cookie;
  const response = await fetch(`${apiUrl}${pathname}`, { ...options, headers });
  const setCookie = response.headers.get('set-cookie');
  if (setCookie) jar.cookie = setCookie.split(';')[0];
  const body = await response.json();
  return { status: response.status, body };
}
async function login(page, username, password, url = baseUrl, role = null) {
  await gotoApp(page, url);
  await fillLoginForm(page, { username, password });
  if (role) await page.locator(`[data-login-role="${role}"]`).click();
  await submitLoginForm(page);
  await page.waitForLoadState('domcontentloaded');
}
async function answerRound(page, wrongCount = 0) {
  const questions = page.locator('.value-added-question');
  const count = await questions.count();
  assert.ok(count === 10 || count === 4, '评价卷按蓝图渲染');
  for (let index = 0; index < count; index++) {
    const question = questions.nth(index), id = await question.getAttribute('data-question-id');
    let answer = CORRECT[id];
    assert.notEqual(answer, undefined, `未知测试题号 ${id}`);
    const optionCount = await question.locator('input[type=radio]').count();
    if (index < wrongCount) answer = optionCount ? (answer + 1) % optionCount : answer + 1;
    if (optionCount) await question.locator(`input[type=radio][value="${answer}"]`).check();
    else await question.locator('input[type=number]').fill(String(answer));
  }
}

let setup = await api('/api/auth/login', { method: 'POST', headers: jsonHeaders, body: JSON.stringify({ username: teacherUsername, password: teacherPassword }) });
assert.equal(setup.status, 200);
const classId = (await api('/api/classes', { method: 'POST', headers: jsonHeaders, body: JSON.stringify({ name: className }) })).body.class.id;
setup = await api(`/api/teacher/classes/${classId}/import-students`, { method: 'POST', headers: jsonHeaders, body: JSON.stringify({ csv: `学号,姓名,初始密码\n${studentNo},增值学生,Student123!` }) });
assert.equal(setup.status, 200);
await mkdir(artifactDir, { recursive: true });
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const errors = [];
page.on('pageerror', error => errors.push(error.message));
try {
  const password = await completeFirstLoginPasswordChange(apiUrl, studentNo, 'Student123!');
  await login(page, studentNo, password, `${baseUrl}/?demo=addressing`);
  const evaluationTab = page.getByRole('tab', { name: '增值评价', exact: true });
  await evaluationTab.click();
  const evaluation = page.getByRole('region', { name: '第5章增值评价' });
  await expect(evaluation).toBeVisible();
  await evaluation.getByRole('button', { name: '开始增值评价', exact: true }).click();
  await expect(evaluation.locator('.value-added-question')).toHaveCount(10);
  await answerRound(page, 2);
  await page.screenshot({ path: path.join(artifactDir, 'value-added-pretest.png'), fullPage: true });
  await evaluation.getByRole('button', { name: '提交入阶前测', exact: true }).click();
  await expect(evaluation.getByRole('heading', { name: '互动学习：指令系统与寻址方式' })).toBeVisible();
  await expect(evaluation.locator('iframe')).toHaveAttribute('src', '/demos/addressing.html?embedded=1');

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('tab', { name: '增值评价', exact: true }).click();
  await expect(evaluation.getByRole('heading', { name: '互动学习：指令系统与寻址方式' })).toBeVisible();
  await evaluation.getByRole('button', { name: '完成互动学习，进入等值后测', exact: true }).click();
  await expect(evaluation.locator('.value-added-question')).toHaveCount(10);
  await answerRound(page);
  await evaluation.getByRole('button', { name: '提交等值后测', exact: true }).click();
  await expect(evaluation.locator('.value-added-question')).toHaveCount(4);
  await answerRound(page);
  await evaluation.getByRole('button', { name: '提交新情境迁移', exact: true }).click();
  await expect(evaluation.getByRole('heading', { name: '第 1 次增值评价报告' })).toBeVisible();
  const report = evaluation.locator('.value-added-report-metrics');
  await expect(report).toContainText('80');
  await expect(report).toContainText('100');
  await expect(report).toContainText('+20');
  await expect(report).toContainText('达到迁移标准');
  await evaluation.locator('.value-added-review summary').first().click();
  await expect(evaluation.locator('.value-added-review').first()).toContainText('寻址方式字段');
  await page.screenshot({ path: path.join(artifactDir, 'value-added-student-report.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), '学生报告窄屏不横向溢出');
  await page.screenshot({ path: path.join(artifactDir, 'value-added-student-mobile.png'), fullPage: true });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('tab', { name: '增值评价', exact: true }).click();
  await expect(evaluation.getByRole('heading', { name: '第 1 次增值评价报告' })).toBeVisible();
  await evaluation.locator('.value-added-history summary').click();
  await expect(evaluation.locator('.value-added-history')).toContainText('已保存 1 / 10 次');
  await evaluation.getByRole('button', { name: '开始第 2 次增值评价', exact: true }).click();
  await expect(evaluation.locator('.value-added-attempt')).toContainText('第 2 次增值评价');
  await expect(evaluation.locator('.value-added-question')).toHaveCount(10);
  await expect(evaluation.locator('.value-added-history')).toContainText('已保存 2 / 10 次');

  const teacherPage = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  teacherPage.on('pageerror', error => errors.push(error.message));
  await login(teacherPage, teacherUsername, teacherPassword, baseUrl, 'teacher');
  await teacherPage.locator('.teacher-studio').waitFor({ state: 'visible', timeout: 30000 });
  assert.equal(await selectTeacherClass(teacherPage, className), true);
  await openTeacherWorkspace(teacherPage, TEACHER_WORKSPACE.statistics, '增值评价');
  const teacherReport = teacherPage.getByRole('region', { name: '第5章班级增值评价' });
  await expect(teacherReport).toBeVisible();
  await expect(teacherReport.locator('.teacher-value-added-metrics')).toContainText('80 → 100');
  await expect(teacherReport.locator('.teacher-value-added-metrics')).toContainText('+20');
  await expect(teacherReport.locator('.teacher-value-added-metrics')).toContainText('100%');
  await expect(teacherReport.locator('.teacher-value-added-metrics')).toContainText('共 2 次评价');
  await expect(teacherReport.locator('.teacher-value-added-students tbody tr')).toHaveCount(1);
  await expect(teacherReport.locator('.teacher-value-added-students')).toContainText(studentNo);
  await teacherReport.locator('.teacher-value-added-attempts summary').click();
  await expect(teacherReport.locator('.teacher-value-added-attempts')).toContainText('第 1 次：80 → 100');
  await expect(teacherReport.locator('.teacher-value-added-bands')).toContainText('前测基础 ≥ 80');
  // A21/U32：教师汇总必须分别标注前后测来源与迁移来源的“第几次 + 日期”。
  const sourceTable = teacherReport.locator('.teacher-value-added-sources');
  await expect(sourceTable).toBeVisible();
  await expect(sourceTable.locator('tbody tr[data-source="pre-post"]')).toContainText('最近一次有效前后测');
  await expect(sourceTable.locator('tbody tr[data-source="transfer"]')).toContainText('最近一次迁移');
  const today = new Date().toISOString().slice(0, 10);
  for (const key of ['pre-post', 'transfer']) {
    const cells = sourceTable.locator(`tbody tr[data-source="${key}"] td`);
    // 行首是 th（指标名），td 依次为 口径 / 覆盖学生 / 来源评价次数 / 来源日期 / 最近一条
    await expect(cells.nth(0)).toContainText(/最近一次/);
    await expect(cells.nth(2)).toContainText(/第 \d+ 次/);
    await expect(cells.nth(3)).toContainText(/\d{4}-\d{2}-\d{2}/);
    await expect(cells.nth(4)).toContainText(/第 \d+ 次 · \d{4}-\d{2}-\d{2}/);
  }
  await expect(sourceTable.locator('.teacher-value-added-split')).toContainText(/分属两次评价|取自同一次评价/);
  await expect(teacherReport.locator('.teacher-value-added-source-cell')).toContainText('前后测 第');
  await expect(teacherReport.locator('.teacher-value-added-source-cell')).toContainText('迁移 第');
  await teacherPage.screenshot({ path: path.join(artifactDir, 'value-added-teacher-report.png'), fullPage: true });
  assert.deepEqual(errors, [], '浏览器无未捕获异常');
  console.log('value-added evaluation: full student flow, refresh recovery, report and teacher aggregation passed');
} catch (error) {
  console.error('value-added browser verification failed:', error);
  console.error('page errors:', errors);
  console.error('body:', await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').slice(0, 1200)).catch(() => ''));
  throw error;
} finally {
  await browser.close();
}
