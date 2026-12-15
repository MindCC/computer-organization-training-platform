import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowsIn, ArrowsOut, ArrowLeft, Flame, Play, SealCheck, Sparkle, Target, WarningCircle } from "@phosphor-icons/react";
import { CHALLENGES, challengeOrderOf } from "../platformLogic.js";
import { COURSE_CHAPTERS, isParticipationChallenge } from "../courseChapters.js";
import { getJourneyStepsForChallenge } from "../dataJourney.js";

/** 侧栏与信息栏的分数文案：参与型关卡不计分，避免显示成「0 / 100」。 */
function labScoreText(challenge, record) {
  return isParticipationChallenge(challenge) ? "参与型" : `${record?.bestScore ?? 0} / 100`;
}

// 挑战路径与课程首页保持同一种划分：按教材章节分组展示关卡。
const LAB_STEP_CHAPTERS = COURSE_CHAPTERS.map((chapter) => ({
  chapter,
  items: CHALLENGES.filter((challenge) => challenge.chapterId === chapter.id),
})).filter((group) => group.items.length > 0);
import { challengeRouteMeta, labDescription } from "./labPageData.js";
import { MobileLabFallback } from "./MobileLabFallback.jsx";
import { MachineNumberPanel } from "./MachineNumberPanel.jsx";
import { MemorySystemPanel } from "./MemorySystemPanel.jsx";
import { statusText, statusTone, formatEndpointLabel } from "./labUtils.js";
import { MissionHud } from "./classroom/student/MissionHud.jsx";
import { MissionPauseOverlay } from "./classroom/student/MissionPauseOverlay.jsx";
import { MissionSettlement } from "./classroom/student/MissionSettlement.jsx";
import { CpuExecutionPanel } from "./CpuExecutionPanel.jsx";
import { LogicGateSandbox } from "./LogicGateSandbox.jsx";
import { GateAssemblyChallenge } from "./GateAssemblyChallenge.jsx";
import { ChallengeMap } from "./ChallengeMap.jsx";
import { ParameterExperiment } from "./ParameterExperiment.jsx";
import { CourseLabWorkbench } from "./CourseLabWorkbench.jsx";
import { COURSE_LAB_CHALLENGES } from "../courseLabChallenges.js";
import { freeformSpecOf } from "../circuit/freeformGrading.js";
import { describeCircuitDraft } from '../circuit/circuitDraftDiagnostics.js';
import { useCurrentStudyContext } from './ai/currentStudyContext.js';
import { evidenceOf, fingerprintOf, useLearningCoach } from './useLearningCoach.js';
import { firstFailingCase, nudgeFocusCommand, resolveFocus } from './ai/labFocus.js';
import { nudgeClosePlan } from './ai/nudgePreference.js';
import { circuitActionEvidence, safeCircuitAction } from '../circuit/circuitActionEvidence.js';
import { apiRequest } from '../apiClient.js';
import './labWorkbench.css';
import './lab/labChrome.css';
import { DrawerToggle, LabCompactBar, LabDrawer } from './lab/LabChrome.jsx';

const CircuitFlowCanvas = lazy(() => import("./CircuitFlowCanvas.jsx").then((m) => ({ default: m.CircuitFlowCanvas })));
const OverviewExplodedView = lazy(() => import("./OverviewExplodedView.jsx").then((m) => ({ default: m.OverviewExplodedView })));
const LearningCoachPanel = lazy(() => import('./LearningCoachPanel.jsx').then(m => ({default:m.LearningCoachPanel})));
const XiaoxinPanel = lazy(() => import('./ai/XiaoxinPanel.jsx').then(m => ({default:m.XiaoxinPanel})));
const XiaoxinTrigger = lazy(() => import('./ai/XiaoxinPanel.jsx').then(m => ({default:m.XiaoxinTrigger})));
const SourcePicker = lazy(() => import('./ai/SourcePicker.jsx').then(m => ({default:m.SourcePicker})));
const LabReferenceChat = lazy(() => import('./ai/LabReferenceChat.jsx').then(m => ({default:m.LabReferenceChat})));
const XiaoxinPreferences = lazy(() => import('./ai/XiaoxinPreferences.jsx').then(m => ({default:m.XiaoxinPreferences})));
const XiaoxinNudge = lazy(() => import('./ai/XiaoxinNudge.jsx').then(m => ({default:m.XiaoxinNudge})));

/** 小芯 V2 开关：关闭时实验页保持第一阶段布局（画布下方的原诊断区块）。 */
const XIAOXIN_V2 = import.meta.env.VITE_XIAOXIN_V2 === 'true';
const FocusTimer = lazy(() => import('./study/FocusTimer.jsx').then(m => ({default:m.FocusTimer})));

