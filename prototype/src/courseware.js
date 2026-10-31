/**
 * 计算机组成原理课程课件 — 基于教学大纲 + 教师 PPT
 *
 * 教材：杨泽雪《计算机组成原理》，机械工业出版社，2021
 * PPT：邵历江，2024春季学期
 *
 * 章节 ↔ 实验的映射不在这里手写：章节标题取自 `courseChapters.js` 的单一来源，
 * 每章的 `linkedChallenges` 由各实验自身的 `chapterId` 派生。
 */

import { COURSE_CHAPTERS, buildChapterChallengeIds } from "./courseChapters.js";

const CHAPTER_CONTENT = {
  ch1: {
    slides: 77,
    objectives: [
      "掌握计算机的硬件组成及每一部分的功能",
      "理解计算机系统的层次结构",
      "了解计算机的发展历史和发展应用方向",
      "理解冯·诺依曼单机系统工作原理",
    ],
    sections: [
      "1.1 计算机发展简史",
      "1.1.1 计算机的产生及发展 — 微处理器CPU发展简史",
      "1.1.2 计算机的分类",
      "1.1.3 计算机的应用场景", 
      "1.1.4 计算机的发展趋势",
      "1.2 计算机系统简介",
      "1.2.1 软硬件系统 — 计算机系统的层次结构",
      "1.6 计算机物理组成",
    ],
    keyPoints: [
      "冯·诺依曼结构：程序和数据以二进制形式存放在存储器中，按地址访问",
      "计算机五大部件：输入设备、存储器、控制器、运算器、输出设备",
      "计算机层次结构：微程序级→机器语言级→操作系统级→汇编语言级→高级语言级",
    ],
    discussionQuestions: [
      "指令和数据都以二进制代码存放在内存中，CPU如何区分它们是指令还是数据？",
      "常用的计算机性能指标有哪些？",
      "按照冯·诺依曼原理，现代计算机应具备那些功能？",
    ],
    demos: [
      {
        title: "计算机系统组成与冯·诺依曼结构",
        href: "/demos/intro.html",
        note: "五大部件互动图、存储程序取指-译码-执行动画、软硬件组成、随堂练习",
      },
    ],
    // 内嵌的 AI 互动讲演（在章节大纲里展开播放，不跳转外链）
    embeds: [
      {
        title: "第一章 计算机系统概论",
        src: "https://ppt.gkk.cn/#/ai/gkk-share-qZkd4OkK?code=R9WETMSQQ",
        note: "课程讲演",
      },
    ],
  },
  ch2: {
    slides: 72,
    objectives: [
      "掌握进制转换和补码的转换方法",
      "了解ASCII码",
      "掌握IEEE754标准的浮点表示方法",
      "理解循环冗余码校验原理",
      "理解补码加减、定点乘除和浮点加减的运算步骤",
    ],
    sections: [
      "2.1 R进制数表示",
      "2.2 进制转换：R进制→十进制、十进制→R进制、二/八/十六进制互转",
      "2.3 无符号数与有符号数表示",
      "2.4 补码表示法 —— 原码与补码之间的转换",
      "2.5 十进制编码：有权码与无权码",
      "2.6 字符数据表示 —— ASCII码",
      "2.7 运算方法 —— 补码加减、定点乘除、浮点加减",
    ],
    keyPoints: [
      "有符号数：0正1负，负数补码=反码+1",
      "IEEE754 浮点：符号位+阶码+尾数",
      "溢出判断：双符号位法、进位判断法",
      "运算方法：补码加减、定点乘除与浮点对阶和规格化",
    ],
    discussionQuestions: [
      '"在计算机中，原码和反码不能表示-1。"这种说法是否正确，为什么？',
    ],
    demos: [
      {
        title: "补码与移位运算",
        href: "/demos/arithmetic-basics.html",
        note: "四码对比、补码加减与八种移位",
      },
      {
        title: "定点乘除与浮点运算",
        href: "/demos/alu.html",
        note: "原码乘法、布斯乘法、恢复余数除法与浮点对阶",
      },
    ],
    embeds: [
      {
        title: "第二章第一节 数值信息的表示",
        src: "https://ppt.gkk.cn/#/ai/gkk-share-GVknaKE7?code=LDTRKWGEZ",
        note: "课程讲演",
      },
      {
        title: "第二章第二节 非数值数据的表示",
        src: "https://ppt.gkk.cn/#/ai/gkk-share-mv6yVYEZ?code=R9WETMSQQ",
        note: "课程讲演",
      },
      {
        title: "第二章第三节 数据信息的校验",
        src: "https://ppt.gkk.cn/#/ai/gkk-share-Z86o2qeR?code=R9WETMSQQ",
        note: "课程讲演",
      },
    ],
  },
  ch3: {
    slides: 85,
    objectives: [
      "掌握基本逻辑门与半加器、全加器的电路结构",
      "理解多位加法器的进位链路",
      "能够组合加法器与逻辑门构建算术逻辑单元",
    ],
    sections: [
      "3.1 逻辑门与运算电路",
      "3.1.1 基本逻辑运算 —— 与/或/非/异或",
      "3.2 半加器 —— 异或求和、与门求进位",
      "3.3 全加器 —— 输入进位、和位与输出进位",
      "3.4 多位加法器与 ALU 运算单元",
    ],
    keyPoints: [
      "半加器：S=A⊕B，C=A∧B",
      "全加器：S=A⊕B⊕Cin，Cout=AB∨Cin(A⊕B)",
      "多位加法器将低位 Cout 接到高位 Cin",
      "ALU 将加法器与逻辑运算电路组合，并输出状态标志",
    ],
    discussionQuestions: [
      "半加器与全加器有什么区别？",
      "四位加法器的进位如何从最低位传到最高位？",
    ],
    demos: [
      {
        title: "半加器、全加器与运算器",
        href: "/demos/adder-alu.html",
        note: "切换输入位，观察和位、进位与 ALU 的实时运算",
      },
    ],
    embeds: [
      {
        title: "第三章第一节 逻辑运算和移位运算",
        src: "https://ppt.gkk.cn/#/ai/gkk-share-ZDEVQz6Y?code=ET4W4G3TK",
        note: "课程讲演",
      },
      {
        title: "第三章第二节 定点数运算",
        src: "https://ppt.gkk.cn/#/ai/gkk-share-aAkBpj65?code=ADT244SZ7",
        note: "课程讲演",
      },
      {
        title: "第3章补充内容 数字逻辑基础（计1）",
        src: "https://ppt.gkk.cn/#/ai/gkk-share-5ZkGya69?code=VZNWMD8HM",
        note: "课程讲演",
      },
      {
        title: "第3章补充内容 数字逻辑基础（计2）",
        src: "https://ppt.gkk.cn/#/ai/gkk-share-QLEWzO6Z?code=ET4W4G3TK",
        note: "课程讲演",
      },
      {
        title: "第三章第三节 浮点数运算",
        src: "https://ppt.gkk.cn/#/ai/gkk-share-bVemjD6Z?code=LDTRKWGEZ",
        note: "课程讲演",
      },
      {
        title: "第三章第四节 算术逻辑单元",
        src: "https://ppt.gkk.cn/#/ai/gkk-share-WbEJm16v?code=LDTRKWGEZ",
        note: "课程讲演",
      },
    ],
  },
  ch4: {
    slides: 178,
    objectives: [
      "掌握主存储器的分类、工作原理、组成方式以及与其他部件的联系",
      "熟悉高速缓冲存储器、虚拟存储器的基本组成和工作原理",
    ],
    sections: [
      "4.1 存储器系统概述",
      "4.1.1 存储器分类 —— 按作用分类、按存储介质分类",
      "4.1.2 存储器的层次结构 —— 寄存器→Cache→主存→辅存",
      "4.2 主存储器",
      "4.2.1 主存储器概述 —— RAM/ROM",
      "4.2.2 主存储器的组成 —— 地址译码、读写控制",
      "4.3 高速缓冲存储器(Cache)",
      "4.3.1 Cache基本原理 —— 局部性原理",
      "4.3.2 地址映像：直接映像、全相联映像、组相联映像",
      "4.4 虚拟存储器 —— 页式/段式/段页式",
      "4.5 辅助存储器 —— 磁盘、光盘与固态存储",
    ],
    keyPoints: [
      "存储器层次：速度↓容量↑，CPU↔Cache↔主存↔磁盘",
      "Cache映射：直接(快但冲突多)、全相联(灵活但慢)、组相联(折中)",
      "DRAM需刷新：电容漏电，2ms内完成全部行刷新",
      "虚拟内存：页表实现虚拟地址→物理地址转换",
    ],
    discussionQuestions: [
      "Cache与主存之间的地址映像方法有哪几种？各有何特点？",
      "DRAM存储器为什么要刷新？有哪几种常用的刷新方法？",
      "计算机存储系统分那几个层次？每一层次主要采用什么存储介质？",
    ],
    embeds: [
      {
        title: "第四章第一节 存储器系统概述",
        src: "https://ppt.gkk.cn/#/ai/gkk-share-9q6gAqkJ?code=R9WETMSQQ",
        note: "课程讲演",
      },
      {
        title: "第四章第二节 主存储器",
        src: "https://ppt.gkk.cn/#/ai/gkk-share-9MeQgpEL?code=XQJQ38W9J",
        note: "课程讲演",
      },
      {
        title: "第四章第三节 高速缓冲存储器",
        src: "https://ppt.gkk.cn/#/ai/gkk-share-QRkXYpew?code=R9WETMSQQ",
        note: "课程讲演",
      },
      {
        title: "第四章第四节 虚拟存储器",
        src: "https://ppt.gkk.cn/#/ai/gkk-share-yA67lPEd?code=G93QG5Q3V",
        note: "课程讲演",
      },
      {
        title: "第四章第五节 辅助存储器",
        src: "https://ppt.gkk.cn/#/ai/gkk-share-ZgEzBnEz?code=XQJQ38W9J",
        note: "课程讲演",
      },
    ],
    demos: [
      {
        title: "存储器系统",
        href: "/demos/memory-system.html",
        note: "层次金字塔、主存读周期、Cache 三种映像模拟器、页式虚拟存储",
      },
      {
        title: "Cache 与主存的地址映射切片器",
        href: "/demos/address-mapping.html",
        note: "拖参数实时切片地址（标记/行号或组号/块内地址）、命中与冲突驱逐、三种映射命中率对比、随堂计算练习",
      },
      {
        title: "存储器字位扩展与译码",
        href: "/demos/memory-expansion.html",
        note: "408 考点：字/位/字位扩展、芯片片数与接线、片选译码、按字与字节编址、地址分配及计算练习",
      },
      {
        title: "TLB 与页表地址转换",
        href: "/demos/virtual-memory.html",
        note: "408 考点：虚拟页号与偏移、快表命中、页表查询、缺页与装页、物理地址及平均访问时间",
      },
    ],
  },
  ch5: {
    slides: 52,
    objectives: [
      "熟练运用指令系统的基本知识：指令格式和寻址方式",
      "能够应用指令的基本设计方法，特别是RISC技术",
    ],
    sections: [
      "5.1 机器指令",
      "5.1.1 指令格式 —— 操作码+地址码",
      "5.1.2 指令的操作码 —— 定长/变长编码",
      "5.1.3 指令的地址码 —— 零/一/二/三地址指令",
      "5.1.4 指令字长 —— 定长/变长",
      "5.2 指令类型与数据类型",
      "5.3 寻址方式",
      "5.3.1 指令寻址 —— 顺序执行/跳转",
      "5.3.2 数据寻址 —— 立即/直接/间接/寄存器/变址/基址/相对寻址",
      "5.4 RISC技术 —— 精简指令集的特点与设计思想",
    ],
    keyPoints: [
      "指令格式：操作码(做什么)+地址码(操作数在哪)",
      "寻址方式：立即→寄存器→直接→间接→变址→基址→相对",
      "RISC特点：指令简单、定长、Load/Store架构、多寄存器",
      "CISC vs RISC：复杂指令集 vs 精简指令集",
    ],
    discussionQuestions: [
      "试比较基址寻址和变址寻址的异同点。",
      "什么是RISC？请简述它的主要特点。",
      "什么是指令周期？什么是机器周期？什么是时钟周期？",
    ],
    embeds: [
      {
        title: "第五章第一节 机器指令",
        src: "https://ppt.gkk.cn/#/ai/gkk-share-DYEqydE5?code=G93QG5Q3V",
        note: "课程讲演",
      },
      {
        title: "第五章第二节 指令类型与数据类型",
        src: "https://ppt.gkk.cn/#/ai/gkk-share-5bk8WREX?code=G93QG5Q3V",
        note: "课程讲演",
      },
      {
        title: "第五章第三节 寻址方式",
        src: "https://ppt.gkk.cn/#/ai/gkk-share-vq63ZLeg?code=G93QG5Q3V",
        note: "课程讲演",
      },
      {
        title: "第五章第四节 RISC技术",
        src: "https://ppt.gkk.cn/#/ai/gkk-share-wMEY3XeZ?code=R9WETMSQQ",
        note: "课程讲演",
      },
    ],
    demos: [
      {
        title: "指令系统与寻址方式",
        href: "/demos/addressing.html",
        note: "指令格式拆分、八种寻址方式计算器、RISC vs CISC 归类",
      },
      {
        title: "变长操作码扩展",
        href: "/demos/opcode-expansion.html",
        note: "基础操作码、扩展前缀与扩展窗口、编码合法性、向后兼容",
      },
    ],
  },
  ch6: {
    slides: 106,
    objectives: [
      "熟练掌握CPU各部件的功能和连接方式",
      "综合运用多发和并行技术提高计算机执行性能",
    ],
    sections: [
      "6.1 CPU组成",
      "6.1.1 CPU功能 —— 取指令→分析指令→取操作数→执行→保存结果",
      "6.1.2 CPU组成 —— 运算器、寄存器、控制器(CU)、中断系统、时序部件",
      "6.1.2 CPU内部数据通路 —— 典型数据通路实例",
      "6.2 多级时序与时序系统",
      "6.2.1 时序控制方式 —— 同步/异步/联合控制",
      "6.2.2 指令周期与多级时序 —— 指令周期>机器周期>时钟周期",
      "6.3 组合逻辑控制器设计 —— 模型机基本设计",
      "6.4 微程序控制器设计",
      "6.5 指令流水 —— 流水线冒险与冲突处理",
    ],
    keyPoints: [
      "CPU五阶段：取指→译码→执行→访存→写回",
      "指令周期>机器周期>时钟周期（节拍）",
      "控制器：组合逻辑(快但固定) vs 微程序(灵活但慢)",
    ],
    discussionQuestions: [
      "CPU通常有哪几部分构成的？",
      "指令和数据都是二进制，CPU如何区分它们？",
      "什么是指令周期？什么是机器周期？什么是时钟周期？三者有什么关系？",
    ],
    embeds: [
      {
        title: "第六章第一节 CPU的功能与组成（1）",
        src: "https://ppt.gkk.cn/#/ai/gkk-share-mdElp0EG?code=ET4W4G3TK",
        note: "课程讲演",
      },
      {
        title: "第六章第二节 多级时序与时序系统",
        src: "https://ppt.gkk.cn/#/ai/gkk-share-41eKJwkP?code=VZNWMD8HM",
        note: "课程讲演",
      },
      {
        title: "第六章第三节 组合逻辑控制器设计",
        src: "https://ppt.gkk.cn/#/ai/gkk-share-Jj69raEv?code=ADT244SZ7",
        note: "课程讲演",
      },
      {
        title: "第六章第四节 微程序控制器设计",
        src: "https://ppt.gkk.cn/#/ai/gkk-share-jYeZ8xEW?code=R9WETMSQQ",
        note: "课程讲演",
      },
      {
        title: "第六章第五节 指令流水",
        src: "https://ppt.gkk.cn/#/ai/gkk-share-856NODEo?code=3PQAFZFBQ",
        note: "课程讲演",
      },
    ],
    demos: [
      {
        title: "CPU 的结构与设计",
        href: "/demos/cpu.html",
        note: "数据通路五阶段动画、多级时序嵌套、节拍控制信号矩阵、中断流程",
      },
      {
        title: "CPU 指令逐拍执行",
        href: "/demos/cpu-execution.html",
        note: "408 考点：取指、译码、访存、执行与写回，PC/MAR/MDR/IR、控制信号、补码标志及条件转移",
      },
      {
        title: "五级流水线与数据冒险",
        href: "/demos/cpu-pipeline.html",
        note: "408 考点：IF/ID/EX/MEM/WB 时空图、RAW、转发、load-use 停顿、总周期与 CPI 对比",
      },
    ],
  },
  ch7: {
    slides: 67,
    objectives: [
      "掌握系统总线的概念、分类、特性和性能指标",
      "熟悉总线的判优控制、通信控制及信息传送方式",
    ],
    sections: [
      "7.1 总线的基本概念和分类",
      "7.1.1 总线定义 —— 连接各部件的公共信息通路",
      "7.1.2 总线的分类 —— 片内/系统/通信总线",
      "7.2 总线结构",
      "7.2.1 单总线结构 —— 简单但带宽瓶颈",
      "7.2.2 多总线结构 —— 分级提升带宽",
      "7.3 总线控制",
      "7.3.1 总线的判优控制 —— 链式查询/计数器定时/独立请求",
      "7.3.2 总线的通信控制 —— 同步/异步/半同步/分离式",
    ],
    keyPoints: [
      "系统总线：数据总线(双向)、地址总线(单向)、控制总线",
      "判优：链式(简单但优先级固定)、独立请求(灵活但线多)",
      "异步通信：请求-应答握手，适合速度不匹配设备",
    ],
    discussionQuestions: [
      "比较单总线、双总线和多总线结构的性能特点。",
      "为什么要设置总线判优控制？常见的集中式总线控制有几种？",
    ],
    demos: [
      {
        title: "系统总线",
        href: "/demos/bus.html",
        note: "三总线读写周期、判优三法动画（链式/计数器/独立请求）、异步握手",
      },
    ],
    embeds: [
      {
        title: "第七章 总线（一）",
        src: "https://ppt.gkk.cn/#/ai/gkk-share-K8EalX60",
        note: "系统总线课程讲演",
      },
    ],
  },
  ch8: {
    slides: 66,
    objectives: [
      "熟悉常用I/O设备、工作原理和接口组成",
      "掌握程序查询、中断和DMA方式",
    ],
    sections: [
      "8.1 外部设备分类 —— 人机交互/机机通信/信息驻留",
      "8.2 输入设备 —— 键盘、鼠标、扫描仪",
      "8.3 输出设备 —— 显示器、打印机",
      "8.4 I/O接口",
      "8.4.1 接口概念与功能 —— 数据缓冲、信号转换、设备选择",
      "8.4.2 I/O接口结构与编址 —— 独立编址/统一编址",
      "8.5 数据传送方式",
      "8.5.1 无条件传送 —— 简单设备（LED）",
      "8.5.2 条件传送(查询) —— CPU主动轮询",
      "8.5.3 中断方式 —— 设备主动通知CPU",
      "8.5.4 DMA方式 —— 直接存储器访问，无需CPU介入",
    ],
    keyPoints: [
      "中断处理：关中断→保存断点→识别中断源→执行服务程序→恢复→开中断",
      "DMA三阶段：预处理→数据传送→后处理",
      "DMA vs 中断：DMA适合高速块传送(磁盘)，中断适合低速字符传送(键盘)",
      "程序查询效率最低(CPU等待)，中断次之，DMA最高(总线窃取)",
    ],
    discussionQuestions: [
      "什么是中断？中断技术给计算机系统带来了什么作用？",
      "DMA方式与程序中断方式的主要区别是什么？",
    ],
    demos: [
      {
        title: "输入输出系统",
        href: "/demos/io.html",
        note: "程序查询空转统计、中断时间线对比、DMA 三阶段与周期挪用",
      },
    ],
    embeds: [
      {
        title: "第八章 I/O",
        src: "https://ppt.gkk.cn/#/ai/gkk-share-Xqe08YeW?code=VZNWMD8HM",
        note: "课程讲演",
      },
    ],
  },
};

function buildChapters() {
  const challengeIdsByChapter = buildChapterChallengeIds();
  return COURSE_CHAPTERS.map((chapter) => ({
    id: chapter.id,
    title: chapter.title,
    linkedChallenges: [...(challengeIdsByChapter.get(chapter.id) ?? [])],
    ...CHAPTER_CONTENT[chapter.id],
  }));
}

export const COURSEWARE = Object.freeze({
  title: "计算机组成原理",
  textbook: "杨泽雪《计算机组成原理》，机械工业出版社，2021",
  references: [
    "唐朔飞《计算机组成原理 (第3版)》，高等教育出版社，2021",
    "戴维.A《计算机组成与设计-硬件与软件接口》，机械工业出版社，2020",
    "茱莉亚洛博《计算机组成与体系结构》，机械工业出版社，2020",
  ],
  chapters: buildChapters(),
});

export function getCoursewareChapter(chapterId) {
  return COURSEWARE.chapters.find((chapter) => chapter.id === chapterId) ?? null;
}

export function getChallengesByChapter(chapterId) {
  return getCoursewareChapter(chapterId)?.linkedChallenges ?? [];
}

