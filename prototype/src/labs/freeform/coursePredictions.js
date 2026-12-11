import { bitString, hex8 } from "../chips.js";
import { decodeControlWord, EXPECTED_BRANCHES } from "../cpuLab.js";
import { DATAPATH_ANSWER_KEY, encodeMicro } from "../datapathLab.js";
import { courseCanvasProgress, readBits } from "./courseCanvas.js";

export const LESSONS = {
  "dsvlab-alu": {
    plan: [[20, "接线，沿低位片的进位输出找到高位片"], [15, "分别置数，验证锁存和进位"], [25, "比较两种模式，逐行记录 32 组灯态"], [20, "手算减法、复测差异并完成独立练习"], [10, "用两组灯态解释结果，检查报告"]],
    challenge: "在独立练习前，保持 S=1001、M=1，只改变 Cn，记录两次灯态。再用 M=0 重做。哪一组会变化？最后恢复 Cn=1。",
    reflection: "写出减法手算过程。用两次实测灯态说明，Cn 在算术和逻辑模式下的作用有何不同？",
  },
  "dsvlab-memory": {
    plan: [[20, "接线，追踪地址线与数据线"], [15, "比较拨开关与按 P2 后的地址灯"], [20, "依次写入三个单元，核对写脉冲"], [20, "独立读回、排错并完成新地址练习"], [15, "画出读写顺序，整理报告"]],
    challenge: "读出 01H 后先记下 D 灯，再让 CE=1，保持 SW-BUS=1。比较高阻和全 0 的区别，再把 CE 拨回 0。",
    reflection: "用刚才的灯态举例说明，同一排开关怎样先送地址再送数据？读回时，谁在驱动数据灯？",
  },
  "dsvlab-datapath": {
    plan: [[15, "补接 13 根控制线，区分送数和锁存开关"], [20, "先写出表 4-2 每拍的来源与去向，再验证前三拍"], [15, "手算加法，对照拍前采样与拍后灯态"], [25, "设计表 4-3、验证写回并完成独立练习"], [15, "复现一次漏锁存，整理时序与报告"]],
    challenge: "完成表 4-3 后按表 4-2 第 1 拍设置，唯独让 LDDR1=0。点 Start 比较总线和 DR1。只改 LDDR1=1 再点一次，找出两次的差异。",
    reflection: "选一拍写清谁驱动总线、谁接收、哪个信号允许锁存。用拍前和拍后读数说明采样时机。",
  },
  "dsvlab-cpu": {
    plan: [[20, "接线，找到控存和微地址反馈线"], [15, "手写取指预测，逐拍验证"], [25, "分别追踪 ADD、STA、JMP 并比较周期数"], [15, "拆解 24 位控制字，完成独立分支练习"], [15, "复测分支差异，整理表 7-2 和报告"]],
    challenge: "回到 02，设 IR=001，点一次 Start。在 03 改为 010，再点一次。对照两拍的 P(1)，判断哪一拍采纳了操作码。沿分支回到 02。",
    reflection: "选两条指令，引用 03 的 P(1) 和分支入口，解释同一个控制字为什么会走向不同地址。",
  },
};

