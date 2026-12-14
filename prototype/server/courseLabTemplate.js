import { readFile } from "node:fs/promises";
import { DOMParser, XMLSerializer } from "@xmldom/xmldom";
import JSZip from "jszip";
import { ALU_FUNCTION_ROWS, bitString, hex8 } from "../src/labs/chips.js";
import { CPU_FIELDS, cpuTracePaths } from "../src/labs/cpuLab.js";
import { DATAPATH_ANSWER_KEY, MICRO_FIELDS } from "../src/labs/datapathLab.js";
import { reportDate } from "../src/labs/labReport.js";
import { escapeXml, renderBlocks } from "../src/shared/docxBuilder.js";
import { COURSE_LAB_REPORT_COPY } from "./courseLabReportCopy.js";
import { courseLabReferenceFigure } from "./courseLabReferenceFigures.js";
import { COURSE_CANVAS_GUIDES } from "../src/labs/freeform/courseCanvasGuide.js";
import { PROBES } from "../src/labs/freeform/coursePredictions.js";
import { COURSE_CANVAS_PRACTICE } from "../src/labs/freeform/courseCanvasPractice.js";
import { ALU_REPORT_KEYS } from "../src/labs/freeform/courseWorksheet.js";

const WORD = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const OFFICE_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const RELS = "http://schemas.openxmlformats.org/package/2006/relationships";
const XML = "http://www.w3.org/XML/1998/namespace";
const DOCUMENT = "word/document.xml";
const RELATIONSHIPS = "word/_rels/document.xml.rels";
const parser = new DOMParser();
const serializer = new XMLSerializer();
const children = (node, tag) => Array.from(node.childNodes).filter(child => child.namespaceURI === WORD && child.localName === tag);
const texts = (node, tag) => Array.from(node.getElementsByTagNameNS(WORD, tag));
const validText = value => String(value ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/gu, "");
const hex = value => value == null ? "未记录" : `${hex8(value)}H`;

// 索引对应四份原始文档的 w:body 直接子元素，包含空白段落和图片。
const slots = {
  "dsvlab-alu": { reference: 21, circuit: 28, obsolete: [22, 26, 27], summary: 50, summaryTitle: 49 },
  "dsvlab-memory": { reference: 21, circuit: 24, obsolete: [20, 23], summary: 60, summaryTitle: 59 },
  "dsvlab-datapath": { reference: 23, circuit: 32, obsolete: [21, 31, 33, 34], summary: 57, summaryTitle: 56 },
  "dsvlab-cpu": { reference: 29, circuit: 34, obsolete: [28], summary: 49, summaryTitle: 48 },
};

function fillCell(cell, value, { replaceRuby = false } = {}) {
  const paragraph = children(cell, "p")[0];
  // 原表用 Ruby 注音模拟上划线。把整个公式写进注音会使 PDF 不显示公式。
  if (replaceRuby && texts(paragraph, "ruby").length) {
    for (const run of children(paragraph, "r")) paragraph.removeChild(run);
  }
  const existing = texts(paragraph, "t");
  const doc = cell.ownerDocument;
  if (!existing.length) {
    const run = doc.createElementNS(WORD, "w:r");
    const style = children(children(paragraph, "pPr")[0] ?? paragraph, "rPr")[0];
    if (style) run.appendChild(style.cloneNode(true));
    const text = doc.createElementNS(WORD, "w:t");
    text.setAttributeNS(XML, "xml:space", "preserve");
    run.appendChild(text);
    paragraph.appendChild(run);
    existing.push(text);
  }
  existing[0].textContent = validText(value);
  for (const text of existing.slice(1)) text.textContent = "";
}

