/**
 * 四项课程实验的实验报告：快照 → Word 内容块。
 *
 * 快照是「提交那一刻冻结的实测数据」，与界面里看到的完全同源：
 * 学生下载的报告、教师看到的记录都从同一个 snapshot 重建，不会各算一份。
 */
import { ALU_FUNCTION_ROWS, hex8 } from "./chips.js";
import { CONTROL_STORE, addressLabel } from "./cpuLab.js";
import { MICRO_FIELDS } from "./datapathLab.js";

export const REPORT_VERSION = "v2";
const localDateTime = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Shanghai", dateStyle: "short", timeStyle: "medium",
});

function compactRam(ram) {
  return Object.entries(ram ?? {})
    .map(([address, value]) => ({ address: Number(address), value: Number(value) }))
    .filter((cell) => Number.isInteger(cell.address) && cell.value)
    .sort((a, b) => a.address - b.address);
}

/** 从实验状态生成可用于报告与教师复核的紧凑快照。 */
export function buildLabSnapshot(lab, state, meta = {}) {
  const base = {
    labId: lab.id,
    reportId: lab.reportId,
    reportTitle: lab.reportTitle,
    title: lab.title,
    version: REPORT_VERSION,
    submittedAt: meta.submittedAt ?? new Date().toISOString(),
    student: meta.student ?? {},
    history: meta.history ?? [...(state.log ?? [])].reverse().map(item => item.message),
    wired: [...(state.wired ?? [])],
    missingWires: (lab.wires ?? []).filter((wire) => !(state.wired ?? []).includes(wire.id)).map((wire) => wire.id),
    ...(state.actualWires ? { actualWires: state.actualWires } : {}),
  };
  if (lab.id === "dsvlab-alu") {
    return {
      ...base,
      registers: { dr1: state.dr1, dr2: state.dr2 },
      loads: state.loads ?? [],
      readback: state.readback ?? {},
      readings: Object.values(state.readings ?? {}).map((row) => ({ index: row.index, code: row.code, m: row.m, f: row.f, carryOut: row.carryOut }))
        .sort((a, b) => (a.m - b.m) || (a.index - b.index)),
      subtraction: state.subtraction,
    };
  }
  if (lab.id === "dsvlab-memory") {
    return {
      ...base,
      ar: state.ar,
      writes: state.writes ?? [],
      reads: state.reads ?? [],
      ram: compactRam(state.ram),
    };
  }
  if (lab.id === "dsvlab-datapath") {
    return {
      ...base,
      cycles: (state.cycles ?? []).map((cycle) => ({
        index: cycle.index,
        word: cycle.word,
        bus: cycle.bus,
        busFrom: cycle.busFrom,
        dr1: [cycle.dr1Before, cycle.dr1After],
        dr2: [cycle.dr2Before, cycle.dr2After],
        ar: [cycle.arBefore, cycle.arAfter],
        ram: [cycle.ramBefore, cycle.ramAfter],
        ramWrite: cycle.ramWrite,
      })),
      mistakes: state.mistakes ?? [],
      datapathTables: state.datapathTables,
      ram: compactRam(state.ram),
    };
  }
  if (lab.id === "dsvlab-cpu") {
    return {
      ...base,
      pc: state.pc,
      ar: state.ar,
      ir: state.ir,
      r0: state.r0,
      ...(state.actualWires ? { uaddr: state.uaddr } : {}),
      trace: (state.trace ?? []).map((cycle) => ({
        label: cycle.label,
        word: cycle.word,
        microOp: cycle.microOp,
        bus: cycle.bus,
        nextLabel: cycle.nextLabel,
        pc: [cycle.pcBefore, cycle.pcAfter],
        ir: [cycle.irBefore, cycle.irAfter],
        r0: [cycle.r0Before, cycle.r0After],
      })),
      ram: compactRam(state.ram),
    };
  }
  return base;
}

const hex = (value) => (value === null || value === undefined ? "高阻" : `${hex8(value)}H`);

function studentSection(snapshot) {
  const student = snapshot.student ?? {};
  return [
    { type: "heading", level: 2, text: "一、实验信息" },
    {
      type: "table",
      head: ["项目", "内容"],
      rows: [
        ["姓名", student.displayName ?? "（未填写）"],
        ["学号", student.studentNo ?? "（未填写）"],
        ["班级", student.className ?? "（未填写）"],
        ["实验名称", snapshot.reportTitle],
        ["提交时间（北京时间）", localDateTime.format(new Date(snapshot.submittedAt))],
        ["实验版本", snapshot.version],
      ],
    },
  ];
}

