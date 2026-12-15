/**
 * 四项课程实验的统一目录：关卡元数据、接线表、状态机入口与报告小节。
 *
 * 学生入口（实训平台 → 电路实验室）与教师入口（班级实验记录）都从这里取同一份定义，
 * 避免界面、模拟器、报告三处各自维护实验清单。
 */
import { ALU_LAB_HELP, ALU_LAB_ID, ALU_LAB_WIRES, applyAluLabAction, aluLabProgress, aluLabResult, createAluLabState, observeAluLab } from "./aluLab.js";
import { MEMORY_LAB_HELP, MEMORY_LAB_ID, MEMORY_LAB_WIRES, applyMemoryLabAction, createMemoryLabState, memoryLabProgress, memoryLabResult, observeMemoryLab } from "./memoryLab.js";
import { DATAPATH_LAB_HELP, DATAPATH_LAB_ID, DATAPATH_LAB_WIRES, applyDatapathLabAction, createDatapathLabState, datapathLabProgress, datapathLabResult, observeDatapathLab } from "./datapathLab.js";
import { CPU_LAB_HELP, CPU_LAB_ID, CPU_LAB_WIRES, applyCpuLabAction, cpuLabProgress, cpuLabResult, createCpuLabState, observeCpuLab } from "./cpuLab.js";

