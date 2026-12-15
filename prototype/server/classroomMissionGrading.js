import { LEARNING_ITEMS } from "../src/platformLogic.js";
import { normalizeStudentAttemptPayload } from "./submissionValidation.js";
import { runSampleLesson } from "../src/labs/freeform/sampleLesson.js";

const MAX_RESULT_BYTES = 64 * 1024;
const MAX_EDGES = 256;


/** A12 样板课：服务端按 EDU16 复算，只采信可复算的证据字段。 */
export function gradeCpuSampleEvidence(stage, payload) {
  const evidence = payload?.evidence;
  if (!evidence || typeof evidence !== "object") {
    throw classroomError("INVALID_STAGE_EVIDENCE", "样板课证据缺失", 400, false);
  }
  const initialMemory = stage.initialMemory ?? { 16: 5, 17: 3, 18: 0, 19: 0 };
  const source = typeof evidence.source === "string" && evidence.source.length <= 200
    ? evidence.source
    : "LOAD 16\nADD 17\nSTORE 18\nHALT";
  let run;
  try {
    run = runSampleLesson({ source, memory: initialMemory });
  } catch {
    throw classroomError("INVALID_STAGE_EVIDENCE", "样板课程序或初值无效", 400, false);
  }
  const accSequence = run.boundaries.slice(0, 3).map(row => row.acc);
  const mem18 = run.state.memory[18];
  const mem19 = run.state.memory[19];
  const submitted = Array.isArray(evidence.accSequence) ? evidence.accSequence.slice(0, 3) : [];
  const accMatches = submitted.length === accSequence.length && submitted.every((value, index) => Number(value) === accSequence[index]);
  const memMatches = Number(evidence.mem18) === mem18;
  const faultCorrect = evidence.faultChoice === "address";
  const transferExpected = Number(initialMemory[17]) + Number(initialMemory[16]);
  const transferMatches = Number(evidence.transferAnswer) === transferExpected;
  const passed = accMatches && memMatches && faultCorrect && transferMatches;
  return {
    challengeId: stage.id,
    result: {
      score: passed ? 100 : 0,
      classroomPoints: passed ? 100 : 0,
      passed,
      errors: [
        ...(accMatches ? [] : [`ACC 序列应为 ${accSequence.join("、")}`]),
        ...(memMatches ? [] : [`M[18] 应为 ${mem18}`]),
        ...(faultCorrect ? [] : ["应选择「写地址错」"]),
        ...(transferMatches ? [] : [`独立迁移应为 ${transferExpected}`]),
      ],
      completed: true,
      recomputed: { accSequence, mem18, mem19 },
    },
  };
}

export function gradeClassroomEvidence({ mission, stageIndex, payload, progress }) {
  const stage = mission.stages[stageIndex];
  if (!stage) throw classroomError("STAGE_MISMATCH", "课堂阶段不匹配", 409, false);
  const serializedBytes = Buffer.byteLength(JSON.stringify(payload ?? {}), "utf8");
  if (serializedBytes > MAX_RESULT_BYTES) {
    throw classroomError("SUBMISSION_TOO_LARGE", "提交证据超过 64 KB", 413, false);
  }
  if (stage.type === "cpu-sample") {
    return gradeCpuSampleEvidence(stage, payload);
  }
  if (stage.grading === "participation") {
    if (payload?.result?.completed !== true) {
      throw classroomError("INVALID_STAGE_EVIDENCE", "探索阶段缺少完成动作", 400, false);
    }
    return {
      challengeId: stage.challengeId,
      result: { score: 0, classroomPoints: 100, passed: true, errors: [], elapsedMinutes: Number(payload.result.elapsedMinutes ?? 0), completed: true },
    };
  }
  const edges = payload?.result?.circuitEdges ?? payload?.result?.edges;
  if (!Array.isArray(edges) || edges.length > MAX_EDGES) {
    throw classroomError("INVALID_STAGE_EVIDENCE", "电路证据必须包含不超过 256 条规范连线", 400, false);
  }
  const normalized = normalizeStudentAttemptPayload(
    { challengeId: stage.challengeId, result: { ...payload.result, circuitEdges: edges } },
    LEARNING_ITEMS,
    progress,
    // The service has already checked the active mission and exact current stage.
    // Classroom order differs from ordinary course prerequisites (e.g. memory-address).
    true,
  );
  if (normalized.ok === false) {
    throw classroomError("INVALID_STAGE_EVIDENCE", normalized.error, normalized.status, false);
  }
  // Mission rewards measure completed activities; participation has no course grade.
  if (LEARNING_ITEMS.find((item) => item.id === stage.challengeId)?.grading === "participation") {
    normalized.result.classroomPoints = normalized.result.passed ? 100 : 0;
  }
  return normalized;
}

export function classroomError(code, message, status = 400, retryable = false) {
  const error = new Error(message);
  error.code = code;
  error.status = status;
  error.retryable = retryable;
  return error;
}
