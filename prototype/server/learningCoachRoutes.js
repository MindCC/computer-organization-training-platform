import { Router } from 'express';
import { teacherOwnsClass } from './db.js';
import { createLearningCoachRepository } from './learningCoachRepository.js';
import { COACH_SOURCES, coachExperiment,coachExperiments,inspectExperiment,makeExperimentRetest,gradeExperimentRetest,planCoachIntervention,buildCoachHints,applyPlanTeaching,coachError } from './learningCoach.js';
import { selectSkill } from './xiaoxin/skills.js';
import { createXiaoxinHooks } from './xiaoxin/hooks.js';
import { createPreferenceStore } from './xiaoxin/preferences.js';
import { syncPublications } from './xiaoxin/retrieval.js';

/** 复测题型：由实际生成器标识决定，未知一律记为 unknown，不猜测。 */
function coverageOf(retest) {
  const kind = retest?.coverage?.kind;
  if (kind === 'adder_transfer') return 'transfer_item';
  if (kind === 'input_prediction') return 'input_prediction';
  return 'unknown';
}

function repeatedOf(retest) {
  const repeated = retest?.coverage?.repeatedInputs;
  return Number.isInteger(repeated) ? repeated > 0 : null;
}

export function createLearningCoachRouter({ db, requireRole, options = {} }) {
  const router = Router(), repo = createLearningCoachRepository(db), pending = new Set(), recent = new Map();
  const xiaoxin = createXiaoxinHooks({ db, env: options.env ?? process.env, ...(options.now ? { now: options.now } : {}) });
  const preferenceStore = createPreferenceStore({ db, now: options.now ?? (() => Date.now()) });
  const teachingPreference = (ownerId, challengeId) => {
    if (!xiaoxin.config.preferences) return { style: null, hint: null };
    try {
      const effective = preferenceStore.effective({ ownerId, challengeId });
      return { style: effective.style ?? null, hint: effective.hint ?? null };
    } catch {
      return { style: null, hint: null };
    }
  };
  const experimentId=req=>coachExperiment(req.query.challengeId??'full-adder').id;
  function recordFor(req) {
    const id = Number(req.params.runId);
    if (!Number.isSafeInteger(id) || id < 1) throw coachError('诊断记录不存在', 404);
    const row = repo.ownedRun(req.user.id, id);
    if (req.body?.revision !== row.revision) throw coachError('记录已更新，请刷新后重试', 409);
    if (row.class_id && !repo.classes(req.user.id).some(c => c.id === row.class_id)) throw coachError('当前已不在该班级，请开始新的个人诊断', 403);
    return row;
  }
  const action = fn => async (req, res, next) => { res.set('Cache-Control', 'no-store'); try { await fn(req, res); } catch (error) { if (error.status) res.status(error.status).json({ error: error.message }); else next(error); } };
  for (const role of ['student', 'teacher']) {
    const base = `/${role}/learning-coach`;
    router.use(base, requireRole(role));
    router.get(base, action((req, res) => {
      const latest = repo.latest(req.user.id,req.query.challengeId?experimentId(req):null);
      res.json({ latest: latest ? { ...latest, policy: xiaoxin.runPolicy(latest.id) } : null,experiments:coachExperiments(), tasks: role === 'student' ? repo.tasks(req.user.id) : [], classes: role === 'student' ? repo.classes(req.user.id) : [], aiEnabled: Boolean((options.env ?? process.env).DEEPSEEK_API_KEY) });
    }));
    router.post(base + '/diagnose', action(async (req, res) => {
      const challengeId=coachExperiment(req.body?.challengeId).id;
      const now = Date.now(), ownerId = req.user.id;
      for (const [id, times] of recent) if (times.every(time => now - time >= 60000)) recent.delete(id);
      const times = (recent.get(ownerId) ?? []).filter(time => now - time < 60000);
      if (pending.has(ownerId) || times.length >= 8) throw coachError('诊断正在进行或请求较多，请稍后重试', 429);
      const taskId = req.body.taskId ?? null;
      if (taskId !== null && (!Number.isSafeInteger(taskId) || taskId < 1 || role !== 'student')) throw coachError('补练任务无效');
      const task = taskId ? repo.ownedTask(ownerId, taskId) : null;
      if(task&&task.challengeId!==challengeId)throw coachError('补练任务与当前实验不匹配');
      const classId = role === 'student' ? task?.classId ?? req.body.classId ?? null : null;
      if (classId !== null && !repo.classes(ownerId).some(c => c.id === classId)) throw coachError('当前未加入该班级', 403);
      const report = inspectExperiment(challengeId,req.body.evidence);
      // 首次异步规划前冻结本轮策略快照与学生讲解偏好；规划与落库都使用同一份快照。
      const policy = xiaoxin.policyFor({ classId, challengeId });
      const preference = teachingPreference(ownerId, challengeId);
      pending.add(ownerId); recent.set(ownerId, [...times, now]);
      try {
        const planned = await planCoachIntervention(report, repo.sources(classId,challengeId), req.body.consent, options);
        const plan = applyPlanTeaching(planned, { report, style: preference.style, explanationOrder: policy.settings.explanationOrder });
        // Recheck class membership after the external wait.
        if (classId !== null && !repo.classes(ownerId).some(c => c.id === classId)) throw coachError('班级已变更，请重新诊断', 409);
        // 策略快照在此前已取定，与 run 同事务落库；之后本 run 的验证、提示、复测都沿用该快照，不重新查最新版本。
        const created = db.transaction(() => {
          const run = repo.create({ ownerId, classId, taskId, diagnosis: report, plan });
          const skill = selectSkill({ report });
          const { config } = xiaoxin.onDiagnose({
            runId: run.id, classId, challengeId, report, revision: run.revision,
            skill: skill.skill, skillVersion: skill.version, evidence: req.body.evidence, policy,
          });
          return { ...run, policy: config };
        })();
        res.status(201).json({ run: created });
      } finally { pending.delete(ownerId); }
    }));
    router.get(base + '/runs/:runId', action((req, res) => { const row = repo.ownedRun(req.user.id, Number(req.params.runId)); res.json({ run: { ...repo.view(row), policy: xiaoxin.runPolicy(row.id) } }); }));
    router.post(base + '/runs/:runId/hint', action((req, res) => {
      const row = recordFor(req), level = req.body.level;
      if (row.status === 'retest_passed') throw coachError('本次复测已结束，请开始新的诊断', 409);
      if (!Number.isInteger(level) || level !== row.hint_level + 1 || level > 4) throw coachError('请按顺序展开下一层提示');
      const policy = xiaoxin.runPolicy(row.id);
      const studentHint = teachingPreference(req.user.id, row.challenge_id).hint;
      const hintTone = studentHint === 'brief' || studentHint === 'standard' ? studentHint : policy.settings.hintTone;
      db.transaction(() => {
        const test = row.retest_json ? JSON.parse(row.retest_json) : null;
        if (test && !test.result) test.usedHint = true;
        const hint = buildCoachHints(JSON.parse(row.diagnosis_json), { hintTone })[level - 1];
        const updated = repo.update(row, { hint_level: level, retest_json: test ? JSON.stringify(test) : null }, 'hint', { level, hint, duringRetest: Boolean(test && !test.result) });
        res.json({ run: { ...updated, policy } });
      })();
    }));
    router.post(base + '/runs/:runId/verify', action((req, res) => {
      const row = recordFor(req);
      if(req.body.challengeId&&req.body.challengeId!==row.challenge_id)throw coachError('当前修改与原诊断实验不匹配');
      const report=inspectExperiment(row.challenge_id,req.body.evidence);
      if (row.status === 'retest_passed') throw coachError('本次复测已结束，请开始新的诊断', 409);
      if (row.retest_json && !JSON.parse(row.retest_json).result) throw coachError('请先完成当前复测', 409);
      const policy = xiaoxin.runPolicy(row.id);
      const preference = teachingPreference(req.user.id, row.challenge_id);
      let plan = JSON.parse(row.plan_json);
      plan.explanation = report.hypothesis; plan.source = 'local'; plan.reason = 'RECHECKED';
      plan.references = repo.sources(row.class_id,row.challenge_id).filter(source => report.sourceIds.includes(source.id));
      plan.trace.push({ tool: 'inspect_circuit', status: 'ok', summary: '修正验证：' + report.summary });
      plan = applyPlanTeaching(plan, { report, style: preference.style, explanationOrder: policy.settings.explanationOrder });
      db.transaction(() => {
        db.prepare('UPDATE learning_coach_runs SET plan_json=? WHERE id=?').run(JSON.stringify(plan), row.id);
        const updated = repo.update(row, { diagnosis_json: JSON.stringify(report), repaired: Number(report.passed), status: report.passed ? 'repaired' : 'diagnosed' }, 'verified', { passed: report.passed, focus: report.focus });
        const skill = selectSkill({ report, run: { status: updated.status, repaired: updated.repaired } });
        xiaoxin.onVerify({ runId: row.id, revision: updated.revision, report, evidence: req.body.evidence, skill: skill.skill, skillVersion: skill.version });
        res.json({ run: { ...updated, policy: xiaoxin.runPolicy(row.id) } });
      })();
    }));
    router.post(base + '/runs/:runId/retest', action((req, res) => {
      const row = recordFor(req);
      if (!row.repaired) throw coachError('先修正电路并通过服务器验证，再开始变式复测');
      if (row.status === 'retest_passed') throw coachError('本次复测已通过，请开始新的诊断', 409);
      const previous = row.retest_json ? JSON.parse(row.retest_json) : null;
      if (previous && !previous.result) throw coachError('当前复测尚未提交，请继续完成', 409);
      const retest = { ...makeExperimentRetest(row.challenge_id,JSON.parse(row.diagnosis_json),previous), attempt: (previous?.attempt ?? 0) + 1, startedAt: new Date().toISOString(), usedHint: false };
      res.json({ run: db.transaction(() => {
        const run = repo.update(row, { retest_json: JSON.stringify(retest), status: 'retesting' }, 'retest_started', { attempt: retest.attempt });
        // 复测起点用服务器时间；prior_hint 记录开始前是否已领取过提示，不做推断回填。
        xiaoxin.onRetestStart({
          runId: row.id, attempt: retest.attempt, priorHint: row.hint_level > 0,
          coverage: coverageOf(retest), repeated: repeatedOf(retest),
        });
        return { ...run, policy: xiaoxin.runPolicy(row.id) };
      })() });
    }));
    router.post(base + '/runs/:runId/retest/submit', action((req, res) => {
      const row = recordFor(req), retest = row.retest_json ? JSON.parse(row.retest_json) : null;
      if (!retest || retest.result) throw coachError('复测不存在或已经提交', 409);
      const result = gradeExperimentRetest(row.challenge_id,retest.questions, req.body.answers);
      const submittedAt = new Date().toISOString(), elapsedSeconds = Math.max(0, Math.round((Date.now() - Date.parse(retest.startedAt)) / 1000));
      res.json({ run: db.transaction(() => {
        const run = repo.update(row, { retest_json: JSON.stringify({ ...retest, result, submittedAt, elapsedSeconds }), status: result.passed ? 'retest_passed' : 'retest_failed' }, 'retest_submitted', { ...result, attempt: retest.attempt, usedHint: retest.usedHint, elapsedSeconds });
        // 复测成绩一律由服务端判定结果写入；重复提交已在上面 409，这里只更新未提交的那一行。
        xiaoxin.onRetestSubmit({
          runId: row.id, attempt: retest.attempt, result, usedHint: Boolean(retest.usedHint),
          coverage: coverageOf(retest), repeated: repeatedOf(retest),
        });
        if (result.passed) repo.completeTask(row);
        return { ...run, policy: xiaoxin.runPolicy(row.id) };
      })() });
    }));
  }
  const teacherBase = '/teacher/classes/:classId/learning-coach';
  router.use(teacherBase, requireRole('teacher'), (req, res, next) => {
    const id = Number(req.params.classId);
    if (!Number.isSafeInteger(id) || id < 1 || !teacherOwnsClass(db, req.user.id, id)) return res.status(404).json({ error: '班级不存在或无权访问' });
    req.coachClassId = id; next();
  });
  router.get(teacherBase, action((req, res) => {const id=experimentId(req);res.json({ ...repo.summary(req.coachClassId,null,id),challengeId:id,experiments:coachExperiments(),sources:repo.sources(req.coachClassId,id) });}));
  router.get(teacherBase + '/students/:studentId', action((req, res) => {
    const studentId = Number(req.params.studentId);
    const challengeId=experimentId(req),student = repo.summary(req.coachClassId, studentId,challengeId).students.find(s => s.id === studentId);
    if (!student) throw coachError('学生不在当前班级', 404);
    const rows = db.prepare('SELECT * FROM learning_coach_runs WHERE class_id=? AND owner_id=? AND challenge_id=? ORDER BY id DESC LIMIT 10').all(req.coachClassId, studentId,challengeId);
    res.json({ student, runs: rows.map(repo.view) });
  }));
  router.post(teacherBase + '/tasks', action((req, res) => {
    const ids = req.body?.studentIds, title = req.body?.title;
    if (!Array.isArray(ids) || !ids.length || ids.length > 150 || new Set(ids).size !== ids.length || !ids.every(Number.isSafeInteger)) throw coachError('请选择1至150名本班学生');
    if (typeof title !== 'string' || !title.trim() || title.length > 120) throw coachError('补练标题需要1至120字');
    const allowed = new Set(repo.summary(req.coachClassId).students.map(s => s.id));
    if (ids.some(id => !allowed.has(id))) throw coachError('学生不在当前班级', 404);
    const challengeId=coachExperiment(req.body.challengeId??'full-adder').id;
    res.status(201).json(repo.publishTasks(req.user.id, req.coachClassId, ids, title.trim(),challengeId));
  }));
  router.post(teacherBase + '/sources', action((req, res) => {
    const challengeId=coachExperiment(req.body?.challengeId??'full-adder').id;
    let source = COACH_SOURCES.find(item => item.id === req.body?.sourceId);
    if(source&&source.challengeId!==challengeId)throw coachError('课程依据与所选实验不匹配');
    if (!source) {
      if (!Number.isSafeInteger(req.body?.documentId) || req.body.documentId < 1 || !Number.isSafeInteger(req.body?.chunkId) || req.body.chunkId < 1) throw coachError('请选择有效的知识库文档和课程段落');
      const row = db.prepare(`SELECT d.title,d.original_name,c.id,c.chunk_index,c.page_no,c.content FROM kb_documents d JOIN kb_chunks c ON c.document_id=d.id WHERE d.student_id=? AND d.id=? AND c.id=?`).get(req.user.id, req.body?.documentId ?? -1, req.body?.chunkId ?? -1);
      if (!row) throw coachError('知识库段落不存在或不属于你的账号', 404);
      if (row.content.length > 1800) throw coachError('请选择1800字以内的课程段落');
      source = { id: `kb-${row.id}-${challengeId}`,challengeId, title: row.title, content: row.content, conceptId: `experiment:${challengeId}`, origin: `${row.original_name} · ${row.page_no ? `第${row.page_no}页` : `第${row.chunk_index + 1}段`}` };
    }
    if (req.body?.confirmed !== true) throw coachError('请确认该段内容适合所选实验教学并可用于本班讲解');
    if (repo.sources(req.coachClassId,challengeId).length >= 12 && !repo.sources(req.coachClassId,challengeId).some(s => s.id === source.id)) throw coachError('每个实验最多发布12条课程依据');
    repo.publishSource(req.user.id, req.coachClassId, source);
    // 班级发布快照在同一事务内推进版本：同内容重复发布不升版本，内容变化或撤回后重发才 +1。
    try {
      syncPublications({ db, classId: req.coachClassId, challengeId });
    } catch (error) {
      // 快照同步只影响第二阶段的资料引用；失败时回滚本次发布，避免正文与快照不一致。
      throw coachError(`课程依据发布失败：${error.message}`, 500);
    }
    res.json({ sources: repo.sources(req.coachClassId,challengeId) });
  }));
  router.get(teacherBase + '/export.csv', action((req, res) => {
    const data = repo.summary(req.coachClassId,null,experimentId(req));
    const columns = ['学生账号', '姓名', '诊断次数', '初次失败次数', '最高提示层级', '修正验证次数', '复测次数', '复测通过次数', '复测期间未请求提示的通过次数', '待完成补练', '已完成补练', '复测总耗时秒（包含停留与中断）'];
    const cell = value => '"' + String(value).replace(/^[=+@-]/, "'$&").replaceAll('"', '""') + '"';
    const rows = data.students.map(s => [s.username, res.locals.presentStudentName?.(s.displayName)??s.displayName, s.runs, s.initialFailures, s.hintLevel, s.repairChecks, s.retests, s.retestPasses, s.withoutRetestHints, s.activeTasks, s.completedTasks, s.retestSeconds]);
    res.set('Content-Disposition', 'attachment; filename="learning-coach-pilot.csv"').type('text/csv').send('\uFEFF' + [columns, ...rows].map(row => row.map(cell).join(',')).join('\r\n'));
  }));
  return router;
}
