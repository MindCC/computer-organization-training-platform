/**
 * A16 · 实验三（数据通路）逐拍表的故障样例与第一处差异定位。
 *
 * 从逐拍记录出发，把「控制开关 → 总线驱动 → 锁存结果」映射成可核对的列，
 * 并内置三类故障样例：
 *   1. 缺使能（写使能开关没拨，目的寄存器保持原值）
 *   2. 两源争用（数据开关与运算器/存储器同拍驱动总线）
 *   3. 写门未开（~CE 与 WE 组合不满足，存储器不写入）
 * 样例单独标记，不能混入原机实测得分。
 */
export const DATAPATH_FAULT_SAMPLES = Object.freeze([
  {
    id: "missing-enable",
    label: "缺使能",
    description: "目的寄存器锁存开关为 0，拍后寄存器保持原值。",
    controls: { lddr1: 0, aluBus: 1, swBus: 0, ce: 1, we: 0 },
    expectation: { busFrom: "SW", busValue: 2, register: "DR1", before: 3, after: 3 },
  },
  {
    id: "two-drivers",
    label: "两源争用",
    description: "数据开关与运算器同拍驱动总线，冲突被标出。",
    controls: { lddr1: 0, aluBus: 0, swBus: 0, ce: 1, we: 0 },
    expectation: { conflict: true, busFrom: "冲突" },
  },
  {
    id: "no-write-gate",
    label: "写门未开",
    description: "~CE=0 但 WE=0（读状态），存储器不写入，保持旧值。",
    controls: { ce: 0, we: 0, aluBus: 1, swBus: 1 },
    expectation: { ramWrite: false, register: "AR", after: "保持原值" },
  },
]);


/**
 * 执行一个故障样例：用给定的微命令构造一拍，返回保存前后的寄存器值、
 * 总线来源与冲突标记，界面可直接展示「目的保持/冲突被标出」。
 */
export function runFaultSample(sampleId, { dr1 = 3, dr2 = 8, ar = 2, bus = 2 } = {}) {
  const sample = DATAPATH_FAULT_SAMPLES.find(item => item.id === sampleId);
  if (!sample) return null;
  const micro = { s3: 0, s2: 0, s1: 0, s0: 0, m: 0, cn: 1, lddr1: 0, lddr2: 0, ldar: 0, ...sample.controls };
  const drivers = [];
  if (micro.swBus === 0) drivers.push("SW");
  if (micro.aluBus === 0) drivers.push("ALU");
  if (micro.ce === 0 && micro.we === 0) drivers.push("RAM6116");
  const conflict = drivers.length > 1;
  const writes = micro.ce === 0 && micro.we === 1;
  const cycle = {
    index: 1, micro, busFrom: conflict ? "冲突" : (drivers[0] ?? "高阻"), bus,
    dr1Before: dr1, dr1After: micro.lddr1 === 1 && !conflict ? bus : dr1,
    dr2Before: dr2, dr2After: micro.lddr2 === 1 && !conflict ? bus : dr2,
    arBefore: ar, arAfter: micro.ldar === 1 && !conflict ? bus : ar,
    ramWrite: writes, ramAfter: writes ? bus : dr2,
  };
  const columns = datapathCycleColumns(cycle);
  return {
    sample,
    cycle,
    columns,
    snapshot: registrySnapshot(cycle),
    verdict: conflict
      ? "冲突被标出：同拍多源驱动总线，两个寄存器都不锁存"
      : sample.id === "missing-enable"
        ? `目的保持：DR1 ${cycle.dr1Before}→${cycle.dr1After}（锁存未使能）`
        : "写门未开：~CE=0 但 WE=0 属于读，存储器未写入",
  };
}

/** 由逐拍记录推导每拍的列：控制开关 → 总线来源 → 锁存结果。 */
export function datapathCycleColumns(cycle) {
  const micro = cycle?.micro ?? {};
  const drivers = [];
  if (micro.swBus === 0) drivers.push("SW");
  if (micro.aluBus === 0) drivers.push("ALU");
  if (micro.ce === 0 && micro.we === 0) drivers.push("RAM6116");
  const conflict = drivers.length > 1;
  return {
    index: cycle?.index ?? null,
    switches: micro,
    drivers,
    conflict,
    busFrom: conflict ? "冲突" : (cycle?.busFrom ?? drivers[0] ?? "高阻"),
    bus: cycle?.bus ?? null,
    latched: {
      DR1: cycle?.dr1Before !== cycle?.dr1After ? cycle.dr1After : null,
      DR2: cycle?.dr2Before !== cycle?.dr2After ? cycle.dr2After : null,
      AR: cycle?.arBefore !== cycle?.arAfter ? cycle.arAfter : null,
      RAM: cycle?.ramWrite ? cycle?.ramAfter : null,
    },
    ramWrite: Boolean(cycle?.ramWrite),
  };
}

