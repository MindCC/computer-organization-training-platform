import { useCallback, useEffect, useMemo, useState } from "react";

import { ls181, ls181Pair } from "../../labs/chips.js";

/**
 * 实验一（运算器）的运算结果表：16 组功能（S3~S0）的理论值 vs 画布上的实测值。
 *
 * 做法与讲义一致：先用开关设好 A、B，再逐个切换 S3~S0，把算出来的 F 记下来。
 * 判定不看“学生抄得对不对”，而是把同一组 A/B/M/Cn 下的理论值和 74LS181 实测输出
 * 逐位比对——两边一致才算这一行通过。
 */
const ROWS = Array.from({ length: 16 }, (unused, index) => index);

const hex1 = (value) => Number(value ?? 0).toString(16).toUpperCase();
const bits4 = (value) => [(value >> 3) & 1, (value >> 2) & 1, (value >> 1) & 1, value & 1].join("");

function readNibble(result, compId, prefix) {
  if (!result || !compId) return null;
  let value = 0;
  for (let i = 0; i < 4; i += 1) {
    const level = result.pinValue(compId, `${prefix}${i}`);
    if (level !== 0 && level !== 1) return null;
    value |= level << i;
  }
  return value;
}

function readBit(result, compId, pin) {
  if (!result || !compId) return null;
  const level = result.pinValue(compId, pin);
  return level === 0 || level === 1 ? level : null;
}

function loadRows(storageKey) {
  try {
    const raw = localStorage.getItem(`ff-alu-table:${storageKey}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function AluResultTable({ live, storageKey = "dsvlab-alu", onChange }) {
  const [recorded, setRecorded] = useState(() => loadRows(storageKey));
  const circuit = live?.circuit;
  const result = live?.result;

  const [alu, highAlu] = useMemo(() => circuit?.components.filter(component => component.type === "74LS181").slice(0, 2) ?? [], [circuit]);
  const readWord = prefix => {
    const low = readNibble(result, alu?.id, prefix);
    const high = highAlu ? readNibble(result, highAlu.id, prefix) : 0;
    return low === null || high === null ? null : high * 16 + low;
  };
  const a = readWord("A");
  const b = readWord("B");
  const m = readBit(result, alu?.id, "M");
  const cn = readBit(result, alu?.id, "Cn");
  const sIndex = readNibble(result, alu?.id, "S");
  const fActual = readWord("F");
  const calculate = highAlu ? ls181Pair : ls181;
  const ready = a !== null && b !== null && m !== null && cn !== null;

  const rows = useMemo(() => ROWS.map((index) => {
    const theory = ready ? calculate({ a, b, index, m, carryIn: cn === 0 }).f : null;
    const entry = recorded[`${m}-${index}`] ?? null;
    return {
      index,
      theory,
      entry,
      ok: Boolean(entry) && entry.theory === entry.f && entry.f !== null,
    };
  }), [a, b, calculate, cn, m, ready, recorded]);

  const done = rows.filter((row) => row.ok).length;
  const totalDone = Object.values(recorded).filter(entry => entry?.theory === entry?.f && Number.isInteger(entry?.f)).length;

  const persist = useCallback((next) => {
    setRecorded(next);
    try {
      localStorage.setItem(`ff-alu-table:${storageKey}`, JSON.stringify(next));
    } catch {
      /* 隐私模式下不记住也无所谓 */
    }
  }, [storageKey]);

  useEffect(() => {
    onChange?.({ recorded, done: totalDone, total: 32, complete: totalDone === 32 });
  }, [totalDone, onChange, recorded]);

  const capture = useCallback((row) => {
    if (!ready || fActual === null) return;
    if (sIndex !== row.index) return;
    const theory = calculate({ a, b, index: row.index, m, carryIn: cn === 0 }).f;
    persist({ ...recorded, [`${m}-${row.index}`]: { a, b, m, cn, theory, f: fActual } });
  }, [a, b, calculate, cn, fActual, m, persist, ready, recorded, sIndex]);

  const captureAll = useCallback(() => {
    if (!ready || fActual === null || sIndex === null) return;
    capture({ index: sIndex });
  }, [capture, fActual, ready, sIndex]);

  const clear = useCallback(() => persist({}), [persist]);

  return (
    <section className="cl-panel alu-table">
      <header className="alu-table-head">
        <div>
          <strong>运算结果表（理论值比对）</strong>
          <p>
            当前 A=<b>{ready ? hex1(a) : "—"}</b> B=<b>{ready ? hex1(b) : "—"}</b> M=<b>{m ?? "—"}</b> Cn=<b>{cn ?? "—"}</b>
            ，功能 S3~S0=<b>{sIndex === null ? "—" : bits4(sIndex)}</b>，实测 F=<b>{fActual === null ? "—" : hex1(fActual)}</b>
          </p>
        </div>
        <div className="alu-table-actions">
          <span className={done === 16 ? "alu-done ok" : "alu-done"}>{done} / 16 组</span>
          <button className="ghost-button" disabled={!ready || fActual === null || sIndex === null} onClick={captureAll} type="button">记录当前</button>
          <button className="ghost-button" onClick={clear} type="button">清空表格</button>
        </div>
      </header>

      {!ready ? (
        <p className="alu-table-hint">先把 74LS181 的 A0~A3、B0~B3、M、Cn 接到开关或寄存器上，表才有理论值可比。</p>
      ) : null}

      <div className="alu-table-grid">
        <div className="alu-row alu-row-head">
          <span>组</span><span>S3~S0</span><span>理论 F</span><span>实测 F</span><span>结论</span><span />
        </div>
        {rows.map((row) => {
          const current = sIndex === row.index;
          return (
            <div className={current ? "alu-row current" : "alu-row"} key={row.index}>
              <span>{row.index + 1}</span>
              <span className="mono">{bits4(row.index)}</span>
              <span className="mono">{row.theory === null ? "—" : hex1(row.theory)}</span>
              <span className="mono">{row.entry ? hex1(row.entry.f) : "—"}</span>
              <span className={row.ok ? "alu-ok" : row.entry ? "alu-bad" : "alu-idle"}>
                {row.ok ? "一致" : row.entry ? "不一致" : "未记录"}
              </span>
              <button
                className="alu-capture"
                disabled={!ready || fActual === null || !current}
                onClick={() => capture(row)}
                title={current ? "记录当前实测值" : "先把 S3~S0 切到这一组"}
                type="button"
              >
                记录
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
}

export default AluResultTable;
