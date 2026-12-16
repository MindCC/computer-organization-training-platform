import { Fragment, useMemo, useState } from "react";
import { datapathGuideTables, guideDeviceMentions } from "../labs/freeform/courseCanvasGuide.js";
import { COURSE_CANVAS_PRACTICE } from "../labs/freeform/courseCanvasPractice.js";
import { LESSONS, PROBES } from "../labs/freeform/coursePredictions.js";
import { addressLabel, CONTROL_STORE, decodeControlWord } from "../labs/cpuLab.js";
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

function predictionAddresses(value) {
  return value.trim().split(/[\s→,，、>\-]+/).filter(Boolean);
}

function FetchLookup({ address, onSelect, step }) {
  const word = decodeControlWord(CONTROL_STORE[parseInt(address, 8)]);
  const bits = bitString(word.microAddress, 4);
  const low = word.branch ? "000" : bits.slice(1);
  const sources = word.branch ? ["IR7", "IR6", "IR5"] : ["Q2", "Q1", "Q0"];
  const weights = [4, 2, 1];
  return <div className="cl-fetch-lookup">
    <strong>{step} · 从 {address} 出发，下一拍去哪？</strong>
    <div className="cl-fetch-bits">
      <label>查微地址
        <select value={address} onChange={event => onSelect(event.target.value)}>
          {CONTROL_STORE.map((_, index) => <option key={index}>{addressLabel(index)}</option>)}
        </select>
      </label>
      <output>该行 Q4={word.p1}　Q3～Q0={bits}</output>
    </div>
    <p>{word.branch
      ? "Q4 亮，走分支。第一位仍看 Q3，第二位改看三个指令开关。本题 IR7～IR5 保持 000。"
      : "Q4 灭，直接看 Q3～Q0。亮记 1，灭记 0。"}</p>
    <table className="cl-fetch-place" aria-label="下一地址的两位八进制数">
      <thead><tr><th>第一位照写</th><th colSpan={3}>第二位只加值为 1 的列</th></tr></thead>
      <tbody><tr>
        <td>Q3 <b>{bits[0]}</b></td>
        {sources.map((label, i) => <td key={label} className={low[i] === "1" ? "is-on" : ""}>
          {label} <b>{low[i]}</b>
        </td>)}
      </tr><tr>
        <td>写 {bits[0]}</td>
        {weights.map((weight, i) => <td key={weight} className={low[i] === "1" ? "is-on" : ""}>
          {low[i] === "1" ? "加 " + weight : "不加 " + weight}
        </td>)}
      </tr></tbody>
    </table>
    <p>第一位是 <b>{bits[0]}</b>，第二位是 <b>{weights.map((w, i) => w * Number(low[i])).join(" + ")} = ？</b></p>
    {address === "01" && <details><summary>展开看 01 这一拍怎么算</summary>
      <p>0010 拆成 0 和 010。左边的 0 照写。右边只有中间的 Q1 亮，所以只加 2。把 0 和 2 并排写成 02，在 01 后面空一格写 02。下一拍就查 02。</p>
    </details>}
  </div>;
}

