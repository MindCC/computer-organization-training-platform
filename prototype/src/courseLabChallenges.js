/**
 * 把四项课程实验包装成课程关卡（platformLogic 的 CHALLENGES 条目）。
 *
 * 与 workbenchChallenges.js 同一套做法：关卡元数据独立于模拟器与界面，
 * 平台侧只认 id / chapterId / grading / 文案，具体实验逻辑仍在 src/labs/。
 */
import { COURSE_LABS } from "./labs/labCatalog.js";

export const COURSE_LAB_CHALLENGES = COURSE_LABS.map((lab) => ({
  id: lab.id,
  chapterId: lab.chapterId,
  title: lab.title,
  shortTitle: lab.shortTitle,
  goal: lab.goal,
  objective: lab.objective,
  grading: "graded",
  estimatedMinutes: lab.estimatedMinutes,
  requiredConnections: lab.wires.map((wire) => `${wire.from}->${wire.to}`),
  // 自由接线工作台要用的原始接线表与步骤（不强制按点，只作参考）
  wires: lab.wires,
  steps: lab.help ?? [],
  components: lab.components.map((name) => ({ name, pins: "in/out", description: `${name}（讲义原件中的器件）` })),
  hints: Object.fromEntries(lab.wires.map((wire) => [
    `${wire.from}->${wire.to}`,
    { type: "接线缺失", message: wire.hint },
  ])),
  summary: `你已按讲义完成「${lab.reportTitle}」并填完全部实测表。`,
  principle: lab.principles,
  labKind: "course-lab",
  reportId: lab.reportId,
  reportTitle: lab.reportTitle,
  purposes: lab.purposes,
}));

export const COURSE_LAB_CHALLENGE_IDS = COURSE_LAB_CHALLENGES.map((item) => item.id);
