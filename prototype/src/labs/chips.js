/**
 * 课程实验芯片模型（纯函数，不持有 DOM/React 状态）。
 *
 * 只实现讲义用得到的引脚与功能：
 * - 74LS181：4 位 ALU，S3～S0 选择 16 种功能，M=1 逻辑、M=0 算术，Cn 为低有效“无进位输入”。
 * - 74LS273：8 位锁存器，CP 上升沿打入，~MR=0 异步清零。
 * - 74LS245：8 位三态总线收发器，使能时驱动总线，禁止时释放（高阻）。
 * - 6116：2K×8 静态 RAM，~CE=0 选中，WE=0 读 / WE=1 写。
 *
 * 三态用 `null` 表示“释放总线”，0/1 表示实际电平，便于判定总线冲突。
 */

/** 74LS181 的 16 种功能（表头文字取自讲义《实验一》运算结果表）。 */
export const ALU_FUNCTION_ROWS = Object.freeze([
  { code: "0000", arithLabel: "A", logicLabel: "A̅" },
  { code: "0001", arithLabel: "A 或 B", logicLabel: "(A 或 B) 取反" },
  { code: "0010", arithLabel: "A 或 B̅", logicLabel: "A̅·B" },
  { code: "0011", arithLabel: "0−1", logicLabel: "全 0" },
  { code: "0100", arithLabel: "A+A·B̅", logicLabel: "(A·B) 取反" },
  { code: "0101", arithLabel: "(A 或 B)+A·B̅", logicLabel: "B̅" },
  { code: "0110", arithLabel: "A−B−1", logicLabel: "A⊕B" },
  { code: "0111", arithLabel: "A·B̅−1", logicLabel: "A·B̅" },
  { code: "1000", arithLabel: "A+A·B", logicLabel: "A̅ 或 B" },
  { code: "1001", arithLabel: "A+B", logicLabel: "(A⊕B) 取反" },
  { code: "1010", arithLabel: "(A 或 B̅)+A·B", logicLabel: "B" },
  { code: "1011", arithLabel: "A·B−1", logicLabel: "A·B" },
  { code: "1100", arithLabel: "A+A", logicLabel: "全 1" },
  { code: "1101", arithLabel: "(A 或 B)+A", logicLabel: "A 或 B̅" },
  { code: "1110", arithLabel: "(A 或 B̅)+A", logicLabel: "A 或 B" },
  { code: "1111", arithLabel: "A−1", logicLabel: "A" },
]);

const MASK4 = 0x0f;

// TI 74LS181 表 2。表内 + 表示逻辑或，PLUS 表示算术加法。
// 减法用反码相加，保留第 5 位以便级联时区分有借位和无借位。
const ARITH = [
  (a, b, c) => a + c,
  (a, b, c) => (a | b) + c,
  (a, b, c) => (a | (~b & MASK4)) + c,
  (a, b, c) => MASK4 + c,
  (a, b, c) => a + (a & (~b & MASK4)) + c,
  (a, b, c) => (a | b) + (a & ~b) + c,
  (a, b, c) => a + (MASK4 - b) + c,
  (a, b, c) => (a & ~b) + MASK4 + c,
  (a, b, c) => a + (a & b) + c,
  (a, b, c) => a + b + c,
  (a, b, c) => (a | (~b & MASK4)) + (a & b) + c,
  (a, b, c) => (a & b) + MASK4 + c,
  (a, b, c) => a + a + c,
  (a, b, c) => (a | b) + a + c,
  (a, b, c) => (a | (~b & MASK4)) + a + c,
  (a, b, c) => a + MASK4 + c,
];

// 逻辑功能：M=1 时不受 Cn 影响。
const LOGIC = [
  (a) => ~a & MASK4,
  (a, b) => ~(a | b) & MASK4,
  (a, b) => (~a & b) & MASK4,
  () => 0,
  (a, b) => ~(a & b) & MASK4,
  (a, b) => ~b & MASK4,
  (a, b) => a ^ b,
  (a, b) => a & ~b,
  (a, b) => ((~a & MASK4) | b) & MASK4,
  (a, b) => ~(a ^ b) & MASK4,
  (a, b) => b,
  (a, b) => a & b,
  () => MASK4,
  (a, b) => (a | (~b & MASK4)) & MASK4,
  (a, b) => (a | b) & MASK4,
  (a) => a,
];