export function FetchPrediction({ fieldRef, value, onChange, onVerify, onLocateDevice }) {
  const [manual, setManual] = useState(null);
  const entries = predictionAddresses(value);
  const invalid = entries.findIndex(item => !/^[01][0-7]$/.test(item) || parseInt(item, 8) >= CONTROL_STORE.length);
  const count = entries.length;
  const complete = count === 6 && invalid < 0;
  const partial = invalid >= 0 && invalid === count - 1 && /^[01]$/.test(entries[invalid]);
  const written = partial ? count - 1 : count;
  const current = written >= 2 ? entries[written - 1] : "01";
  const address = manual ?? current;
  const example = <>
    <p>微地址就是控存的行号。解除清零后，每点一次 Start 走一拍。<b>先别点</b>，先算它会跳到哪一行。</p>
    <p>看 <DeviceLink ids={["LED4", "LED3", "LED2", "LED1", "LED0"]} onLocate={onLocateDevice}>画布上的 Q4～Q0</DeviceLink>。Q4 灭，按 Q3、Q2、Q1、Q0 的顺序读出 0001。拆成 <b className="cl-fetch-group">0 | 001</b>，左边照写 0，右边只有 Q0 亮，记 1。所以 <b>00→01</b>。</p>
  </>;
  return <section className="cl-fetch" aria-label="取指推演">
    {written < 2 ? <>
      <strong>第一拍示范</strong>
      {example}
      <p><b>先输入 00 01</b>，中间空一格。查表不会改变画布。</p>
    </> : <details><summary>回看第一拍示范</summary>{example}</details>}
    {written >= 2 && !complete && <p><b>查表不会改变画布。</b>画布停在 00 时，按下表这一行推算。共写 6 个两位八进制地址，重复也写。</p>}
    {invalid >= 0 && !partial ? <p role="status">第 {invalid + 1} 个地址要写两位。可查的行号是 00～07、10～16，地址之间用空格或箭头隔开。</p>
      : count > 6 ? <p role="status">只预测 5 拍，连起点一共写 6 个地址。</p>
      : complete ? <p role="status">已写完 5 拍。点「回到画布验证」，按步骤解除清零，再逐拍对照。</p>
      : <FetchLookup address={address} onSelect={setManual}
          step={address !== current ? "手动查表" : "第 " + Math.max(2, written) + " 拍"} />}
    <label htmlFor="fetch-prediction">取指顺序预测</label>
    <input id="fetch-prediction" ref={fieldRef} maxLength={24} value={value} onChange={event => {
      setManual(null);
      onChange(event.target.value);
    }} placeholder="00 01 …" aria-describedby="fetch-next" />
    <p id="fetch-next">{complete ? "验证时请保留你的预测。" : "空一格写两位，自动查表。写齐 6 个地址才能逐拍对照。"}</p>
    <div className="cl-fetch-finish">
      <span>已写 {written}/6 个地址（含起点）</span>
      <button type="button" className="ghost-button" disabled={!value.trim()} onClick={onVerify}>回到画布验证</button>
    </div>
  </section>;
}

function FetchComparison({ prediction, run }) {
  const start = run.trace.findLastIndex(row => row.label === "00");
  // 清零不会删除报告中的历史记录。解除清零后，等寄存器离开 00 再对照新一轮。
  const atStart = run.result.pinValue("SWMR", 0) === 0 || run.result.byteValue("U_uAR", "Q", 4) === 0;
  const observed = start < 0 || atStart ? [] : run.trace.slice(start, start + 5);
  const addresses = ["00", ...observed.map(row => row.nextLabel)];
  const expected = predictionAddresses(prediction);
  const comparable = expected.length === 6 && expected.every(item => /^[01][0-7]$/.test(item));
  const difference = comparable && observed.length ? addresses.findIndex((label, i) => label !== expected[i]) : -1;
  return <div className="cl-fetch-comparison">
    <p>我的预测　{prediction}</p>
    <p>实测 {observed.length}/5 拍　{observed.length ? addresses.join("→") : "等待第 1 拍"}</p>
    {!comparable && <p>用空格或箭头分隔 6 个两位八进制地址，就能逐拍对比。</p>}
    {difference === 0 && <p>清零后的起点是 00，第一拍从这里出发。</p>}
    {difference > 0 && <p>第 {difference} 拍首次不同。你预测到 {expected[difference]}，实际到 {addresses[difference]}。回查 {addresses[difference - 1]} 的 Q4 和地址位。</p>}
    {comparable && difference < 0 && observed.length === 5 && <p>5 拍都与预测一致。</p>}
  </div>;
}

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
    <p>对照预测和实测。想一想哪盏灯或哪一拍支持你的判断。</p>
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
    {trials.length > 0 && <p>点题目回看，在画布上对照本题对应的灯或节拍记录。</p>}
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
  observation, predictions, onPredict, run, progress, fetchPrediction }) {
  const step = steps[index];
  return (
    <aside className="cl-canvas-guide" aria-label="实验教程" tabIndex={-1}>
      <div className="cl-guide-heading">
        <strong>{step.task ? "自己试一试" : "示例 · 跟着做"}</strong>
        <div className="cl-guide-heading-tools">
          {step.targets?.length > 0 && <button className="ghost-button" type="button" aria-pressed={locating} onClick={onLocate}>
            {locating ? "恢复全图" : "定位本步元件"}
          </button>}
          <span>{index + 1}/{steps.length}</span>
        </div>
      </div>
      <LessonPlan key={index} labId={labId} steps={steps} predictions={predictions} onSelect={onSelect} />
      <h3>{step.title}</h3>
      <StepText step={step} labId={labId} onLocateDevice={onLocateDevice} guided />
      {step.probe === "fetch" && fetchPrediction.trim() && <FetchComparison prediction={fetchPrediction} run={run} />}
      {step.probe && <Prediction id={step.probe} trial={predictions?.[step.probe]} onPredict={onPredict} run={run} progress={progress} />}
      {observation && <MemoryComparison key={step.experiment + observation.pulse} stage={step.experiment} observation={observation} onLocateDevice={onLocateDevice} />}
      {step.jump && <button className="ghost-button" type="button" onClick={() => onJump(step.jump)}>{jumpLabels[step.jump]}</button>}
      {practiceAction}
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
    </aside>
  );
}

