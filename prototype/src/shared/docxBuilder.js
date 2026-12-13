/**
 * 极简 Word（.docx）生成器：只做课程实验报告用得到的排版。
 *
 * 不依赖外部服务，也不引入新的 npm 依赖——用已有的 jszip 拼 OOXML 包。
 * 支持的块：heading / paragraph / bullets / table / pagebreak。
 * 生成的文档在 Word、WPS、LibreOffice 中均可编辑。
 */
import JSZip from "jszip";

const contentTypes = (image) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${image ? '<Default Extension="png" ContentType="image/png"/>' : ""}<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`;

const ROOT_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;

const docRels = (image) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>${image ? '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/circuit.png"/>' : ""}</Relationships>`;

function drawing({ width, height, relationId = "rId2", drawingId = 1, maxHeight = Infinity, imageName = "circuit.png", description = "实验电路图" }) {
  const cx = Math.round(Math.min(5_500_000, maxHeight * width / height));
  const cy = Math.round(height / width * cx);
  return `<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${drawingId}" name="${escapeXml(imageName)}" descr="${escapeXml(description)}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="0" name="${escapeXml(imageName)}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${escapeXml(relationId)}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
}

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="宋体" w:cs="Times New Roman"/><w:sz w:val="21"/><w:szCs w:val="21"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:line="360" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:pPr><w:spacing w:before="240" w:after="120"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="32"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:pPr><w:spacing w:before="180" w:after="90"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:sz w:val="26"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:pPr><w:spacing w:before="120" w:after="60"/><w:outlineLvl w:val="2"/></w:pPr><w:rPr><w:b/><w:sz w:val="23"/></w:rPr></w:style><w:style w:type="table" w:styleId="Grid"><w:name w:val="Table Grid"/></w:style></w:styles>`;

const XML_ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" };

export function escapeXml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => XML_ESCAPES[char]);
}

function run(text, { bold = false, size = null } = {}) {
  const props = `${bold ? "<w:b/>" : ""}${size ? `<w:sz w:val="${size}"/><w:szCs w:val="${size}"/>` : ""}`;
  return `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ""}<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r>`;
}

function paragraph(text, { bold = false, align = null, size = null, style = null, keepNext = false } = {}) {
  const pr = `${style ? `<w:pStyle w:val="${style}"/>` : ""}${keepNext ? "<w:keepNext/>" : ""}${align ? `<w:jc w:val="${align}"/>` : ""}`;
  return `<w:p>${pr ? `<w:pPr>${pr}</w:pPr>` : ""}${run(text, { bold, size })}</w:p>`;
}

function tableCell(text, { bold = false, width = null } = {}) {
  const w = width ? `<w:tcW w:w="${width}" w:type="dxa"/>` : "";
  const shade = bold ? '<w:shd w:val="clear" w:color="auto" w:fill="E8EEF6"/>' : "";
  return `<w:tc><w:tcPr>${w}${shade}<w:vAlign w:val="center"/></w:tcPr><w:p><w:pPr><w:spacing w:line="240" w:lineRule="auto"/></w:pPr>${run(text, { bold, size: 18 })}</w:p></w:tc>`;
}

function table(head, rows, widths) {
  const columns = Math.max(head?.length ?? 0, ...rows.map((row) => row.length), 1);
  const columnWidths = widths?.length === columns ? widths : Array(columns).fill(Math.floor(9000 / columns));
  const border = '<w:tblBorders><w:top w:val="single" w:sz="6" w:color="7F7F7F"/><w:left w:val="single" w:sz="6" w:color="7F7F7F"/><w:bottom w:val="single" w:sz="6" w:color="7F7F7F"/><w:right w:val="single" w:sz="6" w:color="7F7F7F"/><w:insideH w:val="single" w:sz="4" w:color="A6A6A6"/><w:insideV w:val="single" w:sz="4" w:color="A6A6A6"/></w:tblBorders>';
  const headerRow = head?.length
    ? `<w:tr><w:trPr><w:tblHeader/></w:trPr>${head.map((cell, index) => tableCell(cell, { bold: true, width: columnWidths[index] })).join("")}</w:tr>`
    : "";
  const body = rows.map((row) => `<w:tr>${row.map((cell, index) => tableCell(cell, { width: columnWidths[index] })).join("")}</w:tr>`).join("");
  return `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/>${border}<w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>${columnWidths.map(width => `<w:gridCol w:w="${width}"/>`).join("")}</w:tblGrid>${headerRow}${body}</w:tbl>${paragraph("", {})}`;
}

/** blocks → document.xml 的 body 片段。 */
export function renderBlocks(blocks = []) {
  return blocks.map((block) => {
    switch (block?.type) {
      case "heading": {
        const level = Math.min(3, Math.max(1, block.level ?? 2));
        return paragraph(block.text ?? "", { style: `Heading${level}`, keepNext: true, bold: level === 1, size: level === 1 ? 34 : null });
      }
      case "title":
        return paragraph(block.text ?? "", { bold: true, align: "center", size: 40 });
      case "center":
        return paragraph(block.text ?? "", { align: "center" });
      case "paragraph":
        return paragraph(block.text ?? "");
      case "bullets":
        return (block.items ?? []).map((item) => paragraph(`· ${item}`)).join("");
      case "table":
        return table(block.head ?? [], block.rows ?? [], block.widths);
      case "pagebreak":
        return '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
      case "circuit":
        return drawing(block);
      default:
        return "";
    }
  }).join("");
}

function buildDocumentXml(blocks) {
  const body = renderBlocks(blocks);
  const section = '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1304" w:bottom="1440" w:left="1304" w:header="851" w:footer="992" w:gutter="0"/></w:sectPr>';
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>${body}${section}</w:body></w:document>`;
}

/** @returns {Promise<Uint8Array>} .docx 字节流 */
export async function buildDocx(blocks, { circuitImage } = {}) {
  const zip = new JSZip();
  zip.file("[Content_Types].xml", contentTypes(circuitImage));
  zip.file("_rels/.rels", ROOT_RELS);
  zip.file("word/_rels/document.xml.rels", docRels(circuitImage));
  zip.file("word/document.xml", buildDocumentXml(blocks));
  zip.file("word/styles.xml", STYLES);
  if (circuitImage) zip.file("word/media/circuit.png", circuitImage);
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}

/** 浏览器里直接触发生成并下载。 */
export async function downloadDocx(blocks, fileName) {
  const bytes = await buildDocx(blocks);
  const blob = new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName.endsWith(".docx") ? fileName : `${fileName}.docx`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  return blob.size;
}

/**
 * docx 字节流 → base64（分块拼接，避免大文件时 String.fromCharCode 参数过多）。
 * 服务端存档接口用这个把报告塞进一次 JSON 提交。
 */
export function bytesToBase64(bytes) {
  const chunk = 0x8000;
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(offset, offset + chunk));
  }
  return btoa(binary);
}
