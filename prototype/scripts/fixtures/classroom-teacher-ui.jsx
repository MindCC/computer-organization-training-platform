import React from "react";
import { createRoot } from "react-dom/client";
import { SessionSetupPanel } from "../../src/components/classroom/teacher/SessionSetupPanel.jsx";
import { LiveSessionDashboard } from "../../src/components/classroom/teacher/LiveSessionDashboard.jsx";
import { SessionReportPanel } from "../../src/components/classroom/teacher/SessionReportPanel.jsx";
import { TeacherStudioDashboard } from "../../src/components/TeacherDashboard.jsx";
import "../../src/styles.css";
import "../../src/classroom.css";

const root = createRoot(document.getElementById("root"));
const calls = { create: [], start: 0, pause: 0, resume: 0, end: 0, refresh: 0, report: 0 };
const students = [
  { studentId: 1, displayName: "未开始同学", group: "not_started", stateText: "未进入", stageId: "components", stageTitle: "认识五大部件", stageIndex: 0, lastActivityAt: null, repeatedErrorCount: 0, repeatedErrorText: "无重复错误", inactive: false, detail: {} },
  { studentId: 2, displayName: "进行中同学", group: "in_progress", stateText: "进行中", stageId: "program-flow", stageTitle: "观察程序执行", stageIndex: 1, lastActivityAt: "2026-07-17T09:19:00.000Z", repeatedErrorCount: 0, repeatedErrorText: "无重复错误", inactive: false, detail: {} },
  { studentId: 3, displayName: "求助同学", group: "needs_help", stateText: "需帮助", stageId: "program-flow", stageTitle: "观察程序执行", stageIndex: 1, lastActivityAt: "2026-07-17T09:05:00.000Z", repeatedErrorCount: 3, repeatedErrorText: "当前阶段重复 3 次", inactive: true, detail: {} },
];
const liveVm = {
  hasSession: true, status: "live", session: { id: 21, title: "数据流课堂" }, remainingSeconds: 600,
  lastUpdatedAt: "2026-07-17T09:19:45.000Z", isStale: false, staleMessage: null,
  summary: { studentCount: 3, notStarted: 1, inProgress: 1, completed: 0, needsHelp: 1 },
  stageBuckets: [
    { id: "components", title: "认识五大部件", students: 1, notStarted: 1, inProgress: 0, completed: 0, needsHelp: 0 },
    { id: "program-flow", title: "观察程序执行", students: 2, notStarted: 0, inProgress: 1, completed: 0, needsHelp: 1 },
  ],
  alerts: [{ id: "repeated-3", type: "repeated_error", title: "求助同学出现重复错误", detail: "当前阶段重复 3 次" }],
  students,
  controls: { canStart: false, canPause: true, canResume: false, canEnd: true }, endedReport: null,
};
const endedReport = {
  title: "数据流课堂", endedAt: "2026-07-17T09:30:00.000Z", activeSeconds: 1200,
  studentCount: 2, completedStudents: 1, averageScore: 76,
  starDistribution: [{ stars: 0, students: 1 }, { stars: 1, students: 0 }, { stars: 2, students: 1 }, { stars: 3, students: 0 }],
  stages: [{ id: "components", challengeId: "computer-components", passedStudents: 2, studentCount: 2 }],
  weakSpots: [{ id: "instruction-data", challengeId: "instruction-data", passedStudents: 0, studentCount: 2 }],
  students: [{ studentId: 1, displayName: "完成同学", status: "completed", currentStageIndex: 4, stars: 2, average: 90 }],
};

function actions() {
  return {
    loading: false, error: null,
    createSession: async (payload) => { calls.create.push(payload); },
    startSession: async () => { calls.start += 1; }, pauseSession: async () => { calls.pause += 1; },
    resumeSession: async () => { calls.resume += 1; }, endSession: async () => { calls.end += 1; },
    refreshOverview: async () => { calls.refresh += 1; },
    loadReport: async () => { calls.report += 1; },
  };
}

window.classroomTeacherUi = {
  calls,
  reset() { calls.create.length = 0; calls.start = 0; calls.pause = 0; calls.resume = 0; calls.end = 0; calls.refresh = 0; calls.report = 0; },
  renderSetup(overrides = {}) {
    root.render(<SessionSetupPanel className="计组一班" {...actions()} {...overrides} />);
  },
  renderLive(overrides = {}) {
    root.render(<LiveSessionDashboard viewModel={{ ...liveVm, ...overrides }} {...actions()} />);
  },
  renderReport() { root.render(<SessionReportPanel report={endedReport} />); },
  renderStudio(live = false) {
    root.render(<TeacherStudioDashboard
      teacherClasses={[{ id: 1, name: "计组一班", studentCount: 0 }]} selectedTeacherClassId={1}
      setSelectedTeacherClassId={() => {}} selectedTeacherClassIdRef={{ current: 1 }}
      classOverview={{ summary: { studentCount: 0, completionRate: 0, averageScore: 0, weakSpot: "暂无" }, students: [] }}
      assistantReport={null} assistantLoading={false} assistantError="" resetAssistantState={() => {}}
      refreshClassOverview={() => {}} generateAssistantReport={() => {}}
      classNameDraft="计组一班" setClassNameDraft={() => {}} teacherMessage="" createTeacherClass={() => {}}
      openTeacherStudentDetail={() => {}} resetStudentPassword={() => {}} selectedTeacherStudent={null}
      setSelectedTeacherStudent={() => {}} buildTeacherAssistantInsights={() => ({ atRiskStudents: [] })}
      teacherSession={actions()} teacherSessionViewModel={live ? liveVm : { hasSession: false, status: "none", session: null, remainingSeconds: 0, controls: {}, summary: { studentCount: 0, notStarted: 0, inProgress: 0, completed: 0, needsHelp: 0 }, stageBuckets: [], alerts: [], students: [], endedReport: null }}
    />);
  },
};
window.__fixtureReady = true;
