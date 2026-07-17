export function pendingSubmissionKey({ userId, sessionId, stageId }) {
  return `classroom:pending:${userId}:${sessionId}:${stageId}`;
}

export function readPendingSubmission(storage, key) {
  if (!storage || !key) return null;
  const serialized = storage.getItem(key);
  if (serialized == null) return null;
  try {
    const value = JSON.parse(serialized);
    if (
      value
      && typeof value === "object"
      && typeof value.clientSubmissionId === "string"
      && value.clientSubmissionId.length > 0
      && value.payload
      && typeof value.payload === "object"
    ) {
      return value;
    }
  } catch {
    // Invalid local data is not a server-confirmed submission and cannot be retried safely.
  }
  storage.removeItem(key);
  return null;
}

export function writePendingSubmission(storage, key, payload) {
  storage.setItem(key, JSON.stringify(payload));
}

export function clearPendingSubmission(storage, key) {
  storage.removeItem(key);
}

export async function submitPendingSubmission({ storage, key, request, submit }) {
  let pending = readPendingSubmission(storage, key);
  if (!pending) {
    pending = request;
    writePendingSubmission(storage, key, pending);
  }
  const result = await submit(pending);
  clearPendingSubmission(storage, key);
  return result;
}

export function buildClassroomViewModel(snapshot, now = Date.now()) {
  const session = snapshot?.session ?? null;
  if (!session) {
    return {
      hasSession: false,
      session: null,
      mission: null,
      studentState: null,
      status: "none",
      currentStageIndex: null,
      currentStage: null,
      remainingSeconds: 0,
      canEnter: false,
      canRun: false,
      canSubmit: false,
      preserveCanvas: false,
      settlement: null,
    };
  }

  const mission = snapshot?.mission ?? null;
  const studentState = snapshot?.studentState ?? null;
  const currentStageIndex = normalizeStageIndex(studentState?.current_stage_index);
  const currentStage = mission?.stages?.[currentStageIndex] ?? null;
  const currentMission = currentStage ? {
    title: mission?.title ?? "\u8bfe\u5802\u4efb\u52a1",
    stageTitle: currentStage.title,
    challengeId: currentStage.challengeId,
  } : null;
  const routeStages = buildRouteStages(mission?.stages, currentStageIndex, studentState?.status);
  const status = session.status ?? "draft";
  const isLive = status === "live";
  const isPaused = status === "paused";
  const isEnded = status === "ended";
  const hasStarted = studentState?.status === "in_progress";

  return {
    hasSession: true,
    session,
    mission,
    studentState,
    status,
    currentStageIndex,
    currentStage,
    remainingSeconds: sessionRemainingSeconds(snapshot, now),
    currentMission,
    routeStages,
    canEnter: !isEnded && (isLive || isPaused) && studentState?.status === "not_started",
    canRun: isLive && hasStarted && currentStage !== null,
    canSubmit: isLive && hasStarted && currentStage !== null,
    preserveCanvas: isPaused,
    settlement: isEnded ? studentState?.result ?? null : null,
  };
}

function normalizeStageIndex(value) {
  const index = Number(value);
  return Number.isInteger(index) && index >= 0 ? index : 0;
}

function buildRouteStages(stages = [], currentStageIndex, studentStatus) {
  return stages.map((stage, index) => {
    let status = "locked";
    if (index < currentStageIndex) status = "completed";
    if (index === currentStageIndex && studentStatus === "in_progress") status = "current";
    if (index === currentStageIndex && studentStatus === "not_started") status = "available";

    const previousTitle = stages[index - 1]?.title;
    return {
      ...stage,
      status,
      prerequisite: status === "locked" && previousTitle
        ? `\u5b8c\u6210\u201c${previousTitle}\u201d\u540e\u89e3\u9501`
        : null,
    };
  });
}

function sessionRemainingSeconds(snapshot, now) {
  if (snapshot?.session?.status === "ended") return 0;
  const serverRemaining = Number(snapshot?.session?.remaining_seconds);
  if (Number.isFinite(serverRemaining)) return Math.max(0, Math.floor(serverRemaining));

  const session = snapshot?.session ?? {};
  const total = Number(session.duration_minutes) * 60;
  if (!Number.isFinite(total)) return 0;
  let active = Number(session.accumulated_active_seconds ?? 0);
  if (!Number.isFinite(active)) active = 0;

  if (session.status === "live" && session.active_started_at) {
    const activeStartedAt = Date.parse(session.active_started_at);
    if (Number.isFinite(activeStartedAt)) {
      active += Math.max(0, Math.floor((now - activeStartedAt) / 1_000));
    }
  }
  return Math.max(0, Math.floor(total - active));
}

