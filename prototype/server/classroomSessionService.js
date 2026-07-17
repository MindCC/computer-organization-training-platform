import {
  getClassroomMission,
  validateClassroomSessionConfig,
} from "../src/shared/classroomMissionDefinitions.js";
import { getStudentProgress, recordStudentAttempt, teacherOwnsClass } from "./db.js";
import { classroomError, gradeClassroomEvidence } from "./classroomMissionGrading.js";
import { createClassroomSessionRepository } from "./classroomSessionRepository.js";

export const ALLOWED_TRANSITIONS = Object.freeze({
  draft: new Set(["live"]),
  live: new Set(["paused", "ended"]),
  paused: new Set(["live", "ended"]),
  ended: new Set(),
});

export function computeActiveSeconds(session, nowMs) {
  const stored = Number(session.accumulated_active_seconds ?? 0);
  if (session.status !== "live" || !session.active_started_at) return stored;
  return stored + Math.max(0, Math.floor((nowMs - Date.parse(session.active_started_at)) / 1000));
}

export function calculateRewards({
  stageScores,
  firstAttemptPasses,
  stageAttempts,
  streak,
  streakXpEarned,
  completedStageCount,
  passScore,
}) {
  const scoredStages = stageScores.filter((score) => Number.isFinite(score));
  const average = scoredStages.length
    ? scoredStages.reduce((sum, score) => sum + score, 0) / scoredStages.length
    : 0;
  const baseXp = scoredStages.reduce((sum, score) => sum + score, 0);
  const firstAttemptXp = firstAttemptPasses.filter(Boolean).length * 20;
  const resolvedStreakXp = Number.isFinite(Number(streakXpEarned))
    ? Number(streakXpEarned)
    : cumulativeStreakXp(streak);
  const allStagesPassed = Number(completedStageCount ?? scoredStages.length) >= 4;
  const stars = !allStagesPassed ? 0
    : average >= 95 && stageAttempts.every((attempts) => attempts <= 2) ? 3
    : average >= 90 ? 2
    : average >= passScore ? 1
    : 0;
  return { xp: baseXp + firstAttemptXp + resolvedStreakXp, stars, average: Math.round(average) };
}

export function calculateBadges(passedStageIds) {
  const passed = new Set(passedStageIds);
  return [
    ...(passed.has("components") ? ["部件识别者"] : []),
    ...(passed.has("instruction-data") && passed.has("data-flow") ? ["数据流侦探"] : []),
  ];
}

