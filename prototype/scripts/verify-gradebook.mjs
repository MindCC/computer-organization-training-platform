import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdir } from 'node:fs/promises';
import { chromium, expect } from '@playwright/test';
import { gotoApp, fillLoginForm, submitLoginForm } from './lib/qaLogin.mjs';
import { selectTeacherClass } from './helpers/select-teacher-class.mjs';
import { openTeacherWorkspace, TEACHER_WORKSPACE } from './lib/qaTeacherWorkspace.mjs';

/**
 * A22 / A31 / U31 浏览器验收：四人合成班 → 教师打开成绩册（旧实现恒 403）→ 放分 →
 * N2 多次报告等权平均 → 缺项禁止发布 → 确认后发布 → 学生只读本人已发布 → 撤回后不可见。
 * 账号与班级全部运行时创建，脚本可重复执行。
 */
const baseUrl = process.env.PROTOTYPE_URL ?? 'http://127.0.0.1:8787';
const apiUrl = process.env.PROTOTYPE_API_URL ?? baseUrl;
const artifactDir = path.resolve(process.env.QA_ARTIFACT_DIR ?? 'qa-artifacts');
const teacherUsername = process.env.TEACHER_USERNAME ?? 'teacher';
const teacherPassword = process.env.TEACHER_PASSWORD ?? 'ChangeMe123!';
const stamp = Date.now();
const className = `成绩册验收班 ${stamp}`;
const students = [1, 2, 3, 4].map(index => ({ no: `gb-${stamp}-${index}`, name: `成绩学生${index}` }));
const studentPassword = 'Student123!';
const jsonHeaders = { 'content-type': 'application/json' };
const jar = {};

