/**
 * A11 · 课次映射与学习证据的只读配置（按八章实际目录生成）。
 *
 * 结构：
 *   lesson-map-v2  lessons[]  每个课次 = 一章，含
 *     concepts   该章全部知识点（理论项）
 *     labs       该章可进入的实验关卡 + 四个讲义实验（实验项）
 *     reports    讲义实验报告（报告项，单列不计入课程分母）
 *
 * 只读配置：不写库、不改任务链 schema；学情证据表按 lesson-map-v2 的条目回查。
 */
import { COURSE_CHAPTERS } from "../../courseChapters.js";
import { LEARNING_ITEMS } from "../../platformLogic.js";
import { KNOWLEDGE_POINTS } from "../../knowledgePoints.js";
import { COURSE_LABS } from "../labCatalog.js";

export const LESSON_MAP_VERSION = "lesson-map-v2";

export const LESSON_CATEGORIES = Object.freeze({ theory: "理论", lab: "实验", report: "报告" });
/**
 * 目标口径（03 表 1）：每课次理论 40 / 实验 8 / 报告 4 的“课次容量”，
 * 不是全局总数。全局实际为：知识点 91、可进入实验 40（含硬件装机）、讲义实验 4。
 */
export const LESSON_TARGET_COUNTS = Object.freeze({ theory: 40, lab: 8, report: 4 });
export const CATALOGUE_COUNTS = Object.freeze({ concepts: 91, activities: 36, courseLabs: 4 });

function conceptsOf(chapterId) {
  return KNOWLEDGE_POINTS.filter(point => point.chapterId === chapterId).map(point => ({
    activityId: `concept:${point.id}`, conceptId: point.id, category: "theory", title: point.title, chapterId,
  }));
}

function labsOf(chapterId) {
  const challenges = LEARNING_ITEMS
    .filter(item => item.chapterId === chapterId)
    .map(item => ({ activityId: item.id, category: "lab", title: item.title, chapterId }));
  const courseLabs = COURSE_LABS
    .filter(lab => lab.chapterId === chapterId)
    .map(lab => ({ activityId: lab.id, category: "lab", title: lab.title, chapterId, lessonLab: true }));
  return [...challenges, ...courseLabs];
}

function reportsOf(chapterId) {
  return COURSE_LABS
    .filter(lab => lab.chapterId === chapterId)
    .map(lab => ({ activityId: `report:${lab.reportId}`, category: "report", title: lab.reportTitle, chapterId, reportId: lab.reportId }));
}

export const LESSON_MAP = Object.freeze({
  version: LESSON_MAP_VERSION,
  lessons: COURSE_CHAPTERS.map(chapter => {
    const concepts = conceptsOf(chapter.id);
    const labs = labsOf(chapter.id);
    const reports = reportsOf(chapter.id);
    return {
      id: `lesson-${chapter.id}`,
      chapterId: chapter.id,
      title: chapter.title,
      items: [...concepts, ...labs, ...reports],
    };
  }),
});

function allItems(map) {
  return map.lessons.flatMap(lesson => lesson.items.map(item => ({ ...item, lessonId: lesson.id })));
}

/** 一致性检查：活动不跨课次重复、类别合法、计数与目标口径对照。 */
export function validateLessonMap(map = LESSON_MAP) {
  const problems = [];
  const seen = new Map();
  const counts = { theory: 0, lab: 0, report: 0 };
  for (const lesson of map.lessons) {
    for (const item of lesson.items) {
      if (seen.has(item.activityId)) problems.push(`活动跨课次重复：${item.activityId}（${seen.get(item.activityId)} 与 ${lesson.id}）`);
      seen.set(item.activityId, lesson.id);
      if (!LESSON_CATEGORIES[item.category]) problems.push(`未知类别：${item.activityId}`);
      else counts[item.category] += 1;
      if (item.chapterId && item.chapterId !== lesson.chapterId) problems.push(`${item.activityId} 的章节与课次不一致`);
    }
  }
  return {
    problems,
    counts,
    uniqueActivities: seen.size,
    lessons: map.lessons.length,
    targets: LESSON_TARGET_COUNTS,
    catalogue: CATALOGUE_COUNTS,
    // 与目录口径对照：报告 4 项固定；实验项 = 全课程可进入活动 40 + 讲义实验 4
    meetsTargets: counts.report === LESSON_TARGET_COUNTS.report
      && counts.lab === CATALOGUE_COUNTS.activities + CATALOGUE_COUNTS.courseLabs,
  };
}

/** 引用的实验活动必须在平台目录里真实存在。 */
export function validateActivityReferences(map = LESSON_MAP, knownActivityIds = []) {
  const known = new Set(knownActivityIds);
  const missing = allItems(map).filter(item => item.category === "lab" && !known.has(item.activityId)).map(item => item.activityId);
  return { missing, ok: missing.length === 0 };
}

/** 按课次生成学情证据表骨架：每人每活动一行，字段与证据最小集对齐。 */
export function evidenceTable(map = LESSON_MAP, students = []) {
  return map.lessons.map(lesson => ({
    lessonId: lesson.id,
    title: lesson.title,
    rows: students.map(student => ({
      studentId: student.id ?? student.studentId,
      attemptId: `${lesson.id}:${student.id ?? student.studentId}`,
      lessonVersion: map.version,
      concepts: lesson.items.filter(item => item.category === "theory").map(item => item.conceptId),
      labs: lesson.items.filter(item => item.category === "lab").map(item => item.activityId),
      reports: lesson.items.filter(item => item.category === "report").map(item => item.reportId),
    })),
  }));
}

export const LEARNING_EVIDENCE_FIELDS = Object.freeze([
  "classId", "studentId", "activityId", "lessonVersion", "attemptId", "conceptId",
  "firstAnswer", "modelVersion", "input", "keyCycles", "finalResult", "explanation",
  "usedHint", "createdAt", "idempotencyKey",
]);
export const LEARNING_EVIDENCE_LIMIT = 8192;

export function validateLearningEvidence(record = {}) {
  const problems = [];
  if (!record.classId && !Number(record.classId)) problems.push("缺少所属班");
  if (!record.studentId) problems.push("缺少学生");
  if (!record.activityId) problems.push("缺少活动");
  if (!record.lessonVersion) problems.push("缺少课次版本");
  if (!record.attemptId) problems.push("缺少尝试号");
  if (!record.idempotencyKey) problems.push("缺少幂等 ID");
  const size = JSON.stringify(record).length;
  if (size > LEARNING_EVIDENCE_LIMIT) problems.push(`记录过大（${size} > ${LEARNING_EVIDENCE_LIMIT}）`);
  return { ok: problems.length === 0, problems, size };
}

export function replayEvidence(seen = new Map(), record = {}) {
  const key = record.idempotencyKey;
  if (!key) return { ok: false, reason: "缺幂等 ID" };
  if (!seen.has(key)) return { ok: true, duplicate: false };
  const same = JSON.stringify(seen.get(key)) === JSON.stringify(record);
  return same ? { ok: true, duplicate: true } : { ok: false, reason: "同一幂等 ID 的记录内容不一致" };
}