export function CourseWiringGuide({ pair, sections = [], missing, connected, total, wrong, locate, next, onClose }) {
  // 任务式向导：先给「这一步要做什么/为什么」，再给「当前这一根」的具体两个引脚。
  // 已完成的段会被 courseCanvasWiringGuide 过滤掉，所以 sections 就是剩下的任务。
  const currentSection = sections.find(section => section.title === pair?.section) ?? null;
  const taskIndex = currentSection ? sections.indexOf(currentSection) + 1 : 0;

  return <aside className="cl-canvas-guide cl-wiring-guide" tabIndex={-1} aria-label="接线向导">
    <div className="cl-guide-heading">
      <strong>接线任务</strong>
      <span aria-live="polite">{currentSection ? `第 ${taskIndex} / ${sections.length} 步` : `${sections.length} 步全部完成`} · 已接通 {connected}/{total}</span>
    </div>
    {wrong.length > 0 && <p className="cl-wiring-error" role="status">有 {wrong.length} 根线接错了。选中画布上标红的粗虚线，再按 Delete 拆线。</p>}

    {pair ? <>
      {currentSection && <div className="cl-wiring-task" aria-label="当前任务">
        <h3>{currentSection.goal || currentSection.title}</h3>
        {currentSection.why && <p className="cl-wiring-why"><b>为什么这样接：</b>{currentSection.why}</p>}
        <p className="cl-wiring-stage">
          要接的是 <b>{currentSection.title}</b>；本步共 {currentSection.total} 根，还差 <b>{currentSection.count}</b> 根。
          全部剩余 {missing} 根。
        </p>
      </div>}

      <div className="cl-wiring-current">
        <strong>现在接这一根</strong>
        <ol className="cl-wiring-pins">
          {[["起点", pair.a], ["终点", pair.b]].map(([title, pin]) => <li key={title}>
            <span>{title}</span><strong>{pin.device} · {pin.pinName}</strong>
          </li>)}
        </ol>
        <p>在画布上先点蓝色起点，再点橙色终点。也可以按住起点拖到终点。</p>
      </div>

      <div className="cl-guide-nav">
        <button className="ghost-button" type="button" onClick={locate}>定位这两个引脚</button>
        {missing > 1 && <button className="ghost-button" type="button" onClick={next}>先看另一根</button>}
      </div>

      {sections.length > 1 && <details className="cl-wiring-sections">
        <summary>全部 {sections.length} 个任务</summary>
        <ol>{sections.map((section, index) => <li key={section.title} className={section.title === pair.section ? "is-current" : ""}>
          <span>{index + 1}. {section.goal || section.title}</span>
          <em>还剩 {section.count} 根</em>
        </li>)}</ol>
      </details>}
    </> : <p>{wrong.length ? "所需引脚已经连通。拆掉误连后即可继续。" : "所需引脚已全部接通。现在可以合上总电源，回到实验步骤。"}</p>}

    <button className="ghost-button" type="button" onClick={onClose}>回到实验步骤</button>
  </aside>;
}