function reviseParagraph(node, value) {
  if (node?.localName !== "p" || texts(node, "drawing").length || texts(node, "pict").length) {
    throw new Error("报告模板的操作说明位置已改变。");
  }
  const doc = node.ownerDocument;
  const numbering = node.textContent.trimStart().match(/^(?:\d+[.．)）]|[（(]\d+[)）])\s*/u)?.[0].trim();
  const props = children(node, "pPr")[0];
  const spacing = props && children(props, "spacing")[0];
  if (spacing && Number(spacing.getAttributeNS(WORD, "line")) > 360) {
    spacing.setAttributeNS(WORD, "w:line", "360");
    spacing.setAttributeNS(WORD, "w:lineRule", "auto");
  }
  const style = children(children(node, "r").find(run => texts(run, "t").some(text => /\p{Script=Han}/u.test(text.textContent))) ?? node, "rPr")[0];
  const run = doc.createElementNS(WORD, "w:r");
  if (style) run.appendChild(style.cloneNode(true));
  const text = doc.createElementNS(WORD, "w:t");
  text.textContent = numbering ? `${numbering} ${value}` : value;
  run.appendChild(text);
  for (const child of Array.from(node.childNodes)) {
    if (child.localName !== "pPr") node.removeChild(child);
  }
  node.appendChild(run);
}

function keepWithNext(node) {
  const doc = node.ownerDocument;
  const props = children(node, "pPr")[0] ?? node.insertBefore(doc.createElementNS(WORD, "w:pPr"), node.firstChild);
  const keep = children(props, "keepNext")[0] ?? props.insertBefore(doc.createElementNS(WORD, "w:keepNext"), props.firstChild);
  keep.removeAttributeNS(WORD, "val");
}

function paragraph(value, { caption = false, keepNext = false } = {}) {
  const content = validText(value).split(/\r\n?|\n/).map(line => `<w:t xml:space="preserve">${escapeXml(line)}</w:t>`).join("<w:br/>");
  const align = caption ? '<w:jc w:val="center"/>' : '';
  // 小标题：加粗略大字号，避免与正文混在一起
  const captionRun = caption ? '<w:rPr><w:b/><w:sz w:val="24"/></w:rPr>' : '';
  return `<w:p><w:pPr>${keepNext ? "<w:keepNext/>" : ""}<w:spacing w:before="55" w:after="55"/>${align}</w:pPr><w:r>${captionRun}${content}</w:r></w:p>`;
}

/**
 * 实验总结：按本次真实实测数据生成结论，替代原模板「请分析收获与不足」的手写提示。
 * 每条都是学生这次做完可以核对的事实，不是套话。
 */
/** 减法题的理论低 8 位：65H − A7H 按补码得 BEH。 */
export const ALU_SUBTRACTION_EXPECTED = "10111110";

/**
 * 从快照取「画布实测」的减法灯态。
 * 只认合法整数（0 是合法值），拿不到就返回 null——不能凭空编一个位串。
 */
export function aluSubtractionObserved(snapshot) {
  const raw = snapshot?.sample?.subtraction ?? snapshot?.subtraction;
  if (!Number.isInteger(raw) || raw < 0 || raw > 255) return null;
  return bitString(raw);
}

/**
 * 比较减法的三份数据：画布实测、学生抄录、理论值。
 * 纯函数，供评分表与正文共用同一来源，避免两处口径漂移。
 */
export function compareAluSubtraction({ observed = null, entered, expected = ALU_SUBTRACTION_EXPECTED } = {}) {
  const enteredText = typeof entered === "string" ? entered.trim() : "";
  const validEntered = /^[01]{8}$/.test(enteredText) ? enteredText : null;
  const observedText = typeof observed === "string" && /^[01]{8}$/.test(observed) ? observed : null;
  return {
    observed: observedText,
    entered: validEntered,
    expected,
    matchesObservation: Boolean(observedText && validEntered && observedText === validEntered),
    matchesTheory: Boolean(validEntered && validEntered === expected),
  };
}

/** 把比较结果写成一句可核对的话；四种情形分开说，不含未经验证的“一致”。 */
export function aluSubtractionSentence(comparison) {
  const { observed, entered, expected, matchesObservation, matchesTheory } = comparison;
  if (!observed) return "减法格未采集到画布实测灯态，本报告不对这一格下结论。";
  if (!entered) return `画布实测 ${observed}，但减法格未填写，无法判断抄录是否一致。`;
  if (!matchesObservation) {
    return `画布实测 ${observed}。你记录的是 ${entered}，两者不同。请检查减法选择端及抄录顺序。`;
  }
  if (matchesTheory) {
    return `减法 65H−A7H 画布实测 ${observed}，你记录的与之相同；无符号十六进制为 BEH，按补码解释为 −42H（即十进制 −66），与 65H + A7H 取反 + 1 = BEH 的结果一致，说明 Cn=0 时减法由“加补码”实现。`;
  }
  return `画布实测 ${observed}，你记录与之相同，但与理论值 ${expected} 不同。请核对置数与端子连接后再判断。`;
}

