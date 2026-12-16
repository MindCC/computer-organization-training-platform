import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../apiClient.js";
import { hex8 } from "../labs/chips.js";
import { addressLabel } from "../labs/cpuLab.js";
import { CPU_REPORT_ROWS } from "../labs/courseLabReplay.js";
import {
  applyCourseCanvasAction, canvasBusText, courseCanvasMeasurements, courseCanvasProgress, courseCanvasWiringGuide,
  CANVAS_ACTION_LIMIT, createCourseCanvas, memoryGuideObservation, replayCourseCanvas,
} from "../labs/freeform/courseCanvas.js";
import { createRandomId } from "../shared/randomId.js";
import { useQuestionObservation } from "./learning/useQuestionObservation.js";
import { FreeformLab } from "./freeform/FreeformLab.jsx";
import { LabPaneResize } from "./LabPaneResize.jsx";
import { CourseLabGuide, CourseLabGuideDetails, CoursePracticeGuide, CourseWiringGuide, FetchPrediction, PredictionReview } from "./CourseLabGuide.jsx";
import { ReferenceImagePanel } from "./freeform/ReferenceImagePanel.jsx";
import { LabGoalPanel } from "./freeform/LabGoalPanel.jsx";
import { CourseLabWorksheet } from "./CourseLabWorksheet.jsx";
import { COURSE_CANVAS_GUIDES } from "../labs/freeform/courseCanvasGuide.js";
import { observePrediction } from "../labs/freeform/coursePredictions.js";
import { ALU_REPORT_KEYS, courseWorksheet, mismatchedWorksheetCells } from "../labs/freeform/courseWorksheet.js";
import { missingAluFields, aluProbeReadings, aluFlags } from "../labs/freeform/aluProbes.js";
import { datapathCycleColumns, locateFirstDatapathDifference, DATAPATH_FAULT_SAMPLES, runFaultSample } from "../labs/freeform/datapathCycles.js";
import { cpuTraceIndex, cpuTraceRowFocus, cpuTraceWrites } from "../labs/freeform/cpuTrace.js";
import { coursePracticeError, courseWiringPoints, EMPTY_PRACTICE } from "../labs/freeform/courseCanvasPractice.js";
import "./courseLab.css";
import "./freeform/freeform.css";
import "./lab/labChrome.css";
import { DrawerToggle, LabCompactBar, LabDrawer } from "./lab/LabChrome.jsx";
import { DualPortPanel } from "./DualPortPanel.jsx";
import { DatasheetDrawer } from "./freeform/DatasheetDrawer.jsx";

const emptyAnswers = () => ({ microWords: {}, tableEntries: {} });
const boardConfirmations = {
  reference: { title: "载入示例接线？", text: "会替换接线并清除实测。使用示例扣 10 分。清空后自行接齐并重新实测可恢复接线分。", accept: "载入示例接线" },
  "clear-wires": { title: "清空导线，自己接线？", text: "会清除实测并保留元件位置。数据通路会保留题目预接线。", accept: "清空并开始接线" },
  reset: { title: "重置实验？", text: "画布回到初始状态，本次实测会清除。", accept: "重置画布" },
};

function loadDraft(key, labId) {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "null");
    if (saved) return { ...saved, answers: { ...emptyAnswers(), ...saved.answers }, run: replayCourseCanvas(labId, saved.actions) };
  } catch {
    // An unreadable local draft has no effect on the board.
  }
  return { run: createCourseCanvas(labId), answers: emptyAnswers(), requestId: null };
}

function timerResult(before, after) {
  if (after.cycles.length > before.cycles.length) {
    return { text: `已记录周期 ${after.cycles.length}`, recorded: true };
  }
  if (after.trace.length > before.trace.length) {
    const step = after.trace.at(-1);
    return { text: `µA ${step.label} → ${step.nextLabel}`, recorded: true };
  }
  if (after.result.conflicts.length) return { text: "总线冲突，未记录" };
  if (after.labId === "dsvlab-cpu" && after.result.pinValue("SWCE", 0) === 1) {
    return { text: "先把 CE/OE 拨到 0" };
  }
  if (after.labId === "dsvlab-cpu" && after.result.pinValue("SWMR", 0) === 0) {
    return { text: "先把 CLR 拨到 1" };
  }
  return { text: "未记录，请检查引脚连通和接线" };
}

