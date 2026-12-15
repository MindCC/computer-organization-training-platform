import assert from "node:assert/strict";
import test from "node:test";
import { createApp } from "./app.js";
import { addStudentToClass, createClass, createUser, getUserByUsername, migrate, openDatabase } from "./db.js";
import { hashPassword } from "./auth.js";
import { randomDefaultAvatar } from "../src/avatarCatalog.js";

async function withServer(handler) {
  const db = openDatabase(":memory:");
  migrate(db);
  const app = createApp({ db, sessionSecret: "test-secret" });
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await handler({ db, base });
  } finally {
    await new Promise(resolve => server.close(resolve));
    db.close();
  }
}

async function login(base, username, password) {
  const response = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
  return { status: response.status, cookie: (response.headers.get("set-cookie") ?? "").split(";")[0], body: await response.json().catch(() => null) };
}

test("A：新导入学生首次登录被标记改密、带卡通头像；改密后解除", async () => {
  await withServer(async ({ db, base }) => {
    const teacher = createUser(db, { username: "t-first", displayName: "教师", role: "teacher", passwordHash: await hashPassword("Teacher123!") });
    const classroom = createClass(db, teacher.id, "首次登录班");
    const student = createUser(db, {
      username: "2026501", displayName: "首次学生", role: "student",
      passwordHash: await hashPassword("2026501"),
      profile: { mode: "适中提示模式", mustChangePassword: true, avatar: randomDefaultAvatar("2026501") },
    });
    addStudentToClass(db, classroom.id, student.id);

    const first = await login(base, "2026501", "2026501");
    assert.equal(first.status, 200);
    assert.equal(first.body.user.profile.mustChangePassword, true, "首次登录应要求改密");
    assert.match(first.body.user.profile.avatar, /^preset:cartoon-0[1-6]$/);

    const weak = await fetch(`${base}/api/auth/settings`, {
      method: "PUT",
      headers: { "content-type": "application/json", cookie: first.cookie },
      body: JSON.stringify({ displayName: "首次学生", currentPassword: "2026501", nextPassword: "12345678", confirmPassword: "12345678" }),
    });
    assert.equal(weak.status, 400, "纯数字弱口令应被拒绝");

    const wrongCurrent = await fetch(`${base}/api/auth/settings`, {
      method: "PUT",
      headers: { "content-type": "application/json", cookie: first.cookie },
      body: JSON.stringify({ displayName: "首次学生", currentPassword: "nope", nextPassword: "NewPass123", confirmPassword: "NewPass123" }),
    });
    assert.equal(wrongCurrent.status, 400);

    const changed = await fetch(`${base}/api/auth/settings`, {
      method: "PUT",
      headers: { "content-type": "application/json", cookie: first.cookie },
      body: JSON.stringify({ displayName: "首次学生", currentPassword: "2026501", nextPassword: "NewPass123", confirmPassword: "NewPass123" }),
    });
    assert.equal(changed.status, 200);
    const saved = await changed.json();
    assert.equal(saved.user.profile.mustChangePassword, false, "改密后应解除强制");
    assert.ok(saved.user.profile.passwordChangedAt);

    const relogin = await login(base, "2026501", "NewPass123");
    assert.equal(relogin.status, 200);
    assert.equal(relogin.body.user.profile.mustChangePassword, false);
    assert.equal(getUserByUsername(db, "2026501")?.role, "student");
  });
});

test("B：改密会吊销其他设备会话，但当前会话继续可用", async () => {
  await withServer(async ({ db, base }) => {
    const student = createUser(db, {
      username: "2026502", displayName: "多端学生", role: "student",
      passwordHash: await hashPassword("2026502"),
      profile: { mustChangePassword: true, avatar: randomDefaultAvatar("2026502") },
    });
    const phone = await login(base, "2026502", "2026502");
    const laptop = await login(base, "2026502", "2026502");
    assert.equal(phone.status, 200);
    assert.equal(laptop.status, 200);

    const changed = await fetch(`${base}/api/auth/settings`, {
      method: "PUT",
      headers: { "content-type": "application/json", cookie: laptop.cookie },
      body: JSON.stringify({ displayName: "多端学生", currentPassword: "2026502", nextPassword: "Laptop123", confirmPassword: "Laptop123" }),
    });
    assert.equal(changed.status, 200);
    assert.ok((await changed.json()).revokedSessions >= 1, "应吊销其它会话");

    const phoneStillWorks = await fetch(`${base}/api/auth/me`, { headers: { cookie: phone.cookie } });
    assert.equal(phoneStillWorks.status, 401, "另一台设备必须被登出");
    const laptopStillWorks = await fetch(`${base}/api/auth/me`, { headers: { cookie: laptop.cookie } });
    assert.equal(laptopStillWorks.status, 200, "当前会话保持登录");
    assert.ok(student.id);
  });
});