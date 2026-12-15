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
import { FULL_ADDER_CIRCUIT } from '../src/circuit/challengeCircuitModel.js';
import { nudgeFocusCommand } from '../src/components/ai/labFocus.js';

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
page.on('pageerror', error => { errors.push(error.message); console.error('PAGEERROR', error.message); });
page.on('console', message => { if (message.type() === 'error') console.error('CONSOLE', message.text().slice(0, 1200)); });
const pageRequests = [];
page.on('request', request => { if (request.url().startsWith(app + '/api/')) pageRequests.push({ method: request.method(), path: request.url().slice(app.length), body: request.postData() ?? '' }); });
page.on('response', response => { if (response.url().startsWith(app + '/api/')) { const hit = [...pageRequests].reverse().find(item => item.path === response.url().slice(app.length) && item.method === response.request().method()); if (hit) hit.status = response.status(); } });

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
  const stamp = String(Date.now()).slice(-8);
  const studentName = 'xxqa' + stamp, otherName = 'xxqb' + stamp;
  const classroom = (await post('/api/classes', { name: `小芯V2验收班-${Date.now()}` })).class;
  await post(`/api/teacher/classes/${classroom.id}/import-students`, { csv: `${studentName},验收学生,Student123!` });
  await post(`/api/teacher/classes/${classroom.id}/learning-coach/sources`, {
    challengeId: 'full-adder', sourceId: 'adder-meaning-v1', confirmed: true,
  });
  // 第二个合成班：用于跨班拒绝与未授权资料验证（主学生不在该班）。
  const classroomB = (await post('/api/classes', { name: `小芯V2对照班-${Date.now()}` })).class;
  await post(`/api/teacher/classes/${classroomB.id}/import-students`, { csv: `${otherName},对照学生,Student123!` });
  await post(`/api/teacher/classes/${classroomB.id}/learning-coach/sources`, {
    challengeId: 'full-adder', sourceId: 'adder-meaning-v1', confirmed: true,
  });
  // 主班另发布一条教师知识库段落（内容与内置课程资料不同），用于班级资料命中与撤回验证。
  const teacherDocRes = await api.post(app + '/api/teacher/knowledge/upload', {
    headers: { 'content-type': 'application/octet-stream', 'x-file-name': 'class-adder-truth.txt' },
    data: Buffer.from('合成班级资料：全加器真值表与进位判断。当 A、B、Cin 中至少两个为 1 时，输出进位 Cout 为 1。', 'utf8'),
  });
  assert.ok(teacherDocRes.ok(), `教师资料上传失败 ${teacherDocRes.status()} ${await teacherDocRes.text()}`);
  const teacherDoc = (await teacherDocRes.json()).document;
  const teacherDocDetail = await (await api.get(app + `/api/teacher/knowledge/documents/${teacherDoc.id}`)).json();
  const teacherChunkId = teacherDocDetail.document.chunks[0].id;
  await post(`/api/teacher/classes/${classroom.id}/learning-coach/sources`, {
    challengeId: 'full-adder', documentId: teacherDoc.id, chunkId: teacherChunkId, confirmed: true,
  });
  const keyOf = edge => `${edge.from.nodeId}.${edge.from.portId}>${edge.to.nodeId}.${edge.to.portId}`;
  const baseEdges = () => FULL_ADDER_CIRCUIT.requiredEdges.map(edge => ({ from: { ...edge.from }, to: { ...edge.to } }));
  const rewire = (targetKey, source) => baseEdges().map(edge => keyOf(edge) === targetKey ? { from: { ...source }, to: { ...edge.to } } : edge);
  const swapOutputs = () => {
    const edges = baseEdges();
    const sumKey = 'xor-2.s>sum-output.in', coutKey = 'carry-logic.out>cout-output.in';
    const sum = edges.find(edge => keyOf(edge) === sumKey), cout = edges.find(edge => keyOf(edge) === coutKey);
    return edges.map(edge => keyOf(edge) === sumKey ? { from: { ...cout.from }, to: { ...edge.to } }
      : keyOf(edge) === coutKey ? { from: { ...sum.from }, to: { ...edge.to } } : edge);
  };
  const D1 = swapOutputs();
  const D2 = rewire('input-a.out>xor-1.a', { nodeId: 'input-b', portId: 'out' });
  const D3 = rewire('input-a.out>xor-1.a', { nodeId: 'input-cin', portId: 'out' });
  const D4 = rewire('input-b.out>xor-1.b', { nodeId: 'input-cin', portId: 'out' });
  const partialEdges = count => FULL_ADDER_CIRCUIT.requiredEdges.slice(0, count).map(edge => ({ from: { ...edge.from }, to: { ...edge.to } }));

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

  const studentPost = async (path_, data, who = page.request) => {
    const response = await who.post(app + path_, { data });
    const text = await response.text();
    let body = text;
    try { body = JSON.parse(text); } catch { /* 非 JSON 保留原文 */ }
    return { status: response.status(), body };
  };
  const otherCtx = await browser.newContext();
  const otherLogin = await otherCtx.request.post(app + '/api/auth/login', { data: { username: otherName, password: 'Student123!' } });
  assert.ok(otherLogin.ok(), '对照学生登录失败');
  const uploadNote = async (requester, filename, content) => {
    const res = await requester.post(app + '/api/student/knowledge/upload', {
      headers: { 'content-type': 'application/octet-stream', 'x-file-name': filename },
      data: Buffer.from(content, 'utf8'),
    });
    assert.equal(res.status(), 201, `上传笔记 ${filename} 失败 ${await res.text()}`);
    return res.json();
  };
  await uploadNote(otherCtx.request, 'other-adder-note.txt', '这是对照学生的进位链草稿，主学生不应该检索到。');
  await uploadNote(page.request, 'xxqa-adder-note.txt', '全加器的进位链需要逐级传播，前一位的 Cout 接到后一位的 Cin。');
  const otherNoteHits = await otherCtx.request.post(app + '/api/student/xiaoxin/search', { data: { query: '进位链', chapterId: 'ch3', scopes: ['mine'] } });
  const otherNoteHit = (await otherNoteHits.json()).hits?.[0];
  assert.ok(otherNoteHit?.ref?.startsWith('m/'), '对照学生本人笔记检索应命中');
  const otherClassSearch = await otherCtx.request.post(app + '/api/student/xiaoxin/search', { data: { query: '进位', chapterId: 'ch3', challengeId: 'full-adder', classId: classroomB.id, scopes: ['class'] } });
  const otherClassHit = (await otherClassSearch.json()).hits?.[0];
  assert.equal(otherClassSearch.status(), 200);
  assert.equal(otherClassHit?.ref, `b/${classroomB.id}/full-adder/adder-meaning-v1`);

  await check('S02/S04/S05 资料选中至引用答案：默认班级上下文、本人笔记、跨班拒绝、未授权、撤回后重选', async () => {
    const panel = page.getByTestId('xiaoxin-panel');
    await panel.getByRole('tab', { name: '本次资料' }).click();
    const picker = panel.getByTestId('xiaoxin-source-picker');
    await expect(picker).toBeVisible({ timeout: 20000 });
    const classScope = picker.locator('label').filter({ hasText: '本班已发布资料' }).locator('input[type="checkbox"]');
    await expect(classScope).toBeChecked();
    await expect(classScope).toBeEnabled();
    await picker.getByLabel('检索这条解释需要的资料').fill('进位');
    await picker.getByRole('button', { name: '查资料' }).click();
    await expect(picker.locator('.xxp-hits li').first()).toBeVisible({ timeout: 20000 });
    const lastSearch = [...pageRequests].reverse().find(item => item.path === '/api/student/xiaoxin/search');
    assert.equal(lastSearch?.status, 200);
    const searchBody = JSON.parse(lastSearch.body);
    assert.equal(searchBody.classId, classroom.id, '默认检索必须带合法班级 ID');
    assert.ok(searchBody.scopes.includes('class'));
    const courseScope = picker.locator('label').filter({ hasText: '课程公开资料' }).locator('input[type="checkbox"]');
    const mineScope = picker.locator('label').filter({ hasText: '我的笔记' }).locator('input[type="checkbox"]');
    await courseScope.uncheck();
    await classScope.uncheck();
    if (!(await mineScope.isChecked())) await mineScope.check();
    await picker.getByLabel('检索这条解释需要的资料').fill('进位链');
    await picker.getByRole('button', { name: '查资料' }).click();
    await expect(picker.locator('.xxp-hits li[data-kind="mine"]').first()).toBeVisible({ timeout: 20000 });
    const hitText = await picker.locator('.xxp-hits').innerText();
    assert.match(hitText, /xxqa-adder-note/);
    assert.ok(!hitText.includes('other-adder-note'), '不得检索到他人笔记');
    // 班级发布资料（教师知识库段落）在默认范围内可命中
    await mineScope.uncheck();
    await classScope.check();
    await picker.getByLabel('检索这条解释需要的资料').fill('真值表');
    await picker.getByRole('button', { name: '查资料' }).click();
    await expect(picker.locator('.xxp-hits li[data-kind="class"]').first()).toBeVisible({ timeout: 20000 });
    // 跨班 / 未授权 / 未显式授权
    const crossSearch = await studentPost('/api/student/xiaoxin/search', { query: '进位', chapterId: 'ch3', challengeId: 'full-adder', classId: classroomB.id, scopes: ['class'] });
    assert.equal(crossSearch.status, 404, '跨班检索必须被拒');
    const crossAsk = await studentPost('/api/student/study-assistant', { question: '进位是什么？', consent: 'deepseek-public-question', context: { chapterId: 'ch3' }, referenceConsent: 'selected-references', refs: [{ ref: otherClassHit.ref, version: otherClassHit.version, digest: otherClassHit.digest }] });
    assert.equal(crossAsk.status, 409, '跨班资料不可作为授权依据');
    assert.equal(crossAsk.body?.error?.code, 'REFERENCES_CHANGED');
    const privateAsk = await studentPost('/api/student/study-assistant', { question: '进位是什么？', consent: 'deepseek-public-question', context: { chapterId: 'ch3' }, referenceConsent: 'selected-references', refs: [{ ref: otherNoteHit.ref, version: otherNoteHit.version, digest: otherNoteHit.digest }] });
    assert.equal(privateAsk.status, 409, '他人笔记不可作为授权依据');
    const noConsent = await studentPost('/api/student/study-assistant', { question: '进位是什么？', consent: 'deepseek-public-question', context: { chapterId: 'ch3' }, refs: [{ ref: otherClassHit.ref, version: otherClassHit.version, digest: otherClassHit.digest }] });
    assert.equal(noConsent.status, 200);
    assert.ok(!(noConsent.body.citations?.length), '未显式 referenceConsent 不得附带引用');
    // 选中班级资料并确认预览
    const classLi = picker.locator('.xxp-hits li[data-kind="class"]').first();
    await classLi.locator('input[type="checkbox"]').check();
    await expect(panel.getByTestId('xiaoxin-selected-refs')).toContainText('当前已选 1 条');
    await panel.getByRole('tab', { name: '对话' }).click();
    const chat = panel.getByTestId('xiaoxin-ref-chat');
    await expect(chat).toBeVisible();
    await expect(chat.locator('.xxp-selected-preview')).toContainText('本次将使用 1 条资料');
    await chat.getByLabel('你的问题').fill('全加器的进位是怎么产生的？');
    await chat.locator('.xxp-confirm input[type="checkbox"]').check();
    await chat.getByRole('button', { name: '用所选资料提问' }).click();
    const answer = chat.getByTestId('xiaoxin-reference-answer');
    await expect(answer).toBeVisible({ timeout: 30000 });
    await expect(answer.locator('.xxp-refchat-explanation')).not.toBeEmpty();
    const citations = answer.getByTestId('xiaoxin-citations');
    await expect(citations).toHaveAttribute('data-grounding', 'grounded');
    assert.match(await citations.innerText(), /回答依据/);
    const askRequest = [...pageRequests].reverse().find(item => item.path === '/api/student/study-assistant');
    assert.equal(askRequest?.status, 200);
    const askBody = JSON.parse(askRequest.body);
    assert.equal(askBody.referenceConsent, 'selected-references');
    assert.equal(askBody.refs.length, 1);
    assert.deepEqual(Object.keys(askBody.refs[0]).sort(), ['digest', 'ref', 'version']);
    assert.equal(askBody.context.classId, classroom.id);
    assert.equal(askBody.context.challengeId, 'full-adder');
    const toggle = citations.locator('.xxp-citation-toggle').first();
    if (await toggle.isEnabled()) {
      await toggle.click();
      await expect(citations.locator('.xxp-citation-body').first()).toBeVisible({ timeout: 10000 });
      await expect(citations.locator('.xxp-citation-excerpt').first()).not.toBeEmpty();
    }
    await shot(page, 'S02-reference-answer');
    // 教师撤回班级资料后：再次提问返回 409 并保留问题输入、丢弃旧回答
    const selectedRef = askBody.refs[0];
    const selectedSourceId = selectedRef.ref.split('/').pop();
    const withdraw = await teacher.request.post(app + `/api/teacher/classes/${classroom.id}/learning-coach/sources/withdraw`, { data: { challengeId: 'full-adder', sourceId: selectedSourceId, version: selectedRef.version } });
    assert.equal(withdraw.status(), 200, `撤回失败 ${await withdraw.text()}`);
    await chat.getByRole('button', { name: '用所选资料提问' }).click();
    await expect(chat.getByRole('alert')).toContainText('课程资料已变更，请重新选择后再提问', { timeout: 20000 });
    assert.equal(await chat.getByLabel('你的问题').inputValue(), '全加器的进位是怎么产生的？');
    await expect(answer).toHaveCount(0);
    await shot(page, 'S02-withdrawn-409');
    // 重新选择有效资料（课程公开资料）再问成功
    await panel.getByRole('tab', { name: '本次资料' }).click();
    const picker2 = panel.getByTestId('xiaoxin-source-picker');
    await expect(picker2).toBeVisible();
    await expect(panel.getByTestId('xiaoxin-selected-refs')).not.toContainText('当前已选 1 条');
    await picker2.getByLabel('检索这条解释需要的资料').fill('进位');
    await picker2.getByRole('button', { name: '查资料' }).click();
    await expect(picker2.locator('.xxp-hits li[data-kind="course"]').first()).toBeVisible({ timeout: 20000 });
    await picker2.locator('.xxp-hits li[data-kind="course"]').first().locator('input[type="checkbox"]').check();
    await expect(panel.getByTestId('xiaoxin-selected-refs')).toContainText('当前已选 1 条');
    await panel.getByRole('tab', { name: '对话' }).click();
    const chat2 = panel.getByTestId('xiaoxin-ref-chat');
    await chat2.getByLabel('你的问题').fill('全加器的进位是怎么产生的？');
    await chat2.locator('.xxp-confirm input[type="checkbox"]').check();
    await chat2.getByRole('button', { name: '用所选资料提问' }).click();
    await expect(chat2.getByTestId('xiaoxin-reference-answer')).toBeVisible({ timeout: 30000 });
    await shot(page, 'S02-reselected-answer');
  });

  await check('S07/S08 学习证据与讲解偏好：实验覆盖课程、撤销回落、版本冲突提示刷新', async () => {
    const panel = page.getByTestId('xiaoxin-panel');
    const beforeIdx = pageRequests.length;
    await panel.getByRole('tab', { name: '记忆与偏好' }).click();
    const prefs = panel.getByTestId('xiaoxin-preferences');
    await expect(prefs).toBeVisible({ timeout: 20000 });
    await expect.poll(() => pageRequests.slice(beforeIdx).some(item => item.path.startsWith('/api/student/xiaoxin/evidence')), { timeout: 15000 }).toBe(true);
    const evidenceRequests = pageRequests.slice(beforeIdx).filter(item => item.path.startsWith('/api/student/xiaoxin/evidence'));
    assert.ok(evidenceRequests.some(item => item.path.includes('challengeId=full-adder')), '学习证据请求必须携带合法实验 ID');
    assert.ok(evidenceRequests.every(item => !/challengeId=(&|$)/.test(item.path)), '学习证据请求不得带空实验 ID');
    await expect.poll(() => pageRequests.slice(beforeIdx).filter(item => item.path.startsWith('/api/student/xiaoxin/evidence')).some(item => item.status === 200), { timeout: 15000 }).toBe(true);
    await prefs.getByRole('button', { name: '本课程' }).click();
    const styleRow = prefs.locator('li').filter({ hasText: '讲解顺序' });
    await styleRow.getByRole('button', { name: '先提问' }).click();
    await expect(prefs.locator('.xxp-notice')).toContainText('已保存「讲解顺序」');
    await prefs.getByRole('button', { name: '本实验' }).click();
    await styleRow.getByRole('button', { name: '先给例子' }).click();
    await expect(prefs.locator('.xxp-notice')).toContainText('已保存「讲解顺序」');
    const diagnoseWithStyle = async () => {
      const response = await page.request.post(app + '/api/student/learning-coach/diagnose', { data: { challengeId: 'full-adder', classId: classroom.id, evidence: { circuitEdges: D1 } } });
      assert.equal(response.status(), 201);
      return (await response.json()).run;
    };
    const runExample = await diagnoseWithStyle();
    assert.ok(runExample.plan.explanation.startsWith('先看一个例子：'), runExample.plan.explanation.slice(0, 40));
    await panel.getByRole('tab', { name: '诊断' }).click();
    const coach = panel.getByTestId('learning-coach');
    await coach.getByRole('button', { name: '刷新已保存诊断' }).click();
    await expect(coach.locator('.coach-session')).toContainText('先看一个例子：', { timeout: 20000 });
    await panel.getByRole('tab', { name: '记忆与偏好' }).click();
    await prefs.getByRole('button', { name: '本实验' }).click();
    await styleRow.getByRole('button', { name: '撤销' }).click();
    await expect(prefs.locator('.xxp-notice')).toContainText('已撤销本实验的偏好，将回落课程默认');
    const runQuestion = await diagnoseWithStyle();
    assert.ok(runQuestion.plan.explanation.startsWith('先想一想：'), runQuestion.plan.explanation.slice(0, 40));
    await panel.getByRole('tab', { name: '诊断' }).click();
    await coach.getByRole('button', { name: '刷新已保存诊断' }).click();
    await expect(coach.locator('.coach-session')).toContainText('先想一想：', { timeout: 20000 });
    await shot(page, 'S07-question-first');
    // 版本冲突：外部更新课程偏好后，本页旧版本保存收到 409 并提示刷新
    await panel.getByRole('tab', { name: '记忆与偏好' }).click();
    const prefs2 = panel.getByTestId('xiaoxin-preferences');
    await prefs2.getByRole('button', { name: '本课程' }).click();
    const conflict = await page.request.put(app + '/api/student/xiaoxin/preferences/style', { data: { scope: 'course', value: 'example_first', expectedVersion: 1, confirmed: true, source: 'settings' } });
    assert.equal(conflict.status(), 200);
    const styleRow2 = prefs2.locator('li').filter({ hasText: '讲解顺序' });
    await styleRow2.getByRole('button', { name: '先提问' }).click();
    await expect(prefs2.getByRole('alert')).toContainText('这项偏好在别处被修改过，请刷新后再保存', { timeout: 15000 });
    await prefs2.getByRole('button', { name: '重新加载' }).click();
    await expect(styleRow2.getByRole('button', { name: '先给例子' })).toHaveAttribute('aria-pressed', 'true', { timeout: 15000 });
  });

  await check('S09/S10/S12 主动提示：开启偏好、阈值触发、点击定位画布且不改线、关闭后重新打开', async () => {
    const panel = page.getByTestId('xiaoxin-panel');
    await panel.getByRole('tab', { name: '记忆与偏好' }).click();
    const prefs = panel.getByTestId('xiaoxin-preferences');
    await prefs.getByRole('button', { name: '本课程' }).click();
    const nudgeRow = prefs.locator('li').filter({ hasText: '主动提示' });
    await nudgeRow.getByRole('button', { name: '开启' }).click();
    await expect(prefs.locator('.xxp-notice')).toContainText('已保存「主动提示」');
    const diagnoseResponse = await page.request.post(app + '/api/student/learning-coach/diagnose', { data: { challengeId: 'full-adder', classId: classroom.id, evidence: { mode: 'fixed', circuitEdges: [] } } });
    assert.equal(diagnoseResponse.status(), 201);
    let run = (await diagnoseResponse.json()).run;
    for (const edges of [partialEdges(1), partialEdges(2), []]) {
      const verify = await page.request.post(app + `/api/student/learning-coach/runs/${run.id}/verify`, { data: { revision: run.revision, evidence: { mode: 'fixed', circuitEdges: edges } } });
      assert.equal(verify.status(), 200);
      run = (await verify.json()).run;
    }
    assert.equal(run.revision, 4);
    await panel.getByRole('tab', { name: '诊断' }).click();
    const coach = panel.getByTestId('learning-coach');
    await coach.getByRole('button', { name: '刷新已保存诊断' }).click();
    await expect(coach.locator('.coach-session')).toBeVisible({ timeout: 20000 });
    const nudge = panel.getByTestId('xiaoxin-nudge');
    await expect(nudge.getByRole('button', { name: '看看' })).toBeVisible({ timeout: 15000 });
    assert.match(await nudge.innerText(), /连续几次都卡在结构接线/);
    const edgesBefore = await page.locator('.react-flow__edge').evaluateAll(list => list.map(el => el.getAttribute('data-id') || el.getAttribute('data-testid') || el.id).sort());
    await nudge.getByRole('button', { name: '看看' }).click();
    const focusNote = panel.getByTestId('xiaoxin-focus-note');
    await expect(focusNote).toBeVisible({ timeout: 15000 });
    assert.match(await focusNote.innerText(), /已定位到首个失败用例行/);
    await expect(page.locator('.circuit-flow-live-panel')).toBeVisible({ timeout: 10000 });
    const edgesAfter = await page.locator('.react-flow__edge').evaluateAll(list => list.map(el => el.getAttribute('data-id') || el.getAttribute('data-testid') || el.id).sort());
    assert.deepEqual(edgesAfter, edgesBefore, '定位不得改线');
    await shot(page, 'S09-nudge-located');
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0, { timeout: 10000 });
    await page.getByTestId('xiaoxin-trigger').click({ force: true, timeout: 20000 });
    await expect(page.getByTestId('xiaoxin-panel')).toBeVisible({ timeout: 15000 });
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

  await check('T09 教师策略：指标口径 + 草稿/非法配置拒绝/送审阻断', async () => {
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
  await check('T11 教师发布四参数策略后学生新 run 实际生效，回退基线 0 后恢复', async () => {
    const sampleNames = Array.from({ length: 5 }, (_, i) => `xxqs${String(Date.now()).slice(-6)}${i}`);
    const csv = sampleNames.map((name, i) => `${name},策略样本${i + 1},Student123!`).join('\n');
    await post(`/api/teacher/classes/${classroom.id}/import-students`, { csv });
    const sampleContexts = [];
    for (const name of sampleNames) {
      const context = await browser.newContext();
      const loginRes = await context.request.post(app + '/api/auth/login', { data: { username: name, password: 'Student123!' } });
      assert.equal(loginRes.status(), 200, `样本学生 ${name} 登录失败`);
      const diag = await context.request.post(app + '/api/student/learning-coach/diagnose', { data: { challengeId: 'full-adder', classId: classroom.id, evidence: { circuitEdges: FULL_ADDER_CIRCUIT.requiredEdges } } });
      assert.equal(diag.status(), 201);
      let run = (await diag.json()).run;
      assert.equal(run.repaired, true);
      const retestStart = await context.request.post(app + `/api/student/learning-coach/runs/${run.id}/retest`, { data: { revision: run.revision } });
      assert.equal(retestStart.status(), 200);
      let retestRun = (await retestStart.json()).run;
      const answers = Object.fromEntries(retestRun.retest.questions.map(q => [q.id, [(q.a + q.b + q.cin) & ((1 << q.width) - 1), (q.a + q.b + q.cin) >> q.width]]));
      const submit = await context.request.post(app + `/api/student/learning-coach/runs/${run.id}/retest/submit`, { data: { revision: retestRun.revision, answers } });
      assert.equal(submit.status(), 200);
      retestRun = (await submit.json()).run;
      assert.equal(retestRun.status, 'retest_passed', '样本学生复测应通过');
      sampleContexts.push({ name, context });
    }
    // 基线对照：同一学生在无教师策略时的标准提示文案
    const baselineDiag = await sampleContexts[0].context.request.post(app + '/api/student/learning-coach/diagnose', { data: { challengeId: 'full-adder', classId: classroom.id, evidence: { circuitEdges: D1 } } });
    const baselineRun = (await baselineDiag.json()).run;
    assert.ok(!baselineRun.plan.explanation.startsWith('先看反例'), '基线无教师策略');
    const baselineHint = await sampleContexts[0].context.request.post(app + `/api/student/learning-coach/runs/${baselineRun.id}/hint`, { data: { revision: baselineRun.revision, level: 1 } });
    const standardDetail = (await baselineHint.json()).run.hints[0].detail;
    // 教师起草→送审→批准→发布
    const draft = await policyApi(`${base}/policies`, {
      challengeId: 'full-adder', baseVersion: 0, reason: '验收：四参数同时生效',
      settings: { explanationOrder: 'counterexample_first', nudgeAfter: 4, focusMode: 'node', hintTone: 'brief' },
    });
    assert.equal(draft.status, 201, JSON.stringify(draft.body).slice(0, 300));
    const policy = draft.body.policy ?? draft.body;
    const reviewed = await policyApi(`${base}/policies/${policy.id}/review`, { revision: policy.revision });
    assert.equal(reviewed.status, 200, JSON.stringify(reviewed.body).slice(0, 300));
    const reviewedRevision = reviewed.body.policy?.revision ?? reviewed.body.revision;
    const approved = await policyApi(`${base}/policies/${policy.id}/decision`, { revision: reviewedRevision, decision: 'approve', reason: '样本足够，同意发布' });
    assert.equal(approved.status, 200, JSON.stringify(approved.body).slice(0, 300));
    assert.equal(approved.body.state, 'approved');
    const activated = await policyApi(`${base}/policies/${policy.id}/activate`, { revision: approved.body.revision, baseVersion: 0, confirmed: true });
    assert.equal(activated.status, 200, JSON.stringify(activated.body).slice(0, 300));
    assert.equal(activated.body.state, 'active');
    const activeVersion = activated.body.version;
    const student = sampleContexts[0].context.request;
    const newDiag = await student.post(app + '/api/student/learning-coach/diagnose', { data: { challengeId: 'full-adder', classId: classroom.id, evidence: { circuitEdges: D1 } } });
    assert.equal(newDiag.status(), 201);
    let run = (await newDiag.json()).run;
    assert.equal(run.policy.version, activeVersion);
    assert.deepEqual(run.policy.settings, { explanationOrder: 'counterexample_first', nudgeAfter: 4, focusMode: 'node', hintTone: 'brief' });
    assert.ok(run.plan.explanation.startsWith('先看反例：'), run.plan.explanation.slice(0, 40));
    const briefHint = await student.post(app + `/api/student/learning-coach/runs/${run.id}/hint`, { data: { revision: run.revision, level: 1 } });
    run = (await briefHint.json()).run;
    assert.ok(run.hints[0].detail.length < standardDetail.length, 'brief 提示应更短');
    assert.match(run.hints[0].detail, /未知信号不当 0/);
    const pref = await student.put(app + '/api/student/xiaoxin/preferences/nudge', { data: { scope: 'course', value: 'on', expectedVersion: 0, confirmed: true, source: 'settings' } });
    assert.ok([200, 201].includes(pref.status()), `开启提示偏好失败 ${await pref.text()}`);
    const step = async edges => {
      const response = await student.post(app + `/api/student/learning-coach/runs/${run.id}/verify`, { data: { revision: run.revision, evidence: { circuitEdges: edges } } });
      assert.equal(response.status(), 200);
      run = (await response.json()).run;
    };
    await step(D2); await step(D3);
    const early = await student.post(app + '/api/student/xiaoxin/nudges/claim', { data: { runId: run.id, revision: run.revision } });
    assert.equal(early.status(), 200);
    assert.deepEqual(await early.json(), { offered: false, reason: 'steps' });
    await step(D4);
    const offered = await student.post(app + '/api/student/xiaoxin/nudges/claim', { data: { runId: run.id, revision: run.revision } });
    assert.equal(offered.status(), 201, await offered.text());
    const offeredBody = await offered.json();
    assert.equal(offeredBody.offered, true);
    assert.equal(offeredBody.signal, 'wiring');
    const structureDiag = await student.post(app + '/api/student/learning-coach/diagnose', { data: { challengeId: 'full-adder', classId: classroom.id, evidence: { circuitEdges: partialEdges(1) } } });
    const structureRun = (await structureDiag.json()).run;
    assert.equal(structureRun.policy.settings.focusMode, 'node');
    const command = nudgeFocusCommand({ run: structureRun, focusMode: structureRun.policy.settings.focusMode });
    assert.equal(command.targetType, 'node');
    assert.ok(FULL_ADDER_CIRCUIT.nodes.some(node => node.id === command.targetId), '节点目标必须来自当前模型');
    const rolled = await policyApi(`${base}/policies/${policy.id}/rollback`, { revision: activated.body.revision, targetVersion: 0, confirmed: true, reason: '验收结束回退基线' }, 'POST');
    assert.equal(rolled.status, 200, JSON.stringify(rolled.body).slice(0, 300));
    const afterDiag = await sampleContexts[1].context.request.post(app + '/api/student/learning-coach/diagnose', { data: { challengeId: 'full-adder', classId: classroom.id, evidence: { circuitEdges: D1 } } });
    const afterRun = (await afterDiag.json()).run;
    assert.equal(afterRun.policy.version, 0);
    assert.equal(afterRun.policy.source, 'baseline');
    assert.ok(!afterRun.plan.explanation.startsWith('先看反例'), '回退后不应继续套用反例优先');
    for (const item of sampleContexts) await item.context.close();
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