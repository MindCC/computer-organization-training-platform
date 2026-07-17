import React from "react";
import { createRoot } from "react-dom/client";
import { getCircuitChallenge } from "../../src/circuit/challengeCircuitModel.js";
import { LabPage } from "../../src/components/LabPage.jsx";
import { StudentHome } from "../../src/components/StudentHome.jsx";
import "../../src/styles.css";
import "../../src/classroom.css";

const root = createRoot(document.getElementById("root"));
let enterResolve;
const calls = { navigate: [], practice: [], returnHome: 0, result: 0 };

function classroom(overrides = {}) {
  return {
    hasSession: true,
    status: "ended",
    canRun: false,
    canSubmit: false,
    remainingSeconds: 42,
    currentStageIndex: 0,
    currentStage: { id: "and", challengeId: "and-gate", title: "与门" },
    currentMission: { stageTitle: "与门" },
    routeStages: [{ id: "and", challengeId: "and-gate", title: "与门" }],
    mission: { title: "课堂任务" },
    studentState: { status: "in_progress", xp: 10, stars: 2, streak: 1 },
    settlement: { average: 88, xp: 10, stars: 2, stageScores: [88] },
    enter: () => new Promise((resolve) => { enterResolve = resolve; }),
    ...overrides,
  };
}

function lab() {
  const model = getCircuitChallenge("and-gate");
  return {
    currentChallenge: {
      id: "and-gate", title: "与门", shortTitle: "与门", objective: "连接与门",
      requiredConnections: [],
    },
    selectedChallengeId: "and-gate",
    currentCircuitModel: model,
    currentRecord: { status: "in-progress", bestScore: 0 },
    _progress: { "and-gate": { status: "in-progress", bestScore: 0 } },
    inputState: { a: 0, b: 0 },
    activeStep: 0,
    selectedComponent: "AND",
    selectedComponentDetail: { description: "与门" },
    feedback: null,
    realtimeDiagnostics: { status: "idle", summary: "等待", testRows: [], issues: [] },
    handleCircuitFlowResult: () => { calls.result += 1; },
    runStep: () => { calls.result += 1; },
    runAll: () => { calls.result += 1; },
    selectChallenge: () => true,
    handleInputChange: () => {},
  };
}

function renderLab({ mode = false, status = "ended" } = {}) {
  root.render(
    <LabPage
      classroom={classroom({ status, canRun: status === "live", canSubmit: status === "live" })}
      classroomLabMode={mode}
      changeView={() => {}}
      isMobile={false}
      lab={lab()}
      onPracticeChallenge={(id) => calls.practice.push(id)}
      onReturnToCourseRoute={() => { calls.returnHome += 1; }}
      setShowSettings={() => {}}
      statusMessage="等待"
      student={{ name: "学生" }}
    />,
  );
}

function renderHome({ enter = "pending", studentStatus = "not_started" } = {}) {
  const session = classroom({ status: "live", canRun: true, canSubmit: true, studentState: { status: studentStatus } });
  if (enter === "resolve") session.enter = async () => ({ ok: true });
  if (enter === "reject") session.enter = async () => { throw new Error("enter failed"); };
  if (enter === "null") session.enter = async () => null;
  root.render(
    <StudentHome
      classroom={session}
      navigateToChallenge={(id) => calls.navigate.push(["ordinary", id])}
      navigateToClassroomChallenge={(id) => calls.navigate.push(["classroom", id])}
      nextRecommendedChallenge={null}
      notes={[]}
      progress={{}}
      routeGroups={[]}
      summary={{ completionRate: 0, averageScore: 0, totalStudyMinutes: 0, weakSpot: "无", totalAttempts: 0 }}
    />,
  );
}

window.classroomStudentUi = {
  calls,
  enterResolve: () => enterResolve?.({ ok: true }),
  renderHome,
  renderLab,
  reset() {
    calls.navigate.length = 0;
    calls.practice.length = 0;
    calls.returnHome = 0;
    calls.result = 0;
  },
};
window.__fixtureReady = true;