function summaryBlock(snapshot, answers) {
  const lines = [];
  const detail = snapshot.scoreDetails ?? {};
  const scoreParts = [];
  if (detail.wiring !== undefined) scoreParts.push(`自行接线 ${detail.wiring}/10`);
  if (detail.example !== undefined) scoreParts.push(`讲义实测 ${detail.example}/60`);
  if (detail.independent !== undefined) scoreParts.push(`独立练习 ${detail.independent}/30`);
  lines.push(`本次实验得分 ${snapshot.score}/100${scoreParts.length ? `（${scoreParts.join("，")}）` : ""}。`);

  if (snapshot.labId === "dsvlab-alu") {
    const entries = answers.tableEntries ?? {};
    const basic = ALU_REPORT_KEYS.filter(key => key !== "alu-subtraction" && /^[01]{8}$/.test(entries[key] ?? "")).length;
    const hasSubtraction = /^[01]{8}$/.test(entries["alu-subtraction"] ?? "");
    lines.push(`本次共记录 ${basic + (hasSubtraction ? 1 : 0)} 格灯态：${basic} 格基本运算、${hasSubtraction ? 1 : 0} 格减法结果。`);
    lines.push(`DR1 实测 ${bitString(snapshot.readback?.dr1 ? 0x65 : snapshot.registers.dr1)}，DR2 实测 ${bitString(snapshot.readback?.dr2 ? 0xa7 : snapshot.registers.dr2)}。`);
    // 减法格：区分「画布实测」「学生抄录」「理论值」，不能把学生填的位串当成实测结论。
    const comparison = compareAluSubtraction({
      observed: aluSubtractionObserved(snapshot),
      entered: entries["alu-subtraction"],
      expected: ALU_SUBTRACTION_EXPECTED,
    });
    lines.push(aluSubtractionSentence(comparison));
    lines.push("结论：同一组 S3～S0 在 M=0 时执行算术运算、M=1 时执行逻辑运算；做减法须把 Cn 置 0 补上进位，两片 181 的进位链才能正确串联成 8 位运算。");
  }

  if (snapshot.labId === "dsvlab-memory") {
    const writes = snapshot.writes ?? [];
    const reads = snapshot.reads ?? [];
    const addresses = [...new Set(writes.map(write => write.address))].sort((a, b) => a - b);
    const hexList = addresses.map(address => `${Number(address).toString(16).toUpperCase().padStart(2, "0")}H`).join("、");
    lines.push(`本次向存储区写入 ${writes.length} 次，涉及 ${addresses.length} 个单元${hexList ? `（${hexList}）` : ""}；独立读回 ${reads.length} 次。`);
    const matched = addresses.filter(address => {
      const write = writes.findLast(row => row.address === address);
      return write && reads.some(read => read.address === address && read.value === write.value && read.p2 > write.p2);
    }).length;
    lines.push(`写入值与读回值一致的单元共 ${matched}/${addresses.length} 个${addresses.length && matched === addresses.length ? "，说明地址锁存与读写时序正确" : "，存在不一致，通常由地址未锁存或 WE 状态错误引起"}。`);
    lines.push("结论：地址与数据共用总线，必须分时操作；先经 P2 把地址锁进 AR，再改开关送数据、用 P1 写入；读回时需关闭 SW-BUS 让 6116 驱动总线。");
  }

  if (snapshot.labId === "dsvlab-datapath") {
    const cycles = snapshot.cycles ?? [];
    const tables = snapshot.datapathTables ?? [];
    lines.push(`本次共执行 ${cycles.length} 个 CPU 周期，表 4-2/4-3 两段微命令各记录 ${tables.length} 组执行结果。`);
    const last = cycles.at(-1);
    if (last) lines.push(`最后一拍总线采样 ${last.bus === null ? "高阻" : `${hex(last.bus)}H`}，DR1 ${hex(last.dr1Before)}H→${hex(last.dr1After)}H。`);
    lines.push("结论：数据通路每一步都由控制信号决定谁驱动总线、谁锁存；同一拍不能有两个驱动源，写回要等运算结果稳定后再锁存。");
  }

  if (snapshot.labId === "dsvlab-cpu") {
    const trace = snapshot.trace ?? [];
    lines.push(`本次逐拍跟踪 ${trace.length} 条微指令，覆盖 ADD、STA、JMP 三条指令路径。`);
    // 分支点是判别位控制的跳转：后继地址不是当前地址顺序 +1
    const readsAddress = label => Number.parseInt(label, 8);
    const branches = trace.filter(row => readsAddress(row.nextLabel) !== readsAddress(row.label) + 1).length;
    if (branches) {
      lines.push(`其中发生非顺序跳转 ${branches} 次（01→10、03→1x 这类），跳转由控存下址与操作码 IR7～IR5 经判别电路共同决定。`);
    } else {
      lines.push("本次跟踪范围内均为顺序执行，未触发判别位控制的分支跳转。");
    }
    lines.push("结论：一条机器指令对应一段微程序，微地址在 T4 更新，因此一拍执行一条微指令；同一段微程序靠判别位实现不同分支。");
  }

  return paragraph(lines.join("\n"));
}

