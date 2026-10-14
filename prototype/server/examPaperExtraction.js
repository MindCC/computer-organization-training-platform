/**
 * 历年真题卷 · 题目提取（纯函数，无数据库依赖）
 *
 * 老师反馈的第三个功能：卷子放进知识库后要能「反向提取」出题目。
 *
 * 设计原则：
 * - **只做确定性解析**：题号切分、选项识别、答案与解析分离、章节归类。
 *   不调用模型，因此结果可复现、可单测，也不会把卷子内容发给外部服务。
 * - **保守优先**：拿不准的宁可标记为「需教师确认」，也不猜一个答案写进题库。
 *   提取结果是候选，教师复核后才入库。
 * - **保留溯源**：每个候选都带来源 chunk 的页码与序号，入库后能点回原卷。
 */
import { knowledgePointsByChapter } from "../src/knowledgePoints.js";
import { COURSE_CHAPTERS } from "../src/courseChapters.js";

/** 题号样式：1. / 1、/ (1) / 第1题 / 1） —— 行首才认，避免把正文里的数字当题号。 */
const STEM_START = /^\s*(?:第\s*)?(\d{1,3})\s*(?:题)?\s*[.、．)）:：]\s*/;
/** 选项样式：(A) / A. / A、 / A） —— 只认单个字母。 */
const OPTION_START = /^\s*[（(]?\s*([A-HＡ-Ｈ])\s*[.、．)）:：]\s*(.*)$/;
/** 答案行：答案/参考答案/【答案】/答： */
const ANSWER_LINE = /^\s*(?:【\s*)?(?:参考)?答\s*案(?:\s*】)?\s*[:：]?\s*(.*)$/;
/** 解析行：解析/分析/【解析】/详解 */
const ANALYSIS_LINE = /^\s*(?:【\s*)?(?:解析|分析|详解|【解析】)(?:\s*】)?\s*[:：]?\s*(.*)$/;
/** 明确的分区标题（大题）不应被当成题干。 */
const SECTION_TITLE = /^\s*(?:第\s*[一二三四五六七八九十]+\s*[、.]?\s*)?(?:单项选择题|多项选择题|填空题|判断题|简答题|综合题|应用题|计算题|选择题)\s*[（(]?[^）)]*[）)]?\s*$/;

/**
 * 考点关键词表：知识点标题往往不含检索词（例如标题是「Cache 地址映像」，
 * 而卷子里写成「相联映射」「Cache」），单靠标题分词会漏匹配。
 * 这张表是可解释的确定性依据，只用于**猜测**章节与知识点，最终由教师确认。
 */
