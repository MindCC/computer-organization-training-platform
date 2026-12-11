import { Fragment, useMemo, useState } from "react";
import { datapathGuideTables, guideDeviceMentions } from "../labs/freeform/courseCanvasGuide.js";
import { COURSE_CANVAS_PRACTICE } from "../labs/freeform/courseCanvasPractice.js";
import { LESSONS, PROBES } from "../labs/freeform/coursePredictions.js";
import { addressLabel } from "../labs/cpuLab.js";
import { bitString } from "../labs/chips.js";

function DeviceLink({ ids, onLocate, children }) {
  return <a className="cl-device-link" href="#cl-lab-canvas" title="在画布上定位"
    onClick={event => {
      event.preventDefault();
      onLocate(ids);
    }}>{children}</a>;
}

function StepText({ step, labId, onLocateDevice, guided = false }) {
  const linkDevices = text => guideDeviceMentions(labId, text).map((part, index) =>
    typeof part === "string" ? part :
      <DeviceLink key={index} ids={part.ids} onLocate={onLocateDevice}>{part.text}</DeviceLink>);
  const actions = <ol className="cl-guide-actions">{step.actions.map(action => <li key={action}>{linkDevices(action)}</li>)}</ol>;
  return <>
    {guided && step.task ? <>
      <p>{linkDevices(step.task)}</p>
      <details className="cl-step-help" key={step.title}><summary>需要帮助？展开逐步操作</summary>{actions}</details>
    </> : actions}
    <p><strong>核对</strong> {linkDevices(step.check)}</p>
    {step.example && <p>{linkDevices(step.example)}</p>}
  </>;
}

const comparisons = {
  address: {
    question: "只把 SW4 拨到 1，不点 P2。AR 会怎样？",
    choices: ["变成 11H", "保持 01H"],
    correct: 1,
    targets: ["SWD4", "LED4", "ALED4", "AR"],
    action: "现在拨起 SW4，观察 D4 和 A4。",
    retry: "把 SW4 拨回 0，可以重新预测。",
    explain: "D4 亮了，A4 仍灭。开关改变了总线上的数，AR 只在 LDAR=1 且 P2 出现上升沿时锁存新地址。",
  },
  read: {
    question: "读出 01H 单元后，只把 SW0 拨到 0，D0 会怎样？",
    choices: ["仍然亮", "跟着熄灭"],
    correct: 0,
    targets: ["SWD0", "LED0", "U245", "RAM1"],
    action: "现在拨下 SW0，看 D0 灯。",
    retry: "把 SW0 拨回 1，可以重新预测。",
    explain: "SW-BUS=1 时，74LS245 的输出为高阻。此时 6116 驱动数据总线，所以拨动开关也不会改变 D0。",
  },
};

function MemoryComparison({ stage, observation, onLocateDevice }) {
  const [choice, setChoice] = useState(null);
  const question = comparisons[stage];
  const { ready, observed, message } = observation;
  const answered = choice !== null;
  return <div className="cl-memory-observe">
    {question && <strong>先预测　{question.question}</strong>}
    {question && <div className="cl-guide-choices">
      {question.choices.map((label, index) => <button key={label} type="button" className="ghost-button"
        aria-pressed={choice === index} disabled={!ready} onClick={() => setChoice(index)}>
        {label}
      </button>)}
    </div>}
    <div role="status">
      <p>{message}</p>
      {ready && answered && <DeviceLink ids={question.targets} onLocate={onLocateDevice}>{question.action}</DeviceLink>}
      {observed && <p>
        {answered && <strong>{choice === question.correct ? "和预测一致。" : "和预测不同。"}</strong>}
        {question.explain} {!answered && question.retry}
      </p>}
    </div>
  </div>;
}

const jumpLabels = {
  connections: "查看控制引脚表", cycles: "查看逐拍设置",
  prediction: "填写取指顺序预测", report: "前往实验记录",
};

