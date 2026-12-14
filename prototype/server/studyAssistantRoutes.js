import { Router } from 'express';
import { askStudyAssistant } from './studyAssistant.js';
import { conversationPage, saveAiConversation } from './aiConversationRepository.js';
import { taskChainQuestionContext } from './classroomTaskChain.js';
import { selectedStudyMemory } from './studyEngagement.js';
import { selectedStudyDialogue } from './studyDialogue.js';
import { buildCitations, modelCitations } from './xiaoxin/retrieval.js';
import { readXiaoxinConfig } from './xiaoxin/capabilities.js';

export function createStudyAssistantRouter({ db, requireRole, options = {} }) {
  const router = Router(), requests = new Map(), pending = new Set();
  for(const role of ['student','teacher']) {
  router.get(`/${role}/study-assistant/history`, requireRole(role), (req,res) => {
    res.set('Cache-Control', 'no-store');
    try {res.json(conversationPage(db, req.user.id, req.query.before));}
    catch(error){res.status(error.status??500).json({error:{message:error.message}});}
  });
  router.post(`/${role}/study-assistant`, requireRole(role), async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const now = Date.now(), id = req.user.id;
    for (const [key, times] of requests) if (times.every(time => now - time >= 60000)) requests.delete(key);
    const times = (requests.get(id) ?? []).filter(time => now - time < 60000);
    if (pending.has(id) || times.length >= 10) return res.status(429).json({ error: { code: 'AI_BUSY', message: '小芯正在思考，请稍后再问。每分钟最多提问十次。' } });
    // Reconstruct an allowlist. Even a modified client cannot auto-forward private learning data.
    const body = req.body ?? {}, context = body.context ?? {};
    // 引用只有显式授权才读取，且一律服务端按 ref 回读原文，客户端提交的正文无效。
    const xiaoxin = readXiaoxinConfig(options.env ?? process.env);
    const rawRefs = xiaoxin.retrieval && body.referenceConsent === 'selected-references' && Array.isArray(body.refs)
      ? body.refs.filter(item => item && typeof item.ref === 'string').slice(0, 12)
      : [];
    const referenceBuild = rawRefs.length
      ? buildCitations({ db, ownerId: id, refs: rawRefs })
      : { citations: [], grounding: body.referenceConsent === 'selected-references' ? 'insufficient' : 'none', dropped: [] };
    // 模型调用前先确认本轮选中的资料仍可读；一条都不剩时提示重新选择，不带着失效资料继续回答。
    if (rawRefs.length > 0 && referenceBuild.citations.length === 0) {
      return res.status(409).json({ error: { code: 'REFERENCES_CHANGED', message: '课程资料已变更，请重新选择后再提问' } });
    }
    // 记录实际送入模型的资料标识、版本和摘要，模型返回后按这一组原样复核。
    const sentReferences = referenceBuild.citations.map(({ ref, version, digest }) => ({ ref, version, digest }));
    const payload = { question: body.question, consent: body.consent, stateConsent:body.stateConsent,
      lectureExcerpt: body.lectureExcerpt, materialConsent: body.materialConsent,
      context: { questionId: context.questionId, conceptId: context.conceptId, chapterId: context.chapterId, lectureIndex: context.lectureIndex, assembly:body.stateConsent==='current-task-state'?context.assembly:undefined,circuit:body.stateConsent==='current-task-state'?context.circuit:undefined } };
    pending.add(id); requests.set(id, [...times, now]);
    try {
      const classroom=role==='student'?taskChainQuestionContext(db,id,body.classroom):null;
      const selectedMemory=selectedStudyMemory(db,id,body.memoryIds,body.memoryConsent);
      const selectedDialogue=selectedStudyDialogue(db,id,body.dialogueIds,body.dialogueConsent);
      const answer = await askStudyAssistant(payload, {...options,selectedMemory,selectedDialogue,
        // 受权资料只以不可信数据块进入模型，模型只看到别名与原文，看不到 ref、标题与个人路径。
        referenceMaterials: modelCitations(referenceBuild.citations)});
      // 外部等待返回后重新核验所有权、班级资格、发布状态、版本与摘要；
      // 只要实际送入模型的资料中有一条失效，整次回答作废，不返回、不写历史、不联动课堂。
      let citations = [], grounding = referenceBuild.grounding;
      if (sentReferences.length > 0) {
        const recheck = buildCitations({ db, ownerId: id, refs: sentReferences, quotes: Array.isArray(answer.quotes) ? answer.quotes : [] });
        const stillValid = recheck.citations.length === sentReferences.length
          && sentReferences.every((sent) => recheck.citations.some((item) => item.ref === sent.ref && item.version === sent.version && item.digest === sent.digest));
        if (!stillValid) {
          return res.status(409).json({ error: { code: 'REFERENCES_CHANGED', message: '课程资料已变更，请重新选择后再提问' } });
        }
        citations = recheck.citations;
        grounding = recheck.grounding;
      }
      // 含可撤回/私有资料的回答：历史只留安全摘要，不写正文、摘录或模型引句。
      const persistedAnswer = citations.length
        ? {
            source: answer.source, reason: answer.reason, check: answer.check,
            grounding, redacted: '本次引用资料作答，原回答仅在当次显示',
            referenceRefs: citations.map(({ ref, version, digest, locator }) => ({ ref, version, digest, locator })),
          }
        : answer;
      // 课堂阶段复查放在落库之前；仍有效时对话记录与课堂联动在同一事务里写入。
      const rejected = ['COURSE_SCOPE_REJECTED','COURSE_SCOPE_UNVERIFIED','COURSE_ANSWER_REJECTED'].includes(answer.reason);
      let conversationId, classroomAnswer;
      db.transaction(() => {
        const current = role === 'student' && classroom && !rejected
          ? taskChainQuestionContext(db, id, classroom)
          : null;
        conversationId = saveAiConversation(db, { studentId:id, kind:'question', question:body.question, answer:persistedAnswer, context:payload.context });
        if (current) {
          db.prepare('INSERT INTO classroom_stage_ai_answers (session_id,student_id,stage_id,conversation_id) VALUES (?,?,?,?)').run(current.sessionId,id,current.stageId,conversationId);
          classroomAnswer = { ...current, conversationId };
        }
      })();
      res.json({...answer, conversationId, ...(citations.length || referenceBuild.grounding !== 'none' ? { citations, grounding } : {}), ...(classroomAnswer?{classroomAnswer}:{}) });
    }
    catch (error) { res.status(error.status ?? 500).json({ error: { code: 'STUDY_QUESTION_INVALID', message: error.status ? error.message : '提问暂时失败，请重试。' } }); }
    finally { pending.delete(id); }
  });
  }
  return router;
}
