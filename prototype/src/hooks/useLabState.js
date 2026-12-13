import { useCallback, useMemo, useRef, useState } from "react";
import {
  CHALLENGES, gradeConnections, recordAttempt,
  buildInitialProgress, findPrerequisiteTitle,
} from "../platformLogic.js";
import {
  buildPlacementBlueprint, buildReferencePlacedComponents,
  findSnapTarget, REFERENCE_SLOT_LAYOUTS, scorePlacedComponents,
} from "../labPlacement.js";
import { getCircuitChallenge } from "../circuit/challengeCircuitModel.js";
import { buildComponentStudyCard } from "../componentStudy.js";
import { beginWireDrag, cancelWireDrag, completeWireDrag, buildConnectionBlueprint, inspectWireTarget } from "../labWiring.js";
import { buildRealtimeDiagnostics } from "../realtimeDiagnostics.js";
import { simulateChallenge } from "../platformLogic.js";
import { createHistory } from "../labHistory.js";
import { courseLabOf } from "../labs/labCatalog.js";

export function buildOverviewCompletionResult(estimatedMinutes) {
  return {
    passed: true, completed: true, errors: [], score: 0, missing: [],
    elapsedMinutes: estimatedMinutes,
    overviewCompletion: "guided-assembly",
  };
}

