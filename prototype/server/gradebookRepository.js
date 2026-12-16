/**
 * A22 · 成绩册仓储：草稿评分、确认、发布、撤回与审计，全部落库。
 *
 * 表结构：
 *   gradebook_records  每名学生一行（班级 + 学生唯一），保存五项分值、总分状态与发布状态
 *   gradebook_reports  N2 每次有效批改（attemptId 去重，重交不加次数）
 *   gradebook_audit    发布/撤回/修改的审计记录
 *
 * 口径复用 src/labs/freeform/gradebook.js，保证界面、接口与导出同一套算法。
 */
import { computeTotal, n2Average, canPublish, GRADEBOOK_WEIGHTS } from "../src/labs/freeform/gradebook.js";

function fail(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

export function ensureGradebookTables(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS gradebook_records (
    id TEXT PRIMARY KEY,
    class_id INTEGER NOT NULL,
    student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    n1 REAL,
    n3 REAL,
    n4 REAL,
    final_score REAL,
    teacher_confirmed INTEGER NOT NULL DEFAULT 0,
    published INTEGER NOT NULL DEFAULT 0,
    published_at TEXT,
    change_reason TEXT,
    updated_at TEXT NOT NULL,
    UNIQUE(class_id, student_id)
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS gradebook_reports (
    id TEXT PRIMARY KEY,
    class_id INTEGER NOT NULL,
    student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    attempt_id TEXT NOT NULL,
    score REAL NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE(student_id, attempt_id)
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS gradebook_audit (
    id TEXT PRIMARY KEY,
    class_id INTEGER NOT NULL,
    student_id INTEGER NOT NULL,
    action TEXT NOT NULL,
    reason TEXT,
    actor_id INTEGER,
    created_at TEXT NOT NULL
  )`);
}

function audit(db, { classId, studentId, action, reason = "", actorId = null }) {
  db.prepare(`INSERT INTO gradebook_audit (id, class_id, student_id, action, reason, actor_id, created_at)
    VALUES (?,?,?,?,?,?,?)`).run(
    `ga-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    classId, studentId, action, reason, actorId, new Date().toISOString(),
  );
}

function listReports(db, classId, studentId) {
  return db.prepare("SELECT attempt_id AS attemptId, score FROM gradebook_reports WHERE class_id=? AND student_id=? ORDER BY created_at")
    .all(classId, studentId);
}

function buildRecord(db, row) {
  if (!row) return null;
  const reports = listReports(db, row.class_id, row.student_id);
  const n2 = n2Average(reports);
  const total = computeTotal({ n1: row.n1, n2: n2.average, n3: row.n3, n4: row.n4, final: row.final_score });
  return {
    classId: row.class_id,
    studentId: row.student_id,
    n1: row.n1, n2: n2.average, n2Count: n2.count, n3: row.n3, n4: row.n4, final: row.final_score,
    total, teacherConfirmed: Boolean(row.teacher_confirmed),
    published: Boolean(row.published), publishedAt: row.published_at, changeReason: row.change_reason,
    reports,
  };
}

export function getGradebook(db, classId, studentId) {
  const row = db.prepare("SELECT * FROM gradebook_records WHERE class_id=? AND student_id=?").get(classId, studentId);
  return buildRecord(db, row);
}

export function upsertGradebook(db, { classId, studentId, n1, n3, n4, finalScore, teacherConfirmed, actorId }) {
  const now = new Date().toISOString();
  const existing = db.prepare("SELECT * FROM gradebook_records WHERE class_id=? AND student_id=?").get(classId, studentId);
  const fields = {
    n1: n1 ?? existing?.n1 ?? null,
    n3: n3 ?? existing?.n3 ?? null,
    n4: n4 ?? existing?.n4 ?? null,
    final_score: finalScore ?? existing?.final_score ?? null,
  };
  if (existing) {
    db.prepare(`UPDATE gradebook_records SET n1=?,n3=?,n4=?,final_score=?,teacher_confirmed=?,updated_at=?
      WHERE class_id=? AND student_id=?`).run(
      fields.n1, fields.n3, fields.n4, fields.final_score,
      teacherConfirmed === undefined ? existing.teacher_confirmed : Number(Boolean(teacherConfirmed)),
      now, classId, studentId,
    );
  } else {
    db.prepare(`INSERT INTO gradebook_records (id,class_id,student_id,n1,n3,n4,final_score,teacher_confirmed,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?)`).run(
      `gb-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, classId, studentId,
      fields.n1, fields.n3, fields.n4, fields.final_score, Number(Boolean(teacherConfirmed)), now,
    );
  }
  audit(db, { classId, studentId, action: "save", actorId });
  return getGradebook(db, classId, studentId);
}

/** N2 报告：同 attemptId 重交不覆盖已有分数，也不增加次数。 */
export function addReport(db, { classId, studentId, attemptId, score, actorId = null }) {
  if (!attemptId) throw fail("缺少尝试编号");
  if (!Number.isFinite(Number(score))) throw fail("分数无效");
  const existing = db.prepare("SELECT * FROM gradebook_reports WHERE student_id=? AND attempt_id=?").get(studentId, attemptId);
  if (existing) return { repeated: true, score: existing.score };
  db.prepare(`INSERT INTO gradebook_reports (id,class_id,student_id,attempt_id,score,created_at) VALUES (?,?,?,?,?,?)`)
    .run(`gr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, classId, studentId, attemptId, Number(score), new Date().toISOString());
  audit(db, { classId, studentId, action: "report", reason: attemptId, actorId });
  return { repeated: false, score: Number(score) };
}

export function publishGradebook(db, { classId, studentId, reason = "", actorId }) {
  const record = getGradebook(db, classId, studentId);
  if (!record) throw fail("成绩册记录不存在", 404);
  const gate = canPublish(record);
  if (!gate.ok) throw fail(gate.reason, 409);
  db.prepare("UPDATE gradebook_records SET published=1,published_at=?,change_reason=?,updated_at=? WHERE class_id=? AND student_id=?")
    .run(new Date().toISOString(), reason, new Date().toISOString(), classId, studentId);
  audit(db, { classId, studentId, action: "publish", reason, actorId });
  return getGradebook(db, classId, studentId);
}

export function withdrawGradebook(db, { classId, studentId, reason = "", actorId }) {
  const record = getGradebook(db, classId, studentId);
  if (!record) throw fail("成绩册记录不存在", 404);
  if (!record.published) throw fail("当前未发布", 409);
  db.prepare("UPDATE gradebook_records SET published=0,change_reason=?,updated_at=? WHERE class_id=? AND student_id=?")
    .run(reason || "撤回", new Date().toISOString(), classId, studentId);
  audit(db, { classId, studentId, action: "withdraw", reason, actorId });
  return getGradebook(db, classId, studentId);
}

/** 学生只看本人已发布记录。 */
export function listForStudent(db, studentId) {
  const rows = db.prepare("SELECT * FROM gradebook_records WHERE student_id=? AND published=1").all(studentId);
  return rows.map(row => buildRecord(db, row));
}

/** 同步学生是否属于本班：防止跨班写入或读取他班学生的成绩。 */
function listClassRosterSync(db, classId) {
  return db.prepare(`SELECT u.id AS studentId, u.username, u.display_name AS displayName
    FROM class_members cm JOIN users u ON u.id = cm.student_id
    WHERE cm.class_id = ? ORDER BY u.username`).all(classId);
}

export function listClassRoster(db, classId) {
  return listClassRosterSync(db, classId);
}

/**
 * 空班级的成绩册行按名单建出来（缺分留空，不造分）。
 * 教师第一次打开成绩册即可看到全班行，未批项照实显示“缺”。
 */
export function ensureClassGradebookRows(db, classId) {
  const roster = listClassRosterSync(db, classId);
  if (!roster.length) return 0;
  const insert = db.prepare(`INSERT INTO gradebook_records (id,class_id,student_id,teacher_confirmed,updated_at)
    VALUES (?,?,?,0,?) ON CONFLICT(class_id,student_id) DO NOTHING`);
  const now = new Date().toISOString();
  let created = 0;
  db.transaction(() => {
    for (const student of roster) {
      created += insert.run(`gb-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, classId, student.studentId, now).changes;
    }
  })();
  return created;
}

/** 班级汇总：不再重算比重，缺项照实列出；名单内未建行的一并列出。 */
export function classSummary(db, classId) {
  ensureClassGradebookRows(db, classId);
  const roster = listClassRosterSync(db, classId);
  const rows = db.prepare("SELECT * FROM gradebook_records WHERE class_id=?").all(classId);
  const byStudent = new Map(rows.map(row => [row.student_id, row]));
  const records = roster.map(student => {
    const record = buildRecord(db, byStudent.get(student.studentId));
    return {
      ...(record ?? { classId, studentId: student.studentId, n1: null, n2: null, n2Count: 0, n3: null, n4: null, final: null,
        total: computeTotal({ n1: null, n2: null, n3: null, n4: null, final: null }),
        teacherConfirmed: false, published: false, publishedAt: null, changeReason: null, reports: [] }),
      username: student.username, displayName: student.displayName,
    };
  });
  const complete = records.filter(item => item.total.status === "complete");
  return {
    classId,
    students: records.length,
    complete: complete.length,
    incomplete: records.length - complete.length,
    published: records.filter(item => item.published).length,
    average: complete.length ? Math.round((complete.reduce((sum, item) => sum + item.total.total, 0) / complete.length) * 100) / 100 : null,
    weights: GRADEBOOK_WEIGHTS,
    records,
  };
}

export function listAudit(db, classId) {
  return db.prepare("SELECT * FROM gradebook_audit WHERE class_id=? ORDER BY created_at DESC LIMIT 200").all(classId);
}