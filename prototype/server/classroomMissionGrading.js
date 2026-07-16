import { LEARNING_ITEMS } from "../src/platformLogic.js";
import { normalizeStudentAttemptPayload } from "./submissionValidation.js";

const MAX_RESULT_BYTES = 64 * 1024;
const MAX_EDGES = 256;
const MAX_EDGE_FIELD_LENGTH = 100;

export function gradeClassroomEvidence({ mission, stageIndex, payload, progress }) {
  const stage = mission?.stages?.[stageIndex];
  if (!stage) {
    throw classroomError("STAGE_MISMATCH", "课堂阶段不匹配", 409, false);
  }

  const serializedBytes = Buffer.byteLength(JSON.stringify(payload?.result ?? {}), "utf8");
  if (serializedBytes > MAX_RESULT_BYTES) {
    throw classroomError("SUBMISSION_TOO_LARGE", "提交证据超过 64 KB", 413, false);
  }

  if (stage.grading === "participation") {
    if (payload?.result?.completed !== true) {
      throw classroomError("INVALID_STAGE_EVIDENCE", "探索阶段缺少完成动作", 400, false);
    }
    const elapsedMinutes = Number(payload.result.elapsedMinutes ?? 0);
    if (!Number.isFinite(elapsedMinutes) || elapsedMinutes < 0 || elapsedMinutes > 240) {
      throw classroomError("INVALID_STAGE_EVIDENCE", "elapsedMinutes must be between 0 and 240", 400, false);
    }

    return {
      ok: true,
      challengeId: stage.challengeId,
      result: {
        score: 100,
        passed: true,
        errors: [],
        elapsedMinutes,
        completed: true,
      },
    };
  }

  const circuitEdges = normalizeCircuitEdges(payload?.result?.edges);
  if (!circuitEdges) {
    throw classroomError(
      "INVALID_STAGE_EVIDENCE",
      "电路证据必须包含不超过 256 条规范连线",
      400,
      false,
    );
  }

  const normalized = normalizeStudentAttemptPayload(
    {
      challengeId: stage.challengeId,
      result: { circuitEdges, elapsedMinutes: Number(payload.result.elapsedMinutes ?? 0) },
    },
    LEARNING_ITEMS,
    progress,
    true,
  );
  if (!normalized.ok) {
    throw classroomError("INVALID_STAGE_EVIDENCE", normalized.error, normalized.status ?? 400, false);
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

function normalizeCircuitEdges(edges) {
  if (!Array.isArray(edges) || edges.length > MAX_EDGES) return null;
  const normalized = [];
  for (const edge of edges) {
    const values = [
      edge?.from?.nodeId,
      edge?.from?.portId,
      edge?.to?.nodeId,
      edge?.to?.portId,
    ];
    if (!values.every(isBoundedIdentifier)) return null;
    normalized.push({
      from: { nodeId: values[0], portId: values[1] },
      to: { nodeId: values[2], portId: values[3] },
    });
  }
  return normalized;
}

function isBoundedIdentifier(value) {
  return typeof value === "string" && value.length > 0 && value.length <= MAX_EDGE_FIELD_LENGTH;
}
