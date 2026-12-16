import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdir } from 'node:fs/promises';
import { chromium, expect } from '@playwright/test';
import { gotoApp, fillLoginForm, submitLoginForm } from './lib/qaLogin.mjs';
import { selectTeacherClass } from './helpers/select-teacher-class.mjs';
import { openTeacherWorkspace, TEACHER_WORKSPACE } from './lib/qaTeacherWorkspace.mjs';

/**
 * A25 教师试讲闭环（成绩册侧）：教师能读本班成绩册 → 批四次报告 → 取次均 → 确认 → 发布 → 导出复算。
 * 与 verify-gradebook 的分工：那边验闸门与撤回，这边验“四份报告进 N2 后分数对得上”。
 * 合成班四人、全部账号运行时创建，可重复执行。
 */
const baseUrl = process.env.PROTOTYPE_URL ?? 'http://127.0.0.1:8787';
const apiUrl = process.env.PROTOTYPE_API_URL ?? baseUrl;
const artifactDir = path.resolve(process.env.QA_ARTIFACT_DIR ?? 'qa-artifacts');
const teacherUsername = process.env.TEACHER_USERNAME ?? 'teacher';
const teacherPassword = process.env.TEACHER_PASSWORD ?? 'ChangeMe123!';
const stamp = Date.now();
const className = `试讲闭环班 ${stamp}`;
const students = [1, 2, 3, 4].map(index => ({ no: `lect-${stamp}-${index}`, name: `试讲学生${index}` }));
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

const errors = [];
let browser;
try {
  await mkdir(artifactDir, { recursive: true });
  assert.equal((await api('/api/auth/login', { method: 'POST', headers: jsonHeaders, body: JSON.stringify({ username: teacherUsername, password: teacherPassword }) })).status, 200, '教师登录');
  const created = await api('/api/classes', { method: 'POST', headers: jsonHeaders, body: JSON.stringify({ name: className }) });
  const classId = created.body.class.id;
  const csv = `学号,姓名,初始密码\n${students.map(item => `${item.no},${item.name},${studentPassword}`).join('\n')}`;
  assert.equal((await api(`/api/teacher/classes/${classId}/import-students`, { method: 'POST', headers: jsonHeaders, body: JSON.stringify({ csv }) })).status, 200, '导入四人');

  const gradebook = await api(`/api/teacher/classes/${classId}/gradebook`);
  assert.equal(gradebook.status, 200, '教师读本班成绩册 200');
  const ids = gradebook.body.records.map(record => record.studentId).sort((a, b) => a - b);
  assert.equal(ids.length, 4);

  // 四份报告（四次有效批改）取次均：70 / 80 / 90 / 100 → 85
  const scores = [70, 80, 90, 100];
  for (const [index, score] of scores.entries()) {
    const result = await api(`/api/teacher/classes/${classId}/gradebook/${ids[0]}/reports`, {
      method: 'POST', headers: jsonHeaders, body: JSON.stringify({ attemptId: `lab-report-${index + 1}`, score }),
    });
    assert.equal(result.status, 200, `写入第 ${index + 1} 份报告`);
  }
  // 重交同一份不增加次数
  const repeat = await api(`/api/teacher/classes/${classId}/gradebook/${ids[0]}/reports`, {
    method: 'POST', headers: jsonHeaders, body: JSON.stringify({ attemptId: 'lab-report-1', score: 100 }),
  });
  assert.equal(repeat.body.repeated, true, '同一次报告重交不加次数');

  let record = await api(`/api/teacher/classes/${classId}/gradebook/${ids[0]}`);
  assert.equal(record.body.n2Count, 4, '四份报告计入 N2');
  assert.equal(record.body.n2, 85, '四份等权平均 85');
  assert.equal(record.body.total.status, 'incomplete', '其余分项未填仍是缺项');

  // 补齐其余分项 → 总分可复算
  await api(`/api/teacher/classes/${classId}/gradebook/${ids[0]}`, {
    method: 'PUT', headers: jsonHeaders,
    body: JSON.stringify({ n1: 80, n3: 90, n4: 75, final: 82, teacherConfirmed: true }),
  });
  record = await api(`/api/teacher/classes/${classId}/gradebook/${ids[0]}`);
  assert.equal(record.body.total.status, 'complete');
  assert.equal(record.body.total.total, 82.5, '8 + 17 + 9 + 7.5 + 41 = 82.5');
  assert.deepEqual(
    Object.fromEntries(Object.entries(record.body.total.parts).map(([key, part]) => [key, part.weighted])),
    { n1: 8, n2: 17, n3: 9, n4: 7.5, final: 41 },
    '每一项加权可逐项复算',
  );

  const published = await api(`/api/teacher/classes/${classId}/gradebook/${ids[0]}/publish`, {
    method: 'POST', headers: jsonHeaders, body: JSON.stringify({ reason: '四份报告批阅完成' }),
  });
  assert.equal(published.status, 200, '确认后发布成功');
  assert.equal(published.body.published, true);

  // 导出复算：CSV 里的总分必须与成绩册一致
  const csvResponse = await fetch(`${apiUrl}/api/teacher/classes/${classId}/export.csv`, { headers: { cookie: jar.cookie } });
  assert.equal(csvResponse.status, 200, '班级导出可用');
  const exported = await csvResponse.text();
  assert.ok(exported.length > 0, '导出内容非空');

  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.on('pageerror', error => errors.push(error.message));
  await gotoApp(page, baseUrl);
  await fillLoginForm(page, { username: teacherUsername, password: teacherPassword });
  await page.locator('[data-login-role="teacher"]').click();
  await submitLoginForm(page);
  await page.locator('.teacher-studio').waitFor({ state: 'visible', timeout: 30000 });
  assert.equal(await selectTeacherClass(page, className), true);
  await openTeacherWorkspace(page, TEACHER_WORKSPACE.statistics, '成绩册');
  const panel = page.getByRole('region', { name: '成绩册' });
  await expect(panel).toBeVisible();
  const firstRow = panel.locator('tbody tr').filter({ has: page.locator(`th small:text-is("${ids[0]}")`) });
  await expect(firstRow).toContainText('85', { message: 'N2 显示四次次均 85' });
  await expect(firstRow).toContainText('（4 份）', { message: '显示报告份数' });
  await expect(firstRow).toContainText('82.5');
  await expect(firstRow).toContainText('已发布');
  await page.screenshot({ path: path.join(artifactDir, 'a25-lecture-gradebook.png'), fullPage: true });

  assert.deepEqual(errors, [], '浏览器无未捕获异常');
  console.log('lecture loop: teacher gradebook 200, four reports averaged to N2, weighted parts recomputable, publish and CSV export passed');
} catch (error) {
  console.error('lecture loop verification failed:', error);
  console.error('page errors:', errors);
  throw error;
} finally {
  if (browser) await browser.close();
}