export function aluFunctionIndex({ s3 = 0, s2 = 0, s1 = 0, s0 = 0 } = {}) {
  return ((s3 & 1) << 3) | ((s2 & 1) << 2) | ((s1 & 1) << 1) | (s0 & 1);
}

/**
 * 单片 74LS181。
 * @param {number} a 0～15
 * @param {number} b 0～15
 * @param {number} index 0～15 功能选择
 * @param {number} m 1=逻辑，0=算术
 * @param {boolean} carryIn 进入 A0 位的进位（讲义开关 Cn=1 表示“无进位”，对应 carryIn=false）
 */
export function ls181({ a = 0, b = 0, index = 0, m = 0, carryIn = false } = {}) {
  const ai = a & MASK4;
  const bi = b & MASK4;
  const i = index & 0x0f;
  if (m) return { f: LOGIC[i](ai, bi), carryOut: false };
  const raw = ARITH[i](ai, bi, carryIn ? 1 : 0);
  return { f: raw & MASK4, carryOut: raw > MASK4 };
}

/**
 * 两片 74LS181 级联成 8 位运算器（低位进位接高位 Cn）。
 * 讲义规定 cn 开关为 1 时“无进位输入”，这里用 `carryIn` 直接表达真实进位。
 */
export function ls181Pair({ a = 0, b = 0, index = 0, m = 0, carryIn = false } = {}) {
  const low = ls181({ a: a & MASK4, b: b & MASK4, index, m, carryIn });
  const high = ls181({ a: (a >> 4) & MASK4, b: (b >> 4) & MASK4, index, m, carryIn: low.carryOut });
  return { f: ((high.f << 4) | low.f) & 0xff, carryOut: high.carryOut, low, high };
}

/** 74LS273 加载规则：~MR=0 异步清零；CP 上升沿且未清零时打入 D。 */
export function latch273({ q = 0, d = 0, clear = false, risingEdge = false } = {}) {
  if (clear) return 0;
  return risingEdge ? d & 0xff : q & 0xff;
}

/**
 * 总线归并：drivers 为 [{ id, value, enabled }]，enabled 且 value 为 0/1 时驱动总线。
 * 返回 value（null=无人驱动/高阻）、conflict（多个驱动源电平不一致）与各驱动源读数。
 */
export function resolveBus(drivers = []) {
  const active = drivers.filter((driver) => driver.enabled && driver.value !== null && driver.value !== undefined);
  const value = active.length ? active[0].value : null;
  const conflict = active.some((driver) => driver.value !== value);
  return { value, conflict, active: active.map((driver) => driver.id) };
}

/** 6116 初始映像按“地址 → 值”给出，其余单元为 0。容量 2K×8（讲义电路只用低 8 位地址）。 */
export function createRam6116(initial = {}) {
  const cells = new Uint8Array(2048);
  for (const [address, value] of Object.entries(initial)) {
    const index = Number(address);
    if (Number.isInteger(index) && index >= 0 && index < cells.length) cells[index] = Number(value) & 0xff;
  }
  return {
    size: cells.length,
    read(address) {
      return cells[address & 0x7ff] ?? 0;
    },
    write(address, value) {
      cells[address & 0x7ff] = Number(value) & 0xff;
    },
    /** 供“存储器芯片读写”窗口使用：只导出非零单元，避免 2K 行表格。 */
    snapshot({ limit = 32 } = {}) {
      const rows = [];
      for (let address = 0; address < cells.length && rows.length < limit; address += 1) {
        if (cells[address] !== 0) rows.push({ address, value: cells[address] });
      }
      return rows;
    },
    clone() {
      return createRam6116(Object.fromEntries(cells.map((value, address) => [address, value])));
    },
  };
}

export function hex8(value) {
  return Number(value ?? 0).toString(16).toUpperCase().padStart(2, "0");
}

export function bits8(value) {
  return Array.from({ length: 8 }, (_, index) => (Number(value ?? 0) >> (7 - index)) & 1);
}

export function bitString(value, width = 8) {
  return (Number(value ?? 0) >>> 0).toString(2).padStart(width, "0").slice(-width);
}