function clampPlacement(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

const defaultComponentLabel = "异或门";

function createPlacedComponent(name, x, y, options = {}) {
  return { id: `${name}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, name, displayLabel: options.displayLabel ?? name, sourceIndex: options.sourceIndex ?? null, x, y };
}

export function useLabState({
  progress,
  setProgress,
  activityLog,
  setActivityLog,
  setStatusMessage,
  persistStudentAttempt,
  isMobile,
  allowSkipLocked = false,
  classroomChallengeId = null,
  challengeRouteMeta,
  challengeControlMeta,
}) {
  const [selectedChallengeId, setSelectedChallengeId] = useState(CHALLENGES[0].id);
  // 讲义四项实验独立于闯关链：选中时用这个 id 渲染课程实验工作台。
  const [selectedCourseLabId, setSelectedCourseLabId] = useState(null);
  const [connections, setConnections] = useState(["输入A->异或门1", "输入B->异或门1"]);
  const [placedComponents, setPlacedComponents] = useState([]);
  const [expandedComponent, setExpandedComponent] = useState(defaultComponentLabel);
  const [selectedComponent, setSelectedComponent] = useState(defaultComponentLabel);
  const [wireDrag, setWireDrag] = useState(null);
  const [wireHoverEndpoint, setWireHoverEndpoint] = useState(null);
  const [inputState, setInputState] = useState({ a: 1, b: 1, cin: 0, select: 1, op: 0, aNumber: 5, bNumber: 3, address: 100, signedValue: -5 });
  const [simulationStep, setSimulationStep] = useState(0);
  const [feedback, setFeedback] = useState(null);
  const historyRef = useRef(createHistory(50));

  // ── Computed values ──
  const currentChallenge = useMemo(() => CHALLENGES.find((c) => c.id === selectedChallengeId) ?? CHALLENGES[0], [selectedChallengeId]);
  const currentCircuitModel = useMemo(() => getCircuitChallenge(currentChallenge.id), [currentChallenge]);
  const connectionBlueprint = useMemo(() => buildConnectionBlueprint(currentChallenge), [currentChallenge]);
  const placementBlueprint = useMemo(() => buildPlacementBlueprint(currentChallenge), [currentChallenge]);
  const placementPreview = useMemo(() => scorePlacedComponents(currentChallenge, placedComponents), [currentChallenge, placedComponents]);
  const labScoring = useMemo(() => ({ connection: gradeConnections(selectedChallengeId, connections), placement: placementPreview }), [selectedChallengeId, connections, placementPreview]);
  const currentRecord = useMemo(() => progress[selectedChallengeId] ?? {}, [progress, selectedChallengeId]);
  // 未解锁的关卡可以进来练习，但提交要被拦下（服务端也会返回 403）。
  // 这里把拦截原因算好，实验台据此禁用「提交检测」并说明还差哪一关。
  const prerequisiteTitle = useMemo(
    () => findPrerequisiteTitle(selectedChallengeId, progress),
    [progress, selectedChallengeId],
  );
  const submitBlocked = !allowSkipLocked && classroomChallengeId !== selectedChallengeId && currentRecord?.status === "locked";
  const submitBlockedReason = submitBlocked
    ? `本关尚未解锁：请先完成「${prerequisiteTitle ?? "前置关卡"}」。可以先在这里自由练习，解锁后再提交检测。`
    : "";

  // simulateChallenge / buildRealtimeDiagnostics 的签名分别是 (challengeId, inputs)
  // 与 ({ challengeId, connections, inputState, feedback })。此前传入的是 challenge 对象
  // 和位置参数，导致动态演示恒走兜底分支、实时诊断恒为“未知关卡”。
  const simulation = useMemo(() => simulateChallenge(currentChallenge.id, inputState), [currentChallenge, inputState]);
  const activeStep = useMemo(() => Math.min(simulationStep, simulation.steps.length - 1), [simulationStep, simulation.steps.length]);
  const realtimeDiagnostics = useMemo(
    () => buildRealtimeDiagnostics({ challengeId: currentChallenge.id, connections, inputState, feedback }),
    [currentChallenge, connections, inputState, feedback],
  );

  const selectedStudyCard = useMemo(() => buildComponentStudyCard(selectedComponent, connections, currentChallenge), [selectedComponent, connections, currentChallenge]);
  const selectedComponentDetail = useMemo(() => {
    const slot = placementBlueprint.find((s) => s.displayLabel === selectedComponent);
    return slot || selectedStudyCard;
  }, [selectedComponent, placementBlueprint, selectedStudyCard]);

  const referenceComponents = useMemo(() => buildReferencePlacedComponents(currentChallenge), [currentChallenge]);
  const wirePreview = useMemo(() => {
    if (!wireDrag) return { tone: "idle", summary: "当前未开始拖线", detail: "按住端点或引脚开始连线。" };
    const target = wireHoverEndpoint ? inspectWireTarget(currentChallenge, wireDrag.startEndpoint, wireHoverEndpoint, connections) : null;
    return { tone: target?.valid ? "valid" : "idle", summary: wireDrag.startEndpoint.label, detail: target?.message ?? "将导线拖到目标端点。" };
  }, [wireDrag, wireHoverEndpoint, currentChallenge, connections]);
  const wirePreviewCopy = wirePreview;
  const wirePreviewStatus = wirePreviewCopy.tone;

  // ── Handlers ──
  function snapshot() {
    historyRef.current.push({ connections: [...connections], placedComponents: [...placedComponents] });
  }
  function undoLab() {
    const prev = historyRef.current.undo();
    if (!prev) return;
    setConnections(prev.connections);
    setPlacedComponents(prev.placedComponents);
    setFeedback(null);
    setStatusMessage("已撤销上一步操作。");
  }
  function redoLab() {
    const next = historyRef.current.redo();
    if (!next) return;
    setConnections(next.connections);
    setPlacedComponents(next.placedComponents);
    setFeedback(null);
    setStatusMessage("已重做操作。");
  }

  function selectChallenge(challengeId, { force = false } = {}) {
    if (courseLabOf(challengeId)) {
      selectCourseLab(challengeId);
      return true;
    }
    const challenge = CHALLENGES.find((item) => item.id === challengeId);
    if (!challenge) return false;
    // 未解锁 ≠ 打不开。教师设置里写的是「默认不允许跳关：未完成前置关卡时不能**提交**后续关卡」，
    // 所以锁定的关卡照样可以进来练习、观察电路；只是提交检测会被拦下（服务端同样返回 403）。
    // 此前这里直接 return false，实验台挑战路径与首页卡片又把锁定关卡禁用了，
    // 结果 13 关之后的实验整个点不开。
    const locked = !force && !allowSkipLocked && progress[challengeId]?.status === "locked";
    const nextBlueprint = buildPlacementBlueprint(challenge);
    setSelectedCourseLabId(null);
    setSelectedChallengeId(challengeId);
    setConnections(progress[challengeId]?.status === "completed" ? challenge.requiredConnections : []);
    setPlacedComponents(progress[challengeId]?.status === "completed" ? buildReferencePlacedComponents(challenge) : []);
    setExpandedComponent(nextBlueprint[0]?.displayLabel ?? challenge.components[0]?.name ?? "");
    setSelectedComponent(nextBlueprint[0]?.displayLabel ?? challenge.components[0]?.name ?? "");
    setWireDrag(null);
    setWireHoverEndpoint(null);
    setFeedback(null);
    setSimulationStep(0);
    setStatusMessage(locked
      ? `已进入"${challenge.title}"（尚未解锁）：可以先在这里练习接线，提交检测会在解锁后开放。`
      : `已进入"${challenge.title}"实验。`);
    return true;
  }

  function handleInputChange(key, value) {
    setInputState((current) => ({ ...current, [key]: value }));
    setSimulationStep(0);
  }

  function runStep() {
    setSimulationStep((step) => (step + 1) % simulation.steps.length);
    setStatusMessage("已推进一帧信号演示。");
  }

  function runAll() {
    setSimulationStep(simulation.steps.length - 1);
    setStatusMessage("动态演示已播放到输出结果。");
  }

  async function submitChallenge() {
    if (submitBlocked) { setStatusMessage(submitBlockedReason); return null; }
    const connectionResult = gradeConnections(selectedChallengeId, connections);
    const placementResult = scorePlacedComponents(currentChallenge, placedComponents);
    const placementErrors = [
      ...placementResult.missingSlots.map((slot) => ({ type: "元件未就位", message: `"${slot.displayLabel}"还没有放到目标槽位"${slot.role}"。` })),
      ...placementResult.misplacedComponents.map((c) => ({ type: "元件摆放偏移", message: `"${c.displayLabel ?? c.name}"还没有对准目标槽位，请继续拖动调整。` })),
    ];
    const result = {
      ...connectionResult, passed: connectionResult.passed && placementResult.passed,
      errors: [...connectionResult.errors, ...placementErrors],
      score: Math.round(connectionResult.score * 0.7 + placementResult.score * 0.3),
      placement: placementResult, elapsedMinutes: currentChallenge.estimatedMinutes,
    };
    setFeedback(result);
    setProgress((cur) => recordAttempt(cur, selectedChallengeId, result));
    setActivityLog((cur) => [`${currentChallenge.title}提交${result.passed ? "通过" : "未通过"}，得分 ${result.score}。`, ...cur.slice(0, 5)]);
    setStatusMessage(result.passed ? `恭喜，${currentChallenge.title}已通过。` : "系统已定位当前结构中的问题。");
    await persistStudentAttempt(selectedChallengeId, result);
    return result;
  }

  async function completeOverviewChallenge() {
    const result = buildOverviewCompletionResult(currentChallenge.estimatedMinutes);
    setFeedback(result);
    setProgress((cur) => recordAttempt(cur, selectedChallengeId, result));
    setActivityLog((cur) => [`${currentChallenge.title}\u63a2\u7d22\u5b8c\u6210\u3002`, ...cur.slice(0, 5)]);
    setStatusMessage(`\u606d\u559c\uff0c${currentChallenge.title}\u63a2\u7d22\u5df2\u5b8c\u6210\u3002`);
    await persistStudentAttempt(selectedChallengeId, result);
    return result;
  }

  /** 选中一项讲义实验（传 null 返回闯关）。 */
  function selectCourseLab(labId) {
    setSelectedCourseLabId(labId ?? null);
    if (labId) {
      setFeedback(null);
      setStatusMessage("已进入讲义实验：按原理图接线，再按讲义顺序操作。");
    }
  }

  /**
   * 讲义实验提交：与电路关卡走同一条进度与持久化通道，
   * 但快照（接线、实测值、学生作答）一并存进记录，报告与教师查看同源。
   */
  function handleCourseLabResult(labId, saved) {
    const lab = courseLabOf(labId);
    if (saved.progress) setProgress(current => ({ ...current, ...saved.progress }));
    setFeedback({ mode: "course-lab", passed: saved.report.passed, score: saved.report.score });
    if (!saved.duplicate) setActivityLog(current => [`${lab.reportTitle}已提交，得分 ${saved.report.score}。`, ...current.slice(0, 5)]);
    setStatusMessage(`${lab.reportTitle}已完成，实验报告已存档。`);
  }

  async function handleCircuitFlowResult(result) {
    const normalized = { passed: result.passed, errors: result.structure?.errors ?? result.errors ?? [], score: currentChallenge.grading==='participation'?0:result.score,
      missing: result.structure?.missingEdges ?? [], extraConnections: result.structure?.extraEdges ?? [],
      circuitEdges: result.circuitEdges ?? [],
      ...(result.mode==='freeform'?{mode:result.mode,circuitNodes:result.circuitNodes}:{}),
      elapsedMinutes: currentChallenge.estimatedMinutes };
    setFeedback(normalized);
    // 未解锁关卡只做练习：不写本地进度、不提交服务端（服务端也会 403）。
    if (submitBlocked) { setStatusMessage(submitBlockedReason); return normalized; }
    setProgress((cur) => recordAttempt(cur, selectedChallengeId, normalized));
    setActivityLog((cur) => [`${currentChallenge.title} React Flow 工作台提交${result.passed ? "通过" : "未通过"}，得分 ${result.score}。`, ...cur.slice(0, 5)]);
    setStatusMessage(result.passed ? `恭喜，${currentChallenge.title}已通过。` : "React Flow 工作台已定位当前结构中的问题。");
    await persistStudentAttempt(selectedChallengeId, normalized);
    return normalized;
  }

  function exitCourseLab() { setSelectedCourseLabId(null); }

  function resetChallenge() {
    snapshot();
    setConnections([]);
    setPlacedComponents([]);
    setWireDrag(null);
    setWireHoverEndpoint(null);
    setFeedback(null);
    setSimulationStep(0);
    setStatusMessage("当前关卡已重置，可以重新连线。");
  }

  function fillReferenceStructure() {
    snapshot();
    setConnections(currentChallenge.requiredConnections);
    setPlacedComponents(buildReferencePlacedComponents(currentChallenge));
    setExpandedComponent(placementBlueprint[0]?.displayLabel ?? currentChallenge.components[0]?.name ?? "");
    setSelectedComponent(placementBlueprint[0]?.displayLabel ?? currentChallenge.components[0]?.name ?? "");
    setWireDrag(null);
    setWireHoverEndpoint(null);
    setFeedback(null);
    setStatusMessage("已填入本关参考结构，可以运行演示或提交检测。");
  }

  function handleDrop(event) {
    event.preventDefault();
    const raw = event.dataTransfer.getData("application/json") || event.dataTransfer.getData("text/plain");
    if (!raw) return;
    let payload = null;
    try { payload = JSON.parse(raw); } catch { payload = { source: "palette", name: raw }; }
    const rect = event.currentTarget.getBoundingClientRect();
    const rX = clampPlacement(((event.clientX - rect.left) / rect.width) * 100, 12, 88);
    const rY = clampPlacement(((event.clientY - rect.top) / rect.height) * 100, 18, 84);
    const snapped = findSnapTarget(placementBlueprint, payload, { x: rX, y: rY });
    const x = snapped?.x ?? rX, y = snapped?.y ?? rY;
    if (payload.source === "canvas" && payload.id) {
      snapshot();
      setPlacedComponents((cur) => cur.map((item) => item.id === payload.id ? { ...item, x, y } : item));
      setStatusMessage(snapped ? `"${payload.displayLabel ?? payload.name}"已吸附到槽位"${snapped.role}"。` : "已在画布中重新摆放元件。");
      return;
    }
    if (!payload.name) return;
    snapshot();
    const next = createPlacedComponent(payload.name, x, y, { displayLabel: payload.displayLabel ?? payload.name, sourceIndex: payload.sourceIndex });
    setPlacedComponents((cur) => {
      const idx = cur.findIndex((item) => item.sourceIndex === payload.sourceIndex);
      return idx === -1 ? [...cur, next] : cur.map((item, i) => i === idx ? { ...item, x, y, displayLabel: payload.displayLabel ?? item.displayLabel } : item);
    });
    setSelectedComponent(payload.displayLabel ?? payload.name);
    setExpandedComponent(payload.displayLabel ?? payload.name);
    setStatusMessage(snapped ? `已把"${payload.displayLabel ?? payload.name}"放入槽位"${snapped.role}"。` : `已把"${payload.displayLabel ?? payload.name}"放入画布，继续拖到目标槽位会自动吸附。`);
  }

  function handlePaletteDragStart(event, slot) {
    const p = { source: "palette", name: slot.componentName, displayLabel: slot.displayLabel, sourceIndex: slot.sourceIndex };
    event.dataTransfer.setData("application/json", JSON.stringify(p));
    event.dataTransfer.setData("text/plain", slot.displayLabel);
    event.dataTransfer.effectAllowed = "copyMove";
  }

  function handlePlacedComponentDragStart(event, component) {
    event.dataTransfer.setData("application/json", JSON.stringify({ source: "canvas", id: component.id, name: component.name, displayLabel: component.displayLabel, sourceIndex: component.sourceIndex }));
    event.dataTransfer.setData("text/plain", component.displayLabel ?? component.name);
    event.dataTransfer.effectAllowed = "move";
    setSelectedComponent(component.displayLabel ?? component.name);
    setExpandedComponent(component.displayLabel ?? component.name);
  }

  function focusEndpoint(endpoint) {
    setSelectedComponent(endpoint.componentLabel ?? endpoint.componentName ?? endpoint.label);
    if (endpoint.componentLabel ?? endpoint.componentName) setExpandedComponent(endpoint.componentLabel ?? endpoint.componentName);
  }

  function handleWireDragStart(endpoint) {
    focusEndpoint(endpoint);
    setWireDrag(beginWireDrag(endpoint));
    setWireHoverEndpoint(null);
    setStatusMessage(`正在从"${endpoint.label}"拉出导线。`);
  }

  function handleWireDragMove(pointer) {
    setWireDrag((cur) => cur ? { ...cur, pointer } : cur);
  }

  function handleWireHoverChange(endpoint = null) {
    if (!wireDrag) return;
    setWireHoverEndpoint(endpoint);
  }

  function handleWireDragEnd(endpoint = null) {
    if (!wireDrag) return;
    if (endpoint) focusEndpoint(endpoint);
    const result = completeWireDrag(currentChallenge, connections, wireDrag, endpoint);
    setWireDrag(cancelWireDrag());
    setWireHoverEndpoint(null);
    if (!endpoint) { setStatusMessage("已取消本次拖线。"); return; }
    if (wireDrag.startEndpoint.key === endpoint.key) { setStatusMessage("起点和终点不能是同一个端点。"); return; }
    if (result.status === "invalid") { setStatusMessage(`"${wireDrag.startEndpoint.label}"当前不能连接到"${endpoint.label}"。`); return; }
    if (!result.lastConnection) { setStatusMessage("这两个端点不属于本关要求的有效连线。"); return; }
    snapshot();
    setConnections(result.connections);
    setFeedback(null);
    setStatusMessage(result.connections.includes(result.lastConnection) ? `已建立连线：${result.lastConnection}` : `已移除连线：${result.lastConnection}`);
  }

  function handleRemoveConnection(connection) {
    snapshot();
    setConnections((cur) => cur.filter((item) => item !== connection));
    setFeedback(null);
    setStatusMessage(`已移除连线：${connection}`);
  }

  return {
    selectedChallengeId, setSelectedChallengeId,
    connections, placedComponents, expandedComponent, selectedComponent,
    wireDrag, wireHoverEndpoint, inputState, simulationStep, feedback,
    currentChallenge, currentCircuitModel, connectionBlueprint, placementBlueprint,
    placementPreview, labScoring, currentRecord, simulation, activeStep,
    realtimeDiagnostics, selectedComponentDetail, referenceComponents,
    wirePreviewCopy, wirePreviewStatus,
    selectChallenge, handleInputChange, runStep, runAll, allowSkipLocked,
    submitBlocked, submitBlockedReason, prerequisiteTitle,
    submitChallenge, completeOverviewChallenge, handleCircuitFlowResult, resetChallenge, fillReferenceStructure,
    selectedCourseLabId, currentCourseLab: selectedCourseLabId ? courseLabOf(selectedCourseLabId) : null, selectCourseLab, exitCourseLab, handleCourseLabResult, handleCourseLabResult,
    handleDrop, handlePaletteDragStart, handlePlacedComponentDragStart,
    handleWireDragStart, handleWireDragMove, handleWireHoverChange, handleWireDragEnd,
    handleRemoveConnection,
    setExpandedComponent, setSelectedComponent,
    undoLab, redoLab,
    canUndo: () => historyRef.current.canUndo(),
    canRedo: () => historyRef.current.canRedo(),
    _progress: progress,
  };
}
