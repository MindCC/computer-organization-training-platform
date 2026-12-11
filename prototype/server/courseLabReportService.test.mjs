import assert from "node:assert/strict";
import test from "node:test";
import JSZip from "jszip";
import { DOMParser } from "@xmldom/xmldom";
import { createClass, createUser, migrate, openDatabase } from "./db.js";
import { createCourseLabReportService } from "./courseLabReportService.js";
import { courseLabOf } from "../src/labs/labCatalog.js";

test("讲义报告按原模板填入实测，原子保存成绩与 PDF，重试返回同一条记录", async () => {
  const db = openDatabase(":memory:");
  try {
    migrate(db);
    const teacher = createUser(db, { username: "teach", displayName: "教师", role: "teacher", passwordHash: "unused" });
    const student = createUser(db, { username: "2026001", displayName: "测试学生", role: "student", passwordHash: "unused" });
    const courseClass = createClass(db, teacher.id, "测试班");
    db.prepare("INSERT INTO class_members (class_id, student_id) VALUES (?, ?)").run(courseClass.id, student.id);
    let filledTemplate;
    const renderedPdf = Buffer.from("%PDF-1.7\ncourse lab test fixture");
    const service = createCourseLabReportService({ db, renderPdf: async docx => {
      assert.equal(filledTemplate, undefined, "重试不应重新生成 PDF");
      filledTemplate = docx;
      return renderedPdf;
    } });
    const labId = "dsvlab-memory";
    const request = { labId, submissionId: "sample-memory-run", answers: { principle: "地址先锁存", summary: "按地址读回" } };
    assert.deepEqual(service.getStudentContext(student.id, labId).submissionClass, { id: courseClass.id, name: "测试班" });
    await assert.rejects(() => service.submitReport({ studentId: student.id, ...request, actions: [], score: 100, passed: true }), error => error.status === 422);
    const actions = courseLabOf(labId).wires.map(wire => ({ type: "wire", id: wire.id }));
    const overview = () => service.classReportOverview({ classId: courseClass.id, ownsClass: () => true });
    const sync = (steps, completedFields = [false, false]) =>
      service.saveProgress({ studentId: student.id, labId, actions: steps, completedFields });
    assert.deepEqual(overview().students.map(row => row.id), [student.id]);
    assert.deepEqual(overview().progress, []);
    assert.throws(() => service.classReportOverview({ classId: courseClass.id, ownsClass: () => false }), { status: 404 });
    assert.throws(() => service.saveProgress({ studentId: student.id, labId, classId: -1, actions: [], completedFields: [] }), { status: 404 });
    assert.throws(() => sync([], ["草稿原文", false]), { status: 400 });
    for (const [steps, stage] of [[actions.slice(0, 1), "wiring"], [actions, "experiment"]]) {
      sync(steps);
      assert.equal(overview().progress[0].stage, stage);
      assert.equal(overview().progress[0].wired, steps.length);
      assert.equal(overview().reports.length, 0);
    }
    sync([]);
    assert.deepEqual(overview().progress, []);
    const control = (key, value) => actions.push({ type: "control", key, value });
    const switches = value => actions.push({ type: "switches", value });
    const pulse = name => actions.push({ type: "pulse", name });
    actions.push({ type: "power" });
    control("mr", 1);
    control("ldar", 1);
    for (const [address, value] of [[1, 17], [2, 18], [3, 19]]) {
      control("ce", 1); control("swBus", 0);
      switches(address); pulse("P2"); switches(value);
      control("ce", 0); control("we", 0); pulse("P1");
    }
    for (const address of [1, 2, 3]) {
      control("ce", 1); control("swBus", 0); switches(address); pulse("P2");
      control("swBus", 1); control("we", 1); control("ce", 0);
    }
    sync(actions, [true, false]);
    assert.equal(overview().progress[0].stage, "writing");
    assert.equal(overview().progress[0].filled, 1);
    sync(actions, [true, true]);
    assert.equal(overview().progress[0].stage, "ready");
    const legacy = db.prepare(`INSERT INTO course_lab_reports
      (student_id, class_id, lab_id, filename, size, score, passed, content, request_id, request_hash)
      VALUES (?, ?, ?, '旧版报告.docx', 3, 100, 1, ?, ?, 'legacy')`)
      .run(student.id, courseClass.id, labId, Buffer.from("old"), request.submissionId);
    const first = await service.submitReport({ studentId: student.id, ...request, actions });
    assert.equal(first.report.classId, courseClass.id);
    assert.notEqual(first.report.id, Number(legacy.lastInsertRowid));
    assert.equal(overview().reports[0].id, first.report.id);
    const retry = await service.submitReport({ studentId: student.id, ...request, actions, classId: courseClass.id });
    assert.equal(first.report.id, retry.report.id);
    assert.equal(first.report.score, 100);
    assert.equal(db.prepare("SELECT count(*) AS count FROM challenge_attempts").get().count, 1);
    const getReport = (ownsClass) => service.readReport({ reportId: first.report.id, userId: teacher.id, role: "teacher", ownsClass });
    assert.throws(() => getReport(() => false), { status: 404 });
    const content = getReport(id => id === courseClass.id).content;
    assert.deepEqual(content, service.readReport({ reportId: first.report.id, userId: student.id, role: "student" }).content);
    assert.deepEqual(content, renderedPdf);
    assert.equal(service.readReport({ reportId: legacy.lastInsertRowid, userId: student.id, role: "student" }).filename, "旧版报告.docx");
    assert.equal(first.report.filename, "2026001-测试学生-02-双端口存储器.pdf");
    const zip = await JSZip.loadAsync(filledTemplate);
    const xml = await zip.file("word/document.xml").async("string");
    const text = new DOMParser().parseFromString(xml, "application/xml").documentElement.textContent;
    for (const expected of ["《计算机组成原理》实验报告", "2026001", "测试班", "11H", "12H", "13H", "独立读回实测", "按地址读回", "本次实验连线图", "存储器内容（根据本次实测生成）", "查看存储器", "提交并导出 PDF", "本次实验得分 100/100"]) assert.ok(text.includes(expected), expected);
    assert.doesNotMatch(text, /多思|存储器芯片读写|选A|截图留存|完成实验报告完成实验报告|排版必须美观/);
    assert.ok(zip.file("word/header1.xml"));
    assert.ok(text.includes("6116 选址、写入与读出信号流图"));
    assert.ok(zip.file("word/media/reference-circuit.png"));
    assert.ok(zip.file("word/media/circuit.png"));
    assert.ok(zip.file("word/media/memory-evidence.png"));
  } finally {
    db.close();
  }
});

