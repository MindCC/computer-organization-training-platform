import { ALU_FUNCTION_ROWS, hex8 } from "../chips.js";
import { addressLabel } from "../cpuLab.js";
import { CPU_REPORT_ROWS } from "../courseLabReplay.js";
import { DATAPATH_ANSWER_KEY } from "../datapathLab.js";

const hex = value => value == null ? "" : hex8(value);
const input = (key, value, maxLength, label) => ({ key, value, maxLength, label });
export const ALU_REPORT_KEYS = [...ALU_FUNCTION_ROWS.flatMap((_, index) => [`alu-0-${index}`, `alu-1-${index}`]), "alu-subtraction"];

/**
 * 运算器表每一行“这组 S 码让 ALU 做什么”的对照说明。
 *
 * 讲义纸面表的“算术功能 / 逻辑功能”两列被搬到屏幕表格行首：
 * 学生拨 S3～S0 之前先知道自己在按哪条算式，读灯才是验证而不是瞎点。
 */
const ALU_ROW_HINTS = Object.freeze(Object.fromEntries([
  ...ALU_FUNCTION_ROWS.map(({ code, arithLabel, logicLabel }) => [code, `算术 ${arithLabel} · 逻辑 ${logicLabel}`]),
  ["65H−A7H", "A−B：M=0、S3～S0=0110、Cn=0"],
]));

/** 运算器原理速览：级联、功能选择、低有效进位、读灯与补码减法。 */
const ALU_NOTES = Object.freeze([
  ["级联", "两片 74LS181 各管 4 位：低位片的 Cn+4 接高位片的 Cn，低位产生的进位顺着这根线传上去，合起来才是 8 位结果。DR1 送 A，DR2 送 B。"],
  ["功能码", "S3～S0 是 16 种功能的选择码，M=0 走算术、M=1 走逻辑。同一组码在两个模式下做的是两件不同的事，逻辑模式与进位无关。"],
  ["进位", "面板上的 Cn 是低有效的进位输入：拨 1 表示不额外加 1，拨 0 表示加 1。所以 S3～S0=0000、M=0 时，Cn=1 读到 F=A，Cn=0 读到 F=A+1。"],
  ["读灯", "F7 是最高位、F0 是最低位。按 F7 到 F0 的位号顺序读灯，亮记 1、灭记 0，在表里填八位二进制。"],
  ["减法", "65H−A7H 走补码：A+~B+1，把 M 拨 0、S3～S0 拨 0110、Cn 拨 0 就能读到结果。理论值用 A=65H、B=A7H 手算，再和灯态对比。"],
]);

export function courseWorksheet(labId, evidence) {
  if (labId === "dsvlab-alu") return {
    title: "运算器灯态记录", columns: ["S3～S0", "算术 F7～F0", "逻辑 F7～F0"],
    rows: [...ALU_FUNCTION_ROWS.map(({ code }, index) => [code,
      input(`alu-0-${index}`, "", 8, `${code} 算术输出`), input(`alu-1-${index}`, "", 8, `${code} 逻辑输出`),
    ]), ["65H−A7H", input("alu-subtraction", "", 8, "减法灯态"), "—"]],
    rowHints: ALU_ROW_HINTS,
    notes: ALU_NOTES,
  };
  if (labId === "dsvlab-memory") return {
    title: "6116 写入与独立读回", columns: ["地址", "写入（H）", "读回（H）"],
    rows: [1, 2, 3].map(address => {
      const write = evidence.writes.findLast(row => row.address === address);
      const read = write && evidence.reads.find(row => row.address === address && row.p2 > write.p2 && row.value === write.value);
      return [`${hex(address)}H`, input(`write-${address}`, hex(write?.value), 2, `${hex(address)}H 写入值`),
        input(`read-${address}`, hex(read?.value), 2, `${hex(address)}H 读回值`)];
    }),
  };
  if (labId === "dsvlab-datapath") return {
    title: "表 4-2、4-3 微命令", columns: ["表 / 拍", "13 位微命令", "总线"],
    rows: Object.values(DATAPATH_ANSWER_KEY).flatMap((commands, table) => commands.map((_, index) => {
      const cycle = evidence.cycles.find(row => row.index === evidence.datapathTables?.[table]?.[index]);
      const label = `4-${table + 2} / ${index + 1}`;
      return [label, input(`micro-${table}-${index}`, cycle?.word.toString(2).padStart(13, "0") ?? "", 13, `表 ${label} 微命令`),
        cycle ? `${hex(cycle.bus)}H` : "—"];
    })),
  };
  return {
    title: "表 7-2 微程序二进制代码", columns: ["微地址", "控制字（位 23～0）"],
    rows: Array.from({ length: 15 }, (_, address) => {
      const label = addressLabel(address);
      const word = evidence.trace.find(row => row.label === label)?.word.toString(2).padStart(24, "0") ?? "";
      return [label, CPU_REPORT_ROWS.includes(label) ? input(label, word, 24, `微地址 ${label} 控制字`) : (word || "—")];
    }),
  };
}

export function mismatchedWorksheetCells(worksheet, entries) {
  return worksheet.rows.flatMap(row => row.slice(1)).filter(cell => typeof cell === "object" &&
    entries[cell.key] && cell.value && cell.value !== entries[cell.key]);
}