function Prediction({ id, trial, onPredict, run, progress }) {
  const probe = PROBES[id];
  const observed = trial?.observed;
  const ready = run.circuit.powered && progress.connected === progress.total && !progress.shorted &&
    !run.result.conflicts.length && run.result.converged;
  const last = run.trace.at(-1);
  const address = probe.path && run.result.byteValue("U_uAR", "Q", 4);
  const wrongBranch = trial && last && run.trace.length > trial.traceOffset &&
    last.label === "03" && last.opcode !== probe.opcode;
  return <div className="cl-memory-observe" data-probe={id}>
    <strong>先预测　{probe.question}</strong>
    <div className="cl-guide-choices">
      {probe.choices.map((label, index) => <button type="button" key={label} className="ghost-button"
        aria-pressed={trial?.choice === index} disabled={!!observed} onClick={() => onPredict(index)}>{label}</button>)}
    </div>
    <div role="status">
      {observed ? <>
        <p><strong>{trial.choice === probe.correct ? "和预测一致。" : "和预测不同。"}</strong>{observed}</p>
        <p>{probe.explain}</p>
        <button type="button" className="ghost-button" onClick={() => onPredict(null)}>重新预测</button>
      </> : !ready ? <p>先接通电路并合上电源，排除总线冲突后再验证。</p>
        : !trial ? <p>选一项，再在画布上验证。预测不计分。</p>
        : probe.path ? <p>当前 µA={address == null ? "—" : addressLabel(address)}。
          {wrongBranch ? "刚才的操作码不同。先回到 02 再重试。" :
            `在 03 设 IR=${bitString(probe.opcode, 3)}，保持不变，逐拍点 Start 到 02。`}</p>
        : <p>{probe.hint}</p>}
    </div>
  </div>;
}

export function PredictionReview({ steps, predictions }) {
  const verified = steps.filter(step => predictions?.[step.probe]?.observed);
  if (!verified.length) return null;
  return <details className="cl-lesson-plan">
    <summary>回看我的预测和实测（{verified.length}）</summary>
    <p>挑一组写进实验总结。你原先怎么想？哪盏灯或哪一拍支持你现在的判断？</p>
    {verified.map(({ probe }) => {
      const { choice, observed } = predictions[probe];
      const { question, choices } = PROBES[probe];
      return <div className="cl-memory-observe" key={probe}>
        <strong>{question}</strong>
        <p>我选了「{choices[choice]}」。实测　{observed}</p>
      </div>;
    })}
  </details>;
}

function LessonPlan({ labId, steps, predictions, onSelect }) {
  const lesson = LESSONS[labId];
  const trials = steps.filter(step => step.probe);
  const verified = trials.filter(step => predictions?.[step.probe]?.observed).length;
  return <details className="cl-lesson-plan">
    <summary>90 分钟课堂安排{trials.length > 0 && ` · 已验证 ${verified}/${trials.length}`}</summary>
    <ol>{lesson.plan.map(([minutes, text]) => <li key={text}><strong>{minutes} 分钟</strong>　{text}</li>)}</ol>
    <p><strong>加做对照实验</strong>　{lesson.challenge}</p>
    {trials.length > 0 && <p>点题目回看。选一项预测，在实验总结里用实测结果解释原因。</p>}
    {trials.map(step => {
      const trial = predictions?.[step.probe];
      const state = !trial ? "待预测" : !trial.observed ? "待验证" :
        trial.choice === PROBES[step.probe].correct ? "一致" : "有差异";
      return <button key={step.probe} type="button" className="cl-guide-full"
        onClick={() => onSelect(steps.indexOf(step))}>{state} · {step.title}</button>;
    })}
  </details>;
}

export function CourseLabGuide({ labId, steps, index, onSelect, locating, onLocate, onLocateDevice, onJump, notice, practiceAction,
  observation, predictions, onPredict, run, progress }) {
  const step = steps[index];
  const locate = step.targets?.length > 0 && <button className="ghost-button" type="button" aria-pressed={locating} onClick={onLocate}>
    {locating ? "恢复全图" : "定位本步元件"}
  </button>;
  return (
    <aside className="cl-canvas-guide" aria-label="实验教程" tabIndex={-1}>
      <div className="cl-guide-heading"><strong>{step.task ? "自己试一试" : "示例 · 跟着做"}</strong><span>{index + 1}/{steps.length}</span></div>
      <LessonPlan key={index} labId={labId} steps={steps} predictions={predictions} onSelect={onSelect} />
      <h3>{step.title}</h3>
      <StepText step={step} labId={labId} onLocateDevice={onLocateDevice} guided />
      {step.probe && <Prediction id={step.probe} trial={predictions?.[step.probe]} onPredict={onPredict} run={run} progress={progress} />}
      {observation && <MemoryComparison key={step.experiment + observation.pulse} stage={step.experiment} observation={observation} onLocateDevice={onLocateDevice} />}
      {!step.experiment && locate}
      {step.jump && <button className="ghost-button" type="button" onClick={() => onJump(step.jump)}>{jumpLabels[step.jump]}</button>}
      {practiceAction}
      {notice && <div className="cl-guide-notice" role="status">
        <p>{notice}</p>
        {step.jump !== "prediction" && <button className="ghost-button" type="button" onClick={() => onJump("prediction")}>填写取指顺序预测</button>}
      </div>}
      <div className="cl-guide-nav" aria-label="教程翻页">
        <button className="ghost-button" type="button" disabled={index === 0} onClick={() => onSelect(index - 1)}>上一步</button>
        <button className="ghost-button" type="button" disabled={index === steps.length - 1} onClick={() => onSelect(index + 1)}>下一步</button>
        {step.experiment && locate}
      </div>
      <button className="cl-guide-full" type="button" onClick={() => onJump("guide")}>查看完整教程</button>
      <details className="cl-guide-lamp-key">
        <summary>怎么看指示灯</summary>
        <p>1 亮，0 灭。Z 表示没有有效电平，X 表示多个信号发生冲突。</p>
        <p>按位号从大到小读，例如 D7 到 D0。</p>
      </details>
    </aside>
  );
}

