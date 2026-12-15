/**
 * A22 · 成绩册计算核心（纯函数）。
 *
 * 权重：N1 课程论文 10%、N2 实验报告 20%、N3 平时作业 10%、N4 期中 10%、期末综合 50%。
 * 口径：
 *   - N2 取“按每次批改与反馈后的有效分等权平均”；重交不增加次数；真实零分保留。
 *   - 缺项（未批、缺交、缓考）单独保存为 missing，不删项自动重算比重；
 *     不能静默发布，先列待处理。
 *   - 示例：N1=80, N2 四次 70/80/90/100 → 85, N3=90, N4=75, 期末=82；
 *     总分 = 8 + 17 + 9 + 7.5 + 41 = 82.5。
 */
export const GRADEBOOK_WEIGHTS = Object.freeze({ n1: 0.10, n2: 0.20, n3: 0.10, n4: 0.10, final: 0.50 });

export const MISSING_REASONS = Object.freeze(["未批", "缺交", "缓考"]);

/** 单项有效分：排除重交的重复记录（同 attemptId 只取一次）。 */
export function effectiveReports(reports = []) {
  const byAttempt = new Map();
  for (const report of reports) {
    if (!report || report.attemptId == null) continue;
    if (!byAttempt.has(report.attemptId)) byAttempt.set(report.attemptId, report);
  }
  return [...byAttempt.values()].filter(report => report.score != null && Number.isFinite(Number(report.score)));
}

/** N2：每次有效批改等权平均；返回 { average, count, missing }。 */
export function n2Average(reports = []) {
  const effective = effectiveReports(reports);
  if (!effective.length) return { average: null, count: 0, missing: true };
  const sum = effective.reduce((total, report) => total + Number(report.score), 0);
  return { average: sum / effective.length, count: effective.length, missing: false };
}

/** 总分：缺项时返回 status: "incomplete" 与待处理列表，不重算比重。 */
export function computeTotal(scores = {}) {
  const missing = [];
  const parts = {};
  for (const key of ["n1", "n2", "n3", "n4", "final"]) {
    const score = scores[key];
    if (score == null || !Number.isFinite(Number(score))) {
      missing.push(key);
      parts[key] = null;
    } else {
      parts[key] = { score: Number(score), weighted: Number(score) * GRADEBOOK_WEIGHTS[key] };
    }
  }
  if (missing.length) {
    return { status: "incomplete", missing, parts, total: null };
  }
  const total = Object.values(parts).reduce((sum, part) => sum + part.weighted, 0);
  return { status: "complete", missing: [], parts, total: Math.round(total * 100) / 100 };
}

/** 缺失的 N2 报告项：只要有未批/缺交/缓考记录，N2 即缺。 */
export function n2Missing(reports = [], pending = []) {
  return pending.some(item => MISSING_REASONS.includes(item.reason)) || n2Average(reports).missing;
}

/** 发布闸门：缺项或未确认不允许发布；修改需原因；支持撤回到未发布。 */
export function canPublish(gradebook = {}) {
  if (gradebook.total?.status !== "complete") return { ok: false, reason: "成绩册存在缺项，先列待处理" };
  if (!gradebook.teacherConfirmed) return { ok: false, reason: "教师未确认" };
  return { ok: true, reason: "" };
}

export function publishRecord(gradebook = {}, reason = "") {
  const gate = canPublish(gradebook);
  if (!gate.ok) return { ok: false, reason: gate.reason, gradebook };
  return {
    ok: true,
    gradebook: { ...gradebook, published: true, publishedAt: new Date().toISOString(), changeReason: reason || "" },
  };
}

export function withdraw(gradebook = {}, reason = "") {
  if (!gradebook.published) return { ok: false, reason: "当前未发布", gradebook };
  return { ok: true, gradebook: { ...gradebook, published: false, changeReason: reason || "撤回" } };
}

/** 学生只读本人已发布记录。 */
export function visibleToStudent(gradebooks = [], studentId) {
  return gradebooks.filter(item => item.studentId === studentId && item.published === true);
}
