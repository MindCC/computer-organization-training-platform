/**
 * 建一个已知密码的演示学生，用于本地验收「考研真题」刷题页。
 *
 * 幂等：已存在则只重置密码，不重复创建、不动其它字段。
 * 用法：node scripts/seed-exam-practice-student.mjs
 */
import { hashPassword } from "../server/auth.js";
import { createUser, getUserByUsername, migrate, openDatabase, updateUserPassword, resolveDatabasePath } from "../server/db.js";

const USERNAME = process.env.EXAM_STUDENT_USERNAME ?? "demo2026001";
const PASSWORD = process.env.EXAM_STUDENT_PASSWORD ?? "Student123!";

const databasePath = resolveDatabasePath(process.env.DATABASE_PATH ?? "data/classroom.sqlite");
const db = openDatabase(databasePath);
migrate(db);

const passwordHash = await hashPassword(PASSWORD);
const existing = getUserByUsername(db, USERNAME);
if (existing) {
  if (existing.role !== "student") throw new Error(`${USERNAME} 已存在但不是学生账号（role=${existing.role}）`);
  updateUserPassword(db, existing.id, passwordHash);
  console.log(`已存在，密码已重置：${USERNAME} / ${PASSWORD}`);
} else {
  createUser(db, {
    username: USERNAME,
    displayName: "考研刷题演示学生",
    role: "student",
    passwordHash,
    profile: { mode: "适中提示模式", mustChangePassword: false, seeded: true },
  });
  console.log(`已创建演示学生：${USERNAME} / ${PASSWORD}`);
}
db.close();