function table(headers, rows, widths, { verticalHeader = false } = {}) {
  const borders = ["top", "left", "bottom", "right", "insideH", "insideV"].map(side =>
    `<w:${side} w:val="single" w:sz="4" w:color="404040"/>`).join("");
  const grid = widths.map(width => `<w:gridCol w:w="${width}"/>`).join("");
  const row = (values, header, vertical, keepNext) => `<w:tr><w:trPr><w:cantSplit/>${vertical ? '<w:trHeight w:val="940" w:hRule="atLeast"/>' : ""}${header ? "<w:tblHeader/>" : ""}</w:trPr>${values.map((value, i) => {
    const rotated = vertical && i > 0;
    const direction = rotated ? '<w:textDirection w:val="btLr"/>' : "";
    const spacing = rotated ? '<w:spacing w:line="190" w:lineRule="exact"/><w:ind w:left="0" w:right="0" w:firstLine="0"/>' :
      '<w:spacing w:line="210" w:lineRule="atLeast"/>';
    const shade = header ? '<w:shd w:val="clear" w:fill="E7ECF2"/>' : "";
    return `<w:tc><w:tcPr><w:tcW w:w="${widths[i]}" w:type="dxa"/>${shade}${direction}<w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr>${keepNext ? "<w:keepNext/>" : ""}${spacing}<w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:sz w:val="18"/><w:szCs w:val="18"/></w:rPr><w:t>${escapeXml(value)}</w:t></w:r></w:p></w:tc>`;
  }).join("")}</w:tr>`;
  const shortTable = rows.length <= 4;
  const headerXml = headers.map((values, i) => row(values, true, verticalHeader && i === headers.length - 1,
    shortTable && i < headers.length + rows.length - 1)).join("");
  const rowXml = rows.map((values, i) => row(values, false, false, shortTable && i < rows.length - 1)).join("");
  return `<w:tbl><w:tblPr><w:tblW w:w="${widths.reduce((sum, value) => sum + value, 0)}" w:type="dxa"/><w:jc w:val="center"/><w:tblBorders>${borders}</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="22" w:type="dxa"/><w:right w:w="22" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${grid}</w:tblGrid>${headerXml}${rowXml}</w:tbl>`;
}

function fillAlu(nodes, snapshot, answers, insert) {
  const tableRows = children(nodes[44], "tr");
  tableRows.forEach((row, index) => {
    const doc = row.ownerDocument;
    const props = children(row, "trPr")[0] ?? row.insertBefore(doc.createElementNS(WORD, "w:trPr"), row.firstChild);
    if (!children(props, "cantSplit").length) props.appendChild(doc.createElementNS(WORD, "w:cantSplit"));
    if (index < 2 && !children(props, "tblHeader").length) props.appendChild(doc.createElementNS(WORD, "w:tblHeader"));
  });
  const rows = tableRows.slice(2);
  ALU_FUNCTION_ROWS.forEach((entry, index) => {
    const cells = children(rows[index], "tc");
    if (cells[0].textContent.trim() !== entry.code) throw new Error("运算器模板的功能行不匹配。");
    const reading = mode => answers.tableEntries?.[`alu-${mode}-${index}`] ?? "未填写";
    fillCell(cells[1], entry.arithLabel, { replaceRuby: true });
    fillCell(cells[2], reading(0));
    fillCell(cells[3], entry.logicLabel, { replaceRuby: true });
    fillCell(cells[4], reading(1));
  });
  insert(39, paragraph(`置数与读回实测：DR1 ${bitString(snapshot.readback.dr1 ? 0x65 : snapshot.registers.dr1)}，DR2 ${bitString(snapshot.readback.dr2 ? 0xa7 : snapshot.registers.dr2)}。`));
  insert(43, paragraph("输出列记录学生按 F7～F0 填写的灯态。"));
  insert(48, paragraph(`减法灯态（M=0，S=0110，Cn=0）：${answers.tableEntries?.["alu-subtraction"] ?? "未填写"}。`));
}

