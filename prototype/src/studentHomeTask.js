import { LEARNING_ITEMS } from "./platformLogic.js";

export const STUDENT_HOME_TASK_PRIORITIES = Object.freeze({
  classroom: 1,
  resume: 2,
  due: 3,
  explore: 4,
});

const PENDING_ASSIGNMENT_STATUSES = new Set(["pending", "not-submitted", "assigned", "todo", "overdue"]);
const SUBMITTED_PROJECT_STATUSES = new Set(["submitted", "reviewed"]);

const itemById = new Map(LEARNING_ITEMS.map((item) => [item.id, item]));

function realCount(value) {
  const count = Number(value);
  return Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
}

function stageProgressText(viewModel) {
  const total = Array.isArray(viewModel?.mission?.stages) ? viewModel.mission.stages.length : 0;
  const done = Math.min(realCount(viewModel?.stageIndex), total);
  if (!total) return "";
  return `已完成 ${done} / ${total} 个环节`;
}

function classroomTask(viewModel) {
  if (!viewModel?.active || viewModel.ended || viewModel.studentStatus === "completed") return null;
  const started = viewModel.studentStatus && viewModel.studentStatus !== "not_started";
  const stages = Array.isArray(viewModel.mission?.stages) ? viewModel.mission.stages : [];
  const paused = viewModel.paused === true;
  return {
    kind: "classroom",
    priority: STUDENT_HOME_TASK_PRIORITIES.classroom,
    label: "进行中课堂",
    title: viewModel.title || "老师发布了课堂任务",
    description: paused
      ? "教师已暂停课堂，恢复后继续当前环节。"
      : started
        ? (viewModel.currentStage?.title ? `下一步：${viewModel.currentStage.title}` : "继续完成老师安排的课堂任务。")
        : "老师已发布课堂任务，接受后从第一步开始。",
    meta: stageProgressText(viewModel),
    actionLabel: paused ? "查看课堂" : started ? "继续课堂" : "进入课堂",
    target: { type: "classroom", sessionId: viewModel.sessionId ?? null },
  };
}

function resumeTask(routeGroups, progress) {
  for (const group of routeGroups ?? []) {
    for (const item of group.items ?? []) {
      const record = progress?.[item.id];
      const attempts = realCount(record?.attempts ?? item.attempts);
      const status = record?.status ?? item.status;
      if (attempts > 0 && status !== "completed") {
        const source = itemById.get(item.id) ?? {};
        return {
          kind: "resume",
          priority: STUDENT_HOME_TASK_PRIORITIES.resume,
          label: "需续做",
          title: item.title ?? source.title ?? item.id,
          description: item.description ?? source.description ?? "",
          meta: `已尝试 ${attempts} 次`,
          actionLabel: "继续实验",
          target: { type: "challenge", id: item.id },
        };
      }
    }
  }
  return null;
}

function dueTask({ assignments = [], projects = [] }) {
  for (const assignment of assignments ?? []) {
    const status = String(assignment?.status ?? "pending");
    if (PENDING_ASSIGNMENT_STATUSES.has(status)) {
      return {
        kind: "due",
        priority: STUDENT_HOME_TASK_PRIORITIES.due,
        label: "待交作业",
        title: assignment.title || "待提交作业",
        description: assignment.courseName || "按截止时间提交作业。",
        meta: assignment.dueAt ? `截止 ${assignment.dueAt}` : "",
        actionLabel: "去完成",
        target: { type: "assignment", id: assignment.id ?? null },
      };
    }
  }
  for (const project of projects ?? []) {
    const submissions = new Map((project?.submissions ?? []).map((entry) => [entry.milestoneId, entry]));
    const milestones = [...(project?.milestones ?? [])].sort((a, b) => {
      if (!a?.dueAt) return b?.dueAt ? 1 : 0;
      if (!b?.dueAt) return -1;
      return String(a.dueAt).localeCompare(String(b.dueAt));
    });
    for (const milestone of milestones) {
      const status = submissions.get(milestone.id)?.status;
      if (status && SUBMITTED_PROJECT_STATUSES.has(status)) continue;
      return {
        kind: "due",
        priority: STUDENT_HOME_TASK_PRIORITIES.due,
        label: "待交项目",
        title: milestone.title || "待提交项目里程碑",
        description: project.title || "小组项目",
        meta: milestone.dueAt ? `截止 ${milestone.dueAt}` : "",
        actionLabel: "去提交",
        target: { type: "projects", projectId: project.id ?? null, milestoneId: milestone.id ?? null },
      };
    }
  }
  return null;
}

function exploreTask(routeGroups) {
  const items = (routeGroups ?? []).flatMap((group) => group.items ?? []);
  if (items.length === 0) return null;
  const next = items.find((item) => item.status !== "completed" && item.status !== "locked");
  if (!next) {
    return {
      kind: "explore",
      priority: STUDENT_HOME_TASK_PRIORITIES.explore,
      label: "自由探索",
      title: "课程关卡已全部完成",
      description: "可以在课程地图中回顾任意章节与实验。",
      meta: `${items.filter((item) => item.status === "completed").length} / ${items.length} 个关卡已完成`,
      actionLabel: "",
      target: null,
    };
  }
  const source = itemById.get(next.id) ?? {};
  const minutes = realCount(next.estimatedMinutes ?? source.estimatedMinutes);
  return {
    kind: "explore",
    priority: STUDENT_HOME_TASK_PRIORITIES.explore,
    label: "自由探索",
    title: next.title ?? source.title ?? next.id,
    description: next.description ?? source.description ?? "按自己的节奏浏览课程地图，选择一个关卡开始。",
    meta: minutes ? `约 ${minutes} 分钟` : "",
    actionLabel: "进入实验",
    target: { type: "challenge", id: next.id },
  };
}

/**
 * Choose the single primary action for the student home.
 * Order: active classroom > resume (real attempts, not completed) > due submissions > free exploration.
 * Returns null when there is no real task or course item to show, never fabricating progress.
 */
export function deriveStudentHomeTask({ classroomViewModel = null, routeGroups = [], progress = {}, assignments = [], projects = [] } = {}) {
  return classroomTask(classroomViewModel)
    ?? resumeTask(routeGroups, progress)
    ?? dueTask({ assignments, projects })
    ?? exploreTask(routeGroups);
}
