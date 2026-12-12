import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../apiClient.js";
import { hex8 } from "../labs/chips.js";
import { addressLabel } from "../labs/cpuLab.js";
import { CPU_REPORT_EXPLANATIONS, CPU_REPORT_ROWS } from "../labs/courseLabReplay.js";
import {
  applyCourseCanvasAction, canvasBusText, courseCanvasMeasurements, courseCanvasProgress, courseCanvasWiringGuide,
  CANVAS_ACTION_LIMIT, createCourseCanvas, memoryGuideObservation, replayCourseCanvas,
} from "../labs/freeform/courseCanvas.js";
import { createRandomId } from "../shared/randomId.js";
import { useQuestionObservation } from "./learning/useQuestionObservation.js";
import { FreeformLab } from "./freeform/FreeformLab.jsx";
import { LabPaneResize } from "./LabPaneResize.jsx";
import { CourseLabGuide, CourseLabGuideDetails, CoursePracticeGuide, CourseWiringGuide, PredictionReview } from "./CourseLabGuide.jsx";
import { ReferenceImagePanel } from "./freeform/ReferenceImagePanel.jsx";
import { LabGoalPanel } from "./freeform/LabGoalPanel.jsx";
import { CourseLabWorksheet } from "./CourseLabWorksheet.jsx";
import { COURSE_CANVAS_GUIDES } from "../labs/freeform/courseCanvasGuide.js";
import { LESSONS, observePrediction } from "../labs/freeform/coursePredictions.js";
import { ALU_REPORT_KEYS, courseWorksheet, mismatchedWorksheetCells } from "../labs/freeform/courseWorksheet.js";
import { coursePracticeError, courseWiringPoints, EMPTY_PRACTICE } from "../labs/freeform/courseCanvasPractice.js";
import "./courseLab.css";
import "./freeform/freeform.css";