export const PROBES = {
  latch: {
    question: "两片寄存器共用总线。只按 P2，DR1 会怎样？",
    choices: ["也变成 A7H", "保持 65H", "变成 00H"], correct: 1,
    hint: "确认 DR1=65H，SW-BUS=0，数据为 A7H，再按 P2。",
    explain: "数据同时到达两片的输入端，但只有 DR2 的 CP 收到上升沿。沿 P2 的线确认它接到了哪一片。",
  },
  carry: {
    question: "S=0000、M=0，单独把 Cn 从 1 拨到 0，输出会怎样？",
    choices: ["加 1", "不变", "减 1"], correct: 0,
    hint: "先读 F7～F0，再只把 Cn 从 1 拨到 0。",
    explain: "Cn 低有效。输入为 0 时，最低位多加 1。看看哪几盏灯变了，再恢复 Cn=1。",
  },
  mode: {
    question: "S=1001 时，A、B 最低位都是 1。M 从 0 拨到 1，F0 会怎样？",
    choices: ["一直灭", "亮变灭", "灭变亮"], correct: 2,
    hint: "保持 S=1001、Cn=1。先读算术灯态，再只把 M 从 0 拨到 1。",
    explain: "算术加法中 1+1 向高位进位，最低位为 0。逻辑同或逐位比较，两位相同就输出 1。试着再解释 F1。",
  },
  subtract: {
    question: "S=0110、M=0 时，怎样把 A−B−1 变成 A−B？",
    choices: ["保持 Cn=1", "改为 Cn=0", "改为 M=1"], correct: 1,
    hint: "记下 Cn=1 的灯态，再只把 Cn 拨到 0，比较两个结果。",
    explain: "B 按位取反后还差一个 1 才是它的补码。Cn=0 补上这一位。把手算结果截到 8 位再比较。",
  },
  address: {
    question: "第 2 拍总线换成 02H。DR1 和 AR 会同时更新吗？",
    choices: ["只更新 AR", "只更新 DR1", "两者都更新"], correct: 0,
    hint: "先完成第 1 拍，再按表 4-2 第 2 拍设开关并点 Start。",
    explain: "第 2 拍 LDAR=1、LDDR1=0。总线可接到多片输入端，允许锁存的寄存器才接收新值。",
  },
  operand: {
    question: "数据开关还在 02H。第 3 拍后 DR2 接到什么？",
    choices: ["开关的 02H", "DR1 的 03H", "02H 单元的内容"], correct: 2,
    hint: "先核对 AR，按表 4-2 第 3 拍设开关并点 Start。",
    explain: "开关和运算器已释放总线。CE=0、WE=0 让 6116 按 AR 读出，LDDR2=1 把读数锁入 DR2。",
  },
  sum: {
    question: "第 4 拍写回 DR1 后，保持开关不动。此时总线还等于刚锁存的值吗？",
    choices: ["相等", "会重新计算", "总线变高阻"], correct: 1,
    hint: "确认 DR1=03H、DR2=08H，按表 4-2 第 4 拍点一次 Start。",
    explain: "寄存器锁存的是拍前的和。DR1 更新后又成为加法器输入，所以拍后的灯显示下一次运算的值。",
  },
  writeback: {
    question: "差值已经出现在总线上。哪一个动作会让 00H 单元真正更新？",
    choices: ["拨完数据开关", "让 ALU 送数", "点 Start 产生写脉冲"], correct: 2,
    hint: "前三拍应得到 DR1=17H、DR2=08H、AR=00H。按表 4-3 第 4 拍点 Start。",
    explain: "AR 提供地址，ALU 提供数据。CE=0、WE=1 配合写脉冲写入 6116，两个操作数仍留在寄存器里。",
  },
  fetch: {
    question: "微地址按八进制显示。IR=000 时，从 03 点一次 Start 会到哪里？",
    choices: ["04", "10", "00"], correct: 1, opcode: 0, path: ["10", "02"],
    explain: "03 的 P(1)=1，入口由高位 1 和 IR 的三位拼成。1000₂ 写成八进制是 10。随后回到 02 取指。",
  },
  add: {
    question: "在 03 把 IR 改成 001。ADD 入口会比刚才的入口怎样变化？",
    choices: ["加 1", "不变", "加 2"], correct: 0, opcode: 1, path: EXPECTED_BRANCHES.ADD,
    explain: "低三位换成 001，入口变为 1001₂。沿路径数一数，一条 ADD 指令要经过多少条微指令？",
  },
  store: {
    question: "STA 分支中，写存储器的控制信号在哪一拍同时有效？",
    choices: ["入口 12", "14", "15"], correct: 2, opcode: 2, path: EXPECTED_BRANCHES.STA,
    explain: "14 取存放地址，15 才写数据。对照表 7-2，只有 15 的第 17、16 位是 01。第 15 位控制 PC 并行装入。",
  },
  jump: {
    question: "从 03 开始，JMP 回到 02 所需的 Start 次数与 ADD 相比怎样？",
    choices: ["更多", "更少", "一样多"], correct: 1, opcode: 3, path: EXPECTED_BRANCHES.JMP,
    explain: "JMP 只需取得跳转目标并装入 PC，省去了 ADD 的取数和运算。微地址回到 02 时，PC 指向的机器指令可以不同。",
  },
};

