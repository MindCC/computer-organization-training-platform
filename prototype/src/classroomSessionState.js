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

function sessionRemainingSeconds(snapshot, now) {
  if (snapshot?.session?.status === "ended") return 0;
  const serverRemaining = Number(snapshot?.remainingSeconds);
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