const emptyAnswers = () => ({ principle: "", summary: "", prediction: "", microWords: {}, tableEntries: {} });
const boardConfirmations = {
  reference: { title: "载入示例接线？", text: "会替换当前接线并清除本次实测，接线分直接扣掉 10 分（满分 10 分全部不计）。已填写的报告文字会保留。", accept: "载入示例接线" },
  "clear-wires": { title: "清空导线，自己接线？", text: "会清除本次实测。元件位置和已填写的报告文字会保留。数据通路会保留题目自带的预接线。", accept: "清空并开始接线" },
  reset: { title: "重置实验？", text: "画布回到初始状态，本次实测会清除。已填写的报告文字会保留。", accept: "重置画布" },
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
  if (after.labId === "dsvlab-cpu" && after.result.pinValue("SWMR", 0) === 0) {
    return { text: "先把 CLR 拨到 1" };
  }
  return { text: "本次未记录" };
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
  const [needsPrediction, setNeedsPrediction] = useState(false);
  const [showExample, setShowExample] = useState(false);
  const [wiringHelp, setWiringHelp] = useState(false);
  const [wiringSelection, setWiringSelection] = useState(null);
  const [wiringFocus, setWiringFocus] = useState(0);
  const [boardChange, setBoardChange] = useState(null);
  const [boardNotice, setBoardNotice] = useState("");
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
  const guideSteps = COURSE_CANVAS_GUIDES[lab.id];
  const progress = useMemo(() => courseCanvasProgress(run), [run]);
  const experiment = guideSteps[guideIndex].experiment;
  const probe = !practiceVisible && !wiringHelp && guideSteps[guideIndex].probe;
  const observation = experiment && memoryGuideObservation(run, progress, experiment);
  const wiringGuide = useMemo(() => wiringHelp ? courseCanvasWiringGuide(run) : null, [run, wiringHelp]);
  const wiringPair = wiringGuide?.missing.find(pair => pair.id === wiringSelection) ?? wiringGuide?.missing[0];
  const wiringPoints = courseWiringPoints(run, progress);
  const evidence = useMemo(() => courseCanvasMeasurements(run), [run]);
  const lastCycle = evidence.cycles.at(-1);
  const worksheet = useMemo(() => courseWorksheet(lab.id, evidence), [lab.id, evidence]);
  const edits = cpu ? answers.microWords : answers.tableEntries;
  const mismatches = mismatchedWorksheetCells(worksheet, edits);
  const downloadLabel = report?.filename.endsWith(".pdf") ? "下载 PDF 报告" : "下载原报告";
  const flags = [Boolean(answers.principle.trim()), Boolean(answers.summary.trim()),
    ...(alu ? ALU_REPORT_KEYS.map(key => /^[01]{8}$/.test(edits[key] ?? "")) : []),
    ...(cpu ? [Boolean(answers.prediction.trim()), ...Object.keys(CPU_REPORT_EXPLANATIONS).map(field => Boolean(answers[field]?.trim())),
      ...CPU_REPORT_ROWS.map(address => /^[01]{24}$/.test(answers.microWords[address] ?? ""))] : [])].map(Number).join("");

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
      setGuideFocus({ ids: [] });
      setBoardNotice("示例接线已载入。检查引脚连通数，再合上总电源。");
    }
    if (action.type === "clear-wires") {
      if (!confirmed) {
        setBoardChange("clear-wires");
        return;
      }
      setGuideIndex(0);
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
    if (starting && cpu && !answers.prediction.trim()) {
      setNeedsPrediction(true);
      warnTimer("请先填写取指预测");
      return;
    }
    setMessage("");
    setDraft(current => {
      try {
        const next = applyCourseCanvasAction(current.run, action);
        const feedback = starting ? { ...timerResult(current.run, next), sequence: (current.timerFeedback?.sequence ?? 0) + 1 } : null;
        let trials = current.predictions;
        if (action.type === "reference" || action.type === "clear-wires") trials = undefined;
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
  }, [actions.length, answers.prediction, cpu, lab.id, run.circuit.powered, run.circuit.wires.length, probe]);

  function confirmBoardChange() {
    if (boardChange === "reset") {
      setDraft(current => ({ ...current, run: createCourseCanvas(lab.id), predictions: undefined, requestId: null, timerFeedback: null }));
      setGuideIndex(0);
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
    if (guideFocus?.ids.length) setGuideFocus({ ids: [] });
    requestAnimationFrame(showGuide);
  }

  function goToGuideSection(section) {
    setReportVisible(true);
    requestAnimationFrame(() => {
      const scroll = reportSection.current.querySelector(".cl-report-scroll");
      if (section === "prediction") {
        predictionField.current?.focus({ preventScroll: true });
        scroll.scrollTop = predictionField.current?.offsetTop - 30;
        return;
      }
      if (section === "report") {
        scroll.scrollTop = reportStart.current.offsetTop;
        reportStart.current.focus({ preventScroll: true });
        return;
      }
      const details = guideDetails.current;
      details.open = true;
      const table = details.querySelector(`[data-guide-table="${section}"]`);
      scroll.scrollTop = (table?.closest(".cl-table-wrap") ?? details).offsetTop;
    });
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
      const { [practiceKey]: practice, ...reportAnswers } = answers;
      if (practiceStarted && practice) {
        const { bits, explanation, hintLevel, diagnosis } = practice;
        reportAnswers[practiceKey] = { bits, explanation, hintLevel, diagnosis };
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
      <header className="cl-hero">
          <div><h2>{lab.title}</h2><p>{lab.goal}</p></div>
          <div className="cl-hero-stats">
            <div><span>引脚连通</span><strong>{progress.connected}/{progress.total}</strong></div>
            <div><span>{cpu ? "当前微地址" : "数据指示灯"}</span>
              <strong>{alu ? "F7～F0" : cpu ? (evidence.uaddr === null ? "—" : addressLabel(evidence.uaddr)) : canvasBusText(run)}</strong></div>
            <div><span>实测进度</span><strong>{progress.done}/{progress.totalMeasurements}</strong></div>
            <div title={run.wiringSource === "reference" ? "示例接线会直接扣掉 10 分接线分。把线一根根删光，或点「清空导线，自己接线」，再自己接满可重新拿到 10 分。" : undefined}>
              <span>接线分</span><strong>{run.wiringSource === "reference" ? "扣 10 分" : run.wiringSource === "manual" && !wiringPoints ? "待核对" : `${wiringPoints}/10`}</strong></div>
            <button className="ghost-button" type="button" aria-expanded={reportVisible} aria-controls="cl-report-pane"
              onClick={() => setReportVisible(current => !current)}>{reportVisible ? "收起报告" : "展开报告"}</button>
          </div>
      </header>
      <div className="cl-workarea" data-report-open={reportVisible} style={reportWidth ? { '--cl-report-width': `${reportWidth}px` } : undefined}>
        <div id="cl-lab-canvas" className="cl-freeform-workspace" ref={canvasWorkspace}>
        {/* 画布选中器件时同步给讲义对照图 */}

        <FreeformLab height="max(560px, calc(100dvh - 175px))" canvasRun={run} onCanvasAction={act}
          onCanvasReset={() => { if (!inFlight.current) setBoardChange("reset"); }}
          guideFocus={guideFocus} timerFeedback={timerFeedback} boardNotice={boardNotice}
          wiringHelp={wiringHelp} onWiringHelp={toggleWiringHelp} wiringPair={wiringPair} wiringFocus={wiringFocus} wrongWires={wiringGuide?.wrong}
          onSelectDevice={id => setFocusDeviceIds(id ? [id] : [])} />
        </div>
        {reportVisible && <LabPaneResize label="调整步骤与报告栏宽度" controls="cl-report-pane"
          minWidth={255} maxShare={0.44} onResize={setReportWidth} />}
        <section ref={reportSection} id="cl-report-pane" className="cl-panel cl-report-pane" aria-label="实验记录和报告" hidden={!reportVisible}>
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
            predictions={predictions} run={run} progress={progress}
            onPredict={choice => setDraft(current => ({ ...current, predictions: { ...current.predictions,
              [probe]: choice == null ? undefined : { choice, traceOffset: current.run.trace.length } } }))}
            onSelect={index => {
              setGuideIndex(index);
              if (guideFocus?.ids.length) setGuideFocus({ ids: [] });
              requestAnimationFrame(showGuide);
            }}
            locating={Boolean(guideFocus?.ids.length)} onLocate={() => setGuideFocus({ ids: guideFocus?.ids.length ? [] : guideSteps[guideIndex].targets })}
            onLocateDevice={locateDevice}
            notice={needsPrediction && !answers.prediction.trim() ? "填写取指顺序预测后才能点 Start。" : ""}
            onJump={goToGuideSection}
            practiceAction={(progress.passed || practiceStarted) && <button className="ghost-button" type="button"
              onClick={() => changePracticeStage(false)}>{practiceStarted ? "返回独立练习" : "开始独立练习"}</button>} /></>}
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
          </>}
          {cpu && evidence.trace.length > 0 && <table>
            <thead><tr><th>微地址</th><th>24 位实测控制字</th><th>后继</th></tr></thead>
            <tbody>{evidence.trace.map((row, index) => <tr key={index}>
              <td>{row.label}</td><td><code>{row.word.toString(2).padStart(24, "0")}</code></td><td>{row.nextLabel}</td>
            </tr>)}</tbody>
          </table>}
        </div>
        <fieldset className="cl-course-fieldset cl-answers" disabled={busy}>
          <CourseLabWorksheet worksheet={worksheet} entries={edits} cpu={cpu} alu={alu}
            onEdit={values => changeAnswer(cpu ? "microWords" : "tableEntries", values)} />
          {cpu && <>
            {Object.entries(CPU_REPORT_EXPLANATIONS).map(([field, label]) => <label key={field}>{label}
              <textarea maxLength={3000} rows={2} value={answers[field] ?? ""} onChange={event => changeAnswer(field, event.target.value)} />
            </label>)}
            <label>取指顺序预测<textarea ref={predictionField} maxLength={3000} value={answers.prediction} onChange={event => {
              changeAnswer("prediction", event.target.value);
              if (event.target.value.trim()) setNeedsPrediction(false);
            }} /></label>
          </>}
          <PredictionReview steps={guideSteps} predictions={predictions} />
          <label>{lab.id === "dsvlab-alu" ? "原理说明与减法手算" : cpu ? "原理说明（电路结构）" : "原理说明"}
            <span className="cl-memory-prompt">{LESSONS[lab.id].reflection}</span>
            <textarea maxLength={3000} rows={3} value={answers.principle} onChange={event => changeAnswer("principle", event.target.value)} />
          </label>
          <label>实验总结<textarea maxLength={3000} rows={3} value={answers.summary} onChange={event => changeAnswer("summary", event.target.value)} /></label>
        </fieldset>
          <CourseLabGuideDetails labId={lab.id} steps={guideSteps} datapath={lab.id === "dsvlab-datapath"} detailsRef={guideDetails} worksheet={worksheet}
            onLocateDevice={locateDevice} />
          </div>
          <footer>
          {submitBlocked && <p>请用学生账号提交报告。</p>}
          {!submitBlocked && studentContext && !submissionClass && <p role="status">
            {studentContext.classes.length ? "账号有多个授课班级，请联系老师确认后提交。" : "请联系老师将账号加入授课班级。"}
          </p>}
          {progressWarning && <p role="status">班级进度正在重新同步。</p>}
          {mismatches.length > 0 && <p role="status">{mismatches[0].label}与实测不一致，请核对标红的格子。</p>}
          {message && <p role="status">{message}</p>}
          <div className="cl-actions">
            <button ref={submitButton} className="primary-button" disabled={submitBlocked || busy || !progress.passed || !submissionClass || flags.includes("0") || mismatches.length > 0} onClick={submit} type="button">
              {busy ? "正在生成 PDF" : "提交并导出 PDF"}
            </button>
            {report && <a className="ghost-button" href={report.downloadUrl} download>{downloadLabel}</a>}
          </div>
          </footer>
        </section>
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
        <p>实验报告已存档。</p>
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