function wiringSection(lab, snapshot) {
  if (snapshot.actualWires) return [
    { type: "heading", level: 2, text: "二、实验电路接线" },
    { type: "paragraph", text: `提交时画布共有 ${snapshot.actualWires.length} 根导线。下表记录所接的器件引脚及实测电平。` },
    { type: "table", head: ["起点", "终点", "实测电平"], rows: snapshot.actualWires.map(wire => [wire.from, wire.to, String(wire.level)]) },
  ];
  const rows = (lab.wires ?? []).map((wire) => [wire.from, wire.to, snapshot.wired.includes(wire.id) ? "已接" : "未接"]);
  return [
    { type: "heading", level: 2, text: "二、实验电路接线" },
    { type: "paragraph", text: `本次共连接 ${snapshot.wired.length} / ${(lab.wires ?? []).length} 条导线。下表为讲义要求的接线清单与实际完成情况。` },
    { type: "table", head: ["起点", "终点", "状态"], rows },
  ];
}

function aluSection(snapshot) {
  const rows = [];
  for (let index = 0; index < 16; index += 1) {
    const code = ALU_FUNCTION_ROWS[index].code;
    const arith = snapshot.readings.find((row) => row.m === 0 && row.index === index);
    const logic = snapshot.readings.find((row) => row.m === 1 && row.index === index);
    rows.push([
      code,
      ALU_FUNCTION_ROWS[index].arithLabel,
      arith ? `${hex8(arith.f)}H${arith.carryOut ? "（有进位）" : ""}` : "未记录",
      ALU_FUNCTION_ROWS[index].logicLabel,
      logic ? `${hex8(logic.f)}H` : "未记录",
    ]);
  }
  const loads = (snapshot.loads ?? []).map((item) => `${item.register} ← ${hex8(item.value)}H（数据来自 ${item.source}）`);
  return [
    { type: "heading", level: 2, text: "三、置数与读回" },
    {
      type: "paragraph",
      text: `DR1 = ${hex8(snapshot.registers.dr1)}H，DR2 = ${hex8(snapshot.registers.dr2)}H。读回校验：DR1 ${snapshot.readback.dr1 ? "一致" : "未完成"}，DR2 ${snapshot.readback.dr2 ? "一致" : "未完成"}。`,
    },
    { type: "bullets", items: loads.length ? loads : ["尚未锁存任何寄存器。"] },
    { type: "heading", level: 2, text: "四、运算结果表（实测）" },
    { type: "paragraph", text: "算术列取 Cn=1（无进位输入）；逻辑列与 Cn 无关。空格为未记录，未以理论值补齐。" },
    { type: "table", head: ["S3S2S1S0", "算术功能", "算术实测 F", "逻辑功能", "逻辑实测 F"], rows },
  ];
}

function memorySection(snapshot) {
  const writes = (snapshot.writes ?? []).map((item, index) => [
    String(index + 1),
    `${hex8(item.address)}H`,
    `${hex8(item.value)}H`,
    `第 ${item.p2} 次 P2 之后`,
  ]);
  const reads = (snapshot.reads ?? []).map((item, index) => [
    String(index + 1),
    `${hex8(item.address)}H`,
    `${hex8(item.value)}H`,
    `第 ${item.p2} 次 P2 之后`,
  ]);
  const ram = (snapshot.ram ?? []).map((cell) => [`${hex8(cell.address)}H`, `${hex8(cell.value)}H`]);
  return [
    { type: "heading", level: 2, text: "三、写入记录" },
    writes.length ? { type: "table", head: ["序号", "地址 AR", "写入值", "时序"], rows: writes } : { type: "paragraph", text: "尚未完成写入。" },
    { type: "heading", level: 2, text: "四、独立读回记录" },
    reads.length ? { type: "table", head: ["序号", "地址 AR", "读到的值", "时序"], rows: reads } : { type: "paragraph", text: "尚未完成读回。" },
    { type: "heading", level: 2, text: "五、存储器现状（非零单元）" },
    ram.length ? { type: "table", head: ["地址", "内容"], rows: ram } : { type: "paragraph", text: "存储器当前为空。" },
  ];
}

