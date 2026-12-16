import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import Database from "better-sqlite3";
import test from "node:test";
import JSZip from "jszip";
import { DOMParser } from "@xmldom/xmldom";
import { createClass, createUser, migrate, openDatabase } from "./db.js";
import { createCourseLabReportService } from "./courseLabReportService.js";
import { courseLabOf } from "../src/labs/labCatalog.js";
import { aluSubtractionObserved, aluSubtractionSentence, compareAluSubtraction } from "./courseLabTemplate.js";

test("讲义报告按原模板填入实测，原子保存成绩与 Word，重试返回同一条记录", async () => {
  const db = openDatabase(":memory:");
  try {
    migrate(db);
    const teacher = createUser(db, { username: "teach", displayName: "教师", role: "teacher", passwordHash: "unused" });
    const student = createUser(db, { username: "2026001", displayName: "测试学生", role: "student", passwordHash: "unused" });
    const courseClass = createClass(db, teacher.id, "测试班");
    db.prepare("INSERT INTO class_members (class_id, student_id) VALUES (?, ?)").run(courseClass.id, student.id);
    const service = createCourseLabReportService({ db });
    const labId = "dsvlab-memory";
    const request = { labId, submissionId: "sample-memory-run", answers: {} };
    assert.deepEqual(service.getStudentContext(student.id, labId).submissionClass, { id: courseClass.id, name: "测试班" });
    await assert.rejects(() => service.submitReport({ studentId: student.id, ...request, actions: [], score: 100, passed: true }), error => error.status === 422);
    const actions = courseLabOf(labId).wires.map(wire => ({ type: "wire", id: wire.id }));
    const overview = () => service.classReportOverview({ classId: courseClass.id, ownsClass: () => true });
    const sync = (steps, completedFields = [false]) =>
      service.saveProgress({ studentId: student.id, labId, actions: steps, completedFields });
    assert.deepEqual(overview().students.map(row => row.id), [student.id]);
    assert.deepEqual(overview().progress, []);
    assert.throws(() => service.classReportOverview({ classId: courseClass.id, ownsClass: () => false }), { status: 404 });
    assert.throws(() => service.saveProgress({ studentId: student.id, labId, classId: -1, actions: [], completedFields: [] }), { status: 404 });
    assert.throws(() => sync([], ["草稿原文"]), { status: 400 });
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
    sync(actions, [false]);
    assert.equal(overview().progress[0].stage, "writing");
    assert.equal(overview().progress[0].filled, 0);
    sync(actions, [true]);
    assert.equal(overview().progress[0].stage, "ready");
    const legacy = db.prepare(`INSERT INTO course_lab_reports
      (student_id, class_id, lab_id, filename, size, score, passed, content, request_id, request_hash)
      VALUES (?, ?, ?, '旧版报告.pdf', 3, 100, 1, ?, ?, 'legacy')`)
      .run(student.id, courseClass.id, labId, Buffer.from("old"), `pdf-v3:${request.submissionId}`);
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
    assert.equal(service.readReport({ reportId: legacy.lastInsertRowid, userId: student.id, role: "student" }).filename, "旧版报告.pdf");
    assert.equal(first.report.filename, "2026001-测试学生-02-双端口存储器.docx");
    const zip = await JSZip.loadAsync(content);
    const xml = await zip.file("word/document.xml").async("string");
    const text = new DOMParser().parseFromString(xml, "application/xml").documentElement.textContent;
    for (const expected of ["《计算机组成原理》实验报告", "2026001", "测试班", "11H", "12H", "13H", "独立读回实测", "本次实验连线图", "存储器内容（根据本次实测生成）", "查看存储器", "提交并导出 Word", "本次实验得分 100/100"]) assert.ok(text.includes(expected), expected);
    assert.doesNotMatch(text, /多思|存储器芯片读写|选A|截图留存|完成实验报告完成实验报告|排版必须美观/);
    assert.ok(zip.file("word/header1.xml"));
    assert.ok(text.includes("6116 选址、写入与读出信号流图"));
    assert.ok(zip.file("word/media/reference-circuit.png"));
    assert.ok(zip.file("word/media/circuit.png"));
    assert.ok(zip.file("word/media/memory-evidence.png"));

    // A26 使用合成班级副本保留旧 PDF、已交 Word 和下一次未完成接线。
    sync(actions.slice(0, 1));
    const snapshot = database => ({
      reports: database.prepare("SELECT id, filename, score, content FROM course_lab_reports ORDER BY id")
        .all().map(({ content, ...row }) => ({ ...row, sha256: createHash("sha256").update(content).digest("hex") })),
      attempts: database.prepare("SELECT count(*) AS count FROM challenge_attempts").get().count,
      progress: database.prepare("SELECT * FROM course_lab_progress").all(),
    });
    const before = snapshot(db);
    assert.equal(before.reports.length, 2);
    assert.equal(before.progress[0].wired, 1);
    const copy = new Database(db.serialize());
    try {
      for (let pass = 1; pass <= 2; pass++) {
        migrate(copy);
        assert.deepEqual(snapshot(copy), before, `第 ${pass} 次迁移后保留报告、成绩与未完成进度`);
      }
    } finally {
      copy.close();
    }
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
    const request = { studentId: student.id, labId: "dsvlab-memory", actions: [], completedFields: [false] };
    assert.equal(service.getStudentContext(student.id, request.labId).submissionClass, null);
    assert.throws(() => service.saveProgress({ ...request, completedFields: [] }), { status: 400 });

    const first = createClass(db, teacher.id, "一班");
    const second = createClass(db, teacher.id, "二班");
    const enroll = db.prepare("INSERT INTO class_members (class_id, student_id) VALUES (?, ?)");
    enroll.run(first.id, student.id);
    enroll.run(second.id, student.id);
    assert.equal(service.getStudentContext(student.id, request.labId).submissionClass, null);
    assert.throws(() => service.saveProgress({ ...request, classId: first.id }), { status: 409 });
    await assert.rejects(service.submitReport({
      ...request, classId: first.id, submissionId: "multiple-classes", answers: {},
    }), { status: 409 });

    db.prepare("UPDATE classes SET status='archived' WHERE id=?").run(first.id);
    assert.deepEqual(service.getStudentContext(student.id, request.labId).submissionClass, { id: second.id, name: "二班" });
    assert.doesNotThrow(() => service.saveProgress(request));
    assert.throws(() => service.saveProgress({ ...request, classId: first.id }), { status: 404 });
  } finally {
    db.close();
  }
});

