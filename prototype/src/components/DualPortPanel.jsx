import { useMemo, useState } from "react";
import { createDualPortState, dualPortCycle, dualPortRows, dualPortSnapshot, restoreDualPort } from "../labs/freeform/dualPortMemory.js";
import "./dualPortPanel.css";

/**
 * A15 · 双端口存储器教学模式面板。
 * 独立于课件画布：同拍两端访问、同址双写冲突与读写策略都在这里做可核对证据，
 * 与单端口 6116 的讲义实验并存，不影响旧存档与旧判分。
 *
 * 两端都可读写：同址同拍都写且值不同才报冲突并保留旧值，值相同时按一次写入处理。
 */
export function DualPortPanel({ studentId = "practice", onClose }) {
  const storageKey = `course-lab-dual-port:v1:${studentId}`;
  const [state, setState] = useState(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      return (raw && restoreDualPort(JSON.parse(raw))) || createDualPortState();
    } catch { return createDualPortState(); }
  });
  const [addressA, setAddressA] = useState(state.addressA);
  const [addressB, setAddressB] = useState(state.addressB);
  const [weA, setWeA] = useState(state.weA);
  const [weB, setWeB] = useState(state.weB ?? 0);
  const [valueA, setValueA] = useState(0x11);
  const [valueB, setValueB] = useState(0x22);
  const [message, setMessage] = useState("");
  const rows = useMemo(() => dualPortRows(state), [state]);

  function persist(next) {
    try { localStorage.setItem(storageKey, JSON.stringify(dualPortSnapshot(next))); } catch { /* 本机存储不可用时保留内存状态 */ }
  }
  function runCycle() {
    const result = dualPortCycle(state, { addressA, addressB, weA, weB, valueA, valueB });
    setState(result.state);
    persist(result.state);
    setMessage(result.message);
  }
  function reset() {
    const fresh = createDualPortState();
    setState(fresh);
    setAddressA(fresh.addressA); setAddressB(fresh.addressB);
    setWeA(fresh.weA); setWeB(fresh.weB);
    setMessage("");
    persist(fresh);
  }
  function fillSameAddressDualWrite() {
    // 一键摆出“同址双写”：两端同址、两端都写、值不同 —— 验收要看的正是这一拍。
    setAddressB(addressA);
    setValueB(valueB === valueA ? (valueA + 1) & 0xff : valueB);
    setWeA(1);
    setWeB(1);
    setMessage("已设为同址双写：两端地址相同、写使能都为 1、写入值不同。点「执行一拍」看冲突与旧值保留。");
  }
  const readA = state.reads.at(-1)?.readA ?? null;
  const readB = state.reads.at(-1)?.readB ?? null;

  return <section className="dual-port-panel" aria-label="双端口存储器教学模式">
    <header className="dual-port-head">
      <div>
        <strong>双端口教学模式（带版本）</strong>
        <p>两端都可读写：同拍各读各的；同址同拍都写且值不同时报冲突并保留旧值，值相同时按一次写入处理。原单端口 6116 实验与旧存档保留。</p>
      </div>
      {onClose ? <button type="button" className="ghost-button" onClick={onClose}>返回单端口实验</button> : null}
    </header>
    <div className="dual-port-controls">
      <label>A 端地址<input aria-label="A 端地址" type="number" min="0" max="255" value={addressA} onChange={event => setAddressA(Number(event.target.value))} /></label>
      <label>B 端地址<input aria-label="B 端地址" type="number" min="0" max="255" value={addressB} onChange={event => setAddressB(Number(event.target.value))} /></label>
      <label className="dual-port-check"><input type="checkbox" aria-label="A 端写使能" checked={weA === 1} onChange={event => setWeA(event.target.checked ? 1 : 0)} />A 端写使能</label>
      <label className="dual-port-check"><input type="checkbox" aria-label="B 端写使能" checked={weB === 1} onChange={event => setWeB(event.target.checked ? 1 : 0)} />B 端写使能</label>
      <label>A 写入值<input aria-label="A 写入值" type="text" value={valueA.toString(16).toUpperCase().padStart(2, "0")} onChange={event => setValueA(parseInt(event.target.value, 16) || 0)} /></label>
      <label>B 写入值<input aria-label="B 写入值" type="text" value={valueB.toString(16).toUpperCase().padStart(2, "0")} onChange={event => setValueB(parseInt(event.target.value, 16) || 0)} /></label>
      <button type="button" className="primary-button" onClick={runCycle}>执行一拍</button>
      <button type="button" className="ghost-button" onClick={fillSameAddressDualWrite}>同址双写</button>
      <button type="button" className="ghost-button" onClick={reset}>重置</button>
    </div>
    <div className="dual-port-readout" role="status">
      <span>A 端读 <strong>{readA == null ? "—" : `${readA.toString(16).toUpperCase().padStart(2, "0")}H`}</strong></span>
      <span>B 端读 <strong>{readB == null ? "—" : `${readB.toString(16).toUpperCase().padStart(2, "0")}H`}</strong></span>
      <span>冲突次数 <strong>{state.conflicts}</strong></span>
      <span className="dual-port-message">{message}</span>
    </div>
    <table className="dual-port-table" aria-label="双端口逐拍记录">
      <thead><tr><th>拍</th><th>A 地址</th><th>A 读</th><th>B 地址</th><th>B 读</th><th>A 写</th><th>B 写</th><th>冲突</th></tr></thead>
      <tbody>
        {rows.length === 0 ? <tr><td colSpan={8}>尚未执行，点击「执行一拍」记录第一拍。</td></tr>
        : rows.map(row => <tr key={row.cycle} className={row.conflict ? "is-conflict" : ""} data-conflict={row.conflict ? "true" : "false"}>
          <td>{row.cycle}</td>
          <td>{row.addressA.toString(16).toUpperCase().padStart(2, "0")}H</td>
          <td>{row.readA.toString(16).toUpperCase().padStart(2, "0")}H</td>
          <td>{row.addressB.toString(16).toUpperCase().padStart(2, "0")}H</td>
          <td>{row.readB.toString(16).toUpperCase().padStart(2, "0")}H</td>
          <td>{row.write == null ? "—" : `${row.write.toString(16).toUpperCase().padStart(2, "0")}H`}</td>
          <td>{row.writeB == null ? "—" : `${row.writeB.toString(16).toUpperCase().padStart(2, "0")}H`}</td>
          <td>{row.conflict ? "冲突·保留旧值" : "—"}</td>
        </tr>)}
      </tbody>
    </table>
  </section>;
}