function datapathSection(snapshot) {
  const head = ["拍", "13 位微命令", "总线", "DR1", "DR2", "AR", "存储单元"];
  const rows = (snapshot.cycles ?? []).map((cycle) => {
    const bits = MICRO_FIELDS.map((field) => String((cycle.word >> field.bit) & 1));
    return [
      String(cycle.index),
      bits.join(""),
      hex(cycle.bus),
      `${hex8(cycle.dr1[0])}→${hex8(cycle.dr1[1])}`,
      `${hex8(cycle.dr2[0])}→${hex8(cycle.dr2[1])}`,
      `${hex8(cycle.ar[0])}→${hex8(cycle.ar[1])}`,
      cycle.ramWrite ? `${hex8(cycle.ram[0])}→${hex8(cycle.ram[1])}（写）` : `${hex8(cycle.ram[0])}（未写）`,
    ];
  });
  const mistakes = (snapshot.mistakes ?? []).map((item) => `第 ${item.cycle} 拍（${item.type}） ${item.message}`);
  return [
    { type: "heading", level: 2, text: "三、微命令与每拍记录" },
    { type: "paragraph", text: `表 4-2、4-3 的实测周期。微命令从位 12 到位 0 依次为 ${MICRO_FIELDS.map(field => field.label).join("、")}。箭头两端是操作前后的寄存器值。` },
    rows.length ? { type: "table", head, rows, widths: [620, 2050, 1060, 1120, 1120, 1120, 1720] } : { type: "paragraph", text: "尚未执行任何 CPU 周期。" },
    { type: "heading", level: 2, text: "四、写回核对" },
    {
      type: "paragraph",
      text: (snapshot.ram ?? []).some((cell) => cell.address === 0x00 && cell.value === 0x0f)
        ? "00H 单元已写入 0FH，减法结果真正落到存储器。"
        : "00H 单元还不是 0FH：只有总线上出现正确结果、没有使能写入时不计为完成。",
    },
    ...(mistakes.length ? [{ type: "bullets", items: mistakes }] : []),
  ];
}

function cpuSection(snapshot, answers) {
  const wordRows = CONTROL_STORE.flatMap((word, address) => {
    const label = addressLabel(address);
    const observed = snapshot.trace.find(cycle => cycle.label === label);
    if (!observed && word === 0) return [];
    const expected = observed ? observed.word.toString(2).padStart(24, "0") : "未执行";
    return [[label, answers.microWords?.[label] || "—", expected]];
  });
  const actual = Boolean(snapshot.actualWires);
  const head = actual ? ["µA", "讲义微操作", "24 位实测控制字", "后继"] : ["µA", "微操作", "24 位控制字", "总线", "后继"];
  const rows = (snapshot.trace ?? []).map((cycle) => [
    cycle.label,
    cycle.microOp,
    Number(cycle.word).toString(2).padStart(24, "0"),
    ...(actual ? [] : [hex(cycle.bus)]),
    cycle.nextLabel,
  ]);
  return [
    { type: "heading", level: 2, text: "三、取指预测与微地址轨迹" },
    { type: "paragraph", text: answers.prediction || "（未填写预测）" },
    rows.length ? { type: "table", head, rows, widths: actual ? [800, 3400, 3400, 1200] : [800, 2800, 2800, 1300, 1100] } : { type: "paragraph", text: "尚未执行任何微指令。" },
    { type: "heading", level: 2, text: "四、表 7-2 控存代码（C3）" },
    { type: "paragraph", text: "微地址按流程图的显示标签（八进制两位）给出；24 位控制字与表 7-2 位序一致。" },
    { type: "table", head: ["µA 标签", "学生填写（24 位）", "本次实测（24 位）"], rows: wordRows },
    { type: "heading", level: 2, text: actual ? "五、最终微地址" : "五、最终寄存器" },
    {
      type: "table",
      head: actual ? ["74LS175 微地址"] : ["PC", "AR", "IR", "R0"],
      rows: actual ? [[addressLabel(snapshot.uaddr)]] : [[`${hex8(snapshot.pc)}H`, `${hex8(snapshot.ar)}H`, `${hex8(snapshot.ir)}H`, `${hex8(snapshot.r0)}H`]],
    },
  ];
}

