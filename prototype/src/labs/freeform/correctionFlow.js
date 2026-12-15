/**
 * A20 · 订正与迁移的纯函数：首答保留、独立迁移另计、失败可手录。
 *
 * 口径：
 *   - 首答只读：订正写入新的 correction 记录，绝不覆盖 firstAnswer。
 *   - 独立迁移（变式）另计：迁移成绩单独记录，不回填原题。
 *   - 上传/识别失败时可手录，手录必须标记 source=a manual，并保留原始失败原因。
 */
export const CORRECTION_SOURCES = Object.freeze(["practice", "assignment", "demo", "experiment", "photo"]);

/** 记录一次订正：保留首答，追加订正链。 */
export function recordCorrection(entry = {}, correction = {}) {
  const problems = [];
  if (!entry || !entry.id) problems.push("缺少原题记录");
  if (entry?.firstAnswer == null) problems.push("缺少首答");
  if (correction.answer == null || String(correction.answer).trim() === "") problems.push("订正内容为空");
  if (!CORRECTION_SOURCES.includes(entry?.source)) problems.push(`来源非法：${entry?.source ?? "空"}`);
  if (problems.length) return { ok: false, problems, entry };
  const chain = Array.isArray(entry.corrections) ? entry.corrections : [];
  return {
    ok: true,
    problems: [],
    entry: {
      ...entry,
      firstAnswer: entry.firstAnswer, // 首答只读，永不覆盖
      corrections: [...chain, { ...correction, index: chain.length + 1, at: correction.at ?? null }],
      lastAnswer: correction.answer,
      corrected: true,
    },
  };
}

/** 独立迁移：变式题成绩单独记录，不与原题混算。 */
export function recordTransfer(entry = {}, transfer = {}) {
  const problems = [];
  if (!entry?.id) problems.push("缺少原题记录");
  if (transfer.score == null || !Number.isFinite(Number(transfer.score))) problems.push("迁移分数无效");
  if (problems.length) return { ok: false, problems, transfer: null };
  const previous = Array.isArray(entry.transfers) ? entry.transfers : [];
  return {
    ok: true,
    problems: [],
    transfer: { questionId: transfer.questionId ?? null, score: Number(transfer.score), independent: true, index: previous.length + 1 },
  };
}

/** 迁移成绩不计入原题：统计时只读 transfers，不写入 firstAnswer / corrections。 */
export function summarizeEntry(entry = {}) {
  const corrections = Array.isArray(entry.corrections) ? entry.corrections : [];
  const transfers = Array.isArray(entry.transfers) ? entry.transfers : [];
  return {
    firstAnswer: entry.firstAnswer ?? null,
    correctionCount: corrections.length,
    lastAnswer: entry.lastAnswer ?? entry.firstAnswer ?? null,
    transferCount: transfers.length,
    transferScores: transfers.map(item => item.score),
    corrected: corrections.length > 0,
    // 独立迁移另计：原题是否订正与迁移分数互不影响
    transferIndependent: true,
  };
}

/** 手录兜底：识别/上传失败时由学生手录，记录来源与失败原因，不伪造识别成功。 */
export function manualEntry({ reason = "", questionText = "", answer = "", source = "photo" } = {}) {
  const problems = [];
  if (!reason) problems.push("缺少失败原因");
  if (!String(questionText).trim()) problems.push("缺少题干");
  if (!String(answer).trim()) problems.push("缺少答案");
  if (!CORRECTION_SOURCES.includes(source)) problems.push("来源非法");
  if (problems.length) return { ok: false, problems, entry: null };
  return {
    ok: true,
    problems: [],
    entry: { source, questionText, answer, manual: true, manualReason: reason, createdAt: null },
  };
}

/** 订正后回到知识点再回来：只读入口不变（不改变记录结构），返回可复核的跳转描述。 */
export function knowledgePointJump(entry = {}, knowledgePointId = "") {
  if (!entry?.id) return { ok: false, reason: "缺少原题记录" };
  if (!knowledgePointId) return { ok: false, reason: "缺少知识点 ID" };
  return { ok: true, entryId: entry.id, knowledgePointId, keepsFirstAnswer: true };
}