export function createClassroomSessionService({ db, now = () => Date.now() }) {
  const repository = createClassroomSessionRepository(db);

  return {
    createDraft,
    start,
    pause,
    resume,
    end,
    getStudentCurrent,
    enterStudent,
    submitAttempt,
    getTeacherCurrent,
    getTeacherOverview,
    getReport,
  };

  function createDraft({ teacherId, classId, config }) {
    if (!teacherOwnsClass(db, teacherId, classId)) {
      throw classroomError("CLASS_NOT_FOUND", "班级不存在", 404, false);
    }
    let normalized;
    try {
      normalized = validateClassroomSessionConfig(config);
    } catch (error) {
      throw classroomError("INVALID_SESSION_CONFIG", error.message, 400, false);
    }
    const mission = getClassroomMission(normalized.templateKey, normalized.templateVersion);
    return repository.createDraft({
      classId,
      teacherId,
      templateKey: normalized.templateKey,
      templateVersion: normalized.templateVersion,
      title: mission.title,
      durationMinutes: normalized.durationMinutes,
      passScore: normalized.passScore,
      allowMakeup: normalized.allowMakeup,
      configJson: JSON.stringify(normalized),
    });
  }

  function start({ teacherId, sessionId }) {
    const run = db.transaction(() => {
      let session = getOwnedSession(teacherId, sessionId);
      session = expireIfNeeded(session);
      assertTransition(session, "live");

      let conflicts = repository.findActiveConflictsForClass(session.class_id, session.id);
      const candidateSessionIds = new Set(conflicts.map((conflict) => Number(conflict.session_id)));
      for (const candidateSessionId of candidateSessionIds) {
        const candidate = repository.getById(candidateSessionId);
        if (candidate) expireIfNeeded(candidate);
      }
      conflicts = repository.findActiveConflictsForClass(session.class_id, session.id);
      if (conflicts.length > 0) throw activeSessionConflict(conflicts);

      const timestamp = nowIso();
      const transitioned = repository.transition(session.id, "draft", "live", {
        activeStartedAt: timestamp,
        accumulatedActiveSeconds: Number(session.accumulated_active_seconds ?? 0),
      });
      if (!transitioned) throw invalidTransition();
      db.prepare(`
        UPDATE classroom_sessions SET started_at = COALESCE(started_at, ?) WHERE id = ?
      `).run(timestamp, session.id);
      return repository.getById(session.id);
    });
    try {
      return run();
    } catch (error) {
      if (isActiveSessionConstraint(error)) {
        const session = getOwnedSession(teacherId, sessionId);
        throw activeSessionConflict(repository.findActiveConflictsForClass(
          session.class_id,
          session.id,
        ));
      }
      throw error;
    }
  }

  function pause({ teacherId, sessionId }) {
    let session = getOwnedSession(teacherId, sessionId);
    session = expireIfNeeded(session);
    assertTransition(session, "paused");
    const timestamp = nowIso();
    const transitioned = repository.transition(session.id, "live", "paused", {
      activeStartedAt: null,
      accumulatedActiveSeconds: computeActiveSeconds(session, now()),
      pausedAt: timestamp,
    });
    if (!transitioned) throw invalidTransition();
    return transitioned;
  }

  function resume({ teacherId, sessionId }) {
    let session = getOwnedSession(teacherId, sessionId);
    session = expireIfNeeded(session);
    assertTransition(session, "live");
    const transitioned = repository.transition(session.id, "paused", "live", {
      activeStartedAt: nowIso(),
      accumulatedActiveSeconds: Number(session.accumulated_active_seconds ?? 0),
      pausedAt: null,
    });
    if (!transitioned) throw invalidTransition();
    return transitioned;
  }

  function end({ teacherId, sessionId }) {
    let session = getOwnedSession(teacherId, sessionId);
    session = expireIfNeeded(session);
    assertTransition(session, "ended");
    return endSession(session);
  }

  function getStudentCurrent({ studentId }) {
    let session = repository.findCurrentForStudent(studentId);
    if (!session) {
      session = db.prepare(`
        SELECT cs.*
        FROM classroom_sessions cs
        JOIN class_members cm ON cm.class_id = cs.class_id
        JOIN student_session_states sss ON sss.session_id = cs.id AND sss.student_id = cm.student_id
        WHERE cm.student_id = ? AND cs.status = 'ended' AND cs.report_json IS NOT NULL
        ORDER BY cs.ended_at DESC, cs.id DESC LIMIT 1
      `).get(studentId) ?? null;
    }
    if (!session) return null;
    const current = expireIfNeeded(session);
    return buildStudentSession(current, studentId);
  }

  function enterStudent({ studentId, sessionId }) {
    let session = getStudentSession(studentId, sessionId);
    session = expireIfNeeded(session);
    if (session.status === "ended") {
      throw classroomError("SESSION_ENDED", "课堂已结束", 409, false);
    }
    if (!new Set(["live", "paused"]).has(session.status)) {
      throw classroomError("SESSION_NOT_LIVE", "课堂尚未开始", 409, false);
    }
    const state = repository.enterStudent(session.id, studentId);
    if (!state) throw classroomError("SESSION_NOT_FOUND", "课堂不存在", 404, false);
    return buildStudentSession(session, studentId, state);
  }

  function submitAttempt({ studentId, sessionId, clientSubmissionId, payload }) {
    const normalizedSubmissionId = String(clientSubmissionId ?? "").trim();
    if (!normalizedSubmissionId) {
      throw classroomError("CLIENT_SUBMISSION_ID_REQUIRED", "课堂提交需要 clientSubmissionId", 400, false);
    }

    return db.transaction(() => {
      const duplicate = repository.findDuplicateAttempt(studentId, normalizedSubmissionId);
      if (duplicate) {
        const duplicateSession = getStudentSession(studentId, duplicate.session_id);
        return buildSubmissionResponse({
          session: duplicateSession,
          studentId,
          progress: getStudentProgress(db, studentId),
          result: safeJson(duplicate.result_json, {}),
          duplicate: true,
        });
      }

      let session = sessionId == null
        ? repository.findCurrentForStudent(studentId)
        : getStudentSession(studentId, sessionId);
      if (!session) throw classroomError("SESSION_NOT_FOUND", "课堂不存在", 404, false);
      session = expireIfNeeded(session);

      if (session.status === "paused") {
        throw classroomError("SESSION_PAUSED", "教师已暂停课堂", 409, true);
      }
      if (session.status === "ended") {
        throw classroomError("SESSION_ENDED", "课堂已结束", 409, false);
      }
      if (session.status !== "live") {
        throw classroomError("SESSION_NOT_LIVE", "课堂尚未开始", 409, false);
      }

      let state = repository.getStudentState(session.id, studentId);
      if (!state) state = repository.enterStudent(session.id, studentId);
      if (!state) throw classroomError("SESSION_NOT_FOUND", "课堂不存在", 404, false);
      const mission = missionFor(session);
      const stageIndex = Number(state.current_stage_index ?? 0);
      const stage = mission.stages[stageIndex];
      if (!stage || String(payload?.challengeId ?? "") !== stage.challengeId) {
        throw classroomError("STAGE_MISMATCH", "课堂阶段不匹配", 409, false);
      }

      const progress = getStudentProgress(db, studentId);
      const graded = gradeClassroomEvidence({ mission, stageIndex, payload, progress });
      const nextProgress = recordStudentAttempt(db, studentId, graded.challengeId, graded.result, {
        inTransaction: true,
        sessionId: session.id,
        clientSubmissionId: normalizedSubmissionId,
      });

      const priorResult = normalizeResultState(safeJson(state.result_json, {}), mission.stages.length);
      priorResult.stageAttempts[stageIndex] += 1;
      const score = Number(graded.result.score ?? 0);
      const priorScore = Number(priorResult.stageScores[stageIndex]);
      priorResult.stageScores[stageIndex] = Number.isFinite(priorScore)
        ? Math.max(priorScore, score)
        : score;

      let nextStageIndex = stageIndex;
      let nextStatus = state.status === "not_started" ? "in_progress" : state.status;
      let streak = Number(state.streak ?? 0);
      let streakXpEarned = Number(priorResult.streakXpEarned ?? 0);
      if (graded.result.passed) {
        priorResult.firstAttemptPasses[stageIndex] = priorResult.stageAttempts[stageIndex] === 1;
        priorResult.passedStageIds = [...new Set([...priorResult.passedStageIds, stage.id])];
        nextStageIndex += 1;
        streak = Math.min(3, streak + 1);
        streakXpEarned += streakXpForLevel(streak);
        if (nextStageIndex >= mission.stages.length) nextStatus = "completed";
      } else {
        streak = 0;
      }
      priorResult.streakXpEarned = streakXpEarned;

      const rewards = calculateRewards({
        stageScores: priorResult.stageScores,
        firstAttemptPasses: priorResult.firstAttemptPasses,
        stageAttempts: priorResult.stageAttempts,
        streak,
        streakXpEarned,
        completedStageCount: priorResult.passedStageIds.length,
        passScore: Number(session.pass_score),
      });
      const resultState = {
        ...priorResult,
        badges: calculateBadges(priorResult.passedStageIds),
        average: rewards.average,
        lastResult: graded.result,
      };
      repository.updateStudentAfterAttempt({
        sessionId: session.id,
        studentId,
        status: nextStatus,
        currentStageIndex: nextStageIndex,
        xp: rewards.xp,
        stars: rewards.stars,
        streak,
        result: resultState,
        completedAt: nextStatus === "completed" ? nowIso() : null,
      });

      return buildSubmissionResponse({
        session: repository.getById(session.id),
        studentId,
        progress: nextProgress,
        result: graded.result,
        duplicate: false,
      });
    })();
  }

  function getTeacherCurrent({ teacherId, classId }) {
    if (!teacherOwnsClass(db, teacherId, classId)) {
      throw classroomError("CLASS_NOT_FOUND", "班级不存在", 404, false);
    }
    let session = repository.findCurrentForTeacherClass(teacherId, classId);
    if (session && new Set(["live", "paused"]).has(session.status)) {
      session = expireIfNeeded(session);
    }
    return session && session.status !== "ended" ? session : null;
  }

  function getTeacherOverview({ teacherId, sessionId }) {
    let session = getOwnedSession(teacherId, sessionId);
    session = expireIfNeeded(session);
    const overview = repository.getOverview(session.id);
    return {
      session: overview.session,
      mission: missionFor(overview.session),
      remainingSeconds: remainingSeconds(overview.session),
      students: overview.students.map(serializeStudentState),
    };
  }

  function getReport({ teacherId, sessionId }) {
    let session = getOwnedSession(teacherId, sessionId);
    session = expireIfNeeded(session);
    if (!session.report_json) {
      throw classroomError("SESSION_NOT_ENDED", "课堂尚未结束", 409, false);
    }
    return safeJson(session.report_json, null);
  }

  function expireIfNeeded(session) {
    if (!session || !new Set(["live", "paused"]).has(session.status)) return session;
    if (computeActiveSeconds(session, now()) < Number(session.duration_minutes) * 60) return session;
    return endSession(session).session;
  }

  function endSession(session) {
    return db.transaction(() => {
      const fresh = repository.getById(session.id);
      if (fresh.status === "ended" && fresh.report_json) {
        return { session: fresh, report: safeJson(fresh.report_json, null) };
      }
      if (!ALLOWED_TRANSITIONS[fresh.status]?.has("ended")) throw invalidTransition();
      const endedAt = nowIso();
      const activeSeconds = computeActiveSeconds(fresh, now());
      const before = repository.getOverview(fresh.id);
      for (const row of before.students) {
        const frozen = freezeStudentResult(row, missionFor(fresh));
        db.prepare(`
          UPDATE student_session_states
          SET result_json = ?, updated_at = CURRENT_TIMESTAMP
          WHERE session_id = ? AND student_id = ?
        `).run(JSON.stringify(frozen), fresh.id, row.student_id);
      }
      const transitioned = repository.transition(fresh.id, fresh.status, "ended", {
        activeStartedAt: null,
        accumulatedActiveSeconds: activeSeconds,
        pausedAt: fresh.paused_at,
        endedAt,
      });
      if (!transitioned) throw invalidTransition();
      const report = buildReport(repository.getOverview(fresh.id), missionFor(fresh));
      const frozenSession = repository.freezeReport(fresh.id, report);
      return { session: frozenSession, report };
    })();
  }

  function getOwnedSession(teacherId, sessionId) {
    const session = repository.getById(sessionId);
    if (!session || Number(session.teacher_id) !== Number(teacherId)) {
      throw classroomError("SESSION_NOT_FOUND", "课堂不存在", 404, false);
    }
    return session;
  }

  function getStudentSession(studentId, sessionId) {
    const session = repository.getById(sessionId);
    if (!session || !isClassMember(session.class_id, studentId)) {
      throw classroomError("SESSION_NOT_FOUND", "课堂不存在", 404, false);
    }
    return session;
  }

  function isClassMember(classId, studentId) {
    return Boolean(db.prepare(`
      SELECT 1 FROM class_members WHERE class_id = ? AND student_id = ?
    `).get(classId, studentId));
  }

  function buildStudentSession(session, studentId, state = repository.getStudentState(session.id, studentId)) {
    return {
      session,
      mission: missionFor(session),
      state: state ? serializeStudentState(state) : null,
      remainingSeconds: remainingSeconds(session),
    };
  }

  function buildSubmissionResponse({ session, studentId, progress, result, duplicate }) {
    return {
      progress,
      result,
      duplicate,
      classroomSession: buildStudentSession(session, studentId),
    };
  }

  function missionFor(session) {
    return getClassroomMission(session.template_key, Number(session.template_version));
  }

  function remainingSeconds(session) {
    return Math.max(0, Number(session.duration_minutes) * 60 - computeActiveSeconds(session, now()));
  }

  function nowIso() {
    return new Date(now()).toISOString();
  }
}

