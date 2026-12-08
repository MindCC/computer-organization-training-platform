/**
 * 历年真题卷 · 提取引擎回归测试
 *
 * 老师反馈的第三个功能依赖它：卷子进知识库后要能把题目反向提取出来。
 * 解析是确定性的（不调模型），所以这里逐项锁定行为：
 * 题号切分、选项识别、答案/解析分离、章节归类、溯源文本，以及"拿不准要标记出来"。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { classifyChapter, extractPaperQuestions, guessKnowledgePoint, originTextFor, parseQuestionsFromText } from "./examPaperExtraction.js";

/** 一份格式接近真实试卷的样卷文本。 */
const PAPER = [
  "2023 年全国硕士研究生入学统一考试 计算机学科专业基础综合",
  "一、单项选择题（每小题 2 分）",
  "1. 某机主存地址 32 位，按字节编址，Cache 共 64 行，采用直接映射，块大小 32 字节。",
  "行号字段与标记字段各占多少位？",
  "A. 行号 6 位、标记 21 位",
  "B. 行号 6 位、标记 19 位",
  "C. 行号 5 位、标记 21 位",
  "D. 行号 8 位、标记 19 位",
  "答案：A",
  "解析：块内地址 log2(32) = 5 位；行号 log2(64) = 6 位；标记 = 32 − 6 − 5 = 21 位。",
  "",
  "2. 某机器指令字长 16 位，采用扩展操作码，三地址指令操作码 4 位且已定义 12 条。",
  "二地址指令的操作码最多可扩展为多少位？",
  "A. 4 位",
  "B. 6 位",
  "C. 8 位",
  "D. 12 位",
  "【答案】C",
  "【解析】剩余 4 个编码作扩展前缀，4 × 16 = 64 个编码，操作码长度 4 + 4 = 8 位。",
  "",
  "3. 下列关于 RISC 的说法中，错误的是（　）。",
  "A. 指令长度固定",
  "B. 只允许 Load/Store 访问主存",
  "C. 控制器多用微程序实现",
  "D. 通用寄存器数量多",
  "答案：C",
].join("\n");

test("题号切分：识别一、二、三题，且不会把分区标题当成题目", () => {
  const parsed = parseQuestionsFromText(PAPER);
  assert.equal(parsed.length, 3, `应解析出 3 题，实际 ${parsed.length}`);
  assert.deepEqual(parsed.map((item) => item.number), [1, 2, 3]);
  assert.ok(!parsed.some((item) => item.stem.includes("单项选择题")), "分区标题不应成为题干");
});

test("题干与选项：题干跨行合并、选项完整切出", () => {
  const [first] = parseQuestionsFromText(PAPER);
  assert.match(first.stem, /主存地址 32 位/);
  assert.match(first.stem, /行号字段与标记字段各占多少位/, "题干应把续行合并进来");
  assert.equal(first.options.length, 4);
  assert.deepEqual(first.options[0], "行号 6 位、标记 21 位");
  assert.equal(first.type, "choice");
});

test("答案与解析分离：选择题答案落成选项文本，解析单独保留", () => {
  const parsed = parseQuestionsFromText(PAPER);
  const [first, second] = parsed;
  assert.equal(first.answer, "行号 6 位、标记 21 位", "答案应转换为选项文本（题库答案口径）");
  assert.equal(first.rawAnswer, "A");
  assert.match(first.analysis, /log2\(32\)/);
  assert.equal(first.needsReview, false, "完整题目不应标记待确认");

  assert.equal(second.answer, "8 位");
  assert.equal(second.rawAnswer, "C");
  assert.match(second.analysis, /4 × 16 = 64/);
});

test("选项与答案字母对应不上时标记待人工确认，而不是猜一个答案", () => {
  const text = ["1. 样例题干，用于校验答案缺失时的行为。", "A. 甲", "B. 乙", "C. 丙", "D. 丁", "答案：", "解析：无"].join("\n");
  const [parsed] = parseQuestionsFromText(text);
  assert.equal(parsed.needsReview, true);
  assert.ok(parsed.issues.some((issue) => /未识别到答案/.test(issue)), parsed.issues.join("／"));
});

test("疑似多选题会被标记（题库选择题按单选处理）", () => {
  const text = ["1. 下列说法正确的有（　）。", "A. 甲", "B. 乙", "C. 丙", "D. 丁", "答案：AB"].join("\n");
  const [parsed] = parseQuestionsFromText(text);
  assert.equal(parsed.needsReview, true);
  assert.ok(parsed.issues.some((issue) => /多选题/.test(issue)), parsed.issues.join("／"));
});

test("章节归类：Cache 题归 ch4、操作码题归 ch5、RISC 题归 ch5，并给出置信度与依据", () => {
  const cache = classifyChapter("某机主存地址 32 位，Cache 共 64 行，采用直接映射，块大小 32 字节，标记与行号各占多少位？");
  assert.equal(cache.chapterId, "ch4", JSON.stringify(cache.hits));
  assert.ok(cache.confidence > 0);
  assert.ok(cache.hits[0].matched.length > 0, "应给出命中的关键词作为依据");

  const opcode = classifyChapter("指令字长 16 位，采用扩展操作码，二地址指令的操作码最多扩展为多少位？");
  assert.equal(opcode.chapterId, "ch5");

  const risc = classifyChapter("关于 RISC 与 CISC，Load/Store 架构的特点是什么？");
  assert.equal(risc.chapterId, "ch5");

  const pipeline = classifyChapter("某 5 段流水线 CPU，加速比与吞吐率如何计算？数据冒险用转发解决。");
  assert.equal(pipeline.chapterId, "ch6");
});

