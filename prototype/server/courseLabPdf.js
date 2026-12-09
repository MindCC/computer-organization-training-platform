import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const renderSlots = [Promise.resolve(), Promise.resolve()];
let nextSlot = 0;

async function convert(docx) {
  const directory = await mkdtemp(join(tmpdir(), "zcyl-course-lab-"));
  try {
    const input = join(directory, "report.docx");
    const profile = pathToFileURL(join(directory, "profile")).href;
    await writeFile(input, docx, { mode: 0o600 });
    await run(process.env.COURSE_LAB_SOFFICE || "soffice", [
      `-env:UserInstallation=${profile}`, "--headless", "--convert-to", "pdf:writer_pdf_Export",
      "--outdir", directory, input,
    ], { timeout: 45000, windowsHide: true });
    const pdf = await readFile(join(directory, "report.pdf"));
    if (pdf.subarray(0, 5).toString("ascii") !== "%PDF-") throw new Error("无效的 PDF 输出");
    return pdf;
  } catch (cause) {
    throw Object.assign(new Error("暂时无法生成 PDF，实验草稿已保留，请重试。", { cause }), { status: 503 });
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }
}

export function renderCourseLabPdf(docx) {
  const slot = nextSlot;
  nextSlot = (nextSlot + 1) % renderSlots.length;
  const result = renderSlots[slot].then(() => convert(docx));
  renderSlots[slot] = result.catch(() => {});
  return result;
}