function assertTransition(session, nextStatus) {
  if (!ALLOWED_TRANSITIONS[session.status]?.has(nextStatus)) throw invalidTransition();
}

function invalidTransition() {
  return classroomError("INVALID_SESSION_TRANSITION", "不允许的课堂状态转换", 409, false);
}
function activeSessionConflict(conflicts) {
  const error = classroomError("ACTIVE_SESSION_CONFLICT", "Students already belong to an active classroom session", 409, false);
  error.conflicts = conflicts;
  return error;
}

function isActiveSessionConstraint(error) {
  return String(error?.code ?? "").startsWith("SQLITE_CONSTRAINT")
    && /classroom_sessions\.class_id|idx_active_session_per_class/.test(String(error?.message ?? ""));
}

function cumulativeStreakXp(streak) {
  return [10, 20, 30]
    .slice(0, Math.max(0, Math.min(3, Number(streak) || 0)))
    .reduce((sum, value) => sum + value, 0);
}

function streakXpForLevel(streak) {
  return [10, 20, 30][Math.max(0, Math.min(3, Number(streak) || 0)) - 1] ?? 0;
}

function normalizeResultState(result, stageCount) {
  return {
    stageScores: normalizeArray(result.stageScores, stageCount, null),
    stageAttempts: normalizeArray(result.stageAttempts, stageCount, 0).map((value) => Number(value) || 0),
    firstAttemptPasses: normalizeArray(result.firstAttemptPasses, stageCount, false).map(Boolean),
    streakXpEarned: Math.max(0, Number(result.streakXpEarned) || 0),
    passedStageIds: Array.isArray(result.passedStageIds) ? result.passedStageIds.map(String) : [],
  };
}