export function CoursePracticeGuide({ labId, answers, error, onChange, onReviewExample, onLocateDevice, onReport }) {
  const task = COURSE_CANVAS_PRACTICE[labId];
  const { bits, hintLevel, checked, diagnosis } = answers;
  const completed = checked && !error && Boolean(diagnosis);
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
      {checked && <p className={`cl-memory-result${completed ? " ok" : ""}`} role="status">
        {error || (!diagnosis ? "实测已核对。还没选故障判断，直接提交会少得 5 分。" :
          labId === "dsvlab-memory" ? "已核对写入、重新选址和读回。故障判断题在提交时计分。" : "已核对独立操作和实测结果。故障判断题在提交时计分。")}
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

function DatapathGuideTables({ onLocateDevice, onWidenReport, worksheet }) {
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
      <p className="cl-guide-table-note">
        表格较宽：「微命令」一列按 S3→SW-BUS 顺序列出 13 位。
        {onWidenReport
          ? <button className="cl-link-button" type="button" onClick={onWidenReport}>加宽报告栏看全 13 个开关</button>
          : "右侧逐个开关的取值可左右滑动查看。"}
      </p>
      <div className="cl-table-wrap" data-guide-table="cycles">
        <table className="cl-cycles-table">
          <caption>表 4-2 加法示例与表 4-3 减法实测</caption>
          <thead><tr><th scope="col">表／拍</th><th scope="col">操作</th><th scope="col">SW7～SW0</th><th scope="col">微命令</th><th scope="col">实测总线</th>
            {connections.map(row => <th key={row.key} scope="col" title={row.switchName}>
              <DeviceLink ids={[row.switchId]} onLocate={onLocateDevice}>{row.signal}</DeviceLink>
            </th>)}
          </tr></thead>
          <tbody>{cycles.map((row, index) => <tr key={`${row.table}:${row.step}`}>
            <th scope="row">{row.table}／{row.step}</th><td>{row.action}</td><td>{row.data || "无需拨数据位"}</td>
            <td className="cl-cycle-bits"><code>{row.switches}</code></td>
            <td>{worksheet.rows[index][2]}</td>
            {/* 4-3 给出参考接法；学生改设开关时，以「实测总线」一列为准。 */}
            {[...row.switches].map((value, bit) => <td key={connections[bit].key}>{value}</td>)}
          </tr>)}</tbody>
        </table>
      </div>
      <p className="cl-guide-table-note">表 4-3 是参考接法。自己改设时，只要 CE、WE 和锁存开关能让本拍读写正确即可，结果看「实测总线」。</p>
    </div>
  );
}

export function CourseLabGuideDetails({ labId, steps, datapath, detailsRef, onLocateDevice, worksheet, onWidenReport }) {
  return (
    <details ref={detailsRef} className="cl-panel cl-lab-steps cl-guide-details" tabIndex={-1}>
      <summary>{datapath ? "完整教程与微命令表" : "完整教程"}</summary>
      <ol>{steps.map(step => <li key={step.title}>
        <strong>{step.title}</strong>
        {step.probe && <p>先预测　{PROBES[step.probe].question}</p>}
        <StepText step={step} labId={labId} onLocateDevice={onLocateDevice} />
      </li>)}</ol>
      <p className="cl-guide-led-key"><strong>读灯</strong> 1 亮、0 灭、Z 高阻、X 电平冲突。按位号从大到小读，例如 D7 到 D0。</p>
      {datapath && <DatapathGuideTables onLocateDevice={onLocateDevice} onWidenReport={onWidenReport} worksheet={worksheet} />}
    </details>
  );
}
