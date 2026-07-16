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