function normalizeArray(value, length, fallback) {
  return Array.from({ length }, (_, index) => Array.isArray(value) && index < value.length ? value[index] : fallback);
}

function serializeStudentState(row) {
  return { ...row, result: safeJson(row.result_json, null) };
}

function freezeStudentResult(row, mission) {
  const state = normalizeResultState(safeJson(row.result_json, {}), mission.stages.length);
  const badges = calculateBadges(state.passedStageIds);
  return {
    ...state,
    status: row.status,
    currentStageIndex: Number(row.current_stage_index),
    xp: Number(row.xp),
    stars: Number(row.stars),
    streak: Number(row.streak),
    badges,
    average: averageScore(state.stageScores),
  };
}

function buildReport(overview, mission) {
  const students = overview.students.map((row) => ({
    studentId: Number(row.student_id),
    displayName: row.display_name,
    username: row.username,
    status: row.status,
    currentStageIndex: Number(row.current_stage_index),
    xp: Number(row.xp),
    stars: Number(row.stars),
    streak: Number(row.streak),
    result: safeJson(row.result_json, {}),
  }));
  const averages = students.map((student) => Number(student.result.average)).filter(Number.isFinite);
  return {
    sessionId: Number(overview.session.id),
    title: overview.session.title,
    endedAt: overview.session.ended_at,
    activeSeconds: Number(overview.session.accumulated_active_seconds),
    studentCount: students.length,
    completedStudents: students.filter((student) => student.status === "completed").length,
    averageScore: averages.length ? Math.round(averages.reduce((sum, score) => sum + score, 0) / averages.length) : 0,
    starDistribution: Object.fromEntries([0, 1, 2, 3].map((stars) => [stars, students.filter((student) => student.stars === stars).length])),
    stages: mission.stages.map((stage) => ({
      id: stage.id,
      challengeId: stage.challengeId,
      passedStudents: students.filter((student) => student.result.passedStageIds?.includes(stage.id)).length,
    })),
    students,
  };
}

function averageScore(scores) {
  const completed = scores.filter(Number.isFinite);
  return completed.length ? Math.round(completed.reduce((sum, score) => sum + score, 0) / completed.length) : 0;
}

function safeJson(value, fallback) {
  if (value == null) return fallback;
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}
