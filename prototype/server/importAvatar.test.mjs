import assert from "node:assert/strict";
import test from "node:test";
import { createApp } from "./app.js";
import { addStudentToClass, createClass, createUser, getUserByUsername, migrate, openDatabase } from "./db.js";
import { hashPassword } from "./auth.js";

test("HTTP 导入：新学生得到卡通头像并要求首次改密，改密后解除", async (t) => {
  const db = openDatabase(":memory:");
  migrate(db);
  const teacher = createUser(db, { username: "teacher", displayName: "教师", role: "teacher", passwordHash: await hashPassword("ChangeMe123!") });
  const classroom = createClass(db, teacher.id, "导入验证班");
  const app = createApp({ db, sessionSecret: "secret" });
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => { await new Promise(resolve => server.close(resolve)); db.close(); });

  const login = await fetch(`${base}/api/auth/login`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "teacher", password: "ChangeMe123!" }),
  });
  const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0];
  assert.equal(login.status, 200);

  const imported = await fetch(`${base}/api/teacher/classes/${classroom.id}/import-students`, {
    method: "POST", headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({ csv: "2026999,导入测试学生," }),
  });
  assert.equal(imported.status, 200);
  const body = await imported.json();
  const password = body.credentials?.[0]?.password;
  assert.ok(password, "应返回生成的初始口令");

  const row = getUserByUsername(db, "2026999");
  const profile = JSON.parse(row.profile_json);
  assert.equal(profile.mustChangePassword, true, "新导入账号必须要求首次改密");
  assert.match(profile.avatar, /^preset:cartoon-0[1-6]$/, "新导入账号必须分配卡通头像");
  assert.equal(profile.initialPasswordIsStudentNo, false, "随机生成的口令不是学号");
  assert.equal(profile.initialPasswordSource, "generated");

  const studentLogin = await fetch(`${base}/api/auth/login`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "2026999", password }),
  });
  assert.equal(studentLogin.status, 200);
  const student = await studentLogin.json();
  assert.equal(student.user.profile.mustChangePassword, true, "登录响应也必须带标记，前端才能弹窗");
  assert.match(student.user.profile.avatar, /^preset:cartoon-0[1-6]$/);
  const studentCookie = (studentLogin.headers.get("set-cookie") ?? "").split(";")[0];
  const blocked = await fetch(`${base}/api/student/progress`, { headers: { cookie: studentCookie } });
  assert.equal(blocked.status, 403, "未改密前业务接口被服务端拦截");
  assert.equal((await blocked.json()).code, "PASSWORD_CHANGE_REQUIRED");

  const sameAsNo = await fetch(`${base}/api/teacher/classes/${classroom.id}/import-students`, {
    method: "POST", headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({ csv: "2026998,学号口令,2026998\n2026997,自定口令,OtherPass123!" }),
  });
  assert.equal(sameAsNo.status, 200);
  assert.equal(JSON.parse(getUserByUsername(db, "2026998").profile_json).initialPasswordIsStudentNo, true);
  assert.equal(JSON.parse(getUserByUsername(db, "2026997").profile_json).initialPasswordIsStudentNo, false);
});