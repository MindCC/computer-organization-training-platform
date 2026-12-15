/**
 * A18 · 38 条无题概念的处理台账。
 *
 * 每条记录一个必须做出的处理决定（修正映射 / 复用已审题 / 新出题 / 仅观察评价及理由），
 * 由教师审核后才算生效。本文件保存当前工作副本的处置建议（状态：待教师审核），
 * 不直接改题目库、不伪造覆盖率。
 */
export const CONCEPT_DISPOSITIONS = Object.freeze([
  // 第一章（5）
  { conceptId: "concept-hardware-software", chapterId: "ch1", action: "新出题", reason: "与五大部件概念高度相关，可复用现有 ch1 题组并补一道软硬件分工判断题。", status: "待教师审核" },
  { conceptId: "concept-system-hierarchy", chapterId: "ch1", action: "新出题", reason: "层次结构无对应题，补一道『同一指令集两款处理器』的实现层判断题。", status: "待教师审核" },
  { conceptId: "concept-computer-performance", chapterId: "ch1", action: "新出题", reason: "性能指标（加速比/耗时降低）为高频计算题，当前无题。", status: "待教师审核" },
  { conceptId: "concept-development-history", chapterId: "ch1", action: "仅观察", reason: "发展史属背景知识，不单独设题；由课件说明承担。", status: "待教师审核" },
  { conceptId: "concept-computer-applications", chapterId: "ch1", action: "仅观察", reason: "分类与应用为常识性内容，不设客观题。", status: "待教师审核" },

  // 第二章（7）
  { conceptId: "concept-positional-number", chapterId: "ch2", action: "修正映射", reason: "machine-number 关卡已覆盖位权，现有 ch2 题目考到进位计数制但未打标，核对后修正映射。", status: "待教师审核" },
  { conceptId: "concept-unsigned-number", chapterId: "ch2", action: "新出题", reason: "无符号数与字长范围计算无题，补一道范围题。", status: "待教师审核" },
  { conceptId: "concept-signed-representations", chapterId: "ch2", action: "复用已审题", reason: "原码/反码/补码比较已在 ch2 号题中考察，核对后复用并补映射。", status: "待教师审核" },
  { conceptId: "concept-fixed-point", chapterId: "ch2", action: "新出题", reason: "定点数小数点约定无题，补一道表示范围判断题。", status: "待教师审核" },
  { conceptId: "concept-floating-point", chapterId: "ch2", action: "新出题", reason: "浮点阶码/尾数无题，属跨章前置知识，优先补。", status: "待教师审核" },
  { conceptId: "concept-bcd", chapterId: "ch2", action: "新出题", reason: "BCD 编码无题，补一道 8421 转换题。", status: "待教师审核" },
  { conceptId: "concept-character-codes", chapterId: "ch2", action: "新出题", reason: "字符编码/ASCII 无题，补一道编码识别题。", status: "待教师审核" },
  { conceptId: "concept-crc", chapterId: "ch2", action: "新出题", reason: "循环冗余校验 CRC 无题，补一道模 2 除法的帧校验题。", status: "待教师审核" },

  // 第三章（7）
  { conceptId: "concept-boolean-logic", chapterId: "ch3", action: "复用已审题", reason: "与门/或门/非门/异或门关卡已有真值表题，核对映射后复用。", status: "待教师审核" },
  { conceptId: "concept-shifts", chapterId: "ch3", action: "新出题", reason: "逻辑/算术/循环移位区分属易混点，补一道移位结果题。", status: "待教师审核" },
  { conceptId: "concept-complement-arithmetic", chapterId: "ch3", action: "修正映射", reason: "signed-overflow 关卡已考察补码加减，核对后修正映射。", status: "待教师审核" },
  { conceptId: "concept-unsigned-multiply", chapterId: "ch3", action: "新出题", reason: "原码一位乘法无题，补一道部分积题。", status: "待教师审核" },
  { conceptId: "concept-booth-multiply", chapterId: "ch3", action: "新出题", reason: "布斯乘法难度较高，先建 1 题试点并标注来源。", status: "待教师审核" },
  { conceptId: "concept-division", chapterId: "ch3", action: "新出题", reason: "恢复余数法与不恢复余数法区分，补一道比较题。", status: "待教师审核" },
  { conceptId: "concept-floating-arithmetic", chapterId: "ch3", action: "新出题", reason: "对阶/规格化/舍入为跨章前置知识，优先补。", status: "待教师审核" },

  // 第四章（5）
  { conceptId: "concept-ram-rom", chapterId: "ch4", action: "复用已审题", reason: "存储器分类已分散在演示题中，核对后可复用。", status: "待教师审核" },
  { conceptId: "concept-cache-policies", chapterId: "ch4", action: "新出题", reason: "替换/写策略/命中率无题；address-mapping 演示已有同类交互，可依据出题。", status: "待教师审核" },
  { conceptId: "concept-segmented-memory", chapterId: "ch4", action: "新出题", reason: "段式虚拟存储无题。", status: "待教师审核" },
  { conceptId: "concept-segmented-paged-memory", chapterId: "ch4", action: "新出题", reason: "段页式无题，可与段式合并为一道对比题。", status: "待教师审核" },
  { conceptId: "concept-tlb-translation", chapterId: "ch4", action: "新出题", reason: "TLB 未中但页表有效的情形是教学重点，优先补。", status: "待教师审核" },

  // 第五章（2）
  { conceptId: "concept-stack-addressing", chapterId: "ch5", action: "新出题", reason: "堆栈与零地址指令无题，补一道出入栈顺序题。", status: "待教师审核" },
  { conceptId: "concept-instruction-types", chapterId: "ch5", action: "新出题", reason: "指令类型与操作数组织无题。", status: "待教师审核" },

  // 第六章（3）
  { conceptId: "concept-pipeline", chapterId: "ch6", action: "新出题", reason: "流水与吞吐率无题；cpu-pipeline 演示可支撑出题。", status: "待教师审核" },
  { conceptId: "concept-pipeline-hazards", chapterId: "ch6", action: "新出题", reason: "冒险与处理无题，补一道数据冒险题。", status: "待教师审核" },
  { conceptId: "concept-performance-cpi", chapterId: "ch6", action: "新出题", reason: "CPI 与执行时间计算无题，属跨章前置知识，优先补。", status: "待教师审核" },

  // 第七章（2）
  { conceptId: "concept-bus-classification", chapterId: "ch7", action: "新出题", reason: "片内/系统/通信总线分类无题。", status: "待教师审核" },
  { conceptId: "concept-bus-bandwidth", chapterId: "ch7", action: "新出题", reason: "总线带宽计算是重点计算题，优先补。", status: "待教师审核" },

  // 第八章（6）
  { conceptId: "concept-peripheral-classes", chapterId: "ch8", action: "新出题", reason: "外设分类无题。", status: "待教师审核" },
  { conceptId: "concept-input-devices", chapterId: "ch8", action: "新出题", reason: "输入设备与信息采集无题。", status: "待教师审核" },
  { conceptId: "concept-output-devices", chapterId: "ch8", action: "新出题", reason: "输出设备与信息呈现无题。", status: "待教师审核" },
  { conceptId: "concept-io-addressing", chapterId: "ch8", action: "新出题", reason: "独立/统一 I/O 编址对比无题。", status: "待教师审核" },
  { conceptId: "concept-unconditional-transfer", chapterId: "ch8", action: "新出题", reason: "无条件传送无题。", status: "待教师审核" },
  { conceptId: "concept-programmed-io", chapterId: "ch8", action: "修正映射", reason: "io-transfer/io-handshake 关卡已考察程序查询，核对后修正映射。", status: "待教师审核" },
]);

export function auditConceptDispositions(gaps = [], dispositions = CONCEPT_DISPOSITIONS) {
  const byConcept = new Map(dispositions.map(item => [item.conceptId, item]));
  const covered = gaps.map(gap => ({ conceptId: gap.conceptId, chapterId: gap.chapterId, concept: gap.concept, disposition: byConcept.get(gap.conceptId) ?? null }));
  const missing = covered.filter(row => !row.disposition).map(row => row.conceptId);
  const unknown = [...byConcept.keys()].filter(id => !gaps.some(gap => gap.conceptId === id));
  return { total: gaps.length, covered: covered.length - missing.length, missing, unknown, rows: covered, concepts: covered.map(row => row.conceptId) };
}

export const DISPOSITION_ACTIONS = Object.freeze(["修正映射", "复用已审题", "新出题", "仅观察"]);
