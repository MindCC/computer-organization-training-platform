import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import { verifyPassword } from '../server/auth.js';

const db = new DatabaseSync('data/classroom.sqlite');
const payload = JSON.parse(fs.readFileSync('../qa-artifacts/roster-payload.json', 'utf8'));

const classOf = name => db.prepare('SELECT c.id, c.name, u.username AS teacher FROM classes c JOIN users u ON u.id=c.teacher_id WHERE c.name=? AND u.username IN (?,?)').all(name, '20239113', '20209166');

console.log('=== 班级核对 ===');
for (const name of Object.keys(payload)) {
  const rows = classOf(name);
  const ids = rows.map(r => r.id);
  const count = ids.length
    ? db.prepare(`SELECT COUNT(*) c FROM class_members WHERE class_id IN (${ids.map(() => '?').join(',')})`).get(...ids).c
    : 0;
  console.log(`  ${name} → ${rows.map(r => r.teacher + '(id=' + r.id + ')').join(' | ')} 学生数=${count}`);
}

console.log('=== 教师账号 ===');
for (const username of ['20239113', '20209166']) {
  const u = db.prepare('SELECT id, username, display_name, role, status, profile_json FROM users WHERE username=?').get(username);
  const ok = u && await verifyPassword(username, u.password_hash ?? db.prepare('SELECT password_hash FROM users WHERE username=?').get(username).password_hash);
  const pw = db.prepare('SELECT password_hash FROM users WHERE username=?').get(username).password_hash;
  const passOk = await verifyPassword(username, pw);
  console.log(`  ${u.username} ${u.display_name} role=${u.role} status=${u.status} 密码=工号? ${passOk}`);
}

console.log('=== 学生密码抽查（学号即密码）===');
let checked = 0, failed = [];
for (const students of Object.values(payload)) {
  for (const student of students.slice(0, 3)) {
    const row = db.prepare('SELECT username, display_name, password_hash, profile_json FROM users WHERE username=?').get(student.username);
    const passOk = row ? await verifyPassword(student.username, row.password_hash) : false;
    if (!passOk) failed.push(student.username);
    checked += 1;
  }
}
console.log(`  抽查 ${checked} 个，失败 ${failed.length}`, failed);

console.log('=== 教师名下学生总数 ===');
for (const username of ['20239113', '20209166']) {
  const row = db.prepare(`
    SELECT COUNT(*) c FROM class_members cm
    JOIN classes c ON c.id = cm.class_id
    JOIN users t ON t.id = c.teacher_id
    WHERE t.username = ?`).get(username);
  console.log(`  ${username}: ${row.c} 人次`);
}

db.close();