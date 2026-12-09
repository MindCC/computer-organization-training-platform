import { useMemo, useState } from "react";

import { CONTROL_STORE } from "../../labs/cpuLab.js";
import { blueprintOf } from "../../labs/freeform/devices.js";

const PAGE = 128;
const hex2 = (value) => Number(value).toString(16).toUpperCase().padStart(2, "0");

/**
 * 存储器读写窗口：和旧实验台「工具 → 存储器芯片读写」一样的用途，
 * 但把地址、二进制、十进制并排显示，学生改值后能立刻在画布上看结果。
 */
export function MemoryDialog({ open, onClose, circuit, memories, onWrite }) {
  const [selectedId, setSelectedId] = useState("");
  const [page, setPage] = useState(0);
  const [draft, setDraft] = useState({});
  const [writeError, setWriteError] = useState("");

  const activeId = memories.some(item => item.id === selectedId) ? selectedId : memories[0]?.id ?? "";
  const component = circuit.components.find((item) => item.id === activeId) ?? null;
  const isRam = component?.type === "RAM6116";
  const cells = component?.state?.cells;

  const rows = useMemo(() => {
    if (!open || !component) return [];
    const start = page * PAGE;
    return Array.from({ length: PAGE }, (unused, offset) => {
      const address = start + offset;
      const ramValue = cells ? cells[address & 0x7ff] ?? 0 : 0;
      const epromWord = component.type?.startsWith("EPROM") ? CONTROL_STORE[address & 0x0f] ?? 0 : null;
      return { address, ramValue, epromWord };
    });
  }, [open, component, page, cells]);

  if (!open) return null;

  function clearEditing() {
    setDraft({});
    setWriteError("");
  }

  function close() {
    clearEditing();
    onClose();
  }

  function finishEdit(address) {
    const raw = draft[address];
    if (raw === undefined) return;
    setDraft(current => {
      const next = { ...current };
      delete next[address];
      return next;
    });
    if (!/^[0-9a-f]{1,2}$/i.test(raw)) {
      setWriteError(`地址 ${hex2(address)}H 请输入 1～2 位十六进制数。`);
      return;
    }
    try {
      onWrite(activeId, address, Number.parseInt(raw, 16));
      setWriteError("");
    } catch {
      setWriteError(`地址 ${hex2(address)}H 写入失败，已恢复实际存储值。`);
    }
  }

  return (
    <div className="ff-dialog-backdrop" onClick={close} role="presentation">
      <div className="ff-dialog" onClick={(event) => event.stopPropagation()} role="dialog" aria-label="存储器芯片读写">
        <header className="ff-dialog-head">
          <strong>存储器芯片读写</strong>
          <button onClick={close} type="button" aria-label="关闭">✕</button>
        </header>

        <div className="ff-dialog-body">
          {memories.length === 0 ? (
            <p className="ff-empty">画布上还没有存储器。先从左侧「存储与控存」拖一个 6116 或 2716 进来。</p>
          ) : (
            <>
              <div className="ff-dialog-row">
                <label>
                  芯片
                  <select onChange={(event) => { clearEditing(); setSelectedId(event.target.value); setPage(0); }} value={activeId}>
                    {memories.map((item) => (
                      <option key={item.id} value={item.id}>{item.id} · {blueprintOf(item.type).name}</option>
                    ))}
                  </select>
                </label>
                <label>
                  页
                  <select onChange={(event) => { clearEditing(); setPage(Number(event.target.value)); }} value={page}>
                    {Array.from({ length: 16 }, (unused, index) => (
                      <option key={index} value={index}>地址 {hex2(index * PAGE)}H – {hex2(index * PAGE + PAGE - 1)}H</option>
                    ))}
                  </select>
                </label>
                <small>{isRam ? (onWrite ? "直接改值立即生效，不需要走总线" : "请用画布上的开关和脉冲写入 6116") : "控存内容由讲义表 7-2 固定，只读"}</small>
              </div>

              {writeError && <p className="ff-memory-error" role="alert">{writeError}</p>}
              <div className="ff-memory-grid">
                {rows.map((row) => (
                  <div className="ff-memory-cell" key={row.address}>
                    <span className="ff-memory-addr">{hex2(row.address)}</span>
                    {row.epromWord !== null ? (
                      <span className="ff-memory-value readonly" title={`0x${row.epromWord.toString(16).toUpperCase().padStart(6, "0")}`}>
                        {row.epromWord.toString(16).toUpperCase().padStart(6, "0")}
                      </span>
                    ) : onWrite ? (
                      <input
                        className="ff-memory-value"
                        maxLength={2}
                        onChange={(event) => setDraft((current) => ({ ...current, [row.address]: event.target.value }))}
                        onBlur={() => finishEdit(row.address)}
                        onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
                        value={draft[row.address] ?? hex2(row.ramValue)}
                      />
                    ) : <span className="ff-memory-value readonly">{hex2(row.ramValue)}</span>}
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export default MemoryDialog;