test("无法归类时返回空章节而不是硬猜", () => {
  const result = classifyChapter("今天天气不错，适合出去散步。");
  assert.equal(result.chapterId, null);
  assert.equal(result.confidence, 0);
});

test("知识点猜测落在同章节内，且与关键词相关", () => {
  const chapterId = "ch4";
  const pointId = guessKnowledgePoint(chapterId, "Cache 采用直接映射，标记与行号字段如何划分？");
  assert.equal(pointId, "concept-cache-mapping");

  const policies = guessKnowledgePoint("ch4", "Cache 采用 LRU 替换策略，写回与写直达的命中率如何比较？");
  assert.equal(policies, "concept-cache-policies");

  // 没有命中任何关键词时返回空串（由教师手选）
  assert.equal(guessKnowledgePoint("ch4", "这是一段无关文字。"), "");
  assert.equal(guessKnowledgePoint(null, "Cache"), "");
});

test("整卷提取：候选带页码、块序号、章节与知识点，可直接入库", () => {
  const chunks = [
    { index: 0, pageNo: 1, content: PAPER.split("\n").slice(0, 11).join("\n") },
    { index: 1, pageNo: 2, content: PAPER.split("\n").slice(11).join("\n") },
  ];
  const candidates = extractPaperQuestions(chunks, { documentId: 7, title: "2023 年真题卷", paperYear: 2023 });
  assert.ok(candidates.length >= 3, `应提取出至少 3 题，实际 ${candidates.length}`);
  for (const candidate of candidates) {
    assert.equal(candidate.documentId, 7, "候选必须带来源文档，供溯源");
    assert.equal(candidate.paperYear, 2023);
    assert.ok(candidate.chapterId, "候选应带章节猜测");
    assert.ok(candidate.knowledgePointId, "候选应带知识点猜测");
    assert.ok(candidate.origin.includes("第"), candidate.origin);
  }
  const page1 = candidates.filter((candidate) => candidate.pageNo === 1);
  assert.ok(page1.length >= 1, "应保留页码用于溯源");
});

test("跨分块题块不丢答案：题干在上一块、选项与答案在下一块时仍完整提取", () => {
  const chunks = [
    { index: 0, pageNo: 1, content: "12. 跨块题：下列说法正确的是（ ）。\nA. 甲\nB. 乙" },
    { index: 1, pageNo: 2, content: "C. 丙\nD. 丁\n答案：B\n解析：跨块解析。\n13. 下一题：补码的英文是（ ）。\nA. One\nB. Two\nC. Three\nD. Four\n答案：B\n解析：第二题解析。" },
  ];
  const candidates = extractPaperQuestions(chunks, { documentId: 9, title: "跨块卷" });
  assert.equal(candidates.length, 2, `应提取 2 题，实际 ${candidates.length}`);
  const [first, second] = candidates;
  assert.equal(first.number, 12);
  assert.equal(first.needsReview, false, `跨块题不应丢答案：${first.issues.join("；")}`);
  assert.equal(first.answer, "乙");
  assert.equal(first.analysis, "跨块解析。");
  assert.equal(first.pageNo, 1, "溯源记录题目开始的分块页码");
  assert.equal(second.number, 13);
  assert.equal(second.needsReview, false);
  assert.equal(second.pageNo, 2);
});

test("出处文本包含年份、题号与页码，格式稳定", () => {
  const origin = originTextFor({ paperYear: 2023, number: 3, pageNo: 2, documentTitle: "2023 年真题卷" });
  assert.equal(origin, "历年真题·2023 年卷·第 3 题·第 2 页");
  const noYear = originTextFor({ paperYear: null, number: 5, pageNo: null, documentTitle: "模拟卷" });
  assert.equal(noYear, "历年真题·模拟卷·第 5 题");
});

test("2d3f637：任意整行切分保留题目内容，出处跟随题干起始块", () => {
  const lines = ["12. 主存地址有多少位？", "A. 八位", "B. 十六位", "答案：B", "解析：根据地址线数量。", "13. 如何计算流水线吞吐率？", "答案：指令数除以时间。"];
  const meta = { documentId: 9, paperYear: 2023 };
  const whole = extractPaperQuestions([{ content: lines.join("\n") }], meta);
  assert.deepEqual(whole.map(({ number, answer }) => [number, answer]), [[12, "十六位"], [13, "指令数除以时间。"]]);
  for (let mask = 0; mask < 2 ** (lines.length - 1); mask++) {
    const chunks = [];
    const owners = [];
    for (const [i, line] of lines.entries()) {
      if (i === 0 || (mask & (1 << (i - 1)))) {
        chunks.push({ index: chunks.length, pageNo: 10 + chunks.length, content: line });
      } else {
        chunks.at(-1).content += "\n" + line;
      }
      owners.push(chunks.at(-1));
    }
    const expected = whole.map((candidate, i) => {
      const { index, pageNo } = owners[[0, 5][i]];
      return { ...candidate, chunkIndex: index, pageNo, origin: originTextFor({ ...candidate, pageNo }) };
    });
    assert.deepEqual(extractPaperQuestions(chunks, meta), expected, `切分位图 ${mask}`);
  }
});

test("空输入不报错", () => {
  assert.deepEqual(parseQuestionsFromText(""), []);
  assert.deepEqual(parseQuestionsFromText(null), []);
  assert.deepEqual(extractPaperQuestions([], {}), []);
  assert.deepEqual(extractPaperQuestions(null, {}), []);
});
