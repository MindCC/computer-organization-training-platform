/**
 * 实验二 · 双端口存储器教学模式（带版本，与原有 6116 单端口实验并存）。
 *
 * 设计口径（04 手册 A15）：
 *   - 保留 `src/labs/labCatalog.js` 的原实验 ID 不变；`variant: "dual-port"` 只是同一实验的
 *     第二套教学模型，旧存档仍可按 `variant: "single-port"`（缺省）打开。
 *   - 独立纯函数以同一份旧存储快照（Plain Object，不是 Uint8Array）计算两端读值，
 *     再统一提交写入；同址双写按约定报告冲突、不写入任何一端。
 *   - 新模型单独回放与出表，不改 `courseCanvas.js` 的旧实验路径。
 */
export const DUAL_PORT_VERSION = "dual-port-v1";
export const DUAL_PORT_LAB_ID = "dsvlab-memory";

/**
 * 每端口的读写约定：两端都可读写（真实双端口 RAM 的语义）。
 * A15 原先只有 A 口可写，导致“同址双写”根本演示不出来；现按真实器件放开 B 口写。
 */
export const DUAL_PORT_PORTS = Object.freeze({
  A: Object.freeze({ label: "A 端口", canWrite: true, canRead: true }),
  B: Object.freeze({ label: "B 端口", canWrite: true, canRead: true }),
});

export const DUAL_PORT_SNAPSHOT_KEYS = Object.freeze([
  { id: "A", label: "A 端地址", hint: "A 端口的地址输入。同拍两端访问同一地址时，读值仍各自独立。" },
  { id: "B", label: "B 端地址", hint: "B 端口的地址输入。" },
  { id: "AWE", label: "A 端写使能", hint: "=1 时 A 端写入，=0 时 A 端读。" },
  { id: "BWE", label: "B 端写使能", hint: "=1 时 B 端写入，=0 时 B 端读。两端同址同拍都写时按冲突处理。" },
]);

/** 预置存储：与单端口实验相同的一份旧快照（可被复制、可序列化）。 */
export function dualPortInitialCells(initial = { 0x01: 0x20, 0x02: 0x08, 0x03: 0x40, 0x04: 0x09, 0x05: 0x60, 0x08: 0x0b }) {
  return { ...initial };
}

export function createDualPortState({ cells, addressA = 0x01, addressB = 0x02, weA = 0, weB = 0, mode = "read-both" } = {}) {
  return {
    version: DUAL_PORT_VERSION,
    cells: dualPortInitialCells(cells),
    addressA: clampAddress(addressA),
    addressB: clampAddress(addressB),
    weA: weA ? 1 : 0,
    weB: weB ? 1 : 0,
    mode,
    log: [],
    writes: [],
    conflicts: 0,
    reads: [],
  };
}

/** 地址只取低 8 位（6116 有 11 位地址，本教学模式按讲义只使用低 8 位）。 */
export function clampAddress(value) {
  const number = Number(value);
  if (!Number.isInteger(number)) return 0;
  return ((number % 256) + 256) % 256;
}

function cellOf(cells, address) {
  const value = cells[clampAddress(address)];
  return Number.isFinite(value) ? value & 0xff : 0;
}

/**
 * 同拍两端计算：对同一份存储快照分别求两端读值，再判定写入。
 *
 * 四种情形（A15 验收要求覆盖同址双写）：
 *   1. 都不写 —— 各读各的，同址也只读，不算冲突。
 *   2. 只有一端写 —— 写另一端地址或同址读，正常写入，读值取写前快照。
 *   3. 两端同址都写且值不同 —— 真冲突：报告冲突，一个都不写，保留旧值。
 *   4. 两端同址都写且值相同 —— 结果确定，写入一次，不算冲突（不写会出现谎报冲突）。
 */
