import { blueprintOf } from "./devices.js";

const hex2 = (value) => Number(value ?? 0).toString(16).toUpperCase().padStart(2, "0");
const timestamp = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai", dateStyle: "short", timeStyle: "medium" });

export function practiceReportName(snapshot) {
  return `${snapshot.reportTitle}-练习记录-${timestamp.format(new Date(snapshot.submittedAt)).slice(0, 10)}.docx`;
}

function pinName(component, pin) {
  const name = blueprintOf(component.type)?.pins?.[pin]?.name ?? "";
  return String(name).replace(/^-/, "") || `${component.id}.${pin}`;
}

/** 自由接线的电路快照：器件、连线、实测电平、存储器内容、操作记录。 */
export function freeformSnapshot(lab, live, { student, answers, log } = {}) {
  const circuit = live?.circuit ?? { components: [], wires: [], powered: false };
  const result = live?.result ?? null;

  const components = circuit.components.map((component) => {
    const blueprint = blueprintOf(component.type);
    const levels = blueprint.pins.map((pin, index) => result?.pinValue(component.id, index) ?? "Z");
    return {
      id: component.id,
      type: component.type,
      name: blueprint.name,
      position: { x: component.x, y: component.y },
      pins: blueprint.pins.map((pin, index) => ({
        name: String(pin.name ?? "").replace(/^-/, ""),
        low: Boolean(pin.low),
        level: levels[index],
      })),
      registers: component.state?.q !== undefined ? `0x${hex2(component.state.q)}` : null,
      cells: component.state?.cells ? nonZeroCells(component.state.cells) : null,
    };
  });

  const wires = circuit.wires.map((wire) => {
    const start = circuit.components.find((component) => component.id === wire.a.comp);
    const end = circuit.components.find((component) => component.id === wire.b.comp);
    return {
      id: wire.id,
      from: `${start?.id}.${pinName(start, wire.a.pin)}`,
      to: `${end?.id}.${pinName(end, wire.b.pin)}`,
      level: result?.pinValue(wire.a.comp, wire.a.pin) ?? "Z",
    };
  });

  return {
    reportTitle: lab?.reportTitle ?? "实验报告",
    title: lab?.title ?? "",
    reportId: lab?.reportId ?? null,
    student: student ?? {},
    submittedAt: new Date().toISOString(),
    powered: Boolean(circuit.powered),
    components,
    wires,
    conflicts: result?.conflicts?.length ?? 0,
    floating: result?.floating ?? [],
    activity: live?.activity ?? null,
    grade: live?.grade ?? null,
    aluTable: live?.aluTable ?? null,
    answers: answers ?? {},
    log: log ?? [],
  };
}

function nonZeroCells(cells) {
  const rows = [];
  for (let address = 0; address < cells.length && rows.length < 64; address += 1) {
    if (cells[address] !== 0) rows.push({ address, value: cells[address] });
  }
  return rows;
}

function levelText(level) {
  if (level === 1) return "1";
  if (level === 0) return "0";
  if (level === "X") return "冲突";
  return "悬空";
}