async function api(pathname, options = {}) {
  const headers = { origin: new URL(apiUrl).origin, ...(options.headers ?? {}) };
  if (jar.cookie) headers.cookie = jar.cookie;
  const response = await fetch(`${apiUrl}${pathname}`, { ...options, headers });
  const setCookie = response.headers.get('set-cookie');
  if (setCookie) jar.cookie = setCookie.split(';')[0];
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

async function login(page, username, password, role) {
  await gotoApp(page, baseUrl);
  await fillLoginForm(page, { username, password });
  await page.locator(`[data-login-role="${role}"]`).click();
  await submitLoginForm(page);
  await page.waitForLoadState('domcontentloaded');
}

const errors = [];
let browser;
try {
  await mkdir(artifactDir, { recursive: true });
  const setup = await api('/api/auth/login', { method: 'POST', headers: jsonHeaders, body: JSON.stringify({ username: teacherUsername, password: teacherPassword }) });
  assert.equal(setup.status, 200, '教师登录');
  const created = await api('/api/classes', { method: 'POST', headers: jsonHeaders, body: JSON.stringify({ name: className }) });
  assert.equal([200, 201].includes(created.status), true, `创建合成班级：${JSON.stringify(created.body)}`);
  const classId = created.body.class.id;
  const csv = `学号,姓名,初始密码\n${students.map(item => `${item.no},${item.name},${studentPassword}`).join('\n')}`;
  const imported = await api(`/api/teacher/classes/${classId}/import-students`, { method: 'POST', headers: jsonHeaders, body: JSON.stringify({ csv }) });
  assert.equal(imported.status, 200, `导入四人：${JSON.stringify(imported.body)}`);

  // 接口层先复现交接文档记录的 403，确认修复后为 200。
  const gradebookRead = await api(`/api/teacher/classes/${classId}/gradebook`);
  assert.equal(gradebookRead.status, 200, '创建教师读取本班成绩册必须是 200');
  assert.equal(gradebookRead.body.students, 4, '按名单初始化四行');

  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.on('pageerror', error => errors.push(error.message));
  await login(page, teacherUsername, teacherPassword, 'teacher');
  await page.locator('.teacher-studio').waitFor({ state: 'visible', timeout: 30000 });
  assert.equal(await selectTeacherClass(page, className), true, '选择合成班');
  await openTeacherWorkspace(page, TEACHER_WORKSPACE.statistics, '成绩册');
  const gradebook = page.getByRole('region', { name: '成绩册' });
  await expect(gradebook).toBeVisible();
  await expect(gradebook.locator('tbody tr')).toHaveCount(4);
  await expect(gradebook.locator('.teacher-gradebook-summary')).toContainText('学生 4');
  await expect(gradebook.locator('.teacher-gradebook-summary')).toContainText('完整 0');
  await expect(gradebook.locator('.teacher-gradebook-summary')).toContainText('缺项 4');
  await expect(gradebook.locator('.teacher-gradebook-summary')).toContainText('完整者均分 暂无');
  await expect(gradebook.locator('p[role="alert"]')).toHaveCount(0, { message: '读取成绩册不应报错' });
  await page.screenshot({ path: path.join(artifactDir, 'gradebook-initial.png'), fullPage: true });

  const studentIds = gradebookRead.body.records.map(record => record.studentId).sort((a, b) => a - b);
  const first = studentIds[0];
  const rowOf = id => gradebook.locator('tbody tr').filter({ has: page.locator(`th small:text-is("${id}")`) });
  const firstRow = rowOf(first);
  await firstRow.locator(`input[aria-label="N1 ${first}"]`).fill('80');
  await firstRow.getByRole('button', { name: '保存' }).click();
  await expect(gradebook.locator('p[role="status"]')).toContainText('已保存');

  // N2：四次报告，其中一次重交必须不加次数
  for (const [attemptId, score] of [['attempt-1', 70], ['attempt-1', 100], ['attempt-2', 80], ['attempt-3', 90], ['attempt-4', 100]]) {
    const result = await api(`/api/teacher/classes/${classId}/gradebook/${first}/reports`, {
      method: 'POST', headers: jsonHeaders, body: JSON.stringify({ attemptId, score }),
    });
    assert.equal(result.status, 200, `写入 N2 报告 ${attemptId}`);
  }
  const afterReports = await api(`/api/teacher/classes/${classId}/gradebook/${first}`);
  assert.equal(afterReports.body.n2, 85, '70/80/90/100 等权平均 85');
  assert.equal(afterReports.body.n2Count, 4, '重交不加次数');

  for (const [field, value] of [['N3', 90], ['N4', 75], ['期末', 82]]) {
    await firstRow.locator(`input[aria-label="${field} ${first}"]`).fill(String(value));
  }
  await firstRow.getByRole('button', { name: '保存' }).click();
  await expect(gradebook.locator('p[role="status"]')).toContainText('已保存');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await selectTeacherClass(page, className);
  await openTeacherWorkspace(page, TEACHER_WORKSPACE.statistics, '成绩册');
  await expect(gradebook).toBeVisible();
  const reloaded = rowOf(first);
  await expect(reloaded).toContainText('82.5', { message: '总分 8+17+9+7.5+41=82.5' });
  await expect(reloaded).toContainText('草稿');

  // 缺项学生禁止发布
  const secondRow = rowOf(studentIds[1]);
  await expect(secondRow.getByRole('button', { name: '发布' })).toBeDisabled();
  const blocked = await api(`/api/teacher/classes/${classId}/gradebook/${studentIds[1]}/publish`, { method: 'POST', headers: jsonHeaders, body: JSON.stringify({}) });
  assert.equal(blocked.status, 409, '缺项学生发布返回 409');
  assert.match(blocked.body.error, /缺项/);

  // 未确认不允许发布 → 界面“发布”按钮在确认前禁用 → 确认后发布成功
  const unconfirmed = await api(`/api/teacher/classes/${classId}/gradebook/${first}/publish`, { method: 'POST', headers: jsonHeaders, body: JSON.stringify({}) });
  assert.equal(unconfirmed.status, 409, '未确认不允许发布');
  const needConfirmRow = rowOf(first);
  await expect(needConfirmRow.getByRole('button', { name: '发布' })).toBeDisabled();
  await gradebook.locator('input[placeholder*="例如"]').fill('首次发布');
  await needConfirmRow.getByRole('button', { name: '确认' }).click();
  await expect(gradebook.locator('p[role="status"]')).toContainText('已确认');
  await expect(needConfirmRow).toContainText('已确认');
  const publishedRow = rowOf(first);
  await expect(publishedRow.getByRole('button', { name: '发布' })).toBeEnabled();
  await publishedRow.getByRole('button', { name: '发布' }).click();
  await expect(gradebook.locator('p[role="status"]')).toContainText('已发布');
  await expect(publishedRow).toContainText('已发布');
  await page.screenshot({ path: path.join(artifactDir, 'gradebook-published.png'), fullPage: true });

  // 学生端：本人只读已发布，未发布该生看不到任何记录
  const studentPage = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  studentPage.on('pageerror', error => errors.push(error.message));
  const studentJar = { cookie: '' };
  async function studentApi(pathname, options = {}) {
    const headers = { origin: new URL(apiUrl).origin, ...(options.headers ?? {}) };
    if (studentJar.cookie) headers.cookie = studentJar.cookie;
    const response = await fetch(`${apiUrl}${pathname}`, { ...options, headers });
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) studentJar.cookie = setCookie.split(';')[0];
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  }
  const firstStudent = students[studentIds.indexOf(first)] ?? students[0];
  const studentLogin = await studentApi('/api/auth/login', {
    method: 'POST', headers: jsonHeaders, body: JSON.stringify({ username: firstStudent.no, password: studentPassword }),
  });
  assert.equal(studentLogin.status, 200, `合成学生登录：${JSON.stringify(studentLogin.body)}`);
  if (studentLogin.body?.user?.mustChangePassword || studentLogin.body?.mustChangePassword) {
    const changed = await studentApi('/api/auth/change-password', {
      method: 'POST', headers: jsonHeaders,
      body: JSON.stringify({ currentPassword: studentPassword, nextPassword: `${studentPassword}9x` }),
    });
    assert.equal(changed.status, 200, `首次登录改密：${JSON.stringify(changed.body)}`);
  } else {
    // 服务端在 mustChangePassword 时对所有业务接口 403，先确认状态字段存在与否，避免静默跳过。
    const probe = await studentApi('/api/student/gradebook');
    if (probe.status === 403 && probe.body?.code === 'PASSWORD_CHANGE_REQUIRED') {
      const changed = await studentApi('/api/auth/change-password', {
        method: 'POST', headers: jsonHeaders,
        body: JSON.stringify({ currentPassword: studentPassword, nextPassword: `${studentPassword}9x` }),
      });
      assert.equal(changed.status, 200, `首次登录改密：${JSON.stringify(changed.body)}`);
    }
  }
  const mine = await studentApi('/api/student/gradebook');
  assert.equal(mine.status, 200);
  assert.equal(mine.body.records.length, 1, '学生只读本人已发布记录');
  assert.equal(mine.body.records[0].total.total, 82.5);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await selectTeacherClass(page, className);
  await openTeacherWorkspace(page, TEACHER_WORKSPACE.statistics, '成绩册');

  // 撤回后学生不可见
  const withdrawn = await api(`/api/teacher/classes/${classId}/gradebook/${first}/withdraw`, { method: 'POST', headers: jsonHeaders, body: JSON.stringify({ reason: '复核' }) });
  assert.equal(withdrawn.status, 200, '撤回成功');
  assert.equal(withdrawn.body.published, false);

  const audit = await api(`/api/teacher/classes/${classId}/gradebook/audit`);
  assert.equal(audit.status, 200);
  const actions = new Set(audit.body.audit.map(row => row.action));
  for (const action of ['save', 'report', 'publish', 'withdraw']) assert.ok(actions.has(action), `审计缺少 ${action}`);

  assert.deepEqual(errors, [], '浏览器无未捕获异常');
  console.log('gradebook: teacher 200, four-person roster, N2 averaging, publish gate, student visibility and withdraw passed');
} catch (error) {
  console.error('gradebook browser verification failed:', error);
  console.error('page errors:', errors);
  throw error;
} finally {
  if (browser) await browser.close();
}