export function LabPage({
  lab, isMobile, memoryAddress, memoryOperation, memoryWriteValue,
  setMemoryAddress, setMemoryOperation, setMemoryWriteValue,
  memoryAccessState, statusMessage, changeView,
  classroomLabViewModel,
  courseGuide,
  student,
}) {
  const l = lab;
  const cur = l.currentChallenge;
  const cl = classroomLabViewModel;
  const [overviewParameterMode, setOverviewParameterMode] = useState(false);
  const [canvasFocus, setCanvasFocus] = useState(null);
  const courseWorkbench = useRef(null);
  const [courseFullscreen, setCourseFullscreen] = useState(false);
  const [fullscreenError, setFullscreenError] = useState(false);
  useExplorationShortcuts(overviewParameterMode && cur.id === "computer-components");

  useEffect(() => {
    setCanvasFocus(null);
  }, [cur.id]);

  useEffect(() => {
    const fullscreenChanged = () => setCourseFullscreen(document.fullscreenElement === courseWorkbench.current && Boolean(courseWorkbench.current));
    document.addEventListener("fullscreenchange", fullscreenChanged);
    return () => document.removeEventListener("fullscreenchange", fullscreenChanged);
  }, []);

  async function toggleCourseFullscreen() {
    setFullscreenError(false);
    try {
      if (document.fullscreenElement === courseWorkbench.current) await document.exitFullscreen();
      else await courseWorkbench.current.requestFullscreen();
    } catch {
      setFullscreenError(true);
    }
  }

  // Keyboard shortcuts: Ctrl+Z undo, Ctrl+Y redo
  useEffect(() => {
    const handler = (e) => {
      if (cl?.paused || cl?.ended || l.currentCourseLab) return;
      if (e.ctrlKey && e.key === "z" && !e.shiftKey) { e.preventDefault(); l.undoLab?.(); }
      if (e.ctrlKey && e.key === "y") { e.preventDefault(); l.redoLab?.(); }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [l, cl?.paused, cl?.ended]);

  // Classroom settlement: replace entire lab with settlement view
  if (cl?.ended) {
    return (
      <MissionSettlement
        viewModel={cl}
        onReturn={() => changeView("home")}
        onReview={() => changeView("home")}
      />
    );
  }

  // Wrap content with HUD and pause overlay for active classroom session
  function wrapClassroom(children) {
    if (!cl?.active) return children;
    return (
      <div className="lab-classroom-wrap">
        <MissionHud viewModel={cl} />
        <MissionPauseOverlay visible={cl.paused}>
          {children}
        </MissionPauseOverlay>
      </div>
    );
  }
  // 讲义四项实验：独立工作台（接线 + 控制台 + 观测 + 报告），不占用闯关链。
  if (l.currentCourseLab) {
    const courseLab = l.currentCourseLab;
    return wrapClassroom(
      <div className="lab-studio lab-course-lab">
        <div className="lab-experiment-context" aria-label="当前实验">
          <button className="lab-context-back" onClick={() => changeView('course-labs')} type="button"><ArrowLeft size={16} />返回讲义实验</button>
          <div className="lab-studio-current">
            <span>讲义实验 · {courseLab.reportTitle}</span>
            <strong>{courseLab.title}</strong>
            <em className={statusTone(l._progress?.[courseLab.id]?.status ?? "not-started")}>{statusText(l._progress?.[courseLab.id]?.status ?? "not-started")}</em>
          </div>
          <div className="lab-studio-score">
            {isParticipationChallenge(courseLab) ? <><strong>参与型</strong><small>完成即通过</small></> : <><span>得分</span><strong>{l._progress?.[courseLab.id]?.bestScore ?? 0}</strong><small>/ 100</small></>}
          </div>
        </div>
        <div className="lab-course-lab-body" ref={courseWorkbench}>
          <div className="cl-workbench-modes" aria-label="讲义实验操作">
            <span className="cl-workbench-mode">讲义操作与提交</span>
            {!cl?.active && document.fullscreenEnabled && <button className="ghost-button cl-fullscreen-button" onClick={toggleCourseFullscreen} type="button">
              {courseFullscreen ? <ArrowsIn size={16} /> : <ArrowsOut size={16} />}
              {courseFullscreen ? "退出全屏" : "全屏实验"}
            </button>}
          </div>
          {fullscreenError && <p role="status">浏览器未能切换全屏，请用浏览器的全屏快捷键。</p>}
          <CourseLabWorkbench
            key={`${student?.id ?? ""}:${courseLab.id}`}
            lab={courseLab}
            onSubmit={(payload) => l.handleCourseLabResult(courseLab.id, payload)}
            student={student ?? {}}
            submitBlocked={student?.role !== "student"}
          />
        </div>
      </div>,
    );
  }
  if (cur.id === "computer-components") return ComputerOverviewLab();

  // 每个课程关卡都必须在 challengeCircuitModel 中登记（由一致性单测保证）。
  // 缺少模型时给出明确提示，而不是退回已删除的旧画布。
  if (!l.currentCircuitModel) {
    return wrapClassroom(
      <div className="lab-screen">
        <div className="lab-stage-layout">
          <section className="lab-stage-panel">
            <div className="empty-state">
              <strong>这一关还没有可用的电路模型</strong>
              <p>请在 circuit/challengeCircuitModel.js 中登记该关卡后重试。</p>
            </div>
          </section>
        </div>
      </div>,
    );
  }
  return <ReactFlowLab l={l} cur={cur} isMobile={isMobile} studentKey={student?.id ?? student?.username ?? ""} canvasFocus={canvasFocus} setCanvasFocus={setCanvasFocus} memoryAddress={memoryAddress} memoryOperation={memoryOperation} memoryWriteValue={memoryWriteValue} setMemoryAddress={setMemoryAddress} setMemoryOperation={setMemoryOperation} setMemoryWriteValue={setMemoryWriteValue} memoryAccessState={memoryAccessState} statusMessage={statusMessage} changeView={changeView} wrapClassroom={wrapClassroom}/>;

  function ComputerOverviewLab() {
    return wrapClassroom(
      <div className={`lab-studio lab-overview ${overviewParameterMode ? "parameter-exploration" : ""}`}>
        <ExperimentContext challenge={cur} record={l.currentRecord} onBack={()=>changeView('home')} overview exploration={overviewParameterMode}/>
        <div className="lab-overview-modebar"><span>{overviewParameterMode ? "用参数探索课程中的计算关系" : "计算机组成 · 3D 探索"}</span><CourseLabMenu progress={l._progress} onSelect={l.selectCourseLab} /><button aria-pressed={overviewParameterMode} className={`sandbox-toggle ${overviewParameterMode ? "active" : ""}`} onClick={() => setOverviewParameterMode(current => !current)} type="button">{overviewParameterMode ? "← 返回 3D 探索" : "参数实验"}</button></div>
        <div className="lab-overview-parameters" hidden={!overviewParameterMode}><ParameterExperiment chapterId={cur.chapterId}/></div>
        <div className="lab-overview-stage" hidden={overviewParameterMode}>
          <Suspense fallback={<div className="flow-loading">正在加载 3D 概览...</div>}>
            <OverviewExplodedView
              autoPlay={false}
              completed={l.currentRecord?.status === "completed"}
              onComplete={l.completeOverviewChallenge}
              courseGuide={courseGuide}
            />
          </Suspense>
        </div>
      </div>
    );
  }

}

function ReactFlowLab({l,cur,isMobile,studentKey,canvasFocus,setCanvasFocus,memoryAddress,memoryOperation,memoryWriteValue,setMemoryAddress,setMemoryOperation,setMemoryWriteValue,memoryAccessState,statusMessage,changeView,wrapClassroom}) {
    const meta = challengeRouteMeta[cur.id] ?? {};
    const reqEdges = l.currentCircuitModel?.requiredEdges.length ?? cur.requiredConnections.length;
    const tc = l.currentCircuitModel?.testCases.length ?? 0;
    const js = getJourneyStepsForChallenge(cur.id);
    const [sandboxMode, setSandboxMode] = useState(false);
    const [assemblyMode, setAssemblyMode] = useState(false);
    const [mapMode, setMapMode] = useState(false);
    const [parameterMode, setParameterMode] = useState(false);
    useExplorationShortcuts(parameterMode);
    const [draft,setDraft]=useState(null);
    const fixedDraft = useCallback(next => setDraft({...next,mode:'fixed',challengeId:cur.id}),[cur.id]);
    const freeDraft = useCallback(next => setDraft({...next,mode:'freeform',challengeId:cur.id}),[cur.id]);
    const draftDiagnostics=useMemo(()=>describeCircuitDraft(draft),[draft]);
    const modeTitle=parameterMode?'参数探索':mapMode?'挑战地图':sandboxMode?'逻辑门沙盒':assemblyMode?'自由拼装':'电路工作台';
    const liveDraft=draft?.challengeId===cur.id&&draft.mode===(assemblyMode?'freeform':'fixed')&&!parameterMode&&!mapMode&&!sandboxMode ? draft : null;
    useCurrentStudyContext({kind:'circuit',title:`${cur.title} · ${modeTitle}`,publicContext:{chapterId:cur.chapterId},
      summary:liveDraft?draftDiagnostics.summary:`当前为${modeTitle}。${isMobile?'手机端可学习概念；接线实验请使用电脑。':'完成连接后，小芯会同步显示现场检查。'}`,
      issues:liveDraft?draftDiagnostics.issues.map(item=>item.message??item.type):[],
      testRows:liveDraft?draftDiagnostics.testRows:[],
      action:liveDraft?circuitActionEvidence(liveDraft.lastAction,liveDraft.model):null,
      circuit:liveDraft?{challengeId:cur.id,connectionCount:liveDraft.edges.length,issueCount:draftDiagnostics.issues.length,unknownOutputCount:draftDiagnostics.testRows.filter(row=>!row.passed).length,
        lastAction:safeCircuitAction(liveDraft.lastAction,liveDraft.model),
        inputs:liveDraft.model.nodes.filter(node=>node.type==='input').slice(0,16).map(node=>liveDraft.inputs[`${node.id}.out`]??liveDraft.inputs[node.id]).filter(value=>typeof value==='number'&&Number.isFinite(value)&&Math.abs(value)<=1e9)}:null});

    // 挑战路径：可拖拽调宽 / 可整体收起 / 高度限高内滚
    const [routeWidth, setRouteWidth] = useState(232);
    const [routeCollapsed, setRouteCollapsed] = useState(true);
    const startRouteResize = (event) => {
      event.preventDefault();
      const startX = event.clientX;
      const startWidth = routeWidth;
      const onMove = (ev) => setRouteWidth(Math.min(560, Math.max(180, startWidth + ev.clientX - startX)));
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    };
    // 抽屉开合只改变画布宽度：记住走线学生的平移/缩放，期间由 useCircuitViewport 触发的自动适配完成后写回。
    const toggleRoute = useCallback(() => {
      const selector = ".lab-studio-canvas-shell .circuit-flow-canvas .react-flow__viewport";
      const before = document.querySelector(selector)?.style.transform || null;
      setRouteCollapsed(open => {
        const opening = open;
        if (opening && before) {
          const restore = () => {
            const target = document.querySelector(selector);
            if (target && target.style.transform !== before) target.style.transform = before;
          };
          [40, 120, 240, 400].forEach(delay => window.setTimeout(restore, delay));
        }
        return !open;
      });
    }, []);
    const freeformSpec = freeformSpecOf(cur.id);
    // 切换关卡时退出自由拼装
    useEffect(() => { setAssemblyMode(false); }, [cur.id]);

    // 章节收起/展开：默认只展开当前关所在的章
    const [collapsedChapters, setCollapsedChapters] = useState(() => Object.fromEntries(
      LAB_STEP_CHAPTERS.map((group) => [group.chapter.id, group.chapter.id !== cur.chapterId]),
    ));
    useEffect(() => {
      setCollapsedChapters((current) => ({ ...current, [cur.chapterId]: false }));
    }, [cur.chapterId]);
    const toggleChapter = (chapterId) => setCollapsedChapters((current) => ({ ...current, [chapterId]: !current[chapterId] }));
    const setAllChapters = (collapsed) => setCollapsedChapters(Object.fromEntries(LAB_STEP_CHAPTERS.map((group) => [group.chapter.id, collapsed])));
    return wrapClassroom(
      <div className={`lab-studio ${parameterMode ? "parameter-exploration" : ""}`}>
        <ExperimentContext challenge={cur} record={l.currentRecord} onBack={()=>changeView('home')} exploration={parameterMode}/>
        <main className={`lab-studio-grid ${routeCollapsed ? "route-is-collapsed" : ""}`} style={{ "--route-width": `${routeWidth}px` }}>
          <LabDrawer className="lab-studio-route" id="lab-course-route" label="挑战路径" open={!routeCollapsed} onClose={() => setRouteCollapsed(true)} closeLabel="收起挑战路径" showClose={false}>
            <div className="lab-studio-route-title">
              <strong>挑战路径</strong>
              <span className="route-fold-group">
                <button className="route-fold-btn" onClick={() => setAllChapters(false)} type="button">全展开</button>
                <button className="route-fold-btn" onClick={() => setAllChapters(true)} type="button">全收起</button>
                <button aria-label="收起挑战路径" className="route-fold-btn route-collapse-btn" onClick={() => { toggleRoute(); }} title="收起挑战路径" type="button">◀</button>
              </span>
            </div>
            <div className="lab-studio-stepper">{LAB_STEP_CHAPTERS.map((group) => {
              const collapsed = collapsedChapters[group.chapter.id] ?? false;
              const doneCount = group.items.filter((c) => (l._progress?.[c.id]?.status) === "completed").length;
              return (
                <div className="lab-studio-step-chapter-group" key={group.chapter.id}>
                  <button
                    aria-expanded={!collapsed}
                    className={`lab-studio-step-chapter ${collapsed ? "collapsed" : ""}`}
                    onClick={() => toggleChapter(group.chapter.id)}
                    type="button"
                  >
                    <span className="chapter-caret">{collapsed ? "▸" : "▾"}</span>
                    <strong>{group.chapter.title}</strong>
                    <small>{doneCount}/{group.items.length}</small>
                  </button>
                  {collapsed ? null : group.items.map((c) => { const r = l._progress?.[c.id] ?? {}; const m = challengeRouteMeta[c.id] ?? {}; const sel = c.id === l.selectedChallengeId; return (<button className={`lab-studio-step ${statusTone(r?.status ?? "not-started")} ${sel ? "selected" : ""}`} key={c.id} onClick={() => l.selectChallenge(c.id)} title={r?.status === "locked" ? "尚未解锁：可以进去练习，解锁后才能提交检测" : undefined} type="button"><span className="lab-studio-step-number">{challengeOrderOf(c.id)}</span><span className="lab-studio-step-copy"><strong>{c.title}</strong><small>{m.focus ?? c.shortTitle}</small></span><span className="lab-studio-step-score">{labScoreText(c, r)}</span></button>); })}
                </div>
              );
            })}</div>
            <section className="lab-studio-hint"><Sparkle size={18} /><strong>学习提示</strong><p>{meta.detail ?? cur.objective}</p></section>
            <div aria-label="拖拽调整挑战路径宽度" aria-orientation="vertical" className="route-resize-handle" onPointerDown={startRouteResize} role="separator" title="拖拽调整宽度" />
          </LabDrawer>
          <section className="lab-studio-workspace">
            <Suspense fallback={null}><FocusTimer target={{kind:'lab',id:cur.id}} title={cur.title}/></Suspense>
            <div className="lab-studio-controls">
              <div><span className="eyebrow">主画布</span><h1>{parameterMode ? `${cur.title} · 参数探索` : mapMode ? "挑战依赖地图" : sandboxMode ? "逻辑门沙盒" : assemblyMode ? `${cur.title} · 自由拼装` : cur.title}</h1><p>{parameterMode ? "改变条件，实时观察计算结果；可随时返回当前工作台。" : mapMode ? "完成一个关卡，解锁依赖它的后续关卡（仿图灵完备）" : sandboxMode ? "拖拽逻辑门自由拼装，实时看结果（练习模式，不计分）" : assemblyMode ? "自己拖门组装电路，判分通过即算过关" : l.currentCircuitModel.goal}</p>{!parameterMode && !sandboxMode && !assemblyMode && !mapMode && l.submitBlocked ? <p className="lab-studio-locked-notice" role="status"><WarningCircle size={16} weight="fill" />{l.submitBlockedReason}</p> : null}</div>
              <div className="lab-studio-actionbar">
                <DrawerToggle className="lab-route-toggle" open={!routeCollapsed} controls="lab-course-route" onClick={toggleRoute}>{routeCollapsed ? "展开课程路线" : "收起课程路线"}</DrawerToggle>
                <button className={`sandbox-toggle parameter-toggle ${parameterMode ? "active" : ""}`} aria-pressed={parameterMode} onClick={() => setParameterMode(current => !current)} type="button">{parameterMode ? "← 返回工作台" : "参数实验"}</button>
                <button className={`sandbox-toggle ${!parameterMode && mapMode ? "active" : ""}`} onClick={() => { setParameterMode(false); setMapMode(!mapMode); setSandboxMode(false); setAssemblyMode(false); }} type="button">{mapMode ? "← 返回挑战" : "🗺 依赖地图"}</button>
                {freeformSpec ? <button className={`sandbox-toggle ${!parameterMode && assemblyMode ? "active" : ""}`} onClick={() => { setParameterMode(false); setAssemblyMode(!assemblyMode); setSandboxMode(false); setMapMode(false); }} type="button">{assemblyMode ? "← 固定连线" : "🔧 自由拼装"}</button> : null}
                <button className={`sandbox-toggle ${!parameterMode && sandboxMode ? "active" : ""}`} onClick={() => { setParameterMode(false); setSandboxMode(!sandboxMode); setAssemblyMode(false); setMapMode(false); }} type="button">{sandboxMode ? "← 返回闯关" : "🧩 逻辑门沙盒"}</button>
                <CourseLabMenu progress={l._progress} onSelect={l.selectCourseLab} />
              </div>
            </div>
            <div className="lab-parameter-workbench" hidden={!parameterMode}><ParameterExperiment chapterId={cur.chapterId}/></div>
            <div className="lab-active-workbench" hidden={parameterMode}>
            {mapMode ? (
              <div className="lab-studio-canvas-shell sandbox-shell"><ChallengeMap progress={l._progress} selectedId={cur.id} onEnter={(id) => { setMapMode(false); l.selectChallenge(id); }} /></div>
            ) : sandboxMode ? (
              <div className="lab-studio-canvas-shell sandbox-shell"><LogicGateSandbox progress={l._progress}/></div>
            ) : assemblyMode && freeformSpec ? (
              <div className="lab-studio-canvas-shell sandbox-shell"><GateAssemblyChallenge key={cur.id} challenge={cur} circuitModel={l.currentCircuitModel} onResult={l.handleCircuitFlowResult} onDraft={freeDraft} submitBlocked={l.submitBlocked} submitBlockedReason={l.submitBlockedReason} /></div>
            ) : (<>
            <div className="lab-studio-canvas-shell">{isMobile ? <MobileLabFallback challengeTitle={cur.title} /> : (<Suspense fallback={<div className="flow-loading">正在加载 React Flow 工作台...</div>}><CircuitFlowCanvas key={l.currentCircuitModel.id} model={l.currentCircuitModel} onResult={l.handleCircuitFlowResult} onDraft={fixedDraft} submitBlocked={l.submitBlocked} submitBlockedReason={l.submitBlockedReason} focusCommand={canvasFocus} /></Suspense>)}</div>
            {cur.id === "instruction-data" ? <CpuExecutionPanel /> : null}
            {js.length > 0 ? <DataJourneyPanel steps={js} activeStep={l.activeStep} /> : null}
            {cur.id === "memory-address" ? <MemorySystemPanel address={memoryAddress} operation={memoryOperation} state={memoryAccessState} writeValue={memoryWriteValue} onAddressChange={setMemoryAddress} onOperationChange={setMemoryOperation} onWriteValueChange={setMemoryWriteValue} /> : null}
            {cur.id === "machine-number" ? <MachineNumberPanel value={l.inputState.signedValue ?? -5} onValueChange={(v) => l.handleInputChange("signedValue", v)} /> : null}
            <details className="lab-observation"><summary>实验观察与检测说明 <span>元件属性 · 学习状态 · AI 助教</span></summary><div className="lab-studio-inspector">
              <section><span className="eyebrow">元件属性</span><strong>{l.selectedComponent}</strong><p>{l.selectedComponentDetail?.description ?? "选择一个元件查看端口、职责和信号走向。"}</p></section>
              <section><span className="eyebrow">实时状态</span><strong>{statusMessage}</strong><p>必要连线 {reqEdges} 条 · 测试用例 {tc || cur.requiredConnections.length} 组 · 最近得分 {labScoreText(cur, l.currentRecord)}</p></section>
              <section><span className="eyebrow">检测反馈</span>{l.feedback ? l.feedback.passed ? <p className="lab-studio-feedback passed"><SealCheck size={18} weight="fill" /> 本关通过，记录已保存。</p> : <p className="lab-studio-feedback failed"><WarningCircle size={18} weight="fill" /> 发现 {l.feedback.errors.length} 类问题，请按提示修正。</p> : <p className="lab-studio-feedback neutral"><Target size={18} /> 等待提交检测。</p>}</section>
              <section className={`realtime-diagnostics ${draftDiagnostics.status}`}><strong>实时数据流检测</strong><p>{draftDiagnostics.summary}</p><div className="diagnostic-test-list">{draftDiagnostics.testRows.map((r) => <div className={r.passed ? "passed" : "needs-work"} key={r.label}><span>{r.label}</span><small>实际：{r.actual}</small></div>)}</div>{draftDiagnostics.issues.length ? <div className="diagnostic-issues">{draftDiagnostics.issues.slice(0, 3).map((i) => <span key={`${i.type}-${i.message}`}>{i.type}</span>)}</div> : null}</section>
            </div></details>
            </>)}
            {l.currentCircuitModel && !parameterMode && !mapMode && !sandboxMode && (XIAOXIN_V2
              ? <XiaoxinLabDock key={cur.id} challenge={cur} draft={draft?.challengeId === cur.id && draft.mode === (assemblyMode ? 'freeform' : 'fixed') ? draft : null} studentKey={studentKey} circuitModel={l.currentCircuitModel} onFocusTarget={setCanvasFocus} />
              : <Suspense fallback={<p role="status">正在加载小芯诊断…</p>}><LearningCoachPanel key={cur.id} challenge={cur} draft={draft?.challengeId === cur.id && draft.mode === (assemblyMode ? 'freeform' : 'fixed') ? draft : null}/></Suspense>)}
            </div>
          </section>
        </main>
      </div>
    );
}

/** 讲义四项实验的入口菜单：闯关路线里和 3D 探索页都能点到，新生也能直接进入。 */
function CourseLabMenu({ progress, onSelect }) {
  return <details className="lab-course-lab-menu">
    <summary className="sandbox-toggle">📋 讲义实验</summary>
    <div className="lab-course-lab-list">
      <p>按讲义原件照做：自己接线、置数、发脉冲，填完表格即可导出 Word 报告。</p>
      {COURSE_LAB_CHALLENGES.map((item) => {
        const record = progress?.[item.id] ?? {};
        return <button className={statusTone(record.status ?? "not-started")} key={item.id} onClick={() => onSelect(item.id)} type="button">
          <span>{item.reportTitle}</span>
          <small>{record.status === "completed" ? "已完成" : "可随时进入"}</small>
        </button>;
      })}
    </div>
  </details>;
}

function ExperimentContext({challenge,record,onBack,overview=false,exploration=false}) {
  return <LabCompactBar className="lab-experiment-context" label="当前实验">
    <button className="lab-context-back" aria-label="返回课程首页" onClick={onBack} type="button"><ArrowLeft size={16}/>课程首页</button>
    <div className="lab-studio-current"><span>{exploration?'参数实验':overview?'计算机组成探索':'电路实验室'} · {challengeOrderOf(challenge.id)} / {CHALLENGES.length}</span><strong>{challenge.title}</strong><em className={exploration?'exploration':statusTone(record?.status??'not-started')}>{exploration||overview?'探索模式':statusText(record?.status??'not-started')}</em></div>
    <div className="lab-studio-score">{exploration?<><strong>不计分</strong><small>不修改关卡记录</small></>:isParticipationChallenge(challenge)?<><strong>参与型</strong><small>探索完成即通过</small></>:<><span>得分</span><strong>{record?.bestScore??0}</strong><small>/ 100</small></>}</div>
  </LabCompactBar>;
}

// Hidden circuit instances retain their draft. Their window-level undo handlers
// must not change that draft while the student is using a parameter slider.
function useExplorationShortcuts(active) {
  useEffect(() => {
    if (!active) return;
    const handler = event => {
      if ((event.ctrlKey || event.metaKey) && ["z", "y"].includes(event.key.toLowerCase())) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    };
    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  }, [active]);
}

/**
 * 小芯 V2 实验页面板：单一入口 + 右侧侧栏。诊断内容仍是 LearningCoachPanel 本体，
 * 资料与偏好只在服务端能力开启时出现标签；能力未开启时安静降级为只有诊断。
 * 面板只做布局与开合，检测、检索、偏好全部由各自组件调用真实接口。
 */
function XiaoxinLabDock({ challenge, draft, studentKey = '', circuitModel = null, onFocusTarget }) {
  const [open, setOpen] = useState(false);
  const [caps, setCaps] = useState({ retrieval: false, preferences: false, nudges: false, labLink: false });
  const [position, setPosition] = useState(undefined);
  const triggerRef = useRef(null);
  const [selection, setSelection] = useState([]);
  const [focusNote, setFocusNote] = useState('');
  const [dismissError, setDismissError] = useState('');
  const coach = useLearningCoach({ challengeId: challenge?.id ?? 'full-adder', draft });
  const classId = coach.classId || null;
  const taskId = coach.taskId || null;

  useEffect(() => {
    let alive = true;
    apiRequest('/api/student/xiaoxin/capabilities')
      .then(value => { if (alive && value && typeof value === 'object') setCaps({ retrieval: Boolean(value.retrieval), preferences: Boolean(value.preferences), nudges: Boolean(value.nudges), labLink: Boolean(value.labLink) }); })
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  // 切换账号 / 班级 / 实验即清空本次选取，避免旧资料的授权被带到新现场。
  useEffect(() => { setSelection([]); setFocusNote(''); setDismissError(''); }, [challenge?.id, classId, studentKey]);

  // 侧栏打开时给画布让位（01：固定侧栏 360–400px，电路至少保留 660px），关闭后恢复原布局。
  useEffect(() => {
    if (!open) return undefined;
    const wide = window.matchMedia('(min-width: 1060px)');
    const apply = () => { document.body.classList.toggle('xx-panel-sidebar-open', wide.matches); };
    apply();
    wide.addEventListener('change', apply);
    return () => {
      wide.removeEventListener('change', apply);
      document.body.classList.remove('xx-panel-sidebar-open');
    };
  }, [open]);

  const tabs = ['diagnosis', ...(caps.retrieval ? ['chat', 'sources'] : []), ...(caps.preferences ? ['memory'] : [])];
  const title = challenge?.title ?? '当前实验';

  // 主动提示：诊断或复验返回新 revision 后才申领；服务端负责连续性、冷却、偏好与受限阶段判定。
  const [nudge, setNudge] = useState(null);
  const claimTried = useRef(new Set());
  const runKey = coach.run ? `${coach.run.id}:${coach.run.revision}` : '';
  useEffect(() => {
    if (!open || !caps.nudges || !challenge?.id) return undefined;
    const run = coach.run;
    if (!run || !Number.isSafeInteger(run.revision)) return undefined;
    const key = `${run.id}:${run.revision}`;
    if (claimTried.current.has(key)) return undefined;
    let alive = true;
    const timer = setTimeout(async () => {
      if (claimTried.current.has(key)) return;
      claimTried.current.add(key);
      try {
        const result = await apiRequest('/api/student/xiaoxin/nudges/claim', {
          method: 'POST', body: JSON.stringify({ runId: run.id, revision: run.revision }),
        });
        if (alive && result?.offered) {
          setNudge({ runId: run.id, revision: run.revision, rule: result.rule, scope: result.scope, signal: result.signal ?? 'wiring' });
        }
      } catch { /* 服务端拒绝或功能关闭：安静降级，不打扰学生 */ }
    }, 1200);
    return () => { alive = false; clearTimeout(timer); };
  }, [open, caps.nudges, challenge?.id, draft, runKey]);

  // 定位校验只用当前 run 的检测事实与画布白名单；不改线、不提交。
  const locateNudge = (item) => {
    const run = coach.run;
    if (!run) return;
    const point = { id: run.id, revision: run.revision, challengeId: run.challengeId ?? challenge?.id, diagnosis: run.diagnosis, policy: run.policy };
    const focusMode = run.policy?.settings?.focusMode ?? 'case';
    const command = nudgeFocusCommand({ run: point, focusMode });
    const liveFingerprint = fingerprintOf(evidenceOf(draft));
    const resolved = resolveFocus({ command, model: circuitModel ?? { nodes: [] }, run: point, liveFingerprint });
    if (typeof window !== 'undefined' && window.matchMedia?.('(max-width: 1059px)').matches) setOpen(false);
    if (resolved.targetType === 'node' || resolved.targetType === 'port') {
      setFocusNote(resolved.targetType === 'node' ? '已在画布定位当前元件。' : '已在画布定位当前端口。');
      onFocusTarget?.({ targetType: resolved.targetType, targetId: resolved.targetId, token: Date.now() });
      return;
    }
    const caseIndex = Number.isInteger(resolved.targetId) ? resolved.targetId : (firstFailingCase(point) ?? 0);
    const stale = resolved.reason === 'stale';
    const missingTarget = ['missing-node', 'missing-port', 'missing-model', 'invalid-target-type', 'missing-command', 'missing-case'].includes(resolved.reason);
    setFocusNote(stale ? '当前草稿已变化，改为显示首个失败行。'
      : missingTarget ? '目标在当前画布不可用，改为显示首个失败行。'
        : '已定位到首个失败用例行。');
    onFocusTarget?.({ targetType: 'case', targetId: caseIndex, token: Date.now() });
    void item;
  };

  // 关闭主动提示：先读当前有效偏好的来源范围与版本，服务端保存成功后再收起提示。
  const dismissAllNudges = async () => {
    setDismissError('');
    try {
      const data = await apiRequest('/api/student/xiaoxin/preferences', { timeoutMs: 15000 });
      const plan = nudgeClosePlan(Array.isArray(data?.items) ? data.items : [], challenge?.id ?? null);
      await apiRequest('/api/student/xiaoxin/preferences/nudge', {
        method: 'PUT',
        timeoutMs: 15000,
        body: JSON.stringify({ scope: plan.scope, value: 'off', expectedVersion: plan.expectedVersion, confirmed: true, source: 'settings' }),
      });
      setNudge(null);
      setDismissError('');
    } catch (err) {
      if (err?.status === 409) setDismissError('主动提示设置在别处被修改过，已刷新当前版本，请再点一次“关闭主动提示”。');
      else if (err?.status === 403 || err?.status === 404) setDismissError('当前服务未开启偏好能力，暂时无法关闭主动提示。');
      else setDismissError(`关闭失败：${err?.message ?? '请稍后再试'}`);
    }
  };

  return <>
    {/* 入口与面板挂到 body：工作台祖先含 transform，position:fixed 会相对祖先定位而跑出视口。 */}
    {createPortal(<Suspense fallback={null}>
      <XiaoxinTrigger open={open} onToggle={() => setOpen(value => !value)} position={position} setPosition={setPosition} subtitle="实验助教" buttonRef={triggerRef} />
    </Suspense>, document.body)}
    {open ? createPortal(<Suspense fallback={null}>
      <XiaoxinPanel
        open={open}
        onOpenChange={setOpen}
        defaultTab="diagnosis"
        tabs={tabs}
        title="小芯"
        subtitle="实验助教"
        context={title}
        returnFocusRef={triggerRef}
        diagnosis={<>
          {nudge ? <XiaoxinNudge
            nudge={nudge}
            onDecision={() => setNudge(null)}
            onFocus={locateNudge}
            onDismissAll={dismissAllNudges}
            disabled={false}
          /> : null}
          {dismissError ? <p className="xxp-error" role="alert" data-testid="xiaoxin-nudge-error">{dismissError}</p> : null}
          {focusNote ? <p className="xxp-hint" role="status" data-testid="xiaoxin-focus-note">{focusNote}</p> : null}
          <Suspense fallback={<p role="status">正在加载小芯诊断…</p>}><LearningCoachPanel challenge={challenge} draft={draft} coach={coach} /></Suspense>
        </>}
        chat={caps.retrieval ? <LabReferenceChat
          chapterId={challenge?.chapterId}
          challengeId={challenge?.id}
          classId={classId}
          taskId={taskId}
          selected={selection}
          accountKey={studentKey}
        /> : null}
        sources={caps.retrieval ? <div className="xx-sources-slot">
          <SourcePicker challengeId={challenge?.id} chapterId={challenge?.chapterId} classId={classId ? Number(classId) : null} accountKey={studentKey} onSelectionChange={setSelection} />
          <section className="xx-shell xxp-selected-preview" data-testid="xiaoxin-selected-refs" aria-label="已选资料">
            <p>已选资料只作为提问依据；回答引用在「提问」里单独展示。{selection.length ? `当前已选 ${selection.length} 条。` : ''}</p>
            {selection.length ? <ol>
              {selection.map(item => <li key={item.ref}>
                <strong>{item.title || item.ref}</strong>
                <span>{item.kind === 'class' ? '班级资料' : item.kind === 'mine' ? '个人资料' : '课程资料'} · 版本 {item.version ?? '—'}</span>
                <code>{item.ref}</code>
              </li>)}
            </ol> : null}
          </section>
        </div> : null}
        memory={caps.preferences ? <XiaoxinPreferences scope={challenge?.id ?? 'course'} challengeId={challenge?.id ?? ''} challengeLabel={title} /> : null}
      />
    </Suspense>, document.body) : null}
  </>;
}

function DataJourneyPanel({ steps, activeStep }) { const ci = steps.length > 0 ? activeStep % steps.length : 0; return (<section className="data-journey-panel"><div className="section-heading"><div><span className="eyebrow">数据旅程检查点</span><h2>取指、译码、执行的课堂观察线</h2><p>按步骤观察地址、数据和控制信号如何经过寄存器与总线。</p></div></div><div className="journey-step-grid">{steps.map((s, i) => (<article className={i === ci ? "journey-step-card active" : "journey-step-card"} key={s.id}><div className="journey-step-head"><span>{String(i + 1).padStart(2, "0")}</span><strong>{s.title}</strong></div><code>{s.transfer}</code><p>{s.description}</p><div className="journey-registers">{s.registers.map((r) => <small key={r}>{r}</small>)}</div><div className="journey-checkpoint"><b>{s.checkpoint.question}</b><span>{s.checkpoint.answer}</span></div></article>))}</div></section>); }