const TEACHER_STALE_AFTER_MS = 45_000;
const STUDENT_INACTIVE_AFTER_MS = 15 * 60_000;

export function buildTeacherSessionViewModel(state = {}, now = Date.now()) {
  const overview = state.overview ?? null;
  const report = state.report ?? null;
  const session = state.selectedSession
    ? { ...(overview?.session ?? {}), ...state.selectedSession }
    : overview?.session ?? null;
  const status = session?.status ?? "none";
  const mission = overview?.mission ?? null;
  const stages = Array.isArray(mission?.stages) ? mission.stages : [];
  const students = normalizeTeacherStudents(overview?.students, stages, now);
  const summary = students.reduce((counts, student) => {
    counts.studentCount += 1;
    if (student.group === "not_started") counts.notStarted += 1;
    if (student.group === "in_progress") counts.inProgress += 1;
    if (student.group === "completed") counts.completed += 1;
    if (student.group === "needs_help") counts.needsHelp += 1;
    return counts;
  }, emptyTeacherSummary());
  const lastUpdatedAt = normalizeDateValue(state.lastUpdatedAt);
  const updatedTime = lastUpdatedAt ? Date.parse(lastUpdatedAt) : Number.NaN;
  const errorMessage = typeof state.error?.message === "string" ? state.error.message : state.error ? String(state.error) : null;
  const isStale = Boolean(overview && (errorMessage || !Number.isFinite(updatedTime) || Math.max(0, now - updatedTime) > TEACHER_STALE_AFTER_MS));
  const stageBuckets = stages.map((stage, index) => {
    const counts = students.reduce((bucket, student) => {
      const classification = classifyStudentAtStage(student, index);
      bucket[classification] += 1;
      return bucket;
    }, { notStarted: 0, inProgress: 0, completed: 0, needsHelp: 0 });
    return {
      id: String(stage?.id ?? `stage-${index + 1}`),
      title: stage?.title ?? `阶段 ${index + 1}`,
      challengeId: stage?.challengeId ?? null,
      students: students.length,
      ...counts,
    };
  });
  return {
    hasSession: Boolean(session), status, session, mission,
    remainingSeconds: nonNegativeInteger(overview?.remainingSeconds), lastUpdatedAt, isStale,
    staleMessage: isStale ? errorMessage ? `刷新失败，正在显示最后一次课堂数据：${errorMessage}` : "课堂数据可能已过期，正在显示最后一次课堂数据" : null,
    summary, stageBuckets, alerts: buildTeacherAlerts(students, stageBuckets), students,
    controls: teacherControls(status), endedReport: status === "ended" ? normalizeEndedReport(report) : null,
  };
}

function normalizeTeacherStudents(value, stages, now) {
  if (!Array.isArray(value)) return [];
  return value.map((row, index) => {
    const result = row?.result && typeof row.result === "object" ? row.result : {};
    const attempts = Array.isArray(result.stageAttempts) ? result.stageAttempts : [];
    const currentStageIndex = nonNegativeInteger(row?.current_stage_index ?? row?.currentStageIndex);
    const stageIndex = stages.length > 0 ? Math.min(row?.status === "completed" ? stages.length - 1 : currentStageIndex, stages.length - 1) : currentStageIndex;
    const stage = stages[stageIndex] ?? null;
    const repeatedErrorCount = Math.max(0, nonNegativeInteger(attempts[stageIndex]) - 1);
    const lastActivityAt = normalizeDateValue(row?.last_activity_at ?? row?.lastActivityAt ?? row?.updated_at ?? row?.updatedAt);
    const activityTime = lastActivityAt ? Date.parse(lastActivityAt) : Number.NaN;
    const inactive = row?.status === "in_progress" && Number.isFinite(activityTime) && Math.max(0, now - activityTime) >= STUDENT_INACTIVE_AFTER_MS;
    const group = row?.status === "completed" ? "completed" : row?.status === "not_started" ? "not_started" : repeatedErrorCount >= 2 || inactive ? "needs_help" : "in_progress";
    return {
      studentId: Number.isFinite(Number(row?.student_id ?? row?.studentId)) ? Number(row?.student_id ?? row?.studentId) : index,
      displayName: row?.display_name ?? row?.displayName ?? "未命名学生", username: row?.username ?? null,
      group, stateText: teacherStudentStateText(group), stageIndex, stageId: stage?.id ?? null,
      stageTitle: stage?.title ?? (stages.length ? "暂无" : `阶段 ${stageIndex + 1}`), lastActivityAt,
      repeatedErrorCount, repeatedErrorText: repeatedErrorCount > 0 ? `当前阶段重复 ${repeatedErrorCount} 次` : "无重复错误",
      inactive, result, detail: { eventTrail: null, firstError: null, hintLevel: null, latestSubmission: null },
    };
  });
}

