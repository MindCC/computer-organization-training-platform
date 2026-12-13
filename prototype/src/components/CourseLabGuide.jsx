import { useMemo } from "react";
import { datapathGuideTables } from "../labs/freeform/courseCanvasGuide.js";

function StepText({ step }) {
  return <>
    <p>{step.do}</p>
    <p><strong>核对</strong> {step.check}</p>
    {step.example && <p>{step.example}</p>}
  </>;
}

const jumpLabels = {
  connections: "查看控制引脚表", cycles: "查看逐拍设置",
  prediction: "填写取指顺序预测", report: "前往实验记录",
};

export function CourseLabGuide({ steps, index, onSelect, locating, onLocate, onJump, notice }) {
  const step = steps[index];
  return (
    <div className="cl-canvas-guide">
      <div className="cl-guide-heading"><strong>跟着做</strong><span>{index + 1}/{steps.length}</span></div>
      <h3>{step.title}</h3>
      <StepText step={step} />
      {step.targets?.length > 0 && <button className="ghost-button" type="button" aria-pressed={locating} onClick={onLocate}>
        {locating ? "恢复全图" : "定位本步元件"}
      </button>}
      {step.jump && <button className="ghost-button" type="button" onClick={() => onJump(step.jump)}>{jumpLabels[step.jump]}</button>}
      {notice && <div className="cl-guide-notice" role="status">
        <p>{notice}</p>
        {step.jump !== "prediction" && <button className="ghost-button" type="button" onClick={() => onJump("prediction")}>填写取指顺序预测</button>}
      </div>}
      <div className="cl-guide-nav" aria-label="教程翻页">
        <button className="ghost-button" type="button" disabled={index === 0} onClick={() => onSelect(index - 1)}>上一步</button>
        <button className="ghost-button" type="button" disabled={index === steps.length - 1} onClick={() => onSelect(index + 1)}>下一步</button>
      </div>
      <button className="cl-guide-full" type="button" onClick={() => onJump("guide")}>查看完整教程</button>
      <details className="cl-guide-lamp-key">
        <summary>怎么看指示灯</summary>
        <p>1 亮，0 灭。Z 表示没有有效电平，X 表示多个信号发生冲突。</p>
        <p>按位号从大到小读，例如 D7 到 D0。</p>
      </details>
    </div>
  );
}

function DatapathGuideTables() {
  const { connections, cycles } = useMemo(datapathGuideTables, []);
  return (
    <div className="cl-guide-tables">
      <div className="cl-table-wrap" data-guide-table="connections">
        <table>
          <caption>表 4-1 控制开关接线</caption>
          <thead><tr><th scope="col">信号</th><th scope="col">画布上的开关</th><th scope="col">接到这些引脚</th></tr></thead>
          <tbody>{connections.map(row => <tr key={row.key}><th scope="row">{row.signal}</th><td>{row.switchName}</td><td>{row.targets}</td></tr>)}</tbody>
        </table>
      </div>
      <div className="cl-table-wrap" data-guide-table="cycles">
        <table>
          <caption>表 4-2、4-3 逐拍设置</caption>
          <thead><tr><th scope="col">表／拍</th><th scope="col">操作</th><th scope="col">SW7～SW0</th>
            {connections.map(row => <th key={row.key} scope="col" title={row.switchName}>{row.signal}</th>)}
            <th scope="col">预期总线</th></tr></thead>
          <tbody>{cycles.map(row => <tr key={`${row.table}:${row.step}`}>
            <th scope="row">{row.table}／{row.step}</th><td>{row.action}</td><td>{row.data || "无需拨数据位"}</td>
            {[...row.switches].map((value, index) => <td key={connections[index].key}>{value}</td>)}
            <td>{row.bus}</td>
          </tr>)}</tbody>
        </table>
      </div>
    </div>
  );
}

export function CourseLabGuideDetails({ steps, datapath, detailsRef }) {
  return (
    <details ref={detailsRef} className="cl-panel cl-lab-steps cl-guide-details">
      <summary>{datapath ? "完整教程与微命令表" : "完整教程"}</summary>
      <ol>{steps.map(step => <li key={step.title}>
        <strong>{step.title}</strong>
        <StepText step={step} />
      </li>)}</ol>
      <p className="cl-guide-led-key"><strong>读灯</strong> 1 亮、0 灭、Z 高阻、X 电平冲突。按位号从大到小读，例如 D7 到 D0。</p>
      {datapath && <DatapathGuideTables />}
    </details>
  );
}