export const COURSE_LABS = Object.freeze([
  {
    id: ALU_LAB_ID,
    reportId: "exp1-alu",
    reportTitle: "运算器组成",
    title: "运算器组成 · 74LS181 级联实验",
    shortTitle: "运算器组成",
    chapterId: "ch3",
    goal: "连接两片 74LS181 组成 8 位运算器，按讲义置数、读回，记录 16 组算术和 16 组逻辑运算的灯态，再验证减法。",
    objective: "掌握 74LS181 的算术与逻辑功能，理解锁存器、三态门与数据总线在同一台运算器里的分工。",
    estimatedMinutes: 90,
    purposes: ["掌握算术逻辑运算单元的工作原理。", "熟悉简单运算器的电路组成。", "熟悉 4 位运算功能发生器（74LS181）的算术、逻辑运算功能。"],
    principles: "两片 74LS181 级联构成 8 位 ALU：低位芯片的 Cn+4 接高位芯片的 Cn，进位在片间传递。74LS273 分别锁存操作数 A、B，74LS245 控制数据开关与运算结果对总线的占用。S3～S0 选择 16 种功能，M 选择算术或逻辑模式。",
    wires: ALU_LAB_WIRES,
    help: ALU_LAB_HELP,
    createInitial: createAluLabState,
    applyAction: applyAluLabAction,
    observe: observeAluLab,
    progress: aluLabProgress,
    result: aluLabResult,
    components: ["74LS181（低位）", "74LS181（高位）", "74LS273 DR1", "74LS273 DR2", "74LS245 数据开关", "74LS245 运算器输出", "数据开关 SW7～SW0", "数据显示灯"],
  },
  {
    id: MEMORY_LAB_ID,
    reportId: "exp2-memory",
    reportTitle: "双端口存储器",
    title: "双端口存储器 · 6116 读写实验",
    shortTitle: "存储器读写",
    chapterId: "ch4",
    goal: "搭出 6116 + 地址寄存器 AR 的电路，向 01H～03H 写入数据再重新选址独立读出。",
    objective: "掌握静态 RAM 的读写方法，分清地址寄存器的锁存与存储器写入是两个不同的脉冲动作。",
    estimatedMinutes: 90,
    purposes: ["掌握静态随机存储器 RAM 的工作特性。", "掌握静态随机存储器 RAM 的读写方法。", "熟悉 6116、74LS273、74LS245 的引脚功能与连接方式。"],
    principles: "本实验沿用讲义名称。画布用一片单端口 6116 和一片地址寄存器 AR，同一排开关先送地址再送数据。~CE=0 时芯片选中。P2 锁存地址，WE=1 时点 P1 写入数据。读出时先释放开关侧总线，再设 WE=0。",
    // A15：带版本的双端口教学模式，与上面单端口并存；旧存档缺省按 single-port 打开。
    variants: [
      { id: "single-port", label: "单端口 6116（原讲义实验）", version: "single-port-v1" },
      { id: "dual-port", label: "双端口（同拍两端访问）", version: "dual-port-v1" },
    ],
    defaultVariant: "single-port",
    wires: MEMORY_LAB_WIRES,
    help: MEMORY_LAB_HELP,
    createInitial: createMemoryLabState,
    applyAction: applyMemoryLabAction,
    observe: observeMemoryLab,
    progress: memoryLabProgress,
    result: memoryLabResult,
    components: ["6116 RAM", "74LS273 AR", "74LS245 数据开关", "地址指示灯", "数据指示灯", "单脉冲 P1", "单脉冲 P2"],
  },
  {
    id: DATAPATH_LAB_ID,
    reportId: "exp3-datapath",
    reportTitle: "数据通路",
    title: "数据通路 · 微命令与时序",
    shortTitle: "数据通路",
    chapterId: "ch5",
    goal: "数据线已预接，需补接 13 个控制开关（共 19 个引脚），再用表 4-2、4-3 的微命令完成 A+B 与 C-D→E。",
    objective: "理解总线、微命令与微操作，能把一条机器级要求拆成若干个 CPU 周期的微命令序列。",
    estimatedMinutes: 90,
    purposes: ["理解总线的概念和作用。", "连接运算器与存储器，熟悉计算机的数据通路。", "理解微命令与微操作的概念。"],
    principles: "数据通路由两片 74LS181、DR1/DR2/AR 三片 74LS273、一片 6116 和若干三态门组成。每个 CPU 周期由 13 位微命令控制：谁驱动总线、谁锁存、存储器读还是写、ALU 做哪种运算。写回与“总线上有正确结果”是两回事，取决于 ~CE 与 WE 的组合。",
    wires: DATAPATH_LAB_WIRES,
    help: DATAPATH_LAB_HELP,
    createInitial: createDatapathLabState,
    applyAction: applyDatapathLabAction,
    observe: observeDatapathLab,
    progress: datapathLabProgress,
    result: datapathLabResult,
    components: ["74LS181（两片级联）", "74LS273 DR1", "74LS273 DR2", "74LS273 AR", "6116 RAM", "三态门 74LS245", "时序发生器 T1～T4", "13 位微命令开关"],
  },
  {
    id: CPU_LAB_ID,
    reportId: "exp4-cpu",
    reportTitle: "CPU组成与机器指令的执行实验",
    title: "CPU 组成 · 微程序控制器",
    shortTitle: "CPU 微程序",
    chapterId: "ch6",
    goal: "按原理图搭出微程序控制器仿真电路，复位到 00 号微指令，逐拍跟踪 ADD、STA、JMP 三个分支。",
    objective: "掌握微程序控制器的组成与工作过程，理解指令操作码如何映射到控存中的微程序入口。",
    estimatedMinutes: 90,
    purposes: ["掌握微程序控制器的组成原理和工作过程。", "理解微指令和微程序的概念，理解微指令与指令的区别与联系。", "掌握指令操作码与控制存储器中微程序的对应方法。"],
    principles: "三片 2716 组成 24 位控存，74LS175 作微地址寄存器，判别逻辑按 IR7～IR5 改写后继微地址。每个时钟周期，控存输出一条微指令（24 位控制字），控制各寄存器的打入与总线驱动，同时给出下一条微指令地址（或由判别逻辑分支）。",
    wires: CPU_LAB_WIRES,
    help: CPU_LAB_HELP,
    createInitial: createCpuLabState,
    applyAction: applyCpuLabAction,
    observe: observeCpuLab,
    progress: cpuLabProgress,
    result: cpuLabResult,
    components: ["EPROM2716（C1～C3）", "74LS175 微地址寄存器", "判别逻辑", "时序发生器", "24 位控制字指示灯", "数据开关 SW7～SW0", "IR7～IR5 开关"],
  },
]);

export function courseLabOf(challengeId) {
  return COURSE_LABS.find((lab) => lab.id === challengeId) ?? null;
}

export function courseLabById(reportId) {
  return COURSE_LABS.find((lab) => lab.reportId === reportId) ?? null;
}

export const COURSE_LAB_IDS = Object.freeze(COURSE_LABS.map((lab) => lab.id));