function buildTeacherAlerts(students, stageBuckets) {
  const alerts = [];
  for (const student of students) {
    if (student.repeatedErrorCount >= 2) alerts.push({ id: `repeated-${student.studentId}`, type: "repeated_error", studentId: student.studentId, title: `${student.displayName} 出现重复错误`, detail: student.repeatedErrorText });
    if (student.inactive) alerts.push({ id: `inactive-${student.studentId}`, type: "inactive", studentId: student.studentId, title: `${student.displayName} 长时间无活动`, detail: student.lastActivityAt ?? "暂无活动记录" });
  }
  const busiest = [...stageBuckets].sort((left, right) => right.needsHelp - left.needsHelp)[0];
  if (busiest?.needsHelp >= 2) alerts.push({ id: `bottleneck-${busiest.id}`, type: "bottleneck", studentId: null, title: `${busiest.title} 出现集中卡点`, detail: `${busiest.needsHelp} 名学生需要帮助` });
  return alerts;
}

function classifyStudentAtStage(student, stageIndex) {
  if (student.group === "completed") return "completed";
  if (stageIndex < student.stageIndex) return "completed";
  if (stageIndex > student.stageIndex) return "notStarted";
  if (student.group === "not_started") return "notStarted";
  if (student.group === "needs_help") return "needsHelp";
  return "inProgress";
}

function normalizeEndedReport(report) {
  if (!report || typeof report !== "object") return null;
  const studentCount = nonNegativeInteger(report.studentCount);
  const stages = Array.isArray(report.stages) ? report.stages.map((stage, index) => ({ id: String(stage?.id ?? `stage-${index + 1}`), challengeId: stage?.challengeId ?? null, passedStudents: nonNegativeInteger(stage?.passedStudents), studentCount })) : [];
  return {
    title: report.title ?? "课堂报告", endedAt: normalizeDateValue(report.endedAt), activeSeconds: nonNegativeInteger(report.activeSeconds),
    studentCount, completedStudents: nonNegativeInteger(report.completedStudents), averageScore: nonNegativeInteger(report.averageScore),
    starDistribution: [0, 1, 2, 3].map((stars) => ({ stars, students: nonNegativeInteger(report.starDistribution?.[stars]) })),
    stages, weakSpots: [...stages].sort((left, right) => left.passedStudents - right.passedStudents),
    students: Array.isArray(report.students) ? report.students.map((student, index) => ({
      studentId: Number.isFinite(Number(student?.studentId)) ? Number(student.studentId) : index,
      displayName: student?.displayName ?? "未命名学生", status: student?.status ?? "not_started",
      currentStageIndex: nonNegativeInteger(student?.currentStageIndex), stars: nonNegativeInteger(student?.stars), average: nonNegativeInteger(student?.result?.average),
    })) : [],
  };
}

function teacherControls(status) {
  return { canStart: status === "draft", canPause: status === "live", canResume: status === "paused", canEnd: status === "live" || status === "paused" };
}
function teacherStudentStateText(group) {
  return { not_started: "未进入", in_progress: "进行中", completed: "已完成", needs_help: "需帮助" }[group] ?? "暂无";
}
function emptyTeacherSummary() {
  return { studentCount: 0, notStarted: 0, inProgress: 0, completed: 0, needsHelp: 0 };
}
function nonNegativeInteger(value) {
  const number = Number(value); return Number.isFinite(number) ? Math.max(0, Math.floor(number)) : 0;
}
function normalizeDateValue(value) {
  return typeof value === "string" && Number.isFinite(Date.parse(value)) ? value : null;
}

const AUTOMATIC_RETRY_BLOCKED_CODES = new Set([
  "SESSION_PAUSED",
  "SESSION_ENDED",
  "STAGE_MISMATCH",
]);

