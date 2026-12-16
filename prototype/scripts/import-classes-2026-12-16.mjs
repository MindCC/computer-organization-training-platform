import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { hashPassword } from '../server/auth.js';
import { randomDefaultAvatar } from '../src/avatarCatalog.js';

const DB_PATH = 'data/classroom.sqlite';

// 账号与班级归属（用户名 = 工号 = 初始密码）
const PLAN = [
  {
    teacher: { username: '20239113', displayName: '邵历江' },
    classes: ['25人工智能本1(INTL)', '25人工智能本2(Up)', '25人工智能本5'],
  },
  {
    teacher: { username: '20209166', displayName: '闫洪森' },
    classes: ['25人工智能本3', '25人工智能本4'],
  },
];

const payload = JSON.parse(fs.readFileSync('../qa-artifacts/roster-payload.json', 'utf8'));

if (!fs.existsSync(DB_PATH)) throw new Error('missing database: ' + DB_PATH);
const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA foreign_keys = ON');

const now = () => new Date().toISOString().replace('T', ' ').slice(0, 19);

function findUser(username) {
  return db.prepare('SELECT * FROM users WHERE username = ?').get(username);
}

function findClass(teacherId, name) {
  return db.prepare('SELECT * FROM classes WHERE teacher_id = ? AND name = ?').get(teacherId, name);
}

const report = { teachers: [], classes: [], students: { created: 0, existing: 0 }, memberships: { created: 0, existing: 0 } };

// ---------- 1. 教师账号 ----------
const teacherIds = new Map();
for (const entry of PLAN) {
  const { username, displayName } = entry.teacher;
  const passwordHash = await hashPassword(username); // 初始密码 = 工号
  const existing = findUser(username);
  const profile = JSON.stringify({ mustChangePassword: false, seeded: false });
  if (existing) {
    if (existing.role !== 'teacher') throw new Error(`${username} 已存在但不是教师账号`);
    db.prepare('UPDATE users SET display_name = ?, password_hash = ?, status = ?, profile_json = ?, updated_at = ? WHERE id = ?')
      .run(displayName, passwordHash, 'active', profile, now(), existing.id);
    teacherIds.set(username, existing.id);
    report.teachers.push({ username, displayName, action: 'updated', id: existing.id });
  } else {
    const info = db.prepare(
      'INSERT INTO users (username, display_name, role, password_hash, status, profile_json, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)',
    ).run(username, displayName, 'teacher', passwordHash, 'active', profile, now(), now());
    teacherIds.set(username, Number(info.lastInsertRowid));
    report.teachers.push({ username, displayName, action: 'created', id: Number(info.lastInsertRowid) });
  }
}

// ---------- 2. 教师名下建班 ----------
const classIds = new Map();
for (const entry of PLAN) {
  const teacherId = teacherIds.get(entry.teacher.username);
  for (const className of entry.classes) {
    const found = findClass(teacherId, className);
    if (found) {
      classIds.set(className, found.id);
      report.classes.push({ className, teacher: entry.teacher.username, action: 'existing', id: found.id });
      continue;
    }
    const info = db.prepare(
      'INSERT INTO classes (name, teacher_id, created_at, status, allow_skip_locked) VALUES (?,?,?,?,?)',
    ).run(className, teacherId, now(), 'active', 0);
    classIds.set(className, Number(info.lastInsertRowid));
    report.classes.push({ className, teacher: entry.teacher.username, action: 'created', id: Number(info.lastInsertRowid) });
  }
}

// ---------- 3. 导入学生 ----------
for (const [className, students] of Object.entries(payload)) {
  const classId = classIds.get(className);
  if (!classId) throw new Error('class not prepared: ' + className);

  for (const student of students) {
    const { username, displayName } = student;
    let account = findUser(username);
    if (!account) {
      const passwordHash = await hashPassword(username); // 学号即初始密码
      const profile = JSON.stringify({
        mustChangePassword: false,
        initialPasswordIsStudentNo: true,
        initialPasswordSource: 'student-number',
        avatar: randomDefaultAvatar(username),
      });
      const info = db.prepare(
        'INSERT INTO users (username, display_name, role, password_hash, status, profile_json, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)',
      ).run(username, displayName, 'student', passwordHash, 'active', profile, now(), now());
      account = { id: Number(info.lastInsertRowid), username };
      report.students.created += 1;
    } else {
      if (account.role !== 'student') throw new Error(`${username} 已存在且不是学生账号`);
      db.prepare('UPDATE users SET display_name = ?, updated_at = ? WHERE id = ?').run(displayName, now(), account.id);
      report.students.existing += 1;
    }

    const member = db.prepare('SELECT 1 AS ok FROM class_members WHERE class_id = ? AND student_id = ?').get(classId, account.id);
    if (!member) {
      db.prepare('INSERT INTO class_members (class_id, student_id, joined_at) VALUES (?,?,?)').run(classId, account.id, now());
      report.memberships.created += 1;
    } else {
      report.memberships.existing += 1;
    }
  }
}

db.close();

console.log('=== 教师 ===');
for (const t of report.teachers) console.log(`  ${t.action} ${t.username} ${t.displayName} (id=${t.id})`);
console.log('=== 班级 ===');
for (const c of report.classes) console.log(`  ${c.action} ${c.className} → ${c.teacher} (id=${c.id})`);
console.log('=== 学生 ===');
console.log(`  新建 ${report.students.created}，已存在 ${report.students.existing}`);
console.log(`  入班 ${report.memberships.created}，已在班 ${report.memberships.existing}`);
fs.writeFileSync('../qa-artifacts/import-report.json', JSON.stringify(report, null, 2));