test("演示副本不能把真实学生变成多班级账号", async () => {
  const db = openDatabase(":memory:");
  try {
    migrate(db);
    const teacher = createUser(db, { username: "teach", displayName: "教师", role: "teacher", passwordHash: "unused" });
    const student = createUser(db, { username: "2026001", displayName: "测试学生", role: "student", passwordHash: "unused" });
    const real = createClass(db, teacher.id, "计组一班");
    const copy = createClass(db, teacher.id, "计组一班（演示副本）");
    const enroll = db.prepare("INSERT INTO class_members (class_id, student_id) VALUES (?, ?)");
    enroll.run(real.id, student.id);
    enroll.run(copy.id, student.id);
    const service = createCourseLabReportService({ db });
    const context = service.getStudentContext(student.id, "dsvlab-memory");
    assert.deepEqual(context.classes, [{ id: real.id, name: "计组一班" }]);
    assert.deepEqual(context.submissionClass, { id: real.id, name: "计组一班" });
    assert.doesNotThrow(() => service.saveProgress({
      studentId: student.id, labId: "dsvlab-memory", actions: [], completedFields: [false],
    }));

    // 只属于演示副本的账号仍然按副本判定，不会被这条规则挤成“无班级”。
    db.prepare("DELETE FROM class_members WHERE student_id=? AND class_id=?").run(student.id, real.id);
    assert.deepEqual(service.getStudentContext(student.id, "dsvlab-memory").submissionClass,
      { id: copy.id, name: "计组一班（演示副本）" });
  } finally {
    db.close();
  }
});

/* ── A03　实验一 Word 不把手填值写成采样值 ──────────────────────
 * 反例（巡检 01 §2 P0）：减法格填 00000000，服务归档 59 分未通过，
 * 解包文档却出现「实测灯态 00000000」并宣称与 BEH 一致。
 * 先把纯函数的四种情形钉住，再用真实服务跑一次端到端。 */

