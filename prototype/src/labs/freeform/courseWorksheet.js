import { ALU_FUNCTION_ROWS, hex8 } from "../chips.js";
import { addressLabel } from "../cpuLab.js";
import { CPU_REPORT_ROWS } from "../courseLabReplay.js";
import { DATAPATH_ANSWER_KEY } from "../datapathLab.js";

const hex = value => value == null ? "" : hex8(value);
const input = (key, value, maxLength, label) => ({ key, value, maxLength, label });
export const ALU_REPORT_KEYS = [...ALU_FUNCTION_ROWS.flatMap((_, index) => [`alu-0-${index}`, `alu-1-${index}`]), "alu-subtraction"];

export function courseWorksheet(labId, evidence) {
  if (labId === "dsvlab-alu") return {
    title: "运算器灯态记录", columns: ["S3～S0", "算术 F7～F0", "逻辑 F7～F0"],
    rows: [...ALU_FUNCTION_ROWS.map(({ code }, index) => [code,
      input(`alu-0-${index}`, "", 8, `${code} 算术输出`), input(`alu-1-${index}`, "", 8, `${code} 逻辑输出`),
    ]), ["65H−A7H", input("alu-subtraction", "", 8, "减法灯态"), "—"]],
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
