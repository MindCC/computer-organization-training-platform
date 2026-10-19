import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {HOSTED_DEMOS,hostedDemoOf,taskDemoPath} from './demoNavigation.js';
import {COURSEWARE} from '../courseware.js';
import {normalizeDemoAttemptPayload} from '../../server/demoValidation.js';
import {validateTaskChain} from './classroomTaskChain.js';
const ids=['memory-expansion','virtual-memory','cpu-execution','cpu-pipeline'];
test('考点演示在课程、任务链资源与学情白名单有同一章节归属',()=>{
  const bridge=readFileSync(new URL('../../public/demos/platform-link.js',import.meta.url),'utf8');
  for(const id of ids){
    const d=HOSTED_DEMOS.find(d=>d.id===id),ch=id.startsWith('cpu')?'ch6':'ch4';assert.equal(d.chapterId,ch);
    assert(COURSEWARE.chapters.find(c=>c.id===ch).demos.some(item=>item.href===hostedDemoOf(id).path));
    assert.equal(taskDemoPath({demoId:id}),`/demos/${id}.html?embedded=1`);
    assert.equal(validateTaskChain({title:'考点演示课',stages:[{id:'step-demo',type:'demo',title:d.title,minutes:5,demoId:id}]}).stages[0].demoId,id);
    assert(bridge.includes(`"${id}.html": { id: "${id}"`));
    assert(normalizeDemoAttemptPayload({demoId:id,result:{score:100,total:1,correct:1,elapsedMinutes:0.1}}).ok);
  }
});
test('Cache 映射演示也使用桥接脚本的标准题目快照字段',()=>{
  const html=readFileSync(new URL('../../public/demos/address-mapping.html',import.meta.url),'utf8');
  assert.match(html,/recordQuizAnswer\(ok, state.question,/);
  assert.match(html,/recordQuestionShown\(state.question,/);
});
test('考点 HTML 及本地脚本依赖都随静态预览一起发布',()=>{
  for(const file of [...ids.map(id=>id+'.html'),'exam-core.js','exam-lab.js','exam-lab.css']){
    const source=readFileSync(new URL('../../public/demos/'+file,import.meta.url),'utf8');
    assert.equal(source,readFileSync(new URL('../../../preview/demos/'+file,import.meta.url),'utf8'),file);
    if(file.endsWith('.js'))assert.doesNotThrow(()=>new vm.Script(source));
    if(file.endsWith('.html'))for(const asset of ['demo-theme.css','exam-lab.css','exam-core.js','exam-lab.js','platform-link.js'])assert(source.includes(asset));
  }
});