const KNOWLEDGE_TERMS = Object.freeze({
  "concept-memory-hierarchy": ["存储器层次", "存储层次", "金字塔"],
  "concept-locality": ["局部性", "时间局部", "空间局部"],
  "concept-ram-rom": ["RAM", "ROM", "随机存取", "只读存储器"],
  "concept-sram-dram": ["SRAM", "DRAM", "刷新", "破坏性读出", "易失"],
  "concept-memory-organization": ["片选", "地址译码", "位扩展", "字扩展", "存储容量"],
  "concept-memory-read-write": ["MAR", "MDR", "存取周期", "读周期", "建立时间"],
  "concept-storage-register": ["寄存器", "写使能", "触发器"],
  "concept-cache-mapping": ["Cache", "cache", "地址映像", "映射", "直接映射", "全相联", "组相联", "标记", "行号", "组号", "块内地址"],
  "concept-cache-policies": ["替换", "LRU", "FIFO", "写回", "写直达", "命中率", "缺失率", "命中"],
  "concept-virtual-memory": ["虚拟存储", "虚拟内存", "页式", "页面", "页面大小", "页表", "虚页", "实页"],
  "concept-segmented-memory": ["段式", "段表", "段号"],
  "concept-segmented-paged-memory": ["段页式", "段页"],
  "concept-tlb-translation": ["TLB", "快表", "地址转换", "逻辑地址", "物理地址", "有效地址"],
  "concept-instruction-format": ["指令格式", "指令字长", "地址码", "一地址", "二地址", "三地址", "零地址"],
  "concept-opcode-encoding": ["操作码", "扩展操作码", "变长操作码", "定长操作码", "译码"],
  "concept-instruction-addressing": ["指令寻址", "顺序寻址", "跳转", "PC"],
  "concept-immediate-register-addressing": ["立即寻址", "寄存器寻址", "立即数"],
  "concept-direct-indirect-addressing": ["直接寻址", "间接寻址"],
  "concept-base-index-addressing": ["基址", "变址", "基址寄存器", "变址寄存器", "数组"],
  "concept-relative-addressing": ["相对寻址", "位移量", "偏移", "转移指令"],
  "concept-stack-addressing": ["堆栈", "栈", "入栈", "出栈", "零地址"],
  "concept-instruction-types": ["指令类型", "数据传送", "算术运算指令", "操作数"],
  "concept-risc-cisc": ["RISC", "CISC", "Load/Store", "精简指令", "复杂指令"],
  "concept-cpu-registers": ["通用寄存器", "PSW", "状态字", "累加器"],
  "concept-instruction-cycle": ["指令周期", "取指", "译码", "执行阶段", "间址"],
  "concept-cpu-timing": ["机器周期", "时钟周期", "节拍", "主频", "时钟频率"],
  "concept-cpu-datapath": ["数据通路", "总线通路", "单总线"],
  "concept-hardwired-control": ["硬布线", "组合逻辑控制器", "微命令"],
  "concept-microprogrammed-control": ["微程序", "微指令", "控制存储器", "微地址"],
  "concept-branch-control": ["条件转移", "分支", "PC 选择", "标志位"],
  "concept-pipeline": ["流水线", "流水", "加速比", "吞吐率", "段数", "流水段"],
  "concept-pipeline-hazards": ["冒险", "相关", "转发", "旁路", "气泡", "停顿", "数据冒险", "控制冒险", "结构冒险"],
  "concept-performance-cpi": ["CPI", "CPU 执行时间", "MIPS", "执行时间", "指令条数"],
  "concept-stored-program": ["存储程序", "冯·诺依曼", "冯诺依曼", "指令和数据"],
  "concept-five-components": ["五大部件", "运算器", "控制器", "输入设备", "输出设备"],
  "concept-hardware-software": ["硬件", "软件", "固件"],
  "concept-system-hierarchy": ["系统层次", "层次结构"],
  "concept-program-execution": ["程序执行", "源程序", "编译", "汇编", "链接"],
  "concept-positional-number": ["进位计数制", "基数", "位权"],
  "concept-radix-conversion": ["进制转换", "二进制", "十六进制", "八进制"],
  "concept-unsigned-number": ["无符号数", "真值"],
  "concept-signed-representations": ["原码", "反码", "移码", "机器数", "符号位"],
  "concept-twos-complement": ["补码", "求补", "模"],
});

/** 去重后的检索词（标题分词 + 关键词表），供分类与知识点猜测共用。 */
function searchTermsOf(point) {
  const fromTitle = [point.title, ...(point.aliases ?? [])]
    .flatMap((term) => String(term).split(/[、，,／/与和\s]+/))
    .map((term) => term.trim());
  const fromTable = KNOWLEDGE_TERMS[point.id] ?? [];
  return [...new Set([...fromTitle, ...fromTable])].filter((term) => term.length >= 2);
}

/** 全角字母转半角，统一选项标识。 */
function normalizeLetter(letter) {
  const code = letter.charCodeAt(0);
  if (code >= 0xff21 && code <= 0xff3a) return String.fromCharCode(code - 0xfee0);
  return letter.toUpperCase();
}