const hex = value => hex8(value) + "H";
const rows = { address: DATAPATH_ANSWER_KEY.table42[1], operand: DATAPATH_ANSWER_KEY.table42[2],
  sum: DATAPATH_ANSWER_KEY.table42[3], writeback: DATAPATH_ANSWER_KEY.table43[3] };

function observeCycle(id, cycle, result) {
  if (cycle.word !== encodeMicro(rows[id].micro)) return;
  const c = cycle;
  if (id === "address" && c.dr1Before === 3 && c.bus === 2)
    return `总线 ${hex(c.bus)}，AR ${hex(c.arAfter)}，DR1 ${hex(c.dr1After)}。`;
  if (id === "operand" && c.arBefore === 2 && c.bus === c.ramBefore && c.bus != null)
    return `6116[${hex(c.arBefore)}] → 总线 ${hex(c.bus)} → DR2 ${hex(c.dr2After)}。`;
  const bus = readBits(result, "LED", 8);
  if (id === "sum" && c.dr1Before === 3 && c.dr2Before === 8 && bus !== null)
    return `本拍采样 ${hex(c.bus)}，DR1 ${hex(c.dr1After)}，拍后总线 ${hex(bus)}。`;
  if (id === "writeback" && c.ramWrite && c.ramAddress === 0 && c.dr1Before === 0x17 && c.dr2Before === 8)
    return `6116[00H] ${hex(c.ramBefore)}→${hex(c.ramAfter)}，DR1 ${hex(c.dr1After)}，DR2 ${hex(c.dr2After)}。`;
}

// 只观察选择之后的真实动作。预测不会向仿真器发指令，也不参与成绩重放。
export function observePrediction(id, before, after, action, traceOffset) {
  const probe = PROBES[id];
  if (!probe || !after.circuit.powered || after.result.conflicts.length || !after.result.converged) return;
  if (probe.path) {
    if (after.trace.length <= before.trace.length) return;
    const start = after.trace.length - probe.path.length;
    if (start < traceOffset) return;
    const steps = after.trace.slice(start);
    if (!steps.every((step, index) => step.label === (index ? probe.path[index - 1] : "03") &&
      step.nextLabel === probe.path[index] && step.opcode === probe.opcode)) return;
    const write = steps.find(step => decodeControlWord(step.word).ramWrite);
    return `03→${steps.map(step => step.nextLabel).join("→")}，共 ${steps.length} 拍。${write ? "写信号出现在 " + write.label + "。" : ""}`;
  }
  if (rows[id]) {
    if (after.cycles.length > before.cycles.length) return observeCycle(id, after.cycles.at(-1), after.result);
    return;
  }
  const r = after.result;
  const a = r.byteValue("DR1", "Q");
  const b = r.byteValue("DR2", "Q");
  if (a !== 0x65 || b !== 0xa7) return;
  if (id === "latch") {
    if (action.id === "P2" && after.loads.length > before.loads.length && r.pinValue("SWSW", 0) === 0)
      return `DR1 ${hex(a)}，DR2 ${hex(b)}。`;
    return;
  }
  const [control, select, mode, carry] = {
    carry: ["SWC", 0, 0, 0], mode: ["SWM", 9, 1, 1], subtract: ["SWC", 6, 0, 0],
  }[id];
  if (action.type !== "switch" || action.id !== control || before.result.pinValue(control, 0) === r.pinValue(control, 0) ||
      r.pinValue("SWM", 0) !== mode || r.pinValue("SWC", 0) !== carry ||
      readBits(r, "SWS", 4) !== select || r.pinValue("SWSW", 0) !== 1 || r.pinValue("SWALU", 0) !== 0 ||
      before.readings["0-" + select] === undefined) return;
  const wiring = courseCanvasProgress(after);
  if (wiring.shorted || wiring.connected !== wiring.total) return;
  const first = readBits(before.result, "LED", 8);
  const last = readBits(r, "LED", 8);
  if (first !== null && last !== null) return `F7～F0　${bitString(first)} → ${bitString(last)}。`;
}