const ANALYSES = {
  "dsvlab-alu": [
    "1. 说明两片 74LS181 的 Cn+4 与 Cn 如何连接，为什么 65H + A7H 的 8 位结果是 0CH 而不是 10CH。",
    "2. 比较算术模式与逻辑模式下 S3～S0 的差异，举两例说明 M 的作用。",
    "3. 说明 74LS273 与 74LS245 在本实验里各自解决什么问题。",
  ],
  "dsvlab-memory": [
    "1. 说明地址锁存（P2）与写入（P1）为什么必须分成两个脉冲。",
    "2. 如果片选 CE 一直为 1，写入脉冲会发生什么？结合本次操作说明。",
    "3. 6116 的 WE 与数据总线方向的关系是什么？",
  ],
  "dsvlab-datapath": [
    "1. 按表 4-1 解释 13 位微命令中哪几位决定“谁驱动总线”。",
    "2. 为什么“总线上出现正确结果”不等于“结果已写入存储单元”？",
    "3. 写出 A+B 与 C-D 两条微命令序列，并标出各自的写回拍。",
  ],
  "dsvlab-cpu": [
    "1. 说明微指令与机器指令的区别与联系。",
    "2. 描述微程序控制器的组成，以及后继微地址的两种来源。",
    "3. 写出 ADD、STA、JMP 三条指令的微地址轨迹，并解释 P(1) 判别的作用。",
  ],
};

/**
 * 生成完整报告内容块。
 * @param {object} lab labCatalog 里的实验定义（要用到 wires/reportTitle）
 * @param {object} snapshot buildLabSnapshot 的结果
 * @param {object} answers 学生填写的原理与总结 { principle, summary }
 */
export function buildReportBlocks(lab, snapshot, answers = {}, diagram) {
  const body = [];
  body.push(...studentSection(snapshot), ...wiringSection(lab, snapshot));
  if (diagram) {
    body.push({ type: "heading", level: 3, text: "本次实验接线图" });
    body.push({ type: "circuit", width: diagram.width, height: diagram.height });
  }
  if (snapshot.labId === "dsvlab-alu") body.push(...aluSection(snapshot));
  else if (snapshot.labId === "dsvlab-memory") body.push(...memorySection(snapshot));
  else if (snapshot.labId === "dsvlab-datapath") body.push(...datapathSection(snapshot));
  else if (snapshot.labId === "dsvlab-cpu") body.push(...cpuSection(snapshot, answers));

  if (snapshot.history?.length) {
    // Keep every attempted pulse and cycle in order, including recoverable errors.
    body.push({ type: "heading", level: 2, text: "操作过程" });
    body.push({ type: "table", head: ["步骤", "实测反馈"], rows: snapshot.history.map((entry, index) => [String(index + 1), entry]) });
  }

  const lines = ANALYSES[snapshot.labId] ?? [];
  body.push({ type: "heading", level: 2, text: "思考题与原理说明" });
  body.push({ type: "paragraph", text: answers.principle?.trim() || "（未填写）" });
  body.push({ type: "heading", level: 2, text: "实验总结" });
  body.push({ type: "paragraph", text: answers.summary?.trim() || "（未填写）" });

  return [
    { type: "title", text: snapshot.reportTitle },
    { type: "center", text: "计算机组成原理实验报告" },
    { type: "center", text: `${snapshot.student?.className ?? ""}　${snapshot.student?.displayName ?? ""}`.trim() },
    { type: "pagebreak" },
    { type: "heading", level: 2, text: "实验目的" },
    { type: "bullets", items: lab.purposes ?? [] },
    { type: "heading", level: 2, text: "实验原理" },
    { type: "paragraph", text: lab.principles ?? "" },
    ...body,
    { type: "heading", level: 2, text: "思考题" },
    { type: "bullets", items: lines.length ? lines : ["（本实验未设思考题）"] },
  ];
}

export function reportDate(snapshot) {
  return localDateTime.format(new Date(snapshot.submittedAt)).slice(0, 10);
}

function filenameField(value, fallback) {
  return String(value ?? "").trim().replace(/\*/g, "＊").replace(/[\\/:?"<>|\u0000-\u001f]/g, "_") || fallback;
}

export function reportFileName(snapshot, extension = "docx") {
  const number = /^exp(\d+)-/.exec(snapshot.reportId ?? "")?.[1] ?? "0";
  const studentNo = filenameField(snapshot.student?.studentNo, "未填学号");
  const displayName = filenameField(snapshot.student?.displayName, "未填姓名");
  return `${studentNo}-${displayName}-${number.padStart(2, "0")}-${filenameField(snapshot.reportTitle, "实验报告")}.${extension}`;
}
