import { useCallback, useMemo, useState } from "react";
import { DownloadSimple, Info } from "@phosphor-icons/react";

import { FreeformLab } from "./freeform/FreeformLab.jsx";
import { AluResultTable } from "./freeform/AluResultTable.jsx";
import "./courseLab.css";
import "./freeform/freeform.css";
import { gradeFreeform } from "../labs/freeform/grading.js";
import { presetFor } from "../labs/freeform/presets.js";
import { buildFreeformBlocks, freeformSnapshot, practiceReportName } from "../labs/freeform/report.js";
import { downloadDocx } from "../shared/docxBuilder.js";

/** 只给有参考电路的实验传这个 prop，工作台才会出现「载入讲义参考电路」按钮。 */
function presetCircuitFor(labId) {
  return presetFor(labId) ? () => presetFor(labId) : undefined;
}

/**
 * 讲义实验的自由接线工作台。
 * 主体就是画布：器件可拖入、引脚可任意连线、开关与脉冲可点、存储器内容可读写。
 * 讲义要求的接线序只在“参考接线”里提示，不再强制按点。
 */
export function CourseLabFreeformWorkbench({
  lab,
  student = {},
}) {
  const [live, setLive] = useState(null);
  const [answers, setAnswers] = useState({ principle: "", summary: "" });
  const [aluTable, setAluTable] = useState(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const storageKey = `${student.id ?? "guest"}:${lab.id}`;

  const grade = useMemo(
    () => gradeFreeform(lab, live ? { ...live, aluTable } : live),
    [aluTable, lab, live],
  );

  const handleAluTable = useCallback((table) => setAluTable(table), []);

  const handleCircuitChange = useCallback((circuit, result, activity, log) => {
    setLive({ circuit, result, activity, log });
  }, []);

  const snapshotOf = useCallback(() => freeformSnapshot(
    lab,
    live ? { ...live, grade, aluTable } : live,
    { student, answers, log: live?.log },
  ), [aluTable, answers, grade, lab, live, student]);

  const download = useCallback(async () => {
    setBusy(true);
    try {
      const snapshot = snapshotOf();
      const blocks = buildFreeformBlocks(lab, snapshot, answers);
      const name = practiceReportName(snapshot);
      const size = await downloadDocx(blocks, name);
      setNote(`已生成 ${Math.round(size / 1024)} KB 的 Word 报告。`);
    } catch (error) {
      setNote(`生成失败：${error.message}`);
    } finally {
      setBusy(false);
    }
  }, [answers, lab, snapshotOf]);

  const components = live?.circuit?.components?.length ?? 0;
  const wires = live?.circuit?.wires?.length ?? 0;
  const powered = Boolean(live?.circuit?.powered);

  return (
    <div className="course-lab course-lab-freeform">
      <div className="cl-freeform-workspace">
        <header className="cl-hero">
          <div>
            <span className="eyebrow">{lab.reportTitle} · 自由接线实验</span>
            <h2>{lab.title}</h2>
            <p>{lab.goal}</p>
          </div>
          <div className="cl-hero-stats">
            <div><span>器件</span><strong>{components}</strong></div>
            <div><span>连线</span><strong>{wires}</strong></div>
            <div><span>电源</span><strong className={powered ? "ok" : ""}>{powered ? "已送电" : "未送电"}</strong></div>
          </div>
        </header>

        <FreeformLab
          height="max(560px, calc(100dvh - 175px))"
          onCircuitChange={handleCircuitChange}
          presetCircuit={presetCircuitFor(lab.id)}
          storageKey={storageKey}
        />
      </div>

      {lab.id === "dsvlab-alu" ? <AluResultTable live={live} onChange={handleAluTable} storageKey={storageKey} /> : null}

      <section className="cl-panel cl-footer">
        <div className="cl-feedback">
          <strong>实验要点</strong>
          <p className="info">从左边拖器件进画布，按住引脚拖到另一个引脚即可连线。正式报告请在「讲义操作与提交」生成。</p>
          <button className="cl-guide-toggle" onClick={() => setShowGuide((value) => !value)} type="button">
            <Info size={14} />讲义参考接线与步骤{showGuide ? "（收起）" : ""}
          </button>
          {showGuide ? (
            <div className="cl-guide">
              <ol>
                {(lab.steps ?? []).map((step) => <li key={step}>{step}</li>)}
              </ol>
              <ul className="cl-guide-wires">
                {(lab.wires ?? []).map((wire) => <li key={wire.id}><b>{wire.from}</b> → {wire.to}</li>)}
              </ul>
            </div>
          ) : null}
        </div>

        <div className="cl-answers">
          <label>原理说明<textarea onChange={(event) => setAnswers({ ...answers, principle: event.target.value })} rows={3} value={answers.principle} /></label>
          <label>实验总结<textarea onChange={(event) => setAnswers({ ...answers, summary: event.target.value })} rows={3} value={answers.summary} /></label>
          <div className="cl-actions">
            <button className="ghost-button" disabled={busy} onClick={download} type="button">
              <DownloadSimple size={15} />下载练习记录
            </button>
            {note ? <small className="cl-download-note">{note}</small> : null}
          </div>
          <ul className="cl-checks">
            {(grade.details ?? []).map((detail, index) => (
              <li className={detail.ok ? "ok" : "miss"} key={`${index}:${detail.label}`}>
                <span>{detail.ok ? "✓" : "✗"}</span>
                <b>{detail.label}</b>
                {detail.ok ? null : <em>{detail.message}</em>}
              </li>
            ))}
          </ul>
        </div>
      </section>
    </div>
  );
}

export default CourseLabFreeformWorkbench;