export function CourseWiringGuide({ pair, sections = [], missing, connected, total, wrong, locate, next, onClose }) {
  return <aside className="cl-canvas-guide cl-wiring-guide" tabIndex={-1} aria-label="接线向导">
    <div className="cl-guide-heading"><strong>接线向导</strong><span aria-live="polite">已接通 {connected}/{total}</span></div>
    {wrong.length > 0 && <p className="cl-wiring-error" role="status">有 {wrong.length} 根线接错了。选中画布上标红的粗虚线，再按 Delete 拆线。</p>}
    {pair ? <>
      <h3>{pair.section || "现在接这一根"}</h3>
      <p className="cl-wiring-stage">本段还剩 {sections.find(section => section.title === pair.section)?.count ?? missing} 根，全部还剩 {missing} 根。</p>
      <ol className="cl-wiring-pins">
        {[["起点", pair.a], ["终点", pair.b]].map(([title, pin]) => <li key={title}>
          <span>{title}</span><strong>{pin.device} · {pin.pinName}</strong>
        </li>)}
      </ol>
      <p>在画布上先点蓝色起点，再点橙色终点。也可以按住起点拖到终点。</p>
      <p>蓝色虚线是示意。接通后，数量会增加，并切到下一根。</p>
      <div className="cl-guide-nav">
        <button className="ghost-button" type="button" onClick={locate}>定位这两个引脚</button>
        {missing > 1 && <button className="ghost-button" type="button" onClick={next}>先看另一根</button>}
      </div>
      {sections.length > 1 && <details className="cl-wiring-sections">
        <summary>这次要接的 {sections.length} 段</summary>
        <ol>{sections.map(section => <li key={section.title} className={section.title === pair.section ? "is-current" : ""}>
          {section.title}<em>还剩 {section.count} 根</em>
        </li>)}</ol>
      </details>}
    </> : <p>{wrong.length ? "所需引脚已经连通。拆掉误连后即可继续。" : "所需引脚已全部接通。现在可以合上总电源，回到实验步骤。"}</p>}
    <button className="ghost-button" type="button" onClick={onClose}>回到实验步骤</button>
  </aside>;
}