/**
 * 第一处差异定位：逐拍对照期望序列（每拍一个期望列对象），返回首个不一致的拍。
 * 期望为空时只把实际的冲突/缺使能拍标出，不报错。
 */
export function locateFirstDatapathDifference(cycles = [], expected = []) {
  const rows = cycles.map(datapathCycleColumns);
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    const want = expected[i];
    if (want) {
      const problems = [];
      if (want.busFrom && row.busFrom !== want.busFrom) problems.push(`总线来源应为 ${want.busFrom}，实际 ${row.busFrom}`);
      if (want.busValue != null && row.bus !== want.busValue) problems.push(`总线值应为 ${want.busValue}，实际 ${row.bus}`);
      if (want.dr1After != null && row.latched.DR1 !== want.dr1After) problems.push(`DR1 应为 ${want.dr1After}，实际 ${row.latched.DR1 ?? "未写"}`);
      if (want.dr2After != null && row.latched.DR2 !== want.dr2After) problems.push(`DR2 应为 ${want.dr2After}，实际 ${row.latched.DR2 ?? "未写"}`);
      if (want.arAfter != null && row.latched.AR !== want.arAfter) problems.push(`AR 应为 ${want.arAfter}，实际 ${row.latched.AR ?? "未写"}`);
      if (problems.length) return { index: row.index, row, problems, complete: false };
      if (want.conflict === true && !row.conflict) return { index: row.index, row, problems: ["该拍应为两源争用"], complete: false };
    } else {
      if (row.conflict) return { index: row.index, row, problems: ["同拍多源驱动总线"], complete: false };
    }
  }
  if (expected.length && rows.length < expected.length) {
    return { index: rows.length + 1, row: null, problems: [`期望 ${expected.length} 拍，实际 ${rows.length} 拍`], complete: false };
  }
  return { index: null, row: null, problems: [], complete: true };
}

/** 保存前后寄存器值：用于「目的保持」断言（缺使能样例）。 */
export function registrySnapshot(cycle) {
  return {
    dr1: [cycle?.dr1Before ?? null, cycle?.dr1After ?? null],
    dr2: [cycle?.dr2Before ?? null, cycle?.dr2After ?? null],
    ar: [cycle?.arBefore ?? null, cycle?.arAfter ?? null],
    ramWrite: Boolean(cycle?.ramWrite),
  };
}

/**
 * 用样例对实际逐拍做判定：缺使能=目的寄存器前后相同；两源争用=冲突被标出；
 * 写门未开=ramWrite 为 false。返回逐样例结果，供界面与测试共用。
 */
export function evaluateDatapathFaultSamples(cycles = []) {
  const rows = cycles.map(datapathCycleColumns);
  const withConflict = rows.find(row => row.conflict) ?? null;
  const noWrite = cycles.find(cycle => cycle?.ramWrite === false && cycle?.micro?.ce === 0 && cycle?.micro?.we === 0) ?? null;
  const heldRegister = cycles.find(cycle =>
    (cycle?.dr1Before === cycle?.dr1After && cycle?.micro?.lddr1 === 0) ||
    (cycle?.dr2Before === cycle?.dr2After && cycle?.micro?.lddr2 === 0)) ?? null;
  return {
    "missing-enable": { found: Boolean(heldRegister), cycle: heldRegister, note: heldRegister ? "目的寄存器在未使能时保持原值" : "未找到缺使能拍" },
    "two-drivers": { found: Boolean(withConflict), cycle: withConflict, note: withConflict ? "同拍多源驱动已被标出" : "未找到两源争用拍" },
    "no-write-gate": { found: Boolean(noWrite), cycle: noWrite, note: noWrite ? "~CE=0 且 WE=0 时存储器未写入" : "未找到写门未开拍" },
  };
}
