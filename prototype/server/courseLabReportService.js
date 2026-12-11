import { createHash } from "node:crypto";
import sharp from "sharp";
import { getStudentProgress, recordStudentAttempt } from "./db.js";
import { CPU_REPORT_EXPLANATIONS, CPU_REPORT_ROWS, replayCourseLab } from "../src/labs/courseLabReplay.js";
import { buildLabSnapshot, reportFileName } from "../src/labs/labReport.js";
import { escapeXml } from "../src/shared/docxBuilder.js";
import { courseLabOf } from "../src/labs/labCatalog.js";
import { bitString, hex8 } from "../src/labs/chips.js";
import { courseCanvasMeasurements, courseCanvasProgress, replayCourseCanvas } from "../src/labs/freeform/courseCanvas.js";
import { ALU_REPORT_KEYS, courseWorksheet, mismatchedWorksheetCells } from "../src/labs/freeform/courseWorksheet.js";
import { COURSE_CANVAS_PRACTICE, gradeCourseCanvas } from "../src/labs/freeform/courseCanvasPractice.js";
import { fillCourseLabTemplate } from "./courseLabTemplate.js";
import { renderCourseLabPdf } from "./courseLabPdf.js";

const error = (status, message) => Object.assign(new Error(message), { status });
const notFound = () => error(404, "报告不存在");

function answerText(value) {
  if (typeof value !== "string" || !value.trim() || value.length > 3000) {
    throw error(400, "请填写报告中的所有说明，每项不超过 3000 字。");
  }
  return value.trim();
}

async function circuitDiagram(lab, snapshot) {
  const width = 1100;
  const height = 44 + 60 * snapshot.wired.length;
  const wires = lab.wires.filter(wire => snapshot.wired.includes(wire.id)).map((wire, index) => {
    const y = 28 + index * 60;
    return `<g transform="translate(0 ${y})">
      <rect x="42" y="0" width="404" height="44" rx="6" fill="#ecf4fa" stroke="#5c7288"/>
      <rect x="654" y="0" width="404" height="44" rx="6" fill="#ecf4fa" stroke="#5c7288"/>
      <path d="M446 22H654M643 15L654 22L643 29" fill="none" stroke="#156d78" stroke-width="3"/>
      <text x="55" y="28">${escapeXml(wire.from)}</text><text x="667" y="28">${escapeXml(wire.to)}</text>
      <text x="530" y="18" fill="#1b4250">${index + 1}</text>
    </g>`;
  }).join("");
  const xml = `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="white"/><g fill="#142d3e" font-family="Noto Sans CJK SC, Microsoft YaHei, sans-serif" font-size="20">${wires}</g></svg>`;
  return { width, height, bytes: await sharp(Buffer.from(xml)).png().toBuffer() };
}

async function decodeBoardImage(value) {
  const invalid = () => error(400, "未能读取实际画布截图，请在最新版实验台重新提交。");
  if (typeof value !== "string" || value.length > 640000 || !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(value)) throw invalid();
  try {
    const image = sharp(Buffer.from(value.split(",")[1], "base64"), { limitInputPixels: 1800 * 1200 });
    const { format, width, height } = await image.metadata();
    if (format !== "jpeg" || !width || !height || width > 1800 || height > 1200) throw invalid();
    return { width, height, bytes: await image.png().toBuffer(), captured: true };
  } catch {
    throw invalid();
  }
}