export function CoursePracticeGuide({ labId, answers, error, onChange, onReviewExample, onLocateDevice, onReport }) {
  const task = COURSE_CANVAS_PRACTICE[labId];
  const { bits, hintLevel, checked, explanation, diagnosis } = answers;
  const completed = checked && !error;
  return (
    <aside className="cl-canvas-guide cl-memory-practice" aria-label="独立练习" tabIndex={-1}>
      <div className="cl-guide-heading"><strong>独立练习</strong><span>{completed ? "实测已核对" : "示例已完成"}</span></div>
      <h3>{task.title}</h3>
      <p>{task.task}</p>
      <p>定位元件 {task.devices.map(([id, label], index) => <Fragment key={id}>
        {index > 0 && " · "}<DeviceLink ids={[id]} onLocate={onLocateDevice}>{label}</DeviceLink>
      </Fragment>)}</p>
      <label>{task.field}
        <input inputMode="numeric" maxLength={task.digits} value={bits}
          onChange={event => onChange({ bits: event.target.value.replace(task.octal ? /[^0-7]/g : /[^01]/g, ""), checked: false })} />
      </label>
      <fieldset className="cl-memory-diagnosis">
        <legend>{task.question}</legend>
        {task.options.map(([id, label]) => <label key={id}>
          <input type="radio" name="course-practice-diagnosis" value={id} checked={diagnosis === id}
            onChange={() => onChange({ diagnosis: id })} />{label}
        </label>)}
      </fieldset>
      <label>{labId === "dsvlab-memory" ? "读回操作说明（选填）" : "操作说明（选填）"}
        <textarea rows={2} maxLength={300} value={explanation}
          onChange={event => onChange({ explanation: event.target.value, checked: false })} />
      </label>
      {checked && <p className={`cl-memory-result${completed ? " ok" : ""}`} role="status">
        {error || (labId === "dsvlab-memory" ? "已核对写入、重新选址和读回。故障判断题在提交时计分。" : "已核对独立操作和实测结果。故障判断题在提交时计分。")}
      </p>}
      <div className="cl-guide-nav">
        <button className="primary-button" type="button" onClick={() => onChange({ checked: true })}>核对独立练习</button>
        <button className="ghost-button" type="button" onClick={onReport}>前往实验记录</button>
      </div>
      {hintLevel > 0 && <ol className="cl-guide-actions">{task.hints.slice(0, hintLevel).map(hint => <li key={hint}>{hint}</li>)}</ol>}
      {hintLevel < task.hints.length && <button className="ghost-button" type="button"
        onClick={() => onChange({ hintLevel: hintLevel + 1 })}>{hintLevel === 0 ? "查看第一级提示" : "查看第二级提示"}</button>}
      <button className="ghost-button" type="button" onClick={onReviewExample}>回看示例</button>
      <p>独立题 30 分。操作 15 分，实测填写 10 分，故障判断 5 分。提示可按需查看。</p>
    </aside>
  );
}

function DatapathGuideTables({ onLocateDevice, worksheet }) {
  const { connections, cycles } = useMemo(datapathGuideTables, []);
  return (
    <div className="cl-guide-tables">
      <div className="cl-table-wrap" data-guide-table="connections">
        <table>
          <caption>表 4-1 控制开关接线</caption>
          <thead><tr><th scope="col">信号</th><th scope="col">画布上的开关</th><th scope="col">接到这些引脚</th></tr></thead>
          <tbody>{connections.map(row => <tr key={row.key}>
            <th scope="row">{row.signal}</th>
            <td><DeviceLink ids={[row.switchId]} onLocate={onLocateDevice}>{row.switchName}</DeviceLink></td>
            <td>{row.targets.map(({ id, label }, index) => <Fragment key={label}>
              {index > 0 && "、"}<DeviceLink ids={[id]} onLocate={onLocateDevice}>{label}</DeviceLink>
            </Fragment>)}</td>
          </tr>)}</tbody>
        </table>
      </div>
      <div className="cl-table-wrap" data-guide-table="cycles">
        <table>
          <caption>表 4-2、4-3 逐拍设置</caption>
          <thead><tr><th scope="col">表／拍</th><th scope="col">操作</th><th scope="col">SW7～SW0</th>
            {connections.map(row => <th key={row.key} scope="col" title={row.switchName}>
              <DeviceLink ids={[row.switchId]} onLocate={onLocateDevice}>{row.signal}</DeviceLink>
            </th>)}
            <th scope="col">实测总线</th></tr></thead>
          <tbody>{cycles.map((row, index) => <tr key={`${row.table}:${row.step}`}>
            <th scope="row">{row.table}／{row.step}</th><td>{row.action}</td><td>{row.data || "无需拨数据位"}</td>
            {[...row.switches].map((value, index) => <td key={connections[index].key}>{value}</td>)}
            <td>{worksheet.rows[index][2]}</td>
          </tr>)}</tbody>
        </table>
      </div>
    </div>
  );
}

export function CourseLabGuideDetails({ labId, steps, datapath, detailsRef, onLocateDevice, worksheet }) {
  return (
    <details ref={detailsRef} className="cl-panel cl-lab-steps cl-guide-details">
      <summary>{datapath ? "完整教程与微命令表" : "完整教程"}</summary>
      <ol>{steps.map(step => <li key={step.title}>
        <strong>{step.title}</strong>
        {step.probe && <p>先预测　{PROBES[step.probe].question}</p>}
        <StepText step={step} labId={labId} onLocateDevice={onLocateDevice} />
      </li>)}</ol>
      <p className="cl-guide-led-key"><strong>读灯</strong> 1 亮、0 灭、Z 高阻、X 电平冲突。按位号从大到小读，例如 D7 到 D0。</p>
      {datapath && <DatapathGuideTables onLocateDevice={onLocateDevice} worksheet={worksheet} />}
    </details>
  );
}
