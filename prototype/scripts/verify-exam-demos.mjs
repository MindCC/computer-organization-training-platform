import assert from 'node:assert/strict';
import fs from 'node:fs';
import {fileURLToPath,pathToFileURL} from 'node:url';
import path from 'node:path';
import {chromium,expect} from '@playwright/test';
import {createApp} from '../server/app.js';
import {openDatabase,createUser,createClass,addStudentToClass} from '../server/db.js';
import {hashPassword} from '../server/auth.js';
import {HOSTED_DEMOS} from '../src/shared/demoNavigation.js';
import {clickTopNavItem} from './nav-helpers.mjs';
import {openChallengeFromHome} from './lib/qaHome.mjs';
// One Chromium, sequential pages; no real DB, accounts, provider or public server.
const root=fileURLToPath(new URL('..',import.meta.url)),out=path.join(root,'qa-artifacts/exam-demos');
fs.mkdirSync(out,{recursive:true});
const manifest=JSON.parse(fs.readFileSync(path.join(root,'dist/.vite/manifest.json'),'utf8')),seen=new Set(),files=new Set();
function collect(key){if(seen.has(key))return;seen.add(key);const c=manifest[key];if(c.file.endsWith('.js'))files.add(c.file);for(const dep of c.imports??[])collect(dep);}
collect(Object.keys(manifest).find(k=>manifest[k].isEntry));
const initialBytes=[...files].reduce((n,f)=>n+fs.statSync(path.join(root,'dist',f)).size,0);
assert(initialBytes<=512000,`Initial JS budget: ${initialBytes}/512000`);
const demos=HOSTED_DEMOS.filter(d=>['memory-expansion','cpu-execution','cpu-pipeline','virtual-memory'].includes(d.id));
const db=openDatabase(':memory:');
const app=createApp({db,distDir:path.join(root,'dist'),logger:()=>{},studyAssistantOptions:{env:{}},assistantOptions:{env:{}}});
const password='Exam-Demos-QA-123',passwordHash=await hashPassword(password);
const teacher=createUser(db,{username:'exam-demos-teacher',displayName:'演示测试教师',role:'teacher',passwordHash});
const student=createUser(db,{username:'exam-demos-student',displayName:'演示测试学生',role:'student',passwordHash});
const classroom=createClass(db,teacher.id,'考点演示测试班');addStudentToClass(db,classroom.id,student.id);
const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
const base=`http://127.0.0.1:${server.address().port}`,browser=await chromium.launch({headless:true}),errors=[];
async function login(ctx,user){const r=await ctx.request.post(base+'/api/auth/login',{data:{username:user.username,password}});assert.equal(r.status(),200);}
try{
  const ctx=await browser.newContext({viewport:{width:1366,height:768}});await login(ctx,student);
  const page=await ctx.newPage();page.on('pageerror',e=>errors.push(e.message));
  await page.route('https://**',r=>r.abort());
  for(const d of demos){
    await page.goto(`${base}/demos/${d.file}?embedded=1`);await page.waitForFunction(()=>window.__platformLink?.linked);
    await expect(page.locator('#error')).toBeEmpty();
    if(d.id==='memory-expansion'){
      await expect(page.locator('#mem-metrics')).toContainText('16');await expect(page.locator('#readout')).toContainText('第 3 组');
      await page.locator('#address').fill('0x8400');await page.locator('#visit').click();await expect(page.locator('#readout')).toContainText('第 1 组');
      await page.locator('#write').click();await expect(page.locator('#readout')).toContainText('37');
      await page.locator('#address').fill('0x8000');await page.locator('#visit').click();await expect(page.locator('#readout')).toContainText('（0）');
      await page.locator('#address').fill('0x8400');await page.locator('#visit').click();await expect(page.locator('#readout')).toContainText('37');
      await page.locator('#address').fill('0x9000');await page.locator('#visit').click();await expect(page.locator('#error')).toContainText('超出范围');
      await page.locator('[data-preset="byte"]').click();await page.locator('#address').fill('0x8001');await page.locator('#visit').click();await expect(page.locator('#readout')).toContainText('字节偏移为 1');
    }else if(d.id==='cpu-execution'){
      await page.locator('#next').click();await expect(page.locator('#cpu-step')).toContainText('PC → MAR');
      await page.locator('#prev').click();await expect(page.locator('#cpu-progress')).toContainText('第 0');
      while(!await page.locator('#next').isDisabled())await page.locator('#next').click();
      await expect(page.locator('#cpu-result')).toContainText('R3=8，M[264]=8');
      await page.locator('#overflow').click();while(!await page.locator('#next').isDisabled())await page.locator('#next').click();await expect(page.locator('#cpu-result')).toContainText('V=1');
      await page.locator('#zero').click();while(!await page.locator('#next').isDisabled())await page.locator('#next').click();await expect(page.locator('#cpu-result')).toContainText('Z=1');
      await page.locator('#reset').click();await expect(page.locator('#cpu-progress')).toContainText('第 0');
      await page.locator('#play').click();await expect(page.locator('#cpu-progress')).not.toContainText('第 0');await page.locator('#play').click();await expect(page.locator('#play')).toHaveAttribute('aria-pressed','false');
    }else if(d.id==='cpu-pipeline'){
      await expect(page.locator('#pipe-metrics')).toContainText('9 拍');await expect(page.locator('#pipe-comparison')).toContainText('12');
      await page.locator('#pipe-program').selectOption('raw');await expect(page.locator('#pipe-metrics')).toContainText('8 拍');
      await page.locator('#forwarding').uncheck();await expect(page.locator('#pipe-metrics')).toContainText('12 拍');
      await page.locator('#finish').click();await expect(page.locator('#pipe-progress')).toContainText('第 12');
      await page.locator('#reset').click();await expect(page.locator('#pipe-progress')).toContainText('第 1');
    }else{
      await expect(page.locator('#vm-result')).toContainText('TLB 未命中');await expect(page.locator('#vm-result')).toContainText('0x1345');
      await page.locator('#translate').click();await expect(page.locator('#vm-result')).toContainText('TLB 命中');await expect(page.locator('#vm-metrics')).toContainText('110 ns');
      await page.locator('#virtual-address').fill('0x1345');await page.locator('#translate').click();await expect(page.locator('#vm-result')).toContainText('缺页');
      await page.locator('#map-page').click();await page.locator('#translate').click();await expect(page.locator('#vm-result')).toContainText('页表有效');
      await page.locator('#translate').click();await expect(page.locator('#vm-result')).toContainText('TLB 命中');
      await expect(page.locator('#average')).toContainText('120 ns');
    }
    await page.screenshot({path:path.join(out,d.id+'-desktop.png'),fullPage:true});
    await page.locator('[data-mode="quiz"]').click();
    await page.locator('#quizSubmit').click();await expect(page.locator('#quiz-error')).toContainText('有效数值');
    const q=await page.evaluate(()=>({...quizState.current}));const wrong=String(q.answer+1);
    await page.locator('#quizInput').fill(wrong);await page.locator('#quizSubmit').click();await expect(page.locator('#quiz-feedback')).toContainText('参考答案');
    await page.waitForFunction(()=>document.getElementById('platform-link-badge').textContent.includes('答题与时长已保存'));
    const row=db.prepare('SELECT * FROM demo_attempts WHERE student_id=? AND demo_id=? AND total=1').get(student.id,d.id);assert(row,d.id);
    const saved=JSON.parse(row.questions_json)[0];assert.equal(saved.studentAnswer,wrong);assert.equal(saved.referenceAnswer,String(q.answer));assert(saved.explanation&&saved.observation);
    await page.locator('#quizSubmit').evaluate(button=>button.click());assert.equal(db.prepare('SELECT COUNT(*) n FROM demo_attempts WHERE student_id=? AND demo_id=? AND total=1').get(student.id,d.id).n,1);
    await page.locator('#quizNext').click();await expect(page.locator('#quizInput')).toBeEnabled();
    for(let i=1;i<4;i++){
      const current=await page.evaluate(()=>quizState.current.answer);await page.locator('#quizInput').fill(String(current));await page.locator('#quizInput').press('Enter');await expect(page.locator('#quiz-feedback')).toContainText('回答正确');
      await page.waitForFunction(()=>document.getElementById('platform-link-badge').textContent.includes('答题与时长已保存'));
      if(i<3)await page.locator('#quizNext').click();
    }
    for(const width of [390,320]){await page.setViewportSize({width,height:844});for(const mode of ['demo','quiz']){await page.locator(`[data-view="${mode}"]`).click();const bounds=await page.evaluate(()=>({width:document.documentElement.scrollWidth,viewport:innerWidth,offenders:[...document.querySelectorAll('body *')].filter(e=>e.getBoundingClientRect().right>innerWidth+1&&getComputedStyle(e).position!=='fixed').slice(0,8).map(e=>[e.id,e.className,e.getBoundingClientRect().right])}));if(bounds.width>width+1)await page.screenshot({path:path.join(out,d.id+'-overflow.png'),fullPage:true});assert(bounds.width<=width+1,`${d.id} overflow ${width} ${mode}: ${JSON.stringify(bounds)}`);}await page.screenshot({path:path.join(out,d.id+'-'+width+'.png'),fullPage:true});}
    await page.setViewportSize({width:1366,height:768});
    console.log(`PASS ${d.id}: live controls, four quiz types, original answer snapshot, 390/320px layouts`);
  }
  await page.goto(base+'/demos/address-mapping.html?embedded=1');await page.waitForFunction(()=>window.__platformLink?.linked);await page.locator('[data-mode="quiz"]').click();
  const cacheQuestion=await page.evaluate(()=>AddressMappingCore.quizQuestion(0,AddressMappingCore.normalizeConfig({mode:'direct',lines:8,ways:2,blockSize:4,addressBits:16}).config));
  const cacheWrong=cacheQuestion.options.find(o=>o!==cacheQuestion.answer);
  await page.locator(`#quiz-options button[data-answer="${cacheWrong}"]`).click();await page.waitForFunction(()=>document.getElementById('platform-link-badge').textContent.includes('答题与时长已保存'));
  const cacheSaved=JSON.parse(db.prepare('SELECT questions_json FROM demo_attempts WHERE student_id=? AND demo_id=? AND total=1').get(student.id,'address-mapping').questions_json)[0];
  assert.equal(cacheSaved.stem,cacheQuestion.prompt);assert.equal(cacheSaved.referenceAnswer,cacheQuestion.answer);assert.equal(cacheSaved.explanation,cacheQuestion.explain);assert(cacheSaved.observation);
  console.log('PASS existing Cache demo: original answer, reference, explanation and question timing');
  await page.goto(base+'/demos/cpu-execution.html?embedded=1');await page.waitForFunction(()=>window.__platformLink?.linked);
  await page.clock.install();await page.clock.fastForward(30000);await page.evaluate(()=>window.__platformLink.flush());
  await expect.poll(()=>db.prepare('SELECT SUM(elapsed_minutes) n FROM demo_attempts WHERE student_id=? AND demo_id=?').get(student.id,'cpu-execution').n).toBeGreaterThan(0.49);await page.clock.resume();
  const mistakes=await(await ctx.request.get(base+'/api/student/mistakes')).json();assert.equal(mistakes.items.filter(i=>demos.some(d=>i.navigation?.demoId===d.id)).length,4);
  await page.goto(base);await page.locator('.topbar-nav-primary').waitFor();await clickTopNavItem(page,'互动演示');
  for(const d of demos)await expect(page.locator(`a[href="/demos/${d.file}"]`)).toBeVisible();
  await page.locator('a[href="/demos/cpu-execution.html"]').click();await expect(page.locator('.hosted-demo-frame')).toHaveAttribute('src','/demos/cpu-execution.html?embedded=1');
  const teacherCtx=await browser.newContext();await login(teacherCtx,teacher);
  const review=await(await teacherCtx.request.get(`${base}/api/teacher/classes/${classroom.id}/learning-review/${student.id}`)).json();assert.equal(review.mistakes.items.filter(i=>demos.some(d=>i.navigation?.demoId===d.id)).length,4);
  const teacherPage=await teacherCtx.newPage();teacherPage.on('pageerror',e=>errors.push(e.message));
  for(const d of demos){await teacherPage.goto(`${base}/?demo=${d.id}`);await expect(teacherPage.frameLocator('.hosted-demo-frame').locator('#workspace')).toBeVisible();}
  assert.equal(db.prepare('SELECT COUNT(*) n FROM challenge_attempts').get().n,0);
  // Regression for loading the settlement UI only after the first actual lab pass.
  assert.equal((await teacherCtx.request.put(`${base}/api/teacher/classes/${classroom.id}/skip-locked`,{data:{allow:true}})).status(),200);
  await page.reload();
  await page.locator('.topbar-nav-primary').waitFor();await clickTopNavItem(page,'课程首页');await openChallengeFromHome(page,'认识数据流');
  await page.getByRole('button',{name:'填入参考结构',exact:true}).click();await page.getByRole('button',{name:'提交检测',exact:true}).click();
  await expect(page.locator('.quest-settlement')).toBeVisible();await page.locator('.quest-settlement').getByRole('button',{name:'复盘本关',exact:true}).click();await expect(page.locator('.quest-settlement')).toBeHidden();
  console.log('PASS deferred settlement: actual lab submission, lazy module mount and review action');
  await teacherCtx.close();await ctx.close();
  // Actual file:// static mirror and its relative core/UI/style dependencies.
  const standalone=await browser.newPage();standalone.on('pageerror',e=>errors.push(e.message));
  for(const d of demos){await standalone.goto(pathToFileURL(path.join(root,'../preview/demos',d.file)).href);await expect(standalone.locator('#workspace')).not.toBeEmpty();await standalone.locator('[data-mode="quiz"]').click();await expect(standalone.locator('#quiz-prompt')).not.toBeEmpty();}
  assert.deepEqual(errors,[]);console.log(`PASS hosted entries, teacher demonstration/review, time-only tracking, unified mistakes, standalone files; initial JS ${initialBytes}/512000 bytes`);
}finally{await browser.close();await new Promise(r=>{server.close(r);server.closeAllConnections();});db.close();}
