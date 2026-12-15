import { useMemo, useState } from "react";
import { executeInstruction } from "../../../cpuSimulator.js";
import { SAMPLE_MACHINE, createSampleLesson, runSampleInstructions, SAMPLE_FAULT_SOURCE } from "../../../labs/freeform/sampleLesson.js";
import "./cpuSampleLesson.css";

const FAULT_TARGETS = Object.freeze({
  "address": "写地址错：STORE 的目标地址与实际写入地址不一致",
  "operand": "操作数错：装入或相加的初值与题目要求不一致",
  "writeback": "写回错：运算结果没有写回目标单元",
});

/**
 * A12 样板课界面：预测 → 同屏单步追踪 → 错步对照 → 独立迁移。
 * 所有数值来自 EDU16 真实执行，不是预置文案；提交前隐藏标准结果。
 */
export function CpuSampleLesson({ onSubmit, disabled = false }) {
  const [source, setSource] = useState("LOAD 16\nADD 17\nSTORE 18\nHALT");
  const [memory17, setMemory17] = useState(3);
  const [memory16, setMemory16] = useState(5);
  const [prediction, setPrediction] = useState("");
  const [revealed, setRevealed] = useState(false);
  const [steps, setSteps] = useState([]);
  const [state, setState] = useState(() => createSampleLesson());
  const [faultChoice, setFaultChoice] = useState("");
  const [transferAnswer, setTransferAnswer] = useState("");
  const [message, setMessage] = useState("");

  const boundaries = useMemo(() => steps.filter(row => row.completed), [steps]);

  function reset(nextSource = source, memory = { 16: memory16, 17: memory17 }) {
    const lesson = createSampleLesson({ source: nextSource, memory });
    setState(lesson);
    setSteps([]);
    setFaultChoice("");
    setTransferAnswer("");
    setMessage("");
  }

  function stepOnce() {
    if (state.halted || state.trap) {
      setMessage("处理器已停机，复位后再执行。");
      return;
    }
    const before = { acc: state.acc, mem18: state.memory[18], mem19: state.memory[19], pc: state.pc, phase: state.phase };
    const result = executeInstruction(state);
    const after = { acc: result.state.acc, mem18: result.state.memory[18], mem19: result.state.memory[19], pc: result.state.pc, phase: result.state.phase };
    setState(result.state);
    setSteps(previous => [
      ...previous,
      {
        index: previous.length + 1,
        completed: after.pc !== before.pc || after.acc !== before.acc || after.mem18 !== before.mem18 || after.mem19 !== before.mem19 || result.state.halted,
        before, after, halted: Boolean(result.state.halted),
        explanation: result.trace?.explanation ?? "",
      },
    ]);
  }

  function runFault() {
    const fault = runSampleInstructions(createSampleLesson({ source: SAMPLE_FAULT_SOURCE, memory: { 16: memory16, 17: memory17 } }));
    setSource(SAMPLE_FAULT_SOURCE);
    setState(fault.state);
    setSteps(fault.boundaries.map((row, index) => ({ index: index + 1, completed: true, before: {}, after: { acc: row.acc, mem18: row.mem18, mem19: row.mem19, pc: row.pc }, halted: row.halted })));
    setMessage("对照：ACC 正确但 M[18] 没有变化，写入落到了 M[19]。");
  }

  async function submitEvidence() {
    if (disabled) return;
    const payload = {
      type: "cpu-sample",
      machine: SAMPLE_MACHINE.name,
      prediction,
      accSequence: boundaries.map(row => row.after.acc),
      mem18: state.memory[18],
      mem19: state.memory[19],
      faultChoice,
      transferAnswer,
      steps: steps.length,
      completed: Boolean(state.halted),
    };
    try {
      await onSubmit?.(payload);
      setMessage("已提交本环节证据。");
    } catch (cause) {
      setMessage(`提交失败：${cause.message}`);
    }
  }

  return <div className="cpu-sample-lesson">
    <header>
      <h3>EDU16 样板课 · 数据依赖逐拍追踪</h3>
      <p>机器：{SAMPLE_MACHINE.name}（{SAMPLE_MACHINE.wordBits} 位字长，{SAMPLE_MACHINE.addressBits} 位地址，{SAMPLE_MACHINE.addressUnit} 寻址）；指令集 {SAMPLE_MACHINE.instructionSet}。本页与实验四的微指令模型分别标明机器。</p>
    </header>

    <section aria-label="初始条件">
      <label>M[16] 初值<input aria-label="M[16] 初值" type="number" min={0} max={255} value={memory16}
        onChange={event => { setMemory16(Number(event.target.value)); reset(source, { 16: Number(event.target.value), 17: memory17 }); }} /></label>
      <label>M[17] 初值<input aria-label="M[17] 初值" type="number" min={0} max={255} value={memory17}
        onChange={event => { setMemory17(Number(event.target.value)); reset(source, { 16: memory16, 17: Number(event.target.value) }); }} /></label>
      <button type="button" className="ghost-button" onClick={() => reset()}>复位</button>
      <button type="button" className="primary-button" onClick={stepOnce}>单步执行一条</button>
      <button type="button" className="ghost-button" onClick={runFault}>错步对照（STORE 19）</button>
    </section>

    <section aria-label="预测">
      <label>先预测：第三条指令后 ACC 与 M[18] 各是多少？<input aria-label="预测结果" value={prediction} onChange={event => setPrediction(event.target.value)} placeholder="例如 ACC=8，M[18]=8" /></label>
      <button type="button" className="ghost-button" onClick={() => setRevealed(true)}>提交预测并查看标准结果</button>
      {revealed && <p role="status">标准结果：ACC 依次 {[5, 8, 8].join("、")}，M[18]=8，HALT 后无额外写。</p>}
    </section>

    <section aria-label="逐拍追踪">
      <table>
        <thead><tr><th>#</th><th>ACC</th><th>M[18]</th><th>M[19]</th><th>PC</th><th>完成</th></tr></thead>
        <tbody>{steps.length === 0
          ? <tr><td colSpan={6}>尚未单步。每次点击只推进一步，按指令完成边界记录。</td></tr>
          : steps.map(row => <tr key={row.index} className={row.halted ? "is-halted" : ""}>
            <td>{row.index}</td><td>{row.after.acc}</td><td>{row.after.mem18}</td><td>{row.after.mem19}</td><td>{row.after.pc}</td>
            <td>{row.halted ? "停机" : "推进"}</td>
          </tr>)}</tbody>
      </table>
    </section>

    <section aria-label="错步对照">
      <p>把 STORE 18 改成 STORE 19 后，ACC 仍正确，但 M[18] 不应变化。请选出真正原因：</p>
      <div className="cpu-sample-choices">{Object.entries(FAULT_TARGETS).map(([id, label]) =>
        <button key={id} type="button" aria-pressed={faultChoice === id} className="ghost-button" onClick={() => setFaultChoice(id)}>{label}</button>)}</div>
    </section>

    <section aria-label="独立迁移">
      <label>独立迁移：改 M[17]={memory17 === 3 ? 7 : memory17}，期望 M[18]=？<input aria-label="迁移答案" value={transferAnswer} onChange={event => setTransferAnswer(event.target.value)} /></label>
    </section>

    {message && <p role="status">{message}</p>}
    <button type="button" className="primary-button" disabled={disabled} onClick={submitEvidence}>提交本环节证据</button>
  </div>;
}