/** 快照 → Word 内容块。 */
export function buildFreeformBlocks(lab, snapshot, answers = {}) {
  const who = snapshot.student ?? {};
  const blocks = [];

  blocks.push({ type: "title", text: snapshot.reportTitle });
  blocks.push({ type: "center", text: "自由接线练习记录" });
  blocks.push({ type: "heading", level: 2, text: "一、实验信息" });
  blocks.push({
    type: "table",
    head: ["项目", "内容"],
    rows: [
      ["学生", who.displayName ?? who.username ?? ""],
      ["学号", who.studentNo ?? "—"],
      ["班级", who.className ?? "—"],
      ["实验编号", snapshot.reportId ?? "—"],
      ["生成时间（北京时间）", timestamp.format(new Date(snapshot.submittedAt))],
      ["电路状态", snapshot.powered ? "电源已合" : "电源未合"],
      ["器件 / 连线", `${snapshot.components.length} 个 / ${snapshot.wires.length} 根`],
      ["短路冲突", snapshot.conflicts ? `${snapshot.conflicts} 处` : "无"],
      ["悬空引脚", snapshot.floating.length ? `${snapshot.floating.length} 个` : "无"],
    ],
  });

  blocks.push({ type: "heading", level: 2, text: "二、实验目的" });
  blocks.push({ type: "paragraph", text: lab.goal ?? "" });

  blocks.push({ type: "heading", level: 2, text: "三、电路器件清单" });
  blocks.push({
    type: "table",
    head: ["编号", "器件", "备注"],
    rows: snapshot.components.map((component) => [
      component.id,
      component.name,
      component.registers ? `当前值 ${component.registers}` : component.cells ? `已写入 ${component.cells.length} 个单元` : "—",
    ]),
  });

  blocks.push({ type: "heading", level: 2, text: "四、连线记录" });
  if (!snapshot.wires.length) {
    blocks.push({ type: "paragraph", text: "本次没有记录到连线。" });
  } else {
    blocks.push({
      type: "table",
      head: ["序号", "起点", "终点", "实测电平"],
      rows: snapshot.wires.map((wire, index) => [String(index + 1), wire.from, wire.to, levelText(wire.level)]),
    });
  }

  const withPins = snapshot.components.filter((component) => component.pins.some((pin) => pin.name));
  if (withPins.length) {
    blocks.push({ type: "pagebreak" });
    blocks.push({ type: "heading", level: 2, text: "五、芯片引脚实测电平" });
    for (const component of withPins) {
      blocks.push({ type: "heading", level: 3, text: `${component.id} · ${component.name}` });
      const rows = [];
      const pins = component.pins.filter((pin) => pin.name);
      for (let index = 0; index < pins.length; index += 6) {
        rows.push(pins.slice(index, index + 6).map((pin) => `${pin.name}${pin.low ? "‾" : ""}=${levelText(pin.level)}`));
      }
      blocks.push({ type: "table", head: ["引脚", "引脚", "引脚", "引脚", "引脚", "引脚"], rows });
    }
  }

  const ram = snapshot.components.filter((component) => component.cells?.length);
  if (ram.length) {
    blocks.push({ type: "heading", level: 2, text: "六、存储器内容" });
    for (const component of ram) {
      blocks.push({ type: "paragraph", text: `${component.id}（${component.name}）非零单元：` });
      const rows = [];
      for (let index = 0; index < component.cells.length; index += 8) {
        rows.push(component.cells.slice(index, index + 8).map((cell) => `${hex2(cell.address)}H:${hex2(cell.value)}`));
      }
      blocks.push({ type: "table", head: ["地址:值", "", "", "", "", "", "", ""], rows });
    }
  }

  blocks.push({ type: "heading", level: 2, text: "七、操作记录" });
  blocks.push({ type: "bullets", items: snapshot.log.length ? snapshot.log.slice(0, 40) : ["本次没有记录到操作。"] });

  blocks.push({ type: "heading", level: 2, text: "八、原理说明与总结" });
  blocks.push({ type: "paragraph", text: answers.principle || "（未填写）" });
  blocks.push({ type: "paragraph", text: answers.summary || "（未填写）" });

  const activity = snapshot.activity ?? {};
  const activityRows = [
    ["时钟步", activity.clockSteps ?? 0],
    ["时钟边沿", activity.edges ?? 0],
    ["开关切换", activity.switches ?? 0],
    ["单脉冲", activity.pulses ?? 0],
    ["节拍推进", activity.timerSteps ?? 0],
    ["存储器写入", activity.memoryWrites ?? 0],
  ].map(([name, count]) => [name, String(count)]);

  blocks.push({ type: "heading", level: 2, text: "九、操作证据" });
  blocks.push({ type: "table", head: ["操作", "次数"], rows: activityRows });

  if (snapshot.grade?.details?.length) {
    blocks.push({ type: "heading", level: 2, text: "十、自检明细" });
    blocks.push({
      type: "table",
      head: ["检查项", "结果", "权重"],
      rows: snapshot.grade.details.map((detail) => [detail.label, detail.ok ? "通过" : "未通过", String(detail.weight)]),
    });
  }

  const table = snapshot.aluTable;
  if (table?.recorded && Object.keys(table.recorded).length) {
    blocks.push({ type: "pagebreak" });
    blocks.push({ type: "heading", level: 2, text: "十一、运算结果表（理论值与实测值比对）" });
    blocks.push({
      type: "paragraph",
      text: `已完成 ${table.done ?? 0} / ${table.total ?? 16} 组；表中“结论”由同一组 A、B、M、Cn 下的理论值与 74LS181 实测输出逐位比对得出。`,
    });
    const rows = [];
    for (let index = 0; index < 32; index += 1) {
      const mode = Math.floor(index / 16);
      const select = index % 16;
      const entry = table.recorded[`${mode}-${select}`];
      rows.push([
        String(index + 1),
        select.toString(2).padStart(4, "0"),
        entry ? `A=${hex2(entry.a)} B=${hex2(entry.b)} M=${entry.m} Cn=${entry.cn}` : `M=${mode}`,
        entry ? hex2(entry.theory) : "—",
        entry ? hex2(entry.f) : "—",
        entry ? (entry.theory === entry.f ? "一致" : "不一致") : "未记录",
      ]);
    }
    blocks.push({
      type: "table",
      head: ["组", "S3~S0", "输入", "理论 F", "实测 F", "结论"],
      rows,
    });
  }

  return blocks;
}
