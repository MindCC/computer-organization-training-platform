import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../apiClient.js";
import { hex8 } from "../labs/chips.js";
import { addressLabel } from "../labs/cpuLab.js";
import { CPU_REPORT_EXPLANATIONS, CPU_REPORT_ROWS } from "../labs/courseLabReplay.js";
import {
  applyCourseCanvasAction, canvasBusText, courseCanvasMeasurements, courseCanvasProgress,
  CANVAS_ACTION_LIMIT, createCourseCanvas, replayCourseCanvas, importCourseWiring,
} from "../labs/freeform/courseCanvas.js";
import { courseCanvasPreset } from "../labs/freeform/presets.js";
import { createRandomId } from "../shared/randomId.js";
import { FreeformLab } from "./freeform/FreeformLab.jsx";
import { CourseLabGuide, CourseLabGuideDetails } from "./CourseLabGuide.jsx";
import { CourseLabWorksheet } from "./CourseLabWorksheet.jsx";
import { COURSE_CANVAS_GUIDES } from "../labs/freeform/courseCanvasGuide.js";
import { ALU_REPORT_KEYS, courseWorksheet, mismatchedWorksheetCells } from "../labs/freeform/courseWorksheet.js";
import "./courseLab.css";
import "./freeform/freeform.css";

const emptyAnswers = () => ({ principle: "", summary: "", prediction: "", microWords: {}, tableEntries: {} });

/**
 * 接线指引必须跟画布上真正要接的那份参考电路一致：
 * 讲义操作画布用的是 courseCanvasPreset，指引也从它推导，否则步骤数对不上、永远接不满。
 */
function presetCircuitFor(labId) {
  return () => courseCanvasPreset(labId);
}

function loadDraft(key, labId) {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "null");
    if (saved) return { ...saved, answers: { ...emptyAnswers(), ...saved.answers }, run: replayCourseCanvas(labId, saved.actions) };
  } catch {
    // An unreadable local draft has no effect on the board.
  }
  return { run: createCourseCanvas(labId), answers: emptyAnswers(), requestId: null };
}

