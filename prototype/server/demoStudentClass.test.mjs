import test from "node:test";
import assert from "node:assert/strict";
import { addStudentToClass, createClass, createUser, migrate, openDatabase } from "./db.js";
import { ensureDemoAccounts } from "./demoAccounts.js";

/**
 * 演示学生的班级归属：报告提交只认「唯一授课班」。
 *
 * 播种脚本把 demo2026001 放进“计组一班”，演示账号初始化又把它当演示学生挂进
 * “计算机组成原理1班”，克隆副本再把它复制进“计组一班（演示副本）”——一个账号
 * 三个班，submissionClass 直接算成 null，讲义实验就提交不了。
 */
function seedLegacyDemo(db) {
  const teacher = createUser(db, { username: "teacher", displayName: "任课教师", role: "teacher", passwordHash: "x" });
  const seeded = createClass(db, teacher.id, "计组一班");
  const student = createUser(db, {
    username: "demo2026001", displayName: "演示学生1", role: "student", passwordHash: "x",
    profile: { seeded: true, mustChangePassword: true },
  });
  addStudentToClass(db, seeded.id, student.id);
  return { teacher, seeded, student };
}

function classesOf(db, studentId) {
  return db.prepare(`SELECT c.name FROM class_members cm JOIN classes c ON c.id = cm.class_id
    WHERE cm.student_id = ? AND c.status = 'active' ORDER BY c.name`).all(studentId).map((row) => row.name);
}

test("演示学生只保留真实班：原班、演示班、演示副本不能同时挂", async () => {
  const db = openDatabase(":memory:");
  migrate(db);
  const { student } = seedLegacyDemo(db);

  await ensureDemoAccounts(db);

  assert.deepEqual(classesOf(db, student.id), ["计组一班"], "演示学生只能留在播种的真实班里");

  // 演示班和演示副本本身要保留（教师演示与学情副本还要用），只是不再把这个学生挂进去。
  assert.ok(db.prepare("SELECT 1 FROM classes WHERE name = '计算机组成原理1班'").get(), "演示班不能被删掉");
  assert.ok(db.prepare("SELECT 1 FROM classes WHERE name LIKE '%演示副本%'").get(), "演示副本不能被删掉");
});

test("演示学生只保留真实班：重复执行不会把成员关系加回来", async () => {
  const db = openDatabase(":memory:");
  migrate(db);
  const { student } = seedLegacyDemo(db);

  await ensureDemoAccounts(db);
  await ensureDemoAccounts(db);

  assert.deepEqual(classesOf(db, student.id), ["计组一班"]);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM class_members WHERE student_id = ?").get(student.id).n, 1);
});

test("演示学生只保留真实班：没有播种库时仍留在演示班", async () => {
  const db = openDatabase(":memory:");
  migrate(db);
  createUser(db, { username: "teacher", displayName: "任课教师", role: "teacher", passwordHash: "x" });

  const { student } = await ensureDemoAccounts(db);

  assert.deepEqual(classesOf(db, student.id), ["计算机组成原理1班"]);
});