export function CourseLabWorkbench({ lab, student = {}, submitBlocked = false, onSubmit }) {
  const key = `course-lab-canvas:v1:${student.id ?? "practice"}:${lab.id}`;
  const [draft, setDraft] = useState(() => loadDraft(key, lab.id));
  const [studentContext, setStudentContext] = useState(null);
  const [report, setReport] = useState(null);
  const [showCompletion, setShowCompletion] = useState(false);
  const [reportVisible, setReportVisible] = useState(true);
  const [reportWidth, setReportWidth] = useState(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [progressWarning, setProgressWarning] = useState(false);
  const [guideIndex, setGuideIndex] = useState(0);
  const [guideFocus, setGuideFocus] = useState(null);
  const [focusDeviceIds, setFocusDeviceIds] = useState([]);
  const [showExample, setShowExample] = useState(false);
  const [wiringHelp, setWiringHelp] = useState(false);
  const [wiringSelection, setWiringSelection] = useState(null);
  const [wiringFocus, setWiringFocus] = useState(0);
  const [boardChange, setBoardChange] = useState(null);
  const [boardNotice, setBoardNotice] = useState("");
  const [dualPortOpen, setDualPortOpen] = useState(false);
  const [datasheetOpen, setDatasheetOpen] = useState(false);
  const [faultRun, setFaultRun] = useState(null);
  const guideDetails = useRef(null);
  const canvasWorkspace = useRef(null);
  const reportSection = useRef(null);
  const reportStart = useRef(null);
  const predictionField = useRef(null);
  const completionDialog = useRef(null);
  const boardDialog = useRef(null);
  const submitButton = useRef(null);
  const inFlight = useRef(false);
  const progressRequest = useRef(Promise.resolve());
  const { run, answers, requestId, timerFeedback, predictions } = draft;
  /** 手册抽屉按画布上真实存在的器件排序，所以从当前电路取类型集合。 */
  const boardTypes = useMemo(() => [...new Set((run.circuit?.components ?? []).map(item => item.type))], [run]);
  const submissionClass = studentContext?.submissionClass;
  const actions = run.actions;
  const alu = lab.id === "dsvlab-alu";
  const cpu = lab.id === "dsvlab-cpu";
  const memory = lab.id === "dsvlab-memory";
  const { ref: observationRef, snapshot: activitySnapshot } = useQuestionObservation(lab.id, null, !busy && !showCompletion);
  const earlierActiveMs = useRef(Number.isInteger(draft.activeMs) && draft.activeMs >= 0 ? draft.activeMs : 0);
  const practiceKey = memory ? "memoryPractice" : "independentPractice";
  const practiceStarted = Boolean(run.practiceStart);
  const practiceVisible = practiceStarted && !showExample;
  const practiceAnswers = answers[practiceKey] ?? EMPTY_PRACTICE;
  const practiceError = practiceStarted && practiceAnswers.checked ? coursePracticeError(run, practiceAnswers) : "";
  const practiceReminder = !practiceStarted ? "还没开始独立练习，直接提交将失去这 30 分。" :
    !practiceAnswers.bits ? "独立练习还没填写实测结果。" :
    !practiceAnswers.diagnosis ? "独立练习还没选故障判断，这一项占 5 分。" :
    !practiceAnswers.checked ? "独立练习已填写，建议先核对实测。" : practiceError;
  const guideSteps = COURSE_CANVAS_GUIDES[lab.id];
  const progress = useMemo(() => courseCanvasProgress(run), [run]);
  const experiment = guideSteps[guideIndex].experiment;
  const probe = !practiceVisible && !wiringHelp && guideSteps[guideIndex].probe;
  const observation = experiment && memoryGuideObservation(run, progress, experiment);
  const wiringGuide = useMemo(() => wiringHelp ? courseCanvasWiringGuide(run) : null, [run, wiringHelp]);
  const wiringPair = wiringGuide?.missing.find(pair => pair.id === wiringSelection) ?? wiringGuide?.missing[0];
  const wiringPoints = courseWiringPoints(run, progress);
  const evidence = useMemo(() => courseCanvasMeasurements(run), [run]);
  /** 运算器顶部那格原来只写「F7～F0」，学生看不出当前灯态；有灯就给出十六进制读数。 */
  const lampReading = useMemo(() => {
    if (!alu) return null;
    const ids = ["LED7", "LED6", "LED5", "LED4", "LED3", "LED2", "LED1", "LED0"];
    if (!ids.every(id => run.circuit.components.some(component => component.id === id))) return null;
    const bits = ids.map(id => String(run.result.pinValue(id, 0))).join("");
    return /^[01]{8}$/.test(bits) ? `${hex8(parseInt(bits, 2))}H` : null;
  }, [alu, run]);
  const lastCycle = evidence.cycles.at(-1);
  const worksheet = useMemo(() => courseWorksheet(lab.id, evidence), [lab.id, evidence]);
  const edits = cpu ? answers.microWords : answers.tableEntries;
  const mismatches = mismatchedWorksheetCells(worksheet, edits);
  const downloadLabel = report?.filename.endsWith(".pdf") ? "下载 PDF 报告" : "下载 Word 报告";
  // 主观题已移除：必填项只保留客观表格
  const tableFlags = cpu
    ? CPU_REPORT_ROWS.map(address => /^[01]{24}$/.test(answers.microWords[address] ?? ""))
    : alu
      ? ALU_REPORT_KEYS.map(key => /^[01]{8}$/.test(edits[key] ?? ""))
      : [progress.passed];
  const flags = tableFlags.map(Number).join("");

  useEffect(() => {
    if (submitBlocked) return;
    let active = true;
    api.courseLabReportContext(lab.id).then(({ report, ...context }) => {
      if (!active) return;
      setStudentContext(context);
      setReport(report);
    }).catch(error => { if (active) setMessage(`班级与报告读取失败：${error.message}`); });
    return () => { active = false; };
  }, [lab.id, submitBlocked]);

  useEffect(() => {
    const dialog = completionDialog.current;
    if (showCompletion && dialog && !dialog.open) dialog.showModal();
  }, [showCompletion]);

  useEffect(() => {
    const dialog = boardDialog.current;
    if (boardChange && dialog && !dialog.open) dialog.showModal();
  }, [boardChange]);

  useEffect(() => {
    function persist() {
      const activeMs = Math.min(86400000, earlierActiveMs.current + activitySnapshot().visibleActiveMs);
      try { localStorage.setItem(key, JSON.stringify({ actions, answers, requestId, activeMs, predictions })); } catch { /* The open draft remains usable. */ }
    }
    persist();
    window.addEventListener("pagehide", persist);
    return () => { window.removeEventListener("pagehide", persist); persist(); };
  }, [key, actions, answers, requestId, activitySnapshot, predictions]);

  useEffect(() => {
    if (submitBlocked || !submissionClass) return;
    let active = true;
    const payload = { surface: "canvas", labId: lab.id, actions, completedFields: [...flags].map(flag => flag === "1") };
    let timer = setTimeout(send, 700);
    function send() {
      progressRequest.current = progressRequest.current.then(async () => {
        if (!active) return;
        try {
          await api.saveCourseLabProgress(payload);
          if (active) setProgressWarning(false);
        } catch {
          if (!active) return;
          setProgressWarning(true);
          timer = setTimeout(send, 5000);
        }
      });
    }
    return () => { active = false; clearTimeout(timer); };
  }, [actions, submissionClass, flags, lab.id, submitBlocked]);

  const act = useCallback((action, confirmed = false) => {
    if (inFlight.current) return;
    const starting = action.type === "start";
    function warnTimer(text) {
      setDraft(current => ({ ...current, timerFeedback: { text, sequence: (current.timerFeedback?.sequence ?? 0) + 1 } }));
    }
    if (action.type !== "reference" && actions.length >= CANVAS_ACTION_LIMIT) {
      setMessage("本次操作已达上限。可以提交已完成的实验，或重置画布再做。");
      if (starting) warnTimer("操作已达上限");
      return;
    }
    if (action.type === "reference") {
      const initialWireCount = createCourseCanvas(lab.id).circuit.wires.length;
      if (!confirmed && (run.circuit.powered || run.circuit.wires.length !== initialWireCount)) {
        setBoardChange("reference");
        return;
      }
      setWiringHelp(false);
      setShowExample(false);
      if (practiceStarted) setGuideIndex(0);
      setGuideFocus({ ids: [] });
      setBoardNotice("示例接线已载入。检查引脚连通数，再合上总电源。");
    }
    if (action.type === "clear-wires") {
      if (!confirmed) {
        setBoardChange("clear-wires");
        return;
      }
      setGuideIndex(0);
      setShowExample(false);
      setGuideFocus(null);
      setWiringHelp(true);
      setWiringSelection(null);
      setReportVisible(true);
      setBoardNotice("");
    }
    if (starting && !run.circuit.powered) {
      warnTimer("请先合上总电源");
      return;
    }
    if (action.type !== "reference") setBoardNotice("");

    setMessage("");
    setDraft(current => {
      try {
        const next = applyCourseCanvasAction(current.run, action);
        const feedback = starting ? { ...timerResult(current.run, next), sequence: (current.timerFeedback?.sequence ?? 0) + 1 } : null;
        let trials = current.predictions;
        if (action.type === "reference" || action.type === "clear-wires" ||
            (current.run.wiringSource === "reference" && next.wiringSource === "manual")) trials = undefined;
        const trial = probe && trials?.[probe];
        if (trial && !trial.observed) {
          const observed = observePrediction(probe, current.run, next, action, trial.traceOffset);
          if (observed) trials = { ...trials, [probe]: { ...trial, observed } };
        }
        return { ...current, run: next, predictions: trials, requestId: null, timerFeedback: feedback };
      } catch {
        return current;
      }
    });
  }, [actions.length, lab.id, run.circuit.powered, run.circuit.wires.length, probe, practiceStarted]);

  function confirmBoardChange() {
    if (boardChange === "reset") {
      setDraft(current => ({ ...current, run: createCourseCanvas(lab.id), predictions: undefined, requestId: null, timerFeedback: null }));
      setGuideIndex(0);
      setGuideFocus(null);
      setShowExample(false);
      setWiringHelp(false);
      if (reportVisible) requestAnimationFrame(showGuide);
      setWiringSelection(null);
      setBoardNotice("");
      setMessage("");
    } else {
      act({ type: boardChange }, true);
      if (boardChange === "clear-wires") requestAnimationFrame(showGuide);
    }
    boardDialog.current.close();
  }
  const changeAnswer = (field, value) => setDraft(current => ({
    ...current, answers: { ...current.answers, [field]: value }, requestId: null,
    timerFeedback: field === "prediction" ? null : current.timerFeedback,
  }));

  function locateDevice(ids) {
    const board = canvasWorkspace.current;
    if (board.getBoundingClientRect().bottom < 120) board.scrollIntoView({ block: "nearest" });
    setGuideFocus(current => ({ ids, flash: (current?.flash ?? 0) + 1 }));
  }

  function showGuide() {
    const scroll = reportSection.current?.querySelector(".cl-report-scroll");
    if (!scroll) return;
    scroll.scrollTop = 0;
    scroll.querySelector(".cl-canvas-guide").focus({ preventScroll: true });
  }

  function toggleWiringHelp() {
    setReportVisible(true);
    setWiringHelp(!wiringHelp);
    setGuideFocus(wiringHelp ? { ids: [] } : null);
    requestAnimationFrame(showGuide);
  }

  function changePracticeStage(reviewExample) {
    if (!reviewExample && !practiceStarted) {
      act({ type: "start-independent-practice" });
      changeAnswer(practiceKey, EMPTY_PRACTICE);
    }
    setShowExample(reviewExample);
    setWiringHelp(false);
    if (guideFocus?.ids.length) setGuideFocus({ ids: [] });
    requestAnimationFrame(showGuide);
  }

  function goToGuideSection(section) {
    setReportVisible(true);
    requestAnimationFrame(() => {
      const scroll = reportSection.current.querySelector(".cl-report-scroll");
      if (!scroll) return;
      if (section === "prediction") {
        if (!predictionField.current) return;
        predictionField.current.focus({ preventScroll: true });
        const sectionTop = predictionField.current.closest(".cl-fetch").getBoundingClientRect().top;
        scroll.scrollTop += sectionTop - scroll.getBoundingClientRect().top - 8;
        return;
      }
      if (section === "report") {
        scroll.scrollTop = reportStart.current.offsetTop;
        reportStart.current.focus({ preventScroll: true });
        return;
      }
      const details = guideDetails.current;
      if (!details) return;
      details.open = true;
      // 展开后再量一次位置：折叠时表格高度为 0，同步量到的 offsetTop 会把它滚出视野。
      requestAnimationFrame(() => {
        const table = details.querySelector(`[data-guide-table="${section}"]`);
        const target = table?.closest(".cl-table-wrap") ?? details;
        const top = target.getBoundingClientRect().top - scroll.getBoundingClientRect().top;
        scroll.scrollTop += top - 8;
        details.focus?.({ preventScroll: true });
      });
    });
  }

  function locateFirstMismatch() {
    const scroll = reportSection.current?.querySelector(".cl-report-scroll");
    const input = scroll?.querySelector('.cl-report-worksheet input[aria-invalid="true"]');
    if (!input || !scroll) return;
    input.focus({ preventScroll: true });
    const top = input.getBoundingClientRect().top - scroll.getBoundingClientRect().top;
    scroll.scrollTop += top - 72;
    input.select?.();
  }

  async function submit() {
    if (inFlight.current || !progress.passed || flags.includes("0") || mismatches.length || !submissionClass || submitBlocked) return;
    const activeMs = Math.min(86400000, earlierActiveMs.current + activitySnapshot().visibleActiveMs);
    inFlight.current = true;
    setBusy(true);
    const submissionId = requestId ?? createRandomId("course-canvas");
    setDraft(current => ({ ...current, requestId: submissionId }));
    try {
      const { captureCourseCanvas } = await import("./freeform/captureCourseCanvas.js");
      const boardImage = await captureCourseCanvas(canvasWorkspace.current, run.circuit);
      const practice = answers[practiceKey];
      const reportAnswers = { microWords: answers.microWords, tableEntries: answers.tableEntries };
      if (practiceStarted && practice) {
        const { bits, hintLevel, diagnosis } = practice;
        reportAnswers[practiceKey] = { bits, hintLevel, diagnosis };
      }
      const saved = await api.saveCourseLabReport({ surface: "canvas", labId: lab.id, actions, answers: reportAnswers, submissionId, boardImage, activeMs });
      setReport(saved.report);
      setMessage("本次接线、实测与作答已填入讲义报告。");
      setShowCompletion(true);
      onSubmit?.(saved);
      const download = document.createElement("a");
      download.href = saved.report.downloadUrl;
      download.download = saved.report.filename;
      document.body.appendChild(download);
      download.click();
      download.remove();
    } catch (error) {
      setMessage(`提交失败：${error.message}`);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="course-lab course-lab-freeform" ref={observationRef}>
      <LabCompactBar className="cl-hero" label="实验标题与进度">
          {/* A09：标题栏只留一行标题 + 目标摘要，目标全文放进 title，避免两行高度把画布顶到 200px 以下之外 */}
          <div><h2 title={lab.title}>{lab.title}</h2><p title={lab.goal}>{lab.goal}</p></div>
          <div className="cl-hero-stats">
            <div><span>引脚连通</span><strong>{progress.connected}/{progress.total}</strong></div>
            <div><span>{alu ? "F7～F0 灯态" : cpu ? "当前微地址" : "数据指示灯"}</span>
              <strong>{alu ? (lampReading ?? "高阻") : cpu ? (evidence.uaddr === null ? "—" : addressLabel(evidence.uaddr)) : canvasBusText(run)}</strong></div>
            <div><span>实测进度</span><strong>{progress.done}/{progress.totalMeasurements}</strong></div>
            <div title={run.wiringSource === "reference" ? "示例接线会直接扣掉 10 分接线分。把线一根根删光，或点「清空导线，自己接线」，再自己接满可重新拿到 10 分。" : undefined}>
              <span>接线分</span><strong>{run.wiringSource === "reference" ? "扣 10 分" : run.wiringSource === "manual" && !wiringPoints ? "待核对" : `${wiringPoints}/10`}</strong></div>
            <DrawerToggle className="ghost-button" open={reportVisible} controls="cl-report-pane"
              onClick={() => setReportVisible(current => !current)}>{reportVisible ? "收起报告" : "展开报告"}</DrawerToggle>
            {memory ? <button type="button" className="ghost-button" onClick={() => setDualPortOpen(true)}>双端口模式</button> : null}
          </div>
      </LabCompactBar>
      <div className="cl-workarea" data-report-open={reportVisible} style={reportWidth ? { '--cl-report-width': `${reportWidth}px` } : undefined}>
        <div id="cl-lab-canvas" className="cl-freeform-workspace" ref={canvasWorkspace}>
        {/* 画布选中器件时同步给讲义对照图 */}
        {dualPortOpen && memory ? <DualPortPanel studentId={student.id ?? "practice"} onClose={() => setDualPortOpen(false)} /> : null}
        <DatasheetDrawer open={datasheetOpen} presentTypes={boardTypes} onClose={() => setDatasheetOpen(false)} />

        <FreeformLab height="max(560px, calc(100dvh - 175px))" layoutSignal={reportVisible} canvasRun={run} onCanvasAction={act}
          onCanvasReset={() => { if (!inFlight.current) setBoardChange("reset"); }}
          onOpenDatasheet={() => setDatasheetOpen(true)}
          guideFocus={guideFocus} timerFeedback={timerFeedback} boardNotice={boardNotice}
          wiringHelp={wiringHelp} onWiringHelp={toggleWiringHelp} wiringPair={wiringPair} wiringFocus={wiringFocus} wrongWires={wiringGuide?.wrong}
          onSelectDevice={id => setFocusDeviceIds(id ? [id] : [])} />
        </div>
        {reportVisible && <LabPaneResize label="调整步骤与报告栏宽度" controls="cl-report-pane"
          minWidth={255} maxShare={0.66} onResize={setReportWidth} />}
        <LabDrawer as="section" ref={reportSection} id="cl-report-pane" className="cl-panel cl-report-pane" label="实验记录和报告" open={reportVisible} onClose={() => setReportVisible(false)} showClose={false}>
          <header><h3>实验步骤与报告</h3></header>
          <div className="cl-report-scroll" tabIndex={0} aria-label="实验表格与报告填写">
          {wiringGuide ? <CourseWiringGuide pair={wiringPair} sections={wiringGuide.sections} missing={wiringGuide.missing.length} wrong={wiringGuide.wrong}
            connected={progress.connected} total={progress.total} locate={() => setWiringFocus(current => current + 1)}
            next={() => {
              const index = wiringGuide.missing.indexOf(wiringPair);
              setWiringSelection(wiringGuide.missing[(index + 1) % wiringGuide.missing.length].id);
            }} onClose={toggleWiringHelp} />
          : practiceVisible ? <CoursePracticeGuide labId={lab.id} answers={practiceAnswers} error={practiceError}
            onChange={changes => changeAnswer(practiceKey, { ...practiceAnswers, ...changes })}
            onReviewExample={() => changePracticeStage(true)} onLocateDevice={locateDevice} onReport={() => goToGuideSection("report")} />
          : <><LabGoalPanel labId={lab.id} /><ReferenceImagePanel labId={lab.id} focusIds={guideFocus?.ids?.length ? guideFocus.ids : focusDeviceIds} onPickDevice={id => { setFocusDeviceIds([id]); locateDevice([id]); }} />
          <CourseLabGuide labId={lab.id} steps={guideSteps} index={guideIndex} observation={observation}
            predictions={predictions} run={run} progress={progress} fetchPrediction={answers.prediction ?? ""}
            onPredict={choice => setDraft(current => ({ ...current, predictions: { ...current.predictions,
              [probe]: choice == null ? undefined : { choice, traceOffset: current.run.trace.length } } }))}
            onSelect={index => {
              setGuideIndex(index);
              if (guideFocus?.ids.length) setGuideFocus({ ids: [] });
              requestAnimationFrame(showGuide);
            }}
            locating={Boolean(guideFocus?.ids.length)} onLocate={() => setGuideFocus({ ids: guideFocus?.ids.length ? [] : guideSteps[guideIndex].targets })}
            onLocateDevice={locateDevice}
            onJump={goToGuideSection}
            practiceAction={<button className="ghost-button" type="button"
              disabled={!practiceStarted && !progress.passed}
              title={practiceStarted || progress.passed ? "" : "完成讲义部分的实测与表格后即可开始独立练习"}
              onClick={() => changePracticeStage(false)}>
              {practiceStarted ? "返回独立练习（30 分）"
                : progress.passed ? "开始独立练习（30 分）"
                : `独立练习 30 分 · 待完成讲义${progress.connected < progress.total ? `（接线 ${progress.connected}/${progress.total}）` : "（实测与表格）"}`}
            </button>} /></>}
        <div className="cl-report-start">
          <h3 ref={reportStart} tabIndex={-1}>本次实验报告</h3>
          <button className="ghost-button" type="button" onClick={wiringHelp ? toggleWiringHelp : showGuide}>
            {practiceVisible ? "回到独立练习" : "回到「跟着做」"}
          </button>
        </div>
        <div className="cl-feedback">
          <strong>画布实测记录</strong>
          {progress.errors.map(error => <p key={error}>{error}</p>)}
          {alu && <>
            <p>DR1 {hex8(evidence.dr1)}H · DR2 {hex8(evidence.dr2)}H · 已观察 {Object.keys(evidence.readings).length}/32 项基本运算。</p>
            <p>已填写 {ALU_REPORT_KEYS.filter(key => /^[01]{8}$/.test(edits[key] ?? "")).length}/{ALU_REPORT_KEYS.length} 格。</p>
          </>}
          {lab.id === "dsvlab-memory" && <p>实际写入 {evidence.writes.length} 次 · 总线读出 {evidence.reads.length} 次。</p>}
          {lab.id === "dsvlab-datapath" && <>
            <p>已从画布节拍发生器记录 {evidence.cycles.length} 个周期。</p>
            {lastCycle && <p>本拍总线采样 {lastCycle.bus === null ? "高阻" : `${hex8(lastCycle.bus)}H`}，DR1 {hex8(lastCycle.dr1Before)}H→{hex8(lastCycle.dr1After)}H。</p>}
            {evidence.cycles.length > 0 && (() => {
              const found = locateFirstDatapathDifference(evidence.cycles, []);
              const rows = evidence.cycles.map(datapathCycleColumns);
              return <div className="cl-datapath-cycles" aria-label="数据通路逐拍表">
                <p>{found.complete ? "逐拍表：未标出冲突或异常驱动。" : `第一处差异在第 ${found.index} 拍：${found.problems.join("；")}。`}</p>
                <table>
                  <thead><tr><th>拍</th><th>总线来源</th><th>总线值</th><th>锁存的寄存器</th><th>RAM 写</th></tr></thead>
                  <tbody>{rows.map(row => <tr key={row.index} className={row.conflict ? "is-conflict" : ""}>
                    <td>{row.index}</td>
                    <td>{row.busFrom}{row.conflict ? "（两源争用）" : ""}</td>
                    <td>{row.bus === null ? "高阻" : `${hex8(row.bus)}H`}</td>
                    <td>{[row.latched.DR1 != null ? `DR1=${hex8(row.latched.DR1)}H` : null, row.latched.DR2 != null ? `DR2=${hex8(row.latched.DR2)}H` : null, row.latched.AR != null ? `AR=${hex8(row.latched.AR)}H` : null].filter(Boolean).join("，") || "无（目的保持）"}</td>
                    <td>{row.ramWrite ? "写入" : "—"}</td>
                  </tr>)}</tbody>
                </table>
                <details open><summary>故障样例（单独标记，不计入得分）</summary>
                  <ul className="cl-fault-samples">{DATAPATH_FAULT_SAMPLES.map(sample => <li key={sample.id}>
                    <button type="button" className="ghost-button" aria-pressed={faultRun?.sample?.id === sample.id}
                      onClick={() => setFaultRun(runFaultSample(sample.id))}>{sample.label}</button>
                    <small>{sample.description}</small>
                  </li>)}</ul>
                  {faultRun && <p role="status" className="cl-fault-verdict">
                    {faultRun.verdict} · 保存前 DR1={faultRun.snapshot.dr1[0]} DR2={faultRun.snapshot.dr2[0]} AR={faultRun.snapshot.ar[0]}；
                    本拍后 DR1={faultRun.snapshot.dr1[1]} DR2={faultRun.snapshot.dr2[1]} AR={faultRun.snapshot.ar[1]}；
                    总线来源 {faultRun.columns.busFrom}；RAM 写 {faultRun.cycle.ramWrite ? "是" : "否"}。
                  </p>}
                </details>
              </div>;
            })()}
          </>}
          {cpu && evidence.trace.length > 0 && <div className="cl-cpu-trace" aria-label="微程序逐拍索引">
            <p>逐拍索引 {evidence.trace.length} 拍 · 存储写拍 {cpuTraceWrites(evidence.trace).length} 次；点表行联动画布。</p>
            <table>
              <thead><tr><th>微地址</th><th>24 位实测控制字</th><th>后继</th><th>操作</th></tr></thead>
              <tbody>{cpuTraceIndex(evidence.trace).map(row => <tr key={row.index}
                onClick={() => locateDevice(cpuTraceRowFocus(row))} role="button" tabIndex={0}
                onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); locateDevice(cpuTraceRowFocus(row)); } }}>
                <td>{row.label}</td><td><code>{row.wordBits}</code></td><td>{row.nextLabel}</td>
                <td>{row.microOp ?? "—"}{row.ramWrite ? "（写存储）" : ""}</td>
              </tr>)}</tbody>
            </table>
          </div>}
        </div>
        <fieldset className="cl-course-fieldset cl-answers" disabled={busy}>
          {cpu && <FetchPrediction fieldRef={predictionField} value={answers.prediction ?? ""} onLocateDevice={locateDevice}
            onChange={value => changeAnswer("prediction", value)}
            onVerify={() => {
              setWiringHelp(false);
              setShowExample(true);
              setGuideIndex(guideSteps.findIndex(step => step.probe === "fetch"));
              if (guideFocus?.ids.length) setGuideFocus({ ids: [] });
              requestAnimationFrame(showGuide);
            }} />}
          <CourseLabWorksheet worksheet={worksheet} entries={edits} cpu={cpu} alu={alu}
            onEdit={values => changeAnswer(cpu ? "microWords" : "tableEntries", values)} />
          <PredictionReview steps={guideSteps} predictions={predictions} />
        </fieldset>
          <CourseLabGuideDetails labId={lab.id} steps={guideSteps} datapath={lab.id === "dsvlab-datapath"} detailsRef={guideDetails} worksheet={worksheet}
            onLocateDevice={locateDevice} onWidenReport={() => setReportWidth(950)} />
          </div>
          <footer>
          {submitBlocked && <p>请用学生账号提交报告。</p>}
          {!submitBlocked && studentContext && !submissionClass && <p role="status">
            {studentContext.classes.length
              ? `账号同时在 ${studentContext.classes.length} 个授课班级（${studentContext.classes.map(item => item.name).join("、")}）。讲义报告只能归入唯一班级，请老师先在班级名单里移除多余归属，再刷新本页提交。`
              : "请联系老师将账号加入授课班级。"}
          </p>}
          {progressWarning && <p role="status">班级进度正在重新同步。</p>}
          {progress.passed && practiceReminder && <p className="cl-practice-reminder">
            {practiceReminder} {!practiceVisible && <button className="cl-guide-full" type="button" onClick={() => changePracticeStage(false)}>
              {practiceStarted ? "继续独立题" : "去做独立题"}
            </button>}
          </p>}
          {alu && <div className="cl-alu-probes" aria-label="运算器三探针与 C/V 分栏">
            <table>
              <thead><tr><th>探针</th><th>读数</th></tr></thead>
              <tbody>{aluProbeReadings(run.result).map(probe => <tr key={probe.id}>
                <td>{probe.label}</td><td>{probe.text}</td>
              </tr>)}</tbody>
            </table>
            {(() => {
              const dr1 = evidence.dr1;
              const dr2 = evidence.dr2;
              const index = Number.parseInt(String(edits["__alu-index"] ?? ""), 10);
              const flags = aluFlags({ dr1, dr2, m: 0, index: Number.isInteger(index) ? index : 0, carryIn: true });
              if (!flags) return <p>先置数 DR1、DR2，再读取 C/V。</p>;
              return <div className="cl-alu-flags">
                <span>{flags.cText}</span><span>{flags.vText}</span><span>F7～F0 = {flags.fText}（{flags.hex}H）</span>
              </div>;
            })()}
          </div>}
          {alu && missingAluFields(edits).length > 0 && <p role="status" className="cl-alu-missing">
            实验一还有 {missingAluFields(edits).length} 格未填：{missingAluFields(edits).slice(0, 3).map(field => field.label).join("、")}{missingAluFields(edits).length > 3 ? " 等" : ""}。补齐后才能提交。
          </p>}
          {mismatches.length > 0 && <p role="status">
            {mismatches[0].label} 填的是 {edits[mismatches[0].key]}，实测是 {mismatches[0].value}。请对照标红的格子改正。
            <button className="cl-link-button" type="button" onClick={locateFirstMismatch}>定位到错格</button>
          </p>}
          {message && <p role="status">{message}</p>}
          <div className="cl-actions">
            <button ref={submitButton} className="primary-button" disabled={submitBlocked || busy || !progress.passed || !submissionClass || flags.includes("0") || mismatches.length > 0} onClick={submit} type="button">
              {busy ? "正在生成 Word" : "提交并导出 Word"}
            </button>
            {report && <a className="ghost-button" href={report.downloadUrl} download>{downloadLabel}</a>}
          </div>
          </footer>
        </LabDrawer>
      </div>

      {boardChange && <dialog ref={boardDialog} className="cl-completion-dialog" aria-labelledby="cl-board-dialog-title" onClose={() => setBoardChange(null)}>
        <h2 id="cl-board-dialog-title">{boardConfirmations[boardChange].title}</h2>
        <p>{boardConfirmations[boardChange].text}</p>
        <form method="dialog" className="cl-actions">
          <button className="ghost-button" autoFocus type="submit">取消</button>
          <button className="primary-button" type="button" onClick={confirmBoardChange}>{boardConfirmations[boardChange].accept}</button>
        </form>
      </dialog>}
      {showCompletion && <dialog ref={completionDialog} className="cl-completion-dialog" aria-labelledby="cl-completion-title"
        onClose={() => { setShowCompletion(false); submitButton.current?.focus(); }}>
        <h2 id="cl-completion-title">实验提交成功</h2>
        <p>实验报告已存档。{report.passed ? "本次成绩已通过。" : "本次成绩未通过，请核对实测和作答后重新提交。"}</p>
        <dl>
          <div><dt>学号</dt><dd>{studentContext.studentNo}</dd></div>
          <div><dt>姓名</dt><dd>{studentContext.displayName}</dd></div>
          <div><dt>项目名称</dt><dd>{lab.title}</dd></div>
          {(alu || report.scoreDetails) && <div><dt>得分</dt><dd>{report.score}/100</dd></div>}
          {report.scoreDetails && <>
            <div><dt>接线</dt><dd>{report.scoreDetails.wiring}/10</dd></div>
            <div><dt>讲义实验</dt><dd>{report.scoreDetails.example}/60</dd></div>
            <div><dt>独立题</dt><dd>{report.scoreDetails.independent}/30</dd></div>
            {report.scoreDetails.table && <div><dt>讲义灯态</dt><dd>{report.scoreDetails.table.correct}/{report.scoreDetails.table.total} 格正确</dd></div>}
          </>}
        </dl>
        <form method="dialog" className="cl-actions">
          <button className="ghost-button" type="submit">返回实验</button>
          <a className="primary-button" href={report.downloadUrl} download>{downloadLabel}</a>
        </form>
      </dialog>}
    </div>
  );
}