export function CourseLabWorkbench({ lab, student = {}, submitBlocked = false, onSubmit }) {
  const key = `course-lab-canvas:v1:${student.id ?? "practice"}:${lab.id}`;
  const preset = useMemo(() => presetCircuitFor(lab.id), [lab.id]);
  const [draft, setDraft] = useState(() => loadDraft(key, lab.id));
  const [studentContext, setStudentContext] = useState(null);
  const [classId, setClassId] = useState("");
  const [report, setReport] = useState(null);
  const [showCompletion, setShowCompletion] = useState(false);
  const [reportVisible, setReportVisible] = useState(true);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [progressWarning, setProgressWarning] = useState(false);
  const [guideIndex, setGuideIndex] = useState(0);
  const [guideTargets, setGuideTargets] = useState(null);
  const [needsPrediction, setNeedsPrediction] = useState(false);
  const guideDetails = useRef(null);
  const canvasWorkspace = useRef(null);
  const reportSection = useRef(null);
  const predictionField = useRef(null);
  const completionDialog = useRef(null);
  const submitButton = useRef(null);
  const inFlight = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const progressRequest = useRef(Promise.resolve());
  const { run, answers, requestId } = draft;
  const classes = studentContext?.classes ?? [];
  const actions = run.actions;
  const alu = lab.id === "dsvlab-alu";
  const cpu = lab.id === "dsvlab-cpu";
  const guideSteps = COURSE_CANVAS_GUIDES[lab.id];
  const progress = useMemo(() => courseCanvasProgress(run), [run]);
  const evidence = useMemo(() => courseCanvasMeasurements(run), [run]);
  const lastCycle = evidence.cycles.at(-1);
  const worksheet = useMemo(() => courseWorksheet(lab.id, evidence), [lab.id, evidence]);
  const edits = cpu ? answers.microWords : answers.tableEntries;
  const mismatches = mismatchedWorksheetCells(worksheet, edits);
  const downloadLabel = report?.filename.endsWith(".docx") ? "下载 Word 报告" : "下载历史报告";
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
      setClassId(context.classes.length === 1 ? String(context.classes[0].id) : "");
      setReport(report);
    }).catch(error => { if (active) setMessage(`班级与报告读取失败：${error.message}`); });
    return () => { active = false; };
  }, [lab.id, submitBlocked]);

  useEffect(() => {
    const dialog = completionDialog.current;
    if (showCompletion && dialog && !dialog.open) dialog.showModal();
  }, [showCompletion]);

  useEffect(() => {
    try { localStorage.setItem(key, JSON.stringify({ actions, answers, requestId })); } catch { /* The open draft remains usable. */ }
  }, [key, actions, answers, requestId]);

  useEffect(() => {
    if (submitBlocked || !classId) return;
    let active = true;
    const payload = { surface: "canvas", labId: lab.id, classId: Number(classId), actions, completedFields: [...flags].map(flag => flag === "1") };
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
  }, [actions, classId, flags, lab.id, submitBlocked]);

  const act = useCallback(action => {
    if (inFlight.current) return;
    if (action.type !== "reference" && actions.length >= CANVAS_ACTION_LIMIT) {
      setMessage("本次操作已达上限。可以提交已完成的实验，或重置画布再做。");
      return;
    }
    if (action.type === "reference" && actions.some(step => step.type === "power")
      && !window.confirm("载入参考电路并清除本次实测？")) return;
    if (action.type === "start" && cpu && !answers.prediction.trim()) {
      setNeedsPrediction(true);
      return;
    }
    setMessage("");
    setDraft(current => {
      try {
        return { ...current, run: applyCourseCanvasAction(current.run, action), requestId: null };
      } catch {
        return current;
      }
    });
  }, [actions, answers.prediction, cpu]);

  const reset = () => {
    if (inFlight.current || !window.confirm("重置画布接线和本次实测记录？")) return;
    setDraft(current => ({ ...current, run: createCourseCanvas(lab.id), requestId: null }));
    setMessage("");
  };
  const importLayout = layout => {
    if (inFlight.current) return;
    const restored = importCourseWiring(lab.id, layout);
    if (!window.confirm("只载入器件位置和接线，清除当前实测记录。开关、寄存器和存储器将回到初始状态，报告文字保留。继续吗？")) return;
    setDraft(current => ({ ...current, run: restored, requestId: null }));
    setMessage("已载入接线，请合上电源重新实测。");
    setGuideIndex(0);
    setGuideTargets([]);
  };
  const changeAnswer = (field, value) => setDraft(current => ({
    ...current, answers: { ...current.answers, [field]: value }, requestId: null,
  }));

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
        scroll.scrollTop = 0;
        scroll.focus({ preventScroll: true });
        return;
      }
      const details = guideDetails.current;
      details.open = true;
      const table = details.querySelector(`[data-guide-table="${section}"]`);
      scroll.scrollTop = (table?.closest(".cl-table-wrap") ?? details).offsetTop;
    });
  }

  async function submit() {
    if (inFlight.current || !progress.passed || flags.includes("0") || mismatches.length || !classId || submitBlocked) return;
    inFlight.current = true;
    setBusy(true);
    setMessage("");
    const submissionId = requestId ?? createRandomId("course-canvas");
    setDraft(current => ({ ...current, requestId: submissionId }));
    try {
      const { captureCourseCanvas } = await import("./freeform/captureCourseCanvas.js");
      const boardImage = await captureCourseCanvas(canvasWorkspace.current, run.circuit);
      const saved = await api.saveCourseLabReport(
        { surface: "canvas", labId: lab.id, classId: Number(classId), actions, answers, submissionId, boardImage },
        () => setMessage("报告正在排队生成，完成后将自动下载，无需重复提交。"),
        () => mounted.current,
      );
      if (!mounted.current) return;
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
    <div className="course-lab course-lab-freeform">
      <header className="cl-hero">
          <div><h2>{lab.title}</h2><p>{lab.goal}</p></div>
          <div className="cl-hero-stats">
            <div><span>引脚连通</span><strong>{progress.connected}/{progress.total}</strong></div>
            <div><span>{cpu ? "当前微地址" : "数据指示灯"}</span>
              <strong>{alu ? "F7～F0" : cpu ? (evidence.uaddr === null ? "—" : addressLabel(evidence.uaddr)) : canvasBusText(run)}</strong></div>
            <div><span>实测进度</span><strong>{progress.done}/{progress.totalMeasurements}</strong></div>
            <button className="ghost-button" type="button" aria-expanded={reportVisible} aria-controls="cl-report-pane"
              onClick={() => setReportVisible(current => !current)}>{reportVisible ? "收起报告" : "展开报告"}</button>
          </div>
      </header>
      <div className="cl-workarea" data-report-open={reportVisible}>
        <div className="cl-freeform-workspace" ref={canvasWorkspace}>
        <FreeformLab height="max(560px, calc(100dvh - 175px))" canvasRun={run} labId={lab.id} onCanvasAction={act} onCanvasReset={reset}
          presetCircuit={preset} onImportLayout={importLayout}
          guideTargets={guideTargets} guide={<CourseLabGuide steps={guideSteps} index={guideIndex}
            onSelect={index => {
              setGuideIndex(index);
              if (guideTargets?.length) setGuideTargets([]);
            }}
            locating={Boolean(guideTargets?.length)} onLocate={() => setGuideTargets(guideTargets?.length ? [] : guideSteps[guideIndex].targets)}
            notice={needsPrediction && !answers.prediction.trim() ? "填写取指顺序预测后才能点 Start。" : ""}
            onJump={goToGuideSection}
          />} />
        </div>
        <section ref={reportSection} id="cl-report-pane" className="cl-panel cl-report-pane" aria-label="实验记录和报告" hidden={!reportVisible}>
          <header><h3>本次实验报告</h3></header>
          <div className="cl-report-scroll" tabIndex={0} aria-label="实验表格与报告填写">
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
          <label>{lab.id === "dsvlab-alu" ? "原理说明与减法手算" : cpu ? "原理说明（电路结构）" : "原理说明"}
            <textarea maxLength={3000} rows={3} value={answers.principle} onChange={event => changeAnswer("principle", event.target.value)} />
          </label>
          <label>实验总结<textarea maxLength={3000} rows={3} value={answers.summary} onChange={event => changeAnswer("summary", event.target.value)} /></label>
          {classes.length > 0 && <label>提交班级<select value={classId} onChange={event => {
            setClassId(event.target.value);
            setDraft(current => ({ ...current, requestId: null }));
          }}>
            <option value="">请选择班级</option>
            {classes.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select></label>}
        </fieldset>
          <CourseLabGuideDetails steps={guideSteps} datapath={lab.id === "dsvlab-datapath"} detailsRef={guideDetails} />
          </div>
          <footer>
          {submitBlocked && <p>请用学生账号提交报告。</p>}
          {!submitBlocked && studentContext && !classId && <p role="status">
            {classes.length ? "请在报告下方选择提交班级，以便老师查看进度。" : "请先加入授课班级，再重新进入本实验提交报告。"}
          </p>}
          {progressWarning && <p role="status">班级进度正在重新同步。</p>}
          {!submitBlocked && progress.passed && flags.includes("0") && <p role="status">
            {alu && ALU_REPORT_KEYS.some(key => !/^[01]{8}$/.test(edits[key] ?? "")) ? "请补齐灯态记录，每格填写 8 位。"
              : cpu && CPU_REPORT_ROWS.some(address => !/^[01]{24}$/.test(edits[address] ?? "")) ? "请补齐表 7-2，可点击「填入实测」。"
              : cpu ? "请补齐预测、各项说明和实验总结。" : "请补齐原理说明和实验总结。"}
          </p>}
          {mismatches.length > 0 && <p role="status">{mismatches[0].label}与实测不一致，请核对标红的格子。</p>}
          {message && <p role="status">{message}</p>}
          <div className="cl-actions">
            <button ref={submitButton} className="primary-button" disabled={submitBlocked || busy || !progress.passed || !classId || flags.includes("0") || mismatches.length > 0} onClick={submit} type="button">
              {busy ? "正在生成 Word 报告" : "提交并导出 Word"}
            </button>
            {report && <a className="ghost-button" href={report.downloadUrl} download>{downloadLabel}</a>}
          </div>
          </footer>
        </section>
      </div>

      {showCompletion && <dialog ref={completionDialog} className="cl-completion-dialog" aria-labelledby="cl-completion-title"
        onClose={() => { setShowCompletion(false); submitButton.current?.focus(); }}>
        <h2 id="cl-completion-title">实验提交成功</h2>
        <p>实验报告已存档。</p>
        <dl>
          <div><dt>学号</dt><dd>{studentContext.studentNo}</dd></div>
          <div><dt>姓名</dt><dd>{studentContext.displayName}</dd></div>
          <div><dt>项目名称</dt><dd>{lab.title}</dd></div>
          {alu && <div><dt>得分</dt><dd>{report.score}/100</dd></div>}
        </dl>
        <form method="dialog" className="cl-actions">
          <button className="ghost-button" type="submit">返回实验</button>
          <a className="primary-button" href={report.downloadUrl} download>{downloadLabel}</a>
        </form>
      </dialog>}
    </div>
  );
}