async function memoryEvidenceDiagram(snapshot) {
  const addresses = snapshot.labId === "dsvlab-memory" ? [1, 2, 3] : [0];
  const width = 750;
  const height = 96 + addresses.length * 48;
  const rows = addresses.map((address, index) => {
    const value = snapshot.ram.find(cell => cell.address === address)?.value ?? 0;
    const y = 96 + 48 * index;
    return `<g transform="translate(0 ${y})"><rect width="${width}" height="48" fill="${index % 2 ? "#f4f7fb" : "#fff"}"/>
      <text x="48" y="32">${hex8(address)}H</text><text x="260" y="32">${hex8(value)}H</text><text x="491" y="32">${bitString(value)}</text></g>`;
  }).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <g fill="#17324a" font-family="Noto Sans CJK SC, Microsoft YaHei, sans-serif" font-size="24">
      <rect width="${width}" height="49" fill="#e5eef7"/><text x="23" y="33" font-weight="bold">RAM6116　实测存储内容</text>
      <rect y="49" width="${width}" height="47" fill="#f4f7fb"/>
      <text x="48" y="80">地址</text><text x="260" y="80">十六进制</text><text x="491" y="80">二进制</text>
      ${rows}</g><rect x="1" y="1" width="${width - 2}" height="${height - 2}" fill="none" stroke="#a8b9c9" stroke-width="2"/></svg>`;
  return { width, height, bytes: await sharp(Buffer.from(svg)).png().toBuffer() };
}

export function createCourseLabReportService({ db, renderPdf = renderCourseLabPdf }) {
  const classesFor = db.prepare(`SELECT c.id, c.name
    FROM class_members cm JOIN classes c ON c.id = cm.class_id
    WHERE cm.student_id = ? AND c.status = 'active' ORDER BY c.name, c.id`);
  const metadata = `id, lab_id AS labId, class_id AS classId, attempt_id AS attemptId, filename, size, score, passed,
    (SELECT json_extract(result_json, '$.scoreDetails') FROM challenge_attempts WHERE id=course_lab_reports.attempt_id) AS scoreDetailsJson`;
  const byRequest = db.prepare(`SELECT ${metadata}, request_hash AS requestHash FROM course_lab_reports WHERE student_id=? AND request_id=?`);
  const saveProgressRow = db.prepare(`INSERT INTO course_lab_progress
    (class_id, student_id, lab_id, stage, wired, wire_total, filled, field_total)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (class_id, student_id, lab_id) DO UPDATE SET
      stage=excluded.stage, wired=excluded.wired, wire_total=excluded.wire_total,
      filled=excluded.filled, field_total=excluded.field_total
    WHERE stage<>excluded.stage OR wired<>excluded.wired OR filled<>excluded.filled
      OR wire_total<>excluded.wire_total OR field_total<>excluded.field_total`);
  const reportFields = row => {
    const { requestHash, scoreDetailsJson, ...report } = row;
    return { ...report, passed: Boolean(report.passed), ...(scoreDetailsJson ? { scoreDetails: JSON.parse(scoreDetailsJson) } : {}) };
  };
  const dto = row => ({ ...reportFields(row), downloadUrl: `/api/course-lab-reports/${row.id}/file` });

  function requireSubmissionClass(classes, classId) {
    if (!classes.length) throw error(400, "请联系老师将账号加入授课班级。");
    if (classes.length > 1) throw error(409, "请联系老师确认唯一的授课班级。");
    if (classId != null && classId !== classes[0].id) throw notFound();
    return classes[0];
  }

  function getStudentContext(studentId, labId) {
    const user = db.prepare("SELECT username, display_name AS displayName FROM users WHERE id=? AND role='student'").get(studentId);
    if (!user) throw notFound();
    const latest = db.prepare(`SELECT ${metadata} FROM course_lab_reports
      WHERE student_id=? AND lab_id=? AND attempt_id IS NOT NULL ORDER BY id DESC LIMIT 1`).get(studentId, labId);
    const classes = classesFor.all(studentId);
    return { ...user, studentNo: user.username, classes, submissionClass: classes.length === 1 ? classes[0] : null, report: latest ? dto(latest) : null };
  }

  async function submitReport({ studentId, labId, classId, submissionId, actions, answers: input, surface, boardImage, activeMs }) {
    if (!/^[\w-]{8,80}$/.test(typeof submissionId === "string" ? submissionId : "")) {
      throw error(400, "缺少有效的提交编号。");
    }
    // A draft saved before the report layout changed can generate the current PDF with the same client submission ID.
    const archiveRequestId = `pdf-v3:${submissionId}`;
    const canvas = surface === "canvas" ? replayCourseCanvas(labId, actions) : null;
    const { lab, state, history, actions: normalizedActions } = canvas ? {
      lab: courseLabOf(labId), state: courseCanvasMeasurements(canvas), history: canvas.history, actions: canvas.actions,
    } : replayCourseLab(labId, actions);
    const answers = { principle: answerText(input?.principle), summary: answerText(input?.summary) };
    const practiceKey = labId === "dsvlab-memory" ? "memoryPractice" : "independentPractice";
    if (canvas && input?.[practiceKey] != null) {
      const task = COURSE_CANVAS_PRACTICE[labId];
      const { bits, explanation, hintLevel, diagnosis = "" } = input[practiceKey];
      if (!canvas.practiceStart || typeof bits !== "string" || bits.length > task.digits ||
          !(task.octal ? /^[0-7]*$/ : /^[01]*$/).test(bits) ||
          typeof explanation !== "string" || explanation.length > 300 || !Number.isInteger(hintLevel) ||
          hintLevel < 0 || hintLevel > task.hints.length ||
          (diagnosis !== "" && !task.options.some(([id]) => id === diagnosis))) {
        throw error(400, "独立题记录无效，请刷新后重试。");
      }
      answers[practiceKey] = { bits, explanation: explanation.trim(), hintLevel, ...(diagnosis ? { diagnosis } : {}) };
    }
    if (canvas && labId === "dsvlab-alu") {
      answers.tableEntries = Object.fromEntries(ALU_REPORT_KEYS.map(key => {
        const value = input?.tableEntries?.[key];
        if (typeof value !== "string" || !/^[01]{8}$/.test(value)) throw error(400, "运算器每个灯态必须填写 8 位二进制（0 或 1）。");
        return [key, value];
      }));
    }
    if (labId === "dsvlab-cpu") {
      answers.prediction = answerText(input?.prediction);
      if (canvas) {
        for (const field of Object.keys(CPU_REPORT_EXPLANATIONS)) answers[field] = answerText(input?.[field]);
      }
      answers.microWords = Object.fromEntries(CPU_REPORT_ROWS.map(address => {
        const bits = input?.microWords?.[address];
        if (typeof bits !== "string" || !/^[01]{24}$/.test(bits)) throw error(400, `请填写微地址 ${address} 的 24 位控制字。`);
        return [address, bits];
      }));
    }
    const hashForClass = id => createHash("sha256")
      .update(JSON.stringify([labId, id, normalizedActions, answers, ...(canvas ? ["canvas"] : [])])).digest("hex");
    function existingResult() {
      const row = byRequest.get(studentId, archiveRequestId);
      if (!row) return null;
      // Older reports could store the class supplied by the client or null.
      if ((classId != null && classId !== row.classId) ||
        (row.requestHash !== hashForClass(row.classId) && row.requestHash !== hashForClass(null))) {
        throw error(409, "该提交编号已存档，请刷新后重新提交修改。");
      }
      return { report: dto(row), progress: getStudentProgress(db, studentId), duplicate: true };
    }
    const existing = existingResult();
    if (existing) return existing;
    const context = getStudentContext(studentId, labId);
    const selectedClass = requireSubmissionClass(context.classes, classId);
    const requestHash = hashForClass(selectedClass.id);
    const verified = canvas && courseCanvasProgress(canvas);
    if (verified && !verified.passed) throw error(422, verified.errors.join(" "));
    if (canvas && ["dsvlab-memory", "dsvlab-datapath"].includes(labId)) {
      const [mismatch] = mismatchedWorksheetCells(courseWorksheet(labId, state), input?.tableEntries ?? {});
      if (mismatch) throw error(422, `${mismatch.label}与本次实测不一致。`);
    }
    if (canvas && labId === "dsvlab-cpu" && CPU_REPORT_ROWS.some(address =>
      answers.microWords[address] !== canvas.trace.find(row => row.label === address)?.word.toString(2).padStart(24, "0"))) {
      throw error(422, "表 7-2 中的控制字与本次画布实测不一致。");
    }
    const grade = canvas ? { passed: true, score: 100, structure: { errors: [] } } : lab.result(state);
    if (!grade.passed) throw error(422, grade.structure.errors.map(item => item.message).join(" "));
    const scoreDetails = canvas ? {
      ...gradeCourseCanvas(canvas, verified, answers),
      activeMs: Number.isInteger(activeMs) && activeMs >= 0 && activeMs <= 86400000 ? activeMs : null,
    } : null;
    if (scoreDetails) {
      grade.score = scoreDetails.total;
      grade.passed = grade.score >= 60;
      if (!grade.passed && scoreDetails.table) {
        grade.structure.errors.push({ message: `灯态填写正确 ${scoreDetails.table.correct}/${scoreDetails.table.total} 格。` });
      }
    }
    const student = { displayName: context.displayName, studentNo: context.studentNo, className: selectedClass.name };
    const snapshot = buildLabSnapshot(lab, state, { student, history });
    const [diagram, memoryEvidence] = await Promise.all([
      canvas ? decodeBoardImage(boardImage) : circuitDiagram(lab, snapshot),
      ["dsvlab-memory", "dsvlab-datapath"].includes(labId) ? memoryEvidenceDiagram(snapshot) : null,
    ]);
    const documentSnapshot = { ...snapshot, score: grade.score, scoreDetails };
    const filename = reportFileName(documentSnapshot, "pdf");
    const docx = await fillCourseLabTemplate(documentSnapshot, answers, { diagram, memoryEvidence });
    const pdf = await renderPdf(docx);

    return db.transaction(() => {
      const repeated = existingResult();
      if (repeated) return repeated;
      const currentClasses = classesFor.all(studentId);
      if (currentClasses.length !== 1 || currentClasses[0].id !== selectedClass.id) {
        throw error(409, "班级归属已变化，请刷新后提交。");
      }
      const progress = recordStudentAttempt(db, studentId, labId, {
        passed: grade.passed, score: grade.score, errors: grade.structure.errors,
        // This is the cumulative activity time for a draft. Keep it in the report
        // instead of adding it again to learning progress on every resubmission.
        elapsedMinutes: 0,
        mode: "course-lab", snapshot, answers, classId: selectedClass.id,
        ...(scoreDetails ? { scoreDetails } : {}),
      }, { inTransaction: true });
      const attempt = db.prepare("SELECT id FROM challenge_attempts WHERE student_id=? AND challenge_id=? ORDER BY id DESC LIMIT 1").get(studentId, labId);
      db.prepare(`INSERT INTO course_lab_reports
        (student_id, class_id, lab_id, filename, size, score, passed, content, attempt_id, request_id, request_hash)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        studentId, selectedClass.id, labId, filename, pdf.byteLength, grade.score, Number(grade.passed), pdf, attempt.id, archiveRequestId, requestHash,
      );
      return { report: dto(byRequest.get(studentId, archiveRequestId)), progress, duplicate: false };
    })();
  }

  function listReports({ classId, ownsClass }) {
    if (!ownsClass(classId)) throw notFound();
    const rows = db.prepare(`SELECT r.id, r.lab_id AS labId, r.filename, r.size, r.score, r.passed,
        r.attempt_id AS attemptId, r.created_at AS createdAt, r.student_id AS studentId, u.display_name AS studentName, u.username,
        json_extract(a.result_json, '$.scoreDetails') AS scoreDetailsJson
      FROM course_lab_reports r JOIN users u ON u.id = r.student_id
      LEFT JOIN challenge_attempts a ON a.id = r.attempt_id
      WHERE r.class_id = ? OR (r.attempt_id IS NULL AND r.class_id IS NULL AND EXISTS
        (SELECT 1 FROM class_members cm WHERE cm.student_id=r.student_id AND cm.class_id=?))
      ORDER BY r.id DESC`).all(classId, classId);
    const seen = new Set();
    return rows.filter(row => {
      const key = `${row.studentId}:${row.labId}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).map(reportFields);
  }

  function saveProgress({ studentId, labId, classId, actions, completedFields, surface }) {
    const { id: assignedClassId } = requireSubmissionClass(classesFor.all(studentId), classId);
    let fieldTotal = 2;
    if (labId === "dsvlab-cpu") fieldTotal += 1 + CPU_REPORT_ROWS.length + (surface === "canvas" ? Object.keys(CPU_REPORT_EXPLANATIONS).length : 0);
    if (surface === "canvas" && labId === "dsvlab-alu") fieldTotal += ALU_REPORT_KEYS.length;
    if (!Array.isArray(completedFields) || completedFields.length !== fieldTotal
      || completedFields.some(field => typeof field !== "boolean")) throw error(400, "报告填写进度无效。");
    const progress = surface === "canvas" ? courseCanvasProgress(replayCourseCanvas(labId, actions)) : null;
    const previous = progress ? null : replayCourseLab(labId, actions);
    const wired = progress?.connected ?? previous.state.wired.length;
    const wireTotal = progress?.total ?? previous.lab.wires.length;
    const filled = completedFields.filter(Boolean).length;
    if (!actions.length && !filled) {
      db.prepare("DELETE FROM course_lab_progress WHERE class_id=? AND student_id=? AND lab_id=?").run(assignedClassId, studentId, labId);
      return;
    }
    const passed = progress?.passed ?? previous.lab.result(previous.state).passed;
    const stage = passed ? (filled === fieldTotal ? "ready" : "writing")
      : wired < wireTotal ? "wiring" : "experiment";
    saveProgressRow.run(assignedClassId, studentId, labId, stage, wired, wireTotal, filled, fieldTotal);
  }

  function classReportOverview({ classId, ownsClass }) {
    const reports = listReports({ classId, ownsClass });
    const students = db.prepare(`SELECT u.id, u.display_name AS name, u.username
      FROM class_members cm JOIN users u ON u.id=cm.student_id
      WHERE cm.class_id=? ORDER BY u.username, u.id`).all(classId);
    const progress = db.prepare(`SELECT student_id AS studentId, lab_id AS labId, stage,
      wired, wire_total AS wireTotal, filled, field_total AS fieldTotal
      FROM course_lab_progress WHERE class_id=?`).all(classId);
    return { reports, students, progress };
  }

  function readReport({ reportId, userId, role, ownsClass }) {
    const row = db.prepare("SELECT student_id, class_id, filename, content FROM course_lab_reports WHERE id=?").get(reportId);
    if (!row) throw notFound();
    if (role === "teacher") {
      const allowed = row.class_id == null
        ? db.prepare("SELECT class_id FROM class_members WHERE student_id=?").all(row.student_id).some(item => ownsClass(item.class_id))
        : ownsClass(row.class_id);
      if (!allowed) throw notFound();
    } else if (row.student_id !== userId) {
      throw notFound();
    }
    return { filename: row.filename, content: row.content };
  }

  return { getStudentContext, submitReport, listReports, saveProgress, classReportOverview, readReport };
}