/** 去掉题干里的作答提示、分值标注等噪声。 */
function cleanStem(text) {
  return String(text)
    .replace(/[（(]\s*\d+\s*分\s*[)）]/g, "")
    .replace(/[（(]\s*[)）]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function isChoiceStem(stem) {
  return /[（(]\s*[)）]\s*$/.test(stem.trim()) || /选择|正确的是|错误的是|不正确/.test(stem);
}

/**
 * 把一段文本切成候选题目。
 * @returns {Array<{number, stem, options, answer, analysis, type, needsReview, issues}>}
 */
export function parseQuestionsFromText(text) {
  const lines = String(text ?? "").split(/\r?\n/);
  const blocks = [];
  let current = null;

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    if (!line.trim()) continue;
    if (SECTION_TITLE.test(line)) continue;

    const stemMatch = line.match(STEM_START);
    // 题号后面必须还有内容，否则可能是页码之类
    if (stemMatch && cleanStem(line.slice(stemMatch[0].length)).length >= 2) {
      if (current) blocks.push(current);
      current = { number: Number(stemMatch[1]), stem: cleanStem(line.slice(stemMatch[0].length)), options: [], answer: "", analysis: "", pageNo: null };
      continue;
    }
    if (!current) continue;

    const optionMatch = line.match(OPTION_START);
    if (optionMatch) {
      current.options.push({ letter: normalizeLetter(optionMatch[1]), text: optionMatch[2].trim() });
      continue;
    }
    const answerMatch = line.match(ANSWER_LINE);
    if (answerMatch) {
      current.answer = (current.answer ? current.answer + " " : "") + answerMatch[1].trim();
      continue;
    }
    const analysisMatch = line.match(ANALYSIS_LINE);
    if (analysisMatch) {
      current.analysis = (current.analysis ? current.analysis + " " : "") + analysisMatch[1].trim();
      continue;
    }
    // 续行：有选项则并入最后一个选项，否则并入题干
    if (current.options.length) {
      const last = current.options[current.options.length - 1];
      last.text = `${last.text} ${line.trim()}`.trim();
    } else if (current.answer && !current.analysis) {
      // 答案之后的正文多半是解析
      current.analysis = `${current.analysis} ${line.trim()}`.trim();
    } else {
      current.stem = `${current.stem} ${line.trim()}`.trim();
    }
  }
  if (current) blocks.push(current);

  return blocks.map(finalizeBlock);
}

function finalizeBlock(block) {
  const issues = [];
  const options = block.options.filter((option) => option.text);
  let type = "short_answer";
  let answer = String(block.answer ?? "").trim();

  if (options.length >= 2) {
    type = "choice";
    // 答案可能是「A」「A、B」「AB」等形式；单选题取第一个字母，多选题保留全部
    const letters = (answer.match(/[A-Hａ-ｈ]/g) ?? []).map(normalizeLetter);
    const matched = options.filter((option) => letters.includes(option.letter));
    if (matched.length === 1) {
      answer = matched[0].text;
    } else if (matched.length > 1) {
      // 多选：题库的 choice 是单选语义（答案必须是选项之一），因此标记需人工处理
      issues.push("该题疑似多选题，题库选择题按单选处理，请教师拆分或改题型");
      answer = matched.map((option) => option.text).join("；");
    } else if (!answer) {
      issues.push("未识别到答案");
    } else {
      issues.push("答案与选项未能对应，请教师确认");
    }
  } else if (!answer) {
    issues.push("未识别到答案");
  }

  const cleanStemText = cleanStem(block.stem);
  if (cleanStemText.length < 4) issues.push("题干过短");

  return {
    number: block.number,
    stem: cleanStemText,
    options: options.map((option) => option.text),
    rawAnswer: String(block.answer ?? "").trim(),
    answer,
    analysis: String(block.analysis ?? "").trim(),
    type,
    issues,
    needsReview: issues.length > 0,
  };
}

/**
 * 按关键词猜测章节（本地、确定、可解释）。
 * 置信度 = 命中知识点数量与是否明显领先第二名，两者都在界面上展示依据。
 * @returns {{chapterId:string|null, confidence:number, hits:Array<{chapterId,count,matched}>}}
 */
export function classifyChapter(text) {
  const source = String(text ?? "");
  if (!source.trim()) return { chapterId: null, confidence: 0, hits: [] };

  const hits = [];
  for (const chapter of COURSE_CHAPTERS) {
    let count = 0;
    const matched = [];
    for (const point of knowledgePointsByChapter(chapter.id)) {
      for (const term of searchTermsOf(point)) {
        if (source.includes(term)) { count += 1; matched.push(term); break; }
      }
    }
    if (count > 0) hits.push({ chapterId: chapter.id, count, matched: matched.slice(0, 4) });
  }

  hits.sort((a, b) => b.count - a.count || String(a.chapterId).localeCompare(String(b.chapterId)));
  if (hits.length === 0) return { chapterId: null, confidence: 0, hits: [] };
  const top = hits[0];
  const second = hits[1]?.count ?? 0;
  const breadth = Math.min(1, top.count / 3) * 0.6;
  const lead = second === 0 ? 0.4 : Math.max(0, (top.count - second) / top.count) * 0.4;
  const confidence = Number(Math.min(1, breadth + lead).toFixed(2));
  return { chapterId: top.chapterId, confidence, hits };
}

/** 猜测该题最可能对应的知识点 id（用于预填，教师可改）。 */
export function guessKnowledgePoint(chapterId, text) {
  if (!chapterId) return "";
  const source = String(text ?? "");
  let best = null;
  for (const point of knowledgePointsByChapter(chapterId)) {
    let score = 0;
    for (const term of searchTermsOf(point)) {
      if (source.includes(term)) score += term.length;
    }
    if (score > 0 && (!best || score > best.score)) best = { id: point.id, score };
  }
  return best?.id ?? "";
}

/**
 * 对整份卷子的分块做提取：候选题目 + 来源页码。
 * @param {Array<{index:number, pageNo:number|null, content:string}>} chunks
 * @param {{documentId:number, title:string, paperYear?:number|null}} meta
 */
export function extractPaperQuestions(chunks, meta = {}) {
  const candidates = [];
  for (const chunk of chunks ?? []) {
    for (const parsed of parseQuestionsFromText(chunk.content)) {
      const classification = classifyChapter(`${parsed.stem} ${parsed.options.join(" ")}`);
      const knowledgePointId = guessKnowledgePoint(classification.chapterId, `${parsed.stem} ${parsed.options.join(" ")}`);
      const candidate = {
        ...parsed,
        chapterId: classification.chapterId,
        chapterConfidence: classification.confidence,
        chapterHits: classification.hits.slice(0, 3),
        knowledgePointId,
        documentId: meta.documentId ?? null,
        documentTitle: meta.title ?? "",
        paperYear: meta.paperYear ?? null,
        chunkIndex: chunk.index,
        pageNo: chunk.pageNo ?? null,
      };
      // 出处随候选一起生成：入库时直接使用，教师也能在复核列表里看到溯源信息
      candidate.origin = originTextFor(candidate);
      candidates.push(candidate);
    }
  }
  return candidates;
}

/** 生成入库用的出处文本：「历年真题·2023 年卷·第 3 题（第 2 页）」。 */
export function originTextFor(candidate) {
  const parts = ["历年真题"];
  if (candidate.paperYear) parts.push(`${candidate.paperYear} 年卷`);
  else if (candidate.documentTitle) parts.push(candidate.documentTitle);
  if (candidate.number) parts.push(`第 ${candidate.number} 题`);
  if (candidate.pageNo) parts.push(`第 ${candidate.pageNo} 页`);
  return parts.join("·");
}
