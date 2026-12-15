/**
 * A19 · 课堂与项目的判定纯函数（不改服务端课堂状态机）。
 *
 * 覆盖验收口径：两班交替不串班、暂停后重连不丢进度、任务撤回后不能再交旧任务、
 * 个人补交与小组分工的解释各自独立。
 */
export const SESSION_STATES = Object.freeze({ draft: "draft", live: "live", paused: "paused", ended: "ended" });

/** 两班交替：切班后只能看到当前班的课堂，上一班的在途会话必须显式结束或保持原班。 */
export function resolveClassSession(sessions = [], classId) {
  const inClass = sessions.filter(session => String(session.classId) === String(classId));
  const live = inClass.find(session => session.state === SESSION_STATES.live) ?? null;
  const paused = inClass.find(session => session.state === SESSION_STATES.paused) ?? null;
  return {
    classId,
    live,
    paused,
    visible: Boolean(live || paused),
    otherClassLive: sessions.filter(session => String(session.classId) !== String(classId) && session.state === SESSION_STATES.live).map(session => session.classId),
  };
}

/** 同时只能有一个进行中的课堂：跨班并发冲突要显式报出，不静默顶替。 */
export function crossClassConflict(sessions = []) {
  const live = sessions.filter(session => session.state === SESSION_STATES.live);
  if (live.length <= 1) return { ok: true, conflict: null };
  return { ok: false, conflict: { classIds: [...new Set(live.map(session => session.classId))], reason: "同一教师已有进行中的课堂，先结束再发布" } };
}

/** 暂停后重连：保留已有进度，只允许继续，不重复计分。 */
export function reconnectPlan(session = {}, progress = {}) {
  if (session.state !== SESSION_STATES.paused) return { ok: false, reason: "课堂不在暂停状态" };
  return {
    ok: true,
    resumeFrom: progress.stageIndex ?? 0,
    keepAttempts: progress.attempts ?? 0,
    reScore: false,
    note: "重连后从上次环节继续，已计分的尝试不重复计分",
  };
}

/** 任务撤回：撤回后旧任务不可再交，已提交记录保留为历史。 */
export function withdrawTaskGate(task = {}, session = {}) {
  const withdrawn = task.withdrawn === true || session.state === SESSION_STATES.ended;
  if (withdrawn) {
    return { ok: false, reason: "任务已撤回，不能再提交", keepsHistory: true };
  }
  return { ok: true, reason: "", keepsHistory: true };
}

/** 个人补交：个人成绩与小组分工解释分开记，不互相覆盖。 */
export function recordPersonalSubmission(entry = {}, submission = {}) {
  const problems = [];
  if (!entry.studentId) problems.push("缺少学生");
  if (!entry.groupId) problems.push("缺少小组");
  if (submission.answer == null || String(submission.answer).trim() === "") problems.push("补交内容为空");
  if (problems.length) return { ok: false, problems };
  const personal = Array.isArray(entry.personalSubmissions) ? entry.personalSubmissions : [];
  return {
    ok: true,
    problems: [],
    entry: {
      ...entry,
      personalSubmissions: [...personal, { answer: submission.answer, at: submission.at ?? null, index: personal.length + 1 }],
      groupContribution: entry.groupContribution ?? null,
      personalIndependent: true,
    },
  };
}

/** 分组与个人成绩分离展示：小组分不覆盖个人补交，反之亦然。 */
export function separateGroupAndPersonal(entry = {}) {
  return {
    groupScore: entry.groupScore ?? null,
    personalScores: (entry.personalSubmissions ?? []).map(item => item.answer),
    contribution: entry.groupContribution ?? "",
    combiningRule: "小组分与个人补交各自记录，汇总时按课程配置分别计权，互不覆盖",
  };
}