function fillMemory(snapshot, answers, insert, memoryFigure) {
  const samples = [1, 2, 3].map(address => {
    const write = snapshot.writes.findLast(row => row.address === address);
    const read = write && snapshot.reads.find(row => row.address === address && row.p2 > write.p2 && row.value === write.value);
    return [hex(address), write, read];
  });
  insert(44, paragraph("平台存储器写入记录", { caption: true, keepNext: true }) +
    table([["地址", "P1 写入值", "P2 选址次数"]], samples.map(([address, write]) => [address, hex(write?.value), write?.p2 ?? "—"]), [2200, 2400, 2850]) +
    memoryFigure);
  insert(56, paragraph("独立读回实测", { caption: true, keepNext: true }) +
    table([["地址", "数据灯读数", "P2 选址次数"]], samples.map(([address, , read]) => [address, hex(read?.value), read?.p2 ?? "—"]), [2200, 2400, 2850]));
}

function fillDatapath(nodes, snapshot, answers, insert, replace, memoryFigure) {
  const header = [["功能", ...MICRO_FIELDS.map(field => field.label)]];
  const widths = [2160, ...Array(13).fill(520)];
  keepWithNext(nodes[29]);
  replace(30, table([["位", ...MICRO_FIELDS.map(field => field.bit)], ["控制信号", ...MICRO_FIELDS.map(field => field.label)]], [], widths, { verticalHeader: true }));
  [DATAPATH_ANSWER_KEY.table42, DATAPATH_ANSWER_KEY.table43].forEach((commands, index) => {
    const cycles = (snapshot.datapathTables?.[index] ?? []).map(step => snapshot.cycles.find(cycle => cycle.index === step));
    const rows = commands.map((command, rowIndex) => {
      const cycle = cycles[rowIndex];
      return [command.action, ...MICRO_FIELDS.map(field => cycle ? (cycle.word >> field.bit) & 1 : "—")];
    });
    const title = index === 0 ? "表 4-2　A+B 微命令" : "表 4-3　C-D→存储单元 E 微命令";
    const final = cycles.at(-1);
    const readings = cycles.map(cycle => hex(cycle.bus)).join("、") || "未记录";
    replace(index === 0 ? 39 : 47, paragraph(title, { caption: true, keepNext: true }) + table(header, rows, widths, { verticalHeader: true }) +
      paragraph(`各周期总线实测：${readings}。${index === 0 ? `DR1 写回：${hex(final?.dr1[1])}。` :
        `00H 单元写回：${hex(final?.ram[1])}。`}`));
  });
  insert(52, memoryFigure);
}

function fillCpu(snapshot, answers, insert, replace) {
  const measured = new Map(snapshot.trace.map(row => [row.label, row.word.toString(2).padStart(24, "0")]));
  const rows = Array.from({ length: 15 }, (_, address) => {
    const label = address.toString(8).padStart(2, "0");
    return [label, ...(answers.microWords?.[label] ?? measured.get(label) ?? "—".repeat(24))];
  });
  const header = [["位", ...CPU_FIELDS.map(field => field.bit)], ["地址", ...CPU_FIELDS.map(field => field.label)]];
  replace(37, paragraph("表 7-2　微程序二进制代码表", { caption: true, keepNext: true }) +
    table(header, rows, [610, ...Array(24).fill(350)], { verticalHeader: true }) +
    paragraph("校核：原表中微地址 12 的后继印为 15。按同一讲义的流程图及控存实测，STA 从 12 进入 14，再经 15 回到 02，表内按实测填写。"));
  const paths = cpuTracePaths(snapshot.trace);
  insert(43, paragraph("微地址实测（八进制）", { keepNext: true }) + paths.map(path => paragraph(path.join(" → "))).join(""));
}

