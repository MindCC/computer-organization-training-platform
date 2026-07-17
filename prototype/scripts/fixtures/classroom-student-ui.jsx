import React from "react";
import { createRoot } from "react-dom/client";
import { getCircuitChallenge } from "../../src/circuit/challengeCircuitModel.js";
import { CHALLENGES } from "../../src/platformLogic.js";
import { LabPage } from "../../src/components/LabPage.jsx";
import { StudentHome } from "../../src/components/StudentHome.jsx";
import "../../src/styles.css";
import "../../src/classroom.css";

const root = createRoot(document.getElementById("root"));
let enterResolve;
const originalCanvasGetContext = HTMLCanvasElement.prototype.getContext;
let renderRevision = 0;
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

function lab(kind = "react-flow") {
  const model = getCircuitChallenge("and-gate");
  const base = {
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
    completeOverviewChallenge: () => { calls.result += 1; },
    submitChallenge: () => { calls.result += 1; },
    handleCircuitFlowResult: () => { calls.result += 1; },
    runStep: () => { calls.result += 1; },
    runAll: () => { calls.result += 1; },
    selectChallenge: () => true,
    handleInputChange: () => {},
  };
  if (kind === "overview") {
    return {
      ...base,
      currentChallenge: {
        id: "computer-components", title: "Computer overview", shortTitle: "Overview",
        objective: "Explore parts", requiredConnections: [],
      },
      currentCircuitModel: null,
    };
  }
  if (kind === "legacy") {
    return {
      ...base,
      currentChallenge: CHALLENGES.find((item) => item.id === "and-gate"),
      currentCircuitModel: null,
      placementBlueprint: [],
      connectionBlueprint: { externalInputs: [], externalOutputs: [], components: [] },
      connections: [],
      placedComponents: [],
      expandedComponent: null,
      simulation: { outputs: {} },
      simulationStep: null,
      wireDrag: null,
      wireHoverEndpoint: null,
      wirePreviewCopy: "",
      wirePreviewStatus: "",
    };
  }
  return base;
}

function renderLab({ forceFallback = false, kind = "react-flow", mode = false, status = "ended", studentStatus = "in_progress" } = {}) {
  HTMLCanvasElement.prototype.getContext = forceFallback ? () => null : originalCanvasGetContext;
  renderRevision += 1;
  root.render(
    <LabPage
      key={renderRevision}
      classroom={classroom({ status, canRun: status === "live" && studentStatus !== "not_started", canSubmit: status === "live" && studentStatus !== "not_started", studentState: { status: studentStatus } })}
      classroomLabMode={mode}
      changeView={() => {}}
      isMobile={false}
      lab={lab(kind)}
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
    HTMLCanvasElement.prototype.getContext = originalCanvasGetContext;
  },
};
window.__fixtureReady = true;
