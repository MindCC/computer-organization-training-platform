/**
 * 引脚探针：把「这根脚接没接、什么电平、连到哪」整理成界面可以直接用的结论。
 *
 * 为什么单独一层：DS-VLAB 的调试手感全靠“双击看引脚值 + 悬停看线”撑着，
 * 但那套做法只有用户主动去点才看得见。探针把同一份电气事实算成三档状态
 * （悬空 / 接了但没电平 / 接通有电平），让画布在接线过程中自己就会说话。
 *
 * 口径与判分严格分开：判分看的是“关键引脚是否确定驱动”，探针只描述现状，
 * 不做对错判断，避免学生把红色当成“被扣分了”。
 */
import { blueprintOf, connectionOf, levelLabel } from "./engine.js";

/** 电源/地脚在任何一份讲义里都不由学生拉线：接上电源即视为就位。 */
export const SUPPLY_ROLES = Object.freeze(new Set(["gnd", "vcc"]));

export const CONNECTION_TEXT = Object.freeze({
  off: "悬空",
  dead: "已接线·无电平",
  live: "接通",
});

/** 引脚在探针里的显示规则：电源脚不参与“悬空”统计，也不要学生去接。 */
export function pinSupplyRole(blueprint, index) {
  const role = blueprint?.pins?.[index]?.role;
  return SUPPLY_ROLES.has(role) ? role : null;
}

/**
 * 某个引脚的探针结果。
 * @param {object} result simulate() 的返回值
 * @param {object} component 画布器件
 * @param {number} index 引脚序号
 * @returns {{ key: string, name: string, level: string, wired: boolean, connection: string,
 *   text: string, supply: string|null, members: string[] }}
 */
export function pinProbe(result, component, index) {
  const blueprint = blueprintOf(component.type);
  const pin = blueprint?.pins?.[index] ?? null;
  const name = String(pin?.name ?? "").replace(/^-/, "") || `脚${index}`;
  const level = result.pinValue(component.id, index);
  const wired = result.pinWired(component.id, index);
  const supply = pinSupplyRole(blueprint, index);
  const connection = connectionOf(level, wired);
  return {
    key: `${component.id}#${index}`,
    name,
    level,
    wired,
    connection,
    text: `${name}：${levelLabel(level)}`,
    supply,
    members: result.netMembers(component.id, index),
  };
}

/** 一个器件的全部引脚探针，按引脚顺序。 */
export function componentProbe(result, component) {
  const blueprint = blueprintOf(component.type);
  if (!blueprint) return [];
  return blueprint.pins.map((unused, index) => pinProbe(result, component, index));
}

export function probeText(probe) {
  const value = probe.level === 1 ? "高（1）" : probe.level === 0 ? "低（0）" : probe.level === "X" ? "冲突（X）" : "悬空（Z）";
  const attach = probe.connection === "off" ? "没接进网络"
    : probe.connection === "dead" ? "接了线，但这个网没有驱动"
      : "导线与电平都正常";
  const supply = probe.supply ? `（${probe.supply === "gnd" ? "接地脚" : "电源脚"}，不用手工接）` : "";
  const count = probe.members.length > 1 ? `，同网 ${probe.members.length} 个引脚` : "";
  return `${probe.name}：${value}${supply}；${attach}${count}`;
}

/**
 * 整块电路的探针汇总：给观测面板用，也给学生一个“还剩几根脚是悬的”的总量。
 * 电源/地脚不计入统计，否则每个芯片都会永久挂着 VCC/GND 两根“悬空”。
 */
export function probeSummary(result, circuit) {
  const counts = { off: 0, dead: 0, live: 0 };
  const off = [];
  const groups = [];
  for (const component of circuit.components) {
    const pins = componentProbe(result, component);
    const row = { id: component.id, label: component.label || component.id, type: component.type, pins: [] };
    for (const pin of pins) {
      if (pin.supply) continue;
      counts[pin.connection] += 1;
      row.pins.push(pin);
      if (pin.connection === "off") off.push(`${row.label}.${pin.name}`);
    }
    const countable = row.pins.length;
    const attached = row.pins.filter(pin => pin.connection !== "off").length;
    if (countable) groups.push({ ...row, countable, attached });
  }
  const total = counts.off + counts.dead + counts.live;
  return { counts, total, off, groups, text: `${counts.live}/${total} 个引脚接通` };
}

/**
 * 器件手册的分组（手册 PDF 与器件类型一一对应）。
 * 只列真实存在的数据手册；缺手册时如实返回空数组，界面不要伪造条目。
 */
export const DATASHEET_GROUPS = Object.freeze({
  "运算与寄存器": ["74LS181", "74LS245", "74LS273", "74LS374", "74LS175", "74LS174", "74LS163", "74LS139"],
  "存储器": ["RAM6116", "EPROM2716C3", "EPROM2716C4"],
});

/** 画布上出现的器件优先排前面（学生正在查的就是它），其余按手册分组顺序兜底。 */
export function datasheetOrder(presentTypes = []) {
  const onBoard = new Set(presentTypes);
  return Object.entries(DATASHEET_GROUPS).map(([group, types]) => ({
    group,
    items: [...types.filter(type => onBoard.has(type)), ...types.filter(type => !onBoard.has(type))],
  }));
}