test("A03-1 减法三值比较：实测与抄录不符时不得声称一致", () => {
  const mismatch = compareAluSubtraction({ observed: "10111110", entered: "00000000" });
  assert.equal(mismatch.observed, "10111110", "实测值来自画布采样");
  assert.equal(mismatch.entered, "00000000", "抄录值来自学生填写");
  assert.equal(mismatch.expected, "10111110");
  assert.equal(mismatch.matchesObservation, false);
  assert.equal(mismatch.matchesTheory, false);

  const sentence = aluSubtractionSentence(mismatch);
  assert.match(sentence, /画布实测 10111110/);
  assert.match(sentence, /你记录的是 00000000/);
  assert.match(sentence, /两者不同/);
  assert.ok(!/结果一致/.test(sentence), "不符时不得写“结果一致”");
  assert.ok(!/BEH/.test(sentence), "不符时不得把学生填的值解释成 BEH");
});

test("A03-2 三值一致时才给出补码结论", () => {
  const same = compareAluSubtraction({ observed: "10111110", entered: "10111110" });
  assert.equal(same.matchesObservation, true);
  assert.equal(same.matchesTheory, true);
  const sentence = aluSubtractionSentence(same);
  assert.match(sentence, /BEH/);
  assert.match(sentence, /结果一致/);
});

test("A03-3 缺实测或缺填写都有明确交代，不编造位串", () => {
  const noSample = compareAluSubtraction({ observed: null, entered: "00000000" });
  assert.equal(noSample.observed, null);
  assert.match(aluSubtractionSentence(noSample), /未采集到画布实测/);

  const noEntered = compareAluSubtraction({ observed: "10111110", entered: "" });
  assert.equal(noEntered.entered, null);
  assert.match(aluSubtractionSentence(noEntered), /未填写/);

  // 0 是合法采样值，不能被当成「没有数据」
  assert.equal(aluSubtractionObserved({ subtraction: 0 }), "00000000");
  assert.equal(aluSubtractionObserved({ subtraction: 190 }), "10111110");
  assert.equal(aluSubtractionObserved({ subtraction: null }), null);
  assert.equal(aluSubtractionObserved({}), null);
  assert.equal(aluSubtractionObserved({ subtraction: -1 }), null);
  assert.equal(aluSubtractionObserved({ subtraction: 256 }), null);
});

test("A03-4 实测与抄录相同但偏离理论值时，提示核对置数", () => {
  const drift = compareAluSubtraction({ observed: "00000000", entered: "00000000" });
  assert.equal(drift.matchesObservation, true);
  assert.equal(drift.matchesTheory, false);
  const sentence = aluSubtractionSentence(drift);
  assert.match(sentence, /与理论值 10111110 不同/);
  assert.ok(!/结果一致/.test(sentence));
});

test("A03-5 真实服务：未通过画布校验的提交被 422 拒绝，不产出误导性报告", async () => {
  const db = openDatabase(":memory:");
  try {
    migrate(db);
    const teacher = createUser(db, { username: "teach", displayName: "教师", role: "teacher", passwordHash: "unused" });
    const student = createUser(db, { username: "2026009", displayName: "学生", role: "student", passwordHash: "unused" });
    const courseClass = createClass(db, teacher.id, "报告班");
    db.prepare("INSERT INTO class_members (class_id, student_id) VALUES (?, ?)").run(courseClass.id, student.id);
    const service = createCourseLabReportService({ db });
    const labId = "dsvlab-alu";
    const lab = courseLabOf(labId);
    const actions = lab.wires.map(wire => ({ type: "wire", id: wire.id }));
    const answers = {
      principle: "按讲义完成。",
      summary: "本次观察到减法由加补码实现。",
      tableEntries: Object.fromEntries(
        ["alu-0-0","alu-0-1","alu-0-2","alu-0-3","alu-0-4","alu-0-5","alu-0-6","alu-0-7",
         "alu-1-0","alu-1-1","alu-1-2","alu-1-3","alu-1-4","alu-1-5","alu-1-6","alu-1-7"]
          .map(key => [key, "00000000"]).concat([["alu-subtraction", "00000000"]]),
      ),
    };
    // 只连线、没做置数与读回：画布校验不通过，服务必须拒绝，而不是生成一份写着“一致”的报告
    const outcome = await service
      .submitReport({ studentId: student.id, labId, submissionId: "a03-wrong", answers, actions })
      .then(() => null, error => error);
    assert.ok(outcome, "未通过画布校验的提交必须被拒绝");
    assert.equal(outcome.status, 422);
    const reports = service.classReportOverview({ classId: courseClass.id, ownsClass: () => true }).reports;
    assert.equal(reports.length, 0, "被拒绝的提交不得留下归档报告");
  } finally { db.close(); }
});
