import sharp from "sharp";
import { escapeXml } from "../src/shared/docxBuilder.js";

const dataColor = "#165a86";
const controlColor = "#7a4418";
const addressColor = "#1b694e";
const font = "Noto Sans CJK SC, Microsoft YaHei, sans-serif";
const width = 1240;

const text = (x, y, label, { size = 25, color = "#17324a", bold = false, align = "middle" } = {}) =>
  `<text x="${x}" y="${y}" text-anchor="${align}" fill="${color}" font-size="${size}"${bold ? ' font-weight="bold"' : ""}>${escapeXml(label)}</text>`;

function block(x, y, w, title, detail, { tint = "#edf5fa", h = 94 } = {}) {
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="10" fill="${tint}" stroke="#8298ab" stroke-width="2"/>` +
    text(x + w / 2, y + 38, title, { size: 28, bold: true }) + text(x + w / 2, y + 72, detail, { size: 24 });
}

function path(d, { kind = "data", arrow = true, both = false } = {}) {
  const color = { data: dataColor, control: controlColor, address: addressColor }[kind];
  return `<path d="${d}" fill="none" stroke="${color}" stroke-width="${arrow ? 4 : 8}" stroke-linejoin="round"${kind === "control" ? ' stroke-dasharray="10 6"' : ""}${arrow ? ` marker-end="url(#${kind})"` : ""}${both ? ` marker-start="url(#${kind})"` : ""}/>`;
}

const junction = (x, y) => `<circle cx="${x}" cy="${y}" r="6" fill="${dataColor}"/>`;
const note = (y, label) => text(34, y, label, { align: "start", size: 26 });

const figures = {
  "dsvlab-alu": {
    height: 610,
    caption: "图 1.1　8 位运算器信号流图",
    draw: () => [
      block(40, 28, 255, "数据开关", "SW7～SW0"),
      block(367, 28, 292, "74LS245 输入", "SW-BUS=0 时导通"),
      block(110, 189, 335, "DR1　74LS273", "P1 上升沿锁存 A"),
      block(795, 189, 335, "DR2　74LS273", "P2 上升沿锁存 B"),
      block(205, 360, 553, "两片 74LS181 级联", "低 4 位 Cn+4 接到高 4 位 Cn", { h: 100 }),
      block(829, 360, 370, "74LS245 输出", "ALU-BUS=0 时导通", { h: 100 }),
      block(829, 492, 370, "结果指示灯", "F7～F0，亮 1 / 灭 0"),
      path("M295 75H367"),
      path("M513 122V151H278V189"), path("M513 151H962V189"), junction(513, 151),
      text(765, 143, "8 位输入数据", { color: dataColor }),
      path("M278 283V360"), path("M962 283V310H684V360"),
      text(306, 336, "A", { color: dataColor }), text(708, 347, "B", { color: dataColor }),
      path("M758 410H829"), path("M1014 460V492"),
      note(521, "S3～S0 和 M 同时送两片 ALU。"),
      note(561, "外部 Cn 接低位，进位灯接高位 Cn+4（低有效）。"),
    ],
  },
  "dsvlab-memory": {
    height: 570,
    caption: "图 2.1　6116 选址、写入与读出信号流图",
    draw: () => [
      block(36, 30, 248, "数据开关", "SW7～SW0"),
      block(366, 30, 286, "74LS245", "SW-BUS=0 时导通"),
      block(875, 30, 318, "数据灯 D7～D0", "观察总线数据"),
      path("M284 77H366"), path("M509 124V230"), path("M1034 230V124"),
      path("M168 230H1090", { arrow: false }),
      text(719, 204, "8 位数据总线", { color: dataColor, bold: true }),
      block(65, 323, 315, "AR　74LS273", "LDAR=1，P2 锁存"),
      block(764, 323, 408, "6116　静态 RAM", "CE=0 选中，IO7～IO0 读写"),
      path("M222 230V323"), path("M968 232V321", { both: true }),
      [222, 509, 968, 1034].map(x => junction(x, 230)).join(""),
      path("M380 370H764", { kind: "address" }),
      text(568, 353, "AR.Q7～Q0 → RAM.A7～A0", { color: addressColor }),
      text(568, 401, "地址灯 A7～A0 观察 AR", { color: addressColor }),
      note(483, "写入　WE=1 时，P1 通过写入门产生低有效写脉冲。"),
      note(528, "读出　关 SW-BUS（1），再设 WE=0、CE=0，从数据灯读值。"),
    ],
  },
  "dsvlab-datapath": {
    height: 570,
    caption: "图 4.2　数据通路与微命令信号流图",
    draw: () => [
      block(35, 74, 205, "DR1", "74LS273"),
      block(282, 74, 205, "DR2", "74LS273"),
      block(585, 74, 258, "8 位 ALU", "两片 74LS181"),
      block(933, 74, 272, "ALU 输出 245", "ALU-BUS=0 导通"),
      path("M138 74V38H656V74"),
      path("M487 121H585"), text(605, 29, "A", { color: dataColor }), text(533, 109, "B", { color: dataColor }),
      path("M843 121H933"), path("M1069 168V248"),
      path("M138 248V168"), path("M384 248V168"),
      path("M85 248H1165", { arrow: false }),
      text(610, 225, "8 位数据总线", { color: dataColor, bold: true }),
      block(22, 346, 290, "数据开关 → 245", "SW-BUS=0 导通"),
      block(351, 346, 230, "地址寄存器 AR", "74LS273"),
      block(681, 346, 251, "6116　RAM", "CE=0 选中"),
      block(980, 346, 235, "数据灯", "D7～D0"),
      path("M167 346V248"), path("M466 248V346"), path("M806 250V344", { both: true }), path("M1097 248V346"),
      path("M581 393H681", { kind: "address" }), text(631, 381, "地址", { color: addressColor }),
      [138, 167, 384, 466, 806, 1069, 1097].map(x => junction(x, 248)).join(""),
      note(491, "T4 锁存　LDDR1 / LDDR2 / LDAR 为 1 时，对应寄存器从总线取值。"),
      note(533, "T3 写入　CE=0 且 WE=1 时写 RAM。每按一次 Start 运行 T1～T4。"),
    ],
  },
  "dsvlab-cpu": {
    height: 552,
    caption: "图 7.1　微程序控制器信号流图",
    draw: () => [
      block(37, 60, 278, "74LS175", "微地址寄存器"),
      block(457, 60, 330, "控存 2716（C3）", "按 A3～A0 输出控制字"),
      block(928, 60, 274, "控存指示灯", "Q23～Q0"),
      path("M315 106H457", { kind: "address" }), text(385, 92, "4 位地址", { color: addressColor }),
      path("M787 106H928"), text(858, 92, "24 位", { color: dataColor }),
      block(510, 298, 402, "判别逻辑", "Q2～Q0 或 (Q4 与 IR7～IR5)"),
      block(965, 298, 237, "操作码开关", "IR7～IR5"),
      path("M695 154V298", { kind: "control" }),
      text(721, 229, "Q4、Q2～Q0", { align: "start", color: controlColor }),
      path("M965 345H912", { kind: "control" }),
      path("M510 345H93V154", { kind: "control" }), text(285, 332, "后继低 3 位 → D2～D0", { color: controlColor }),
      path("M511 154V197H225V154", { kind: "control" }), text(367, 187, "Q3 直送 D3", { color: controlColor }),
      note(458, "复位　CLR=0 将微地址清成 00。CLR=1 后接收下一微地址。"),
      note(503, "单步　每次点击 Start，T4 使 74LS175 锁存下一微地址。"),
    ],
  },
};

const rendered = new Map();

export async function courseLabReferenceFigure(labId) {
  const { height, caption, draw } = figures[labId];
  if (!rendered.has(labId)) {
    const markers = Object.entries({ data: dataColor, control: controlColor, address: addressColor })
      .map(([key, color]) => `<marker id="${key}" viewBox="0 0 12 12" refX="11" refY="6" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0 0L12 6L0 12Z" fill="${color}"/></marker>`).join("");
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
      <defs>${markers}</defs><rect width="${width}" height="${height}" fill="#fff"/><g font-family="${font}">${draw().join("")}</g></svg>`;
    rendered.set(labId, sharp(Buffer.from(svg)).resize(width * 2).png().toBuffer());
  }
  return { caption, width, height, bytes: await rendered.get(labId) };
}