export function dualPortCycle(state, input = {}) {
  const current = state;
  const addressA = clampAddress(input.addressA ?? current.addressA);
  const addressB = clampAddress(input.addressB ?? current.addressB);
  const weA = (input.weA ?? current.weA) ? 1 : 0;
  const weB = (input.weB ?? current.weB ?? 0) ? 1 : 0;
  const valueA = input.valueA == null ? null : (Number(input.valueA) & 0xff);
  const valueB = input.valueB == null ? null : (Number(input.valueB) & 0xff);
  const readA = cellOf(current.cells, addressA);
  const readB = cellOf(current.cells, addressB);
  const sameAddress = addressA === addressB;
  const writeAttemptA = weA === 1 && valueA !== null;
  const writeAttemptB = weB === 1 && valueB !== null;
  let conflict = false;
  let conflictReason = "";
  if (writeAttemptA && writeAttemptB && sameAddress) {
    if (valueA === valueB) {
      // 同址同值：结果无歧义，按一次写入处理，不谎报冲突。
    } else {
      conflict = true;
      conflictReason = `同一地址 ${hex(addressA)}H 被两端同拍写入不同值（A 写 ${hex(valueA)}H、B 写 ${hex(valueB)}H）：按约定报告冲突，保留旧值 ${hex(readA)}H。`;
    }
  }
  let cells = current.cells;
  const wrote = [];
  if (!conflict) {
    if (writeAttemptA) {
      cells = { ...cells, [addressA]: valueA };
      wrote.push({ port: "A", address: addressA, value: valueA });
    }
    if (writeAttemptB) {
      cells = { ...cells, [addressB]: valueB };
      // 同址同值时 A、B 只有一条实际写入，避免把一次写入记成两次。
      if (!(writeAttemptA && sameAddress)) wrote.push({ port: "B", address: addressB, value: valueB });
    }
  }
  // 读值取“写前快照”：A、B 两端同拍各自读，不因另一端写入而改变。
  const reads = [
    { port: "A", address: addressA, value: readA, write: writeAttemptA && !conflict ? valueA : null },
    { port: "B", address: addressB, value: readB, write: writeAttemptB && !conflict ? valueB : null },
  ];
  const nextWriteCount = current.writes.length + wrote.length;
  const next = {
    ...current,
    cells,
    addressA,
    addressB,
    weA,
    weB,
    conflicts: current.conflicts + (conflict ? 1 : 0),
    writes: wrote.length
      ? [...current.writes, ...wrote.map((item, index) => ({ ...item, cycle: current.writes.length + index + 1 }))]
      : current.writes,
    reads: [...current.reads, {
      addressA, addressB, readA, readB,
      write: wrote.length ? wrote[0].value : null,
      writeB: wrote.find(item => item.port === "B")?.value ?? null,
      wrotePorts: wrote.map(item => item.port),
      conflict,
    }].slice(-40),
    log: [
      `第 ${current.reads.length + 1} 拍：A 端 ${hex(addressA)}H 读 ${hex(readA)}H${writeAttemptA && !conflict ? `，写 ${hex(valueA)}H` : ""}；B 端 ${hex(addressB)}H 读 ${hex(readB)}H${writeAttemptB && !conflict ? `，写 ${hex(valueB)}H` : ""}${conflict ? "（同址双写冲突，保留旧值）" : ""}`,
      ...current.log,
    ].slice(0, 20),
  };
  return {
    state: next,
    readA,
    readB,
    conflict,
    conflictReason,
    wrote: wrote.find(item => item.port === "A") ?? null,
    wroteB: wrote.find(item => item.port === "B") ?? null,
    wroteList: wrote,
    message: conflict
      ? conflictReason
      : wrote.length === 2
        ? `A 端把 ${hex(valueA)}H 写入 ${hex(addressA)}H；B 端把 ${hex(valueB)}H 写入 ${hex(addressB)}H。`
        : wrote.length === 1
          ? `${wrote[0].port} 端把 ${hex(wrote[0].value)}H 写入 ${hex(wrote[0].address)}H；另一端同拍读到 ${hex(wrote[0].port === "A" ? readB : readA)}H。`
          : `A 端读 ${hex(addressA)}H = ${hex(readA)}H；B 端读 ${hex(addressB)}H = ${hex(readB)}H。`,
  };
}

