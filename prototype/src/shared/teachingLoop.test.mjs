import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTeachingTemplate } from './teachingLoop.js';
import { validateTaskChain } from './classroomTaskChain.js';
import { COURSE_CHAPTERS } from '../courseChapters.js';
import { knowledgePointsByChapter } from '../knowledgePoints.js';
import { questionsForChapter } from '../assignmentQuestions.js';

test('generic templates bind chapter resources and retain goals/roles in all eight chapters',()=>{
  for(const chapter of COURSE_CHAPTERS){
    const chain=validateTaskChain(buildTeachingTemplate('diagnostic-lab',[chapter.id]));
    assert.ok(chain.knowledgePointIds.length);
    assert.ok(chain.stages.some(s=>s.purpose==='diagnosis'));
    assert.ok(chain.stages.some(s=>s.purpose==='retest'));
    assert.ok(chain.stages.filter(s=>s.chapterId).every(s=>s.chapterId===chapter.id));
  }
  assert.ok(validateTaskChain(buildTeachingTemplate('remediation',['ch4','ch6'])).knowledgePointIds.length>1);
});
test('metadata rejects invented goals and unknown node roles rather than silently dropping them',()=>{
  const chain=buildTeachingTemplate('diagnostic-lab',['ch4']);
  assert.throws(()=>validateTaskChain({...chain,knowledgePointIds:['imaginary']}),/知识/);
  assert.throws(()=>validateTaskChain({...chain,stages:chain.stages.map(s=>({...s,purpose:'imaginary'}))}),/作用/);
});
test('a goal never gets unrelated graded questions disguised as evidence',()=>{
  // A18 之后 ch4 的概念都有题：此处验证「目标是本章概念时，练习只取该章题目」
  const chapter='ch4';
  const concepts=knowledgePointsByChapter(chapter);
  assert.ok(concepts.length>0);
  const covered=concepts.filter(concept=>questionsForChapter(chapter).some(q=>q.kpId===concept.id));
  assert.equal(covered.length,concepts.length,'ch4 所有概念都已有题');
  const chapterQuestions=new Set(questionsForChapter(chapter).map(q=>q.id));
  const chain=validateTaskChain(buildTeachingTemplate('remediation',[chapter],[concepts[0].id]));
  for(const stage of chain.stages.filter(s=>s.type==='practice')){
    for(const id of stage.questionIds) assert.ok(chapterQuestions.has(id),`${id} 必须属于本章题库`);
  }
  assert.ok(chain.stages.some(s=>s.purpose==='retest'));
});