export function shouldAutoRetryPending(error) {
  if (AUTOMATIC_RETRY_BLOCKED_CODES.has(error?.code)) return false;
  if (error?.name === "TypeError") return true;
  return error?.retryable === true;
}

export function createLatestRequestGuard() {
  let revision = 0;
  return {
    begin() {
      revision += 1;
      return revision;
    },
    invalidate() {
      revision += 1;
    },
    isCurrent(token) {
      return token === revision;
    },
  };
}

export function createSingleFlight() {
  let current = null;
  return {
    run(operation) {
      if (current) return current;
      const promise = Promise.resolve().then(operation);
      const tracked = promise.finally(() => {
        if (current === tracked) current = null;
      });
      current = tracked;
      return tracked;
    },
  };
}

export function createScopeLifecycle() {
  let values = null;
  let token = 0;
  return {
    enter(nextValues) {
      const normalized = Array.from(nextValues);
      const changed = values === null
        || normalized.length !== values.length
        || normalized.some((value, index) => !Object.is(value, values[index]));
      if (changed) {
        values = normalized;
        token += 1;
      }
      return { changed, token };
    },
    invalidate() {
      token += 1;
      return token;
    },
    restore(candidate) {
      token = candidate;
      return token;
    },
    isCurrent(candidate) {
      return candidate === token;
    },
  };
}

export function scopeClassroomState(state, stateToken, currentToken) {
  if (stateToken === currentToken) return state;
  return {
    snapshot: null,
    loading: false,
    isSubmitting: false,
    loadError: null,
    lastUpdatedAt: null,
  };
}

export function submissionContext(snapshot, userId) {
  const viewModel = buildClassroomViewModel(snapshot);
  const sessionId = snapshot?.session?.id;
  const stageId = viewModel.currentStage?.id;
  if (!viewModel.canSubmit || userId == null || sessionId == null || !stageId) return null;
  return {
    key: pendingSubmissionKey({ userId, sessionId, stageId }),
    sessionId,
    stageId,
  };
}

export function reconcilePendingSubmission({
  snapshot,
  userId,
  storage,
  activeKey = null,
  activeRequest = null,
}) {
  const context = submissionContext(snapshot, userId);
  if (!context) return { key: null, request: null };
  const request = activeKey === context.key && activeRequest
    ? activeRequest
    : readPendingSubmission(storage, context.key);
  return { key: request ? context.key : null, request: request ?? null };
}

export function canRetryPendingSubmission({ enabled, snapshot, userId, key, request }) {
  const context = enabled ? submissionContext(snapshot, userId) : null;
  return Boolean(context && request && key === context.key);
}

export function scopeTeacherSessionState(state, stateClassId, currentClassId) {
  if (Object.is(stateClassId, currentClassId)) return state;
  return {
    selectedSession: null,
    overview: null,
    report: null,
    loading: false,
    error: null,
    lastUpdatedAt: null,
  };
}

export function teacherRequestScopeMatches(expected, current) {
  const expectedSessionId = Number(expected?.sessionId);
  const expectedSelectionId = Number(expected?.selectedSessionId);
  return Number.isFinite(expectedSessionId)
    && expectedSessionId === expectedSelectionId
    && Object.is(expected?.classId, current?.classId)
    && expectedSessionId === Number(current?.sessionId)
    && expectedSessionId === Number(current?.selectedSessionId);
}

export function stableMutationKey(value) {
  return JSON.stringify(sortForStableKey(value));
}

export function createKeyedMutationQueue() {
  let tail = Promise.resolve();
  let tailEntry = null;
  return {
    run(key, operation) {
      if (tailEntry?.key === key) return tailEntry.promise;
      const promise = tail.then(operation, operation);
      const tracked = promise.finally(() => {
        if (tailEntry?.promise === tracked) tailEntry = null;
      });
      tailEntry = { key, promise: tracked };
      tail = tracked.then(() => undefined, () => undefined);
      return tracked;
    },
  };
}

function sortForStableKey(value) {
  if (Array.isArray(value)) return value.map(sortForStableKey);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.keys(value).sort().map((key) => [key, sortForStableKey(value[key])]),
  );
}

export function restoreEffectScope(scopeRef, renderToken, lifecycle = null) {
  scopeRef.current = renderToken;
  lifecycle?.restore(renderToken);
}