export function dualPortRead(state, port, address = state[`address${port}`]) {
  const normalized = clampAddress(address);
  return { port, address: normalized, value: cellOf(state.cells, normalized) };
}

/** 冲突后存储器必须与冲突前完全一致（同址双写不写入）。 */
export function dualPortCellsUnchanged(before, after) {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  for (const key of keys) {
    if (cellOf(before, key) !== cellOf(after, key)) return false;
  }
  return true;
}

export function dualPortSnapshot(state) {
  return {
    version: DUAL_PORT_VERSION,
    cells: { ...state.cells },
    addressA: state.addressA,
    addressB: state.addressB,
    weA: state.weA,
    weB: state.weB ?? 0,
    writes: state.writes.map(item => ({ ...item })),
    reads: state.reads.map(item => ({ ...item })),
  };
}

/** 按版本恢复存档；未知版本返回 null，旧存档（无版本）按 single-port 打开。 */
export function restoreDualPort(snapshot) {
  if (!snapshot || typeof snapshot !== "object") return null;
  const version = snapshot.version ?? "single-port";
  if (version !== DUAL_PORT_VERSION) return null;
  const state = createDualPortState({
    cells: snapshot.cells ?? {},
    addressA: snapshot.addressA,
    addressB: snapshot.addressB,
    weA: snapshot.weA,
    weB: snapshot.weB ?? 0,
  });
  return {
    ...state,
    writes: Array.isArray(snapshot.writes) ? snapshot.writes.map(item => ({ ...item })) : [],
    reads: Array.isArray(snapshot.reads) ? snapshot.reads.map(item => ({ ...item })) : [],
  };
}

/** 回放：按动作序列重建双端口状态（与旧实验的 replayCourseCanvas 并行，不互相污染）。 */
export function replayDualPort(actions, initial = {}) {
  if (!Array.isArray(actions) || actions.length > 900) return null;
  let state = createDualPortState({ cells: initial });
  for (const action of actions) {
    if (!action || typeof action !== "object") return null;
    if (action.type === "dual-read") {
      state = dualPortCycle(state, action).state;
    } else if (action.type === "dual-set") {
      state = {
        ...state,
        addressA: clampAddress(action.addressA ?? state.addressA),
        addressB: clampAddress(action.addressB ?? state.addressB),
        weA: (action.weA ?? state.weA) ? 1 : 0,
        weB: (action.weB ?? state.weB) ? 1 : 0,
      };
    } else {
      return null;
    }
  }
  return state;
}

/** 出表：把逐拍记录转成可阅读行（A 读 / B 读 / A 写 / B 写 / 冲突），供报告与界面复用。 */
export function dualPortRows(state) {
  return state.reads.map((row, index) => ({
    cycle: index + 1,
    addressA: row.addressA,
    readA: row.readA,
    addressB: row.addressB,
    readB: row.readB,
    write: row.write,
    writeB: row.writeB ?? null,
    wrotePorts: row.wrotePorts ?? (row.write != null ? ["A"] : []),
    conflict: row.conflict,
    text: `第 ${index + 1} 拍：A ${hex(row.addressA)}H→${hex(row.readA)}H · B ${hex(row.addressB)}H→${hex(row.readB)}H${row.write != null ? ` · A 写 ${hex(row.write)}H` : ""}${row.writeB != null ? ` · B 写 ${hex(row.writeB)}H` : ""}${row.conflict ? " · 同址双写冲突，保留旧值" : ""}`,
  }));
}

export function dualPortExpected(state, address) {
  return cellOf(state.cells, address);
}

function hex(value) {
  return Number(value).toString(16).toUpperCase().padStart(2, "0");
}
