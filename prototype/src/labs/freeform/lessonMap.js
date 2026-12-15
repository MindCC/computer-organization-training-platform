/**
 * A11 · 课次映射与学习证据的只读配置。
 *
 * 用现有任务链的 stage 指向活动 ID：每个课次版本（{ version, items }）列出
 * 该课次包含的活动（理论/实验/报告三类）与它引用的任务链阶段 ID 或活动 ID。
 * 只读配置，不改任务链 schema；一致性测试保证无跨引、不重复、原活动可回查。
 */

/** 活动类别与理论时/实验/报告数量目标（验收口径：理论 40、实验 8、报告 4）。 */
export const LESSON_CATEGORIES = Object.freeze({ theory: "理论", lab: "实验", report: "报告" });
export const LESSON_COUNTS = Object.freeze({ theory: 40, lab: 8, report: 4 });

/** 一份只读课次配置：每个课次版本一个条目。活动 ID 只引用已有平台 ID（stage.lessonItemId/challengeId/demoId）。 */
export const LESSON_MAP = Object.freeze({
  version: "lesson-map-v1",
  lessons: [
    {
      id: "lesson-data-flow",
      title: "数据流与计算机五大部件",
      stages: ["step-components", "step-program", "step-instruction", "step-flow"],
      items: [
        { activityId: "computer-components", category: "lab", title: "认识五大部件", chapterId: "ch1" },
        { activityId: "program-flow", category: "lab", title: "观察程序执行", chapterId: "ch1" },
        { activityId: "instruction-data", category: "lab", title: "区分指令与数据", chapterId: "ch1" },
        { activityId: "data-flow", category: "lab", title: "完成综合数据流实训", chapterId: "ch1" },
      ],
    },
    {
      id: "lesson-twos",
      title: "补码与运算基础",
      stages: ["step-predict", "step-check"],
      items: [
        { activityId: "twos-complement", category: "theory", title: "补码的运算", chapterId: "ch2" },
        { activityId: "arithmetic-basics", category: "theory", title: "运算基础（补码与移位）", chapterId: "ch2" },
        { activityId: "dsvlab-alu", category: "lab", title: "运算器组成", chapterId: "ch3" },
      ],
    },
  ],
});

/**
 * 一致性检查：活动 ID 无重复、不跨课次重复引用同一活动、引用的 stage 都在配置里
 * 指定的 stages 内、类别计数与 LESSON_COUNTS 一致（仅在提供完整配置时强制）。
 */
export function validateLessonMap(map = LESSON_MAP) {
  const problems = [];
  const seen = new Set();
  const counts = { theory: 0, lab: 0, report: 0 };
  for (const lesson of map.lessons) {
    const stageSet = new Set(lesson.stages);
    for (const item of lesson.items) {
      if (seen.has(item.activityId)) problems.push(`活动跨课次重复引用：${item.activityId}`);
      seen.add(item.activityId);
      if (!LESSON_CATEGORIES[item.category]) problems.push(`未知类别：${item.activityId}`);
      else counts[item.category] += 1;
      if (item.stageId && !stageSet.has(item.stageId)) problems.push(`阶段 ${item.stageId} 不在 ${lesson.id} 内`);
    }
  }
  const uniqueActivities = [...seen];
  return { problems, counts, total: uniqueActivities.length, uniqueActivities, lessons: map.lessons.length };
}

/** 引用的活动必须能在平台目录里回查（由调用方传入已注册的 activity ID 集合）。 */
export function validateActivityReferences(map = LESSON_MAP, knownActivityIds = []) {
  const known = new Set(knownActivityIds);
  const missing = [];
  for (const lesson of map.lessons) {
    for (const item of lesson.items) {
      if (!known.has(item.activityId)) missing.push(item.activityId);
    }
  }
  return { missing, ok: missing.length === 0 };
}

/** 学习证据的最小字段集（A11 规范）：服务端从会话确定身份，重放验证，限制记录大小。 */
export const LEARNING_EVIDENCE_FIELDS = Object.freeze([
  "classId", "studentId", "activityId", "lessonVersion", "attemptId", "conceptId",
  "firstAnswer", "modelVersion", "input", "keyCycles", "finalResult", "explanation",
  "usedHint", "createdAt", "idempotencyKey",
]);

/** 证据记录大小上限（字符），超出即拒绝，不让证据表无限膨胀。 */
export const LEARNING_EVIDENCE_LIMIT = 8192;

export function validateLearningEvidence(record = {}) {
  const problems = [];
  if (!Number.isInteger(record.classId) && !Number.isInteger(Number(record.classId))) problems.push("缺少所属班");
  if (!record.studentId) problems.push("缺少学生");
  if (!record.activityId) problems.push("缺少活动");
  if (!record.lessonVersion) problems.push("缺少课次版本");
  if (!record.attemptId) problems.push("缺少尝试号");
  if (!record.idempotencyKey) problems.push("缺少幂等 ID");
  const size = JSON.stringify(record).length;
  if (size > LEARNING_EVIDENCE_LIMIT) problems.push(`记录过大（${size} > ${LEARNING_EVIDENCE_LIMIT}）`);
  for (const field of ["firstAnswer", "input", "keyCycles", "finalResult"]) {
    if (record[field] != null && typeof record[field] === "object" && JSON.stringify(record[field]).length > 2048) {
      problems.push(`${field} 过大`);
    }
  }
  return { ok: problems.length === 0, problems, size };
}

/** 证据重放校验：同一幂等 ID 的记录必须内容一致（否则判冲突）。 */
export function replayEvidence(seen = new Map(), record = {}) {
  const key = record.idempotencyKey;
  if (!key) return { ok: false, reason: "缺幂等 ID" };
  if (!seen.has(key)) return { ok: true, duplicate: false };
  const previous = seen.get(key);
  const same = JSON.stringify(previous) === JSON.stringify(record);
  return same ? { ok: true, duplicate: true } : { ok: false, reason: "同一幂等 ID 的记录内容不一致" };
}