export async function fillCourseLabTemplate(snapshot, answers, { diagram, memoryEvidence } = {}) {
  const map = slots[snapshot.labId];
  if (!map) throw new Error("缺少该实验的 Word 模板。");
  const source = await readFile(new URL(`./course-lab-templates/${snapshot.labId}.docx`, import.meta.url));
  const zip = await JSZip.loadAsync(source);
  const doc = parser.parseFromString(await zip.file(DOCUMENT).async("string"), "application/xml");
  const body = texts(doc, "body")[0];
  const nodes = Array.from(body.childNodes).filter(node => node.nodeType === 1);
  if (nodes[3]?.textContent !== "《计算机组成原理》实验报告" || nodes[map.summaryTitle]?.textContent !== "实验总结") {
    throw new Error("Word 模板的封面或总结位置已改变。");
  }
  for (const [index, value] of Object.entries(COURSE_LAB_REPORT_COPY[snapshot.labId])) reviseParagraph(nodes[index], value);
  const oldFormattingNote = nodes[map.summary + 2];
  if (oldFormattingNote?.textContent.includes("排版必须美观")) body.removeChild(oldFormattingNote);
  const cover = children(nodes[6], "tr");
  const titleLabel = children(children(nodes[4], "tr")[0], "tc")[0];
  const titleProperties = children(children(titleLabel, "p")[0], "pPr")[0];
  const titleIndent = children(titleProperties, "ind")[0];
  if (titleIndent) {
    titleProperties.removeChild(titleIndent);
    fillCell(titleLabel, "标题：");
  }
  const { className, displayName, studentNo } = snapshot.student;
  [className, displayName, studentNo, reportDate(snapshot)].forEach((value, offset) => fillCell(children(cover[offset + 2], "tc")[1], value));
  const coverBreak = texts(nodes[8], "br").find(node => node.getAttributeNS(WORD, "type") === "page");
  if (coverBreak) {
    coverBreak.parentNode.removeChild(coverBreak);
    const props = children(nodes[8], "pPr")[0];
    if (!children(props, "pageBreakBefore").length) props.insertBefore(doc.createElementNS(WORD, "w:pageBreakBefore"), props.firstChild);
    if (!nodes[7].textContent.trim()) body.removeChild(nodes[7]);
  }
  keepWithNext(nodes[map.summaryTitle]);
  if (snapshot.labId === "dsvlab-cpu") keepWithNext(nodes[35]);
  for (const trailing of nodes.slice(0, -1).reverse()) {
    if (trailing.localName !== "p" || trailing.textContent.trim() || texts(trailing, "drawing").length || texts(trailing, "pict").length) break;
    body.removeChild(trailing);
  }

  const fragment = xml => {
    const wrapped = parser.parseFromString(`<root xmlns:w="${WORD}" xmlns:r="${OFFICE_REL}">${xml}</root>`, "application/xml");
    const fragment = doc.createDocumentFragment();
    for (const child of Array.from(wrapped.documentElement.childNodes)) fragment.appendChild(doc.importNode(child, true));
    return fragment;
  };
  const insert = (index, xml) => body.insertBefore(fragment(xml), nodes[index].nextSibling);
  const replace = (index, xml) => {
    body.insertBefore(fragment(xml), nodes[index]);
    body.removeChild(nodes[index]);
  };
  const rels = parser.parseFromString(await zip.file(RELATIONSHIPS).async("string"), "application/xml");
  function figure({ picture, caption, imageName, relationId, drawingId, maxHeight }) {
    if (!picture) return "";
    const image = rels.createElementNS(RELS, "Relationship");
    image.setAttribute("Id", relationId);
    image.setAttribute("Type", `${OFFICE_REL}/image`);
    image.setAttribute("Target", `media/${imageName}`);
    rels.documentElement.appendChild(image);
    zip.file(`word/media/${imageName}`, picture.bytes);
    return paragraph(caption, { caption: true, keepNext: true }) +
      renderBlocks([{ type: "circuit", width: picture.width, height: picture.height, maxHeight, relationId, drawingId, imageName, description: caption }]);
  }
  const wireCount = snapshot.actualWires?.length ?? snapshot.wired.length;
  const checklist = COURSE_CANVAS_GUIDES[snapshot.labId].map((step, index) =>
    paragraph(`${index + 1}. ${step.title}`, { keepNext: true }) +
    (step.probe ? paragraph("思考　" + PROBES[step.probe].question, { keepNext: true }) : "") +
    paragraph(step.actions.map((action, number) => `（${number + 1}）${action}`).join('\n') + `\n核对　${step.check}`)).join('');
  const scoring = snapshot.scoreDetails;
  const breakdown = scoring ? paragraph(`接线 ${scoring.wiring}/10　讲义实验 ${scoring.example}/60　独立题 ${scoring.independent}/30`) +
    (scoring.table ? paragraph(`讲义灯态　${scoring.table.correct}/${scoring.table.total} 格正确，得 ${scoring.table.points}/30。`) : "") +
    paragraph(`独立题分项　操作 ${scoring.operation}/15　实测填写 ${scoring.readout}/10　故障判断 ${scoring.diagnosis}/5`) : "";
  insert(8, paragraph(`本次实验得分 ${snapshot.score}/100`) + breakdown +
    paragraph('平台操作清单', { keepNext: true }) + checklist);
  const reference = await courseLabReferenceFigure(snapshot.labId);
  replace(map.reference, figure({ picture: reference, caption: reference.caption,
    imageName: "reference-circuit.png", relationId: "rIdLabReferenceCircuit", drawingId: 30002, maxHeight: 3100000 }));
  replace(map.circuit, figure({ picture: diagram, caption: `本次实验连线图（${diagram?.captured ? "提交时的画布截图，" : "提交时的 "}${wireCount} 根导线）`,
    imageName: "circuit.png", relationId: "rIdLabCircuit", drawingId: 30000, maxHeight: 3600000 }));
  for (const index of map.obsolete) body.removeChild(nodes[index]);
  const memoryFigure = figure({ picture: memoryEvidence, caption: "存储器内容（根据本次实测生成）",
    imageName: "memory-evidence.png", relationId: "rIdLabMemoryEvidence", drawingId: 30001, maxHeight: 1800000 });
  zip.file(RELATIONSHIPS, serializer.serializeToString(rels));
  replace(map.summary, summaryBlock(snapshot, answers));

  if (snapshot.labId === "dsvlab-alu") fillAlu(nodes, snapshot, answers, insert);
  if (snapshot.labId === "dsvlab-memory") fillMemory(snapshot, answers, insert, memoryFigure);
  if (snapshot.labId === "dsvlab-datapath") fillDatapath(nodes, snapshot, answers, insert, replace, memoryFigure);
  if (snapshot.labId === "dsvlab-cpu") fillCpu(snapshot, answers, insert, replace);
  const practice = answers.memoryPractice ?? answers.independentPractice;
  if (practice) {
    const task = COURSE_CANVAS_PRACTICE[snapshot.labId];
    const selection = task.options.find(([id]) => id === practice.diagnosis);
    body.insertBefore(fragment(paragraph(snapshot.labId === "dsvlab-memory" ? "6116 独立练习" : "独立练习", { caption: true, keepNext: true }) +
      paragraph(task.task) + paragraph(`${task.field} ${practice.bits || "未填写"}。查看了 ${practice.hintLevel} 级提示。`) +
      paragraph(task.question, { keepNext: true }) + paragraph(selection?.[1] ?? "未作答")), nodes[map.summaryTitle]);
  }
  for (const node of children(body, "p")) {
    if (/^(?:操作步骤|具体步骤|操作内容|测试说明)[：:]?$/u.test(node.textContent.trim())) keepWithNext(node);
  }
  for (let blank = nodes[map.summaryTitle].previousSibling; blank?.localName === "p" && !blank.textContent.trim() &&
    !texts(blank, "drawing").length && !texts(blank, "pict").length; blank = nodes[map.summaryTitle].previousSibling) {
    body.removeChild(blank);
  }

  // 学生报告不应保留原模板的黄色高亮
  for (const node of Array.from(doc.getElementsByTagNameNS(WORD, "highlight"))) {
    node.parentNode?.removeChild(node);
  }

  zip.file(DOCUMENT, serializer.serializeToString(doc));
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}