test("讲义实验只自动归入唯一的有效班级", async () => {
  const db = openDatabase(":memory:");
  try {
    migrate(db);
    const teacher = createUser(db, { username: "teach", displayName: "教师", role: "teacher", passwordHash: "unused" });
    const student = createUser(db, { username: "2026001", displayName: "测试学生", role: "student", passwordHash: "unused" });
    const service = createCourseLabReportService({ db });
    const request = { studentId: student.id, labId: "dsvlab-memory", actions: [], completedFields: [false, false] };
    assert.equal(service.getStudentContext(student.id, request.labId).submissionClass, null);
    assert.throws(() => service.saveProgress(request), { status: 400 });

    const first = createClass(db, teacher.id, "一班");
    const second = createClass(db, teacher.id, "二班");
    const enroll = db.prepare("INSERT INTO class_members (class_id, student_id) VALUES (?, ?)");
    enroll.run(first.id, student.id);
    enroll.run(second.id, student.id);
    assert.equal(service.getStudentContext(student.id, request.labId).submissionClass, null);
    assert.throws(() => service.saveProgress({ ...request, classId: first.id }), { status: 409 });
    await assert.rejects(service.submitReport({
      ...request, classId: first.id, submissionId: "multiple-classes", answers: { principle: "实验原理", summary: "实验总结" },
    }), { status: 409 });

    db.prepare("UPDATE classes SET status='archived' WHERE id=?").run(first.id);
    assert.deepEqual(service.getStudentContext(student.id, request.labId).submissionClass, { id: second.id, name: "二班" });
    assert.doesNotThrow(() => service.saveProgress(request));
    assert.throws(() => service.saveProgress({ ...request, classId: first.id }), { status: 404 });
  } finally {
    db.close();
  }
});
