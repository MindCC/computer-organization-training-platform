/**
 * 火花实时刷新回归：平台 iframe 内演示答题后，父窗口的火花/今日补学卡片必须实时更新。
 *
 * 背景：演示页 platform-link.js 用原生 fetch 提交，不经过平台 apiClient，
 * 修复前不会派发 study-evidence-changed，导致答题后火花不涨（2026-10-19 用户反馈"火花功能无效"）。
 *
 * 前置：本地 5173/8787 已启动（node --import ./server/developmentConfig.js server/server.js）。
 * 脚本自建临时学生 spark-live-check（Test123!），跑完自动清理其账号与全部证据。
 */
import { chromium } from "@playwright/test";
import Database from "better-sqlite3";
import { hashPassword } from "../server/auth.js";
import { gotoApp, fillLoginForm, submitLoginForm } from "./lib/qaLogin.mjs";

const base = process.env.PROTOTYPE_URL ?? "http://127.0.0.1:5173";
const STUDENT = "spark-live-check";

async function createUser() {
  const db = new Database(process.env.DATABASE_PATH ?? "data/classroom.sqlite");
  const hash = await hashPassword("Test123!");
  const existing = db.prepare("SELECT id FROM users WHERE username=?").get(STUDENT);
  let id = existing?.id;
  if (id) db.prepare("UPDATE users SET password_hash=?,status=? WHERE id=?").run(hash, "active", id);
  else id = db.prepare("INSERT INTO users (username,display_name,role,password_hash,status,profile_json) VALUES (?,?,?,?,?,?)")
    .run(STUDENT, "火花回归生", "student", hash, "active", "{}").lastInsertRowid;
  const classId = db.prepare("SELECT id FROM classes WHERE name='计算机组成原理1班' ORDER BY id LIMIT 1").get()
    ?? db.prepare("SELECT id FROM classes ORDER BY id DESC LIMIT 1").get();
  if (classId && !db.prepare("SELECT 1 FROM class_members WHERE class_id=? AND student_id=?").get(classId.id, id)) {
    db.prepare("INSERT INTO class_members (class_id,student_id,joined_at) VALUES (?,?,?)").run(classId.id, id, new Date().toISOString());
  }
  db.close();
  return id;
}

async function cleanup() {
  const db = new Database(process.env.DATABASE_PATH ?? "data/classroom.sqlite");
  const row = db.prepare("SELECT id FROM users WHERE username=?").get(STUDENT);
  if (row) {
    for (const t of ["class_members","chapter_practice_attempts","demo_attempts","challenge_attempts","study_remediation_sessions","ai_conversations","study_visits"]) {
      try { db.prepare(`DELETE FROM ${t} WHERE student_id=?`).run(row.id); } catch { /* 表不存在则跳过 */ }
    }
    db.prepare("DELETE FROM users WHERE id=?").run(row.id);
  }
  db.close();
}
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
const errors = [];
page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("401")) errors.push(m.text().slice(0, 100)); });

await createUser();
await gotoApp(page, base);
const studentTab = page.locator("#login-role-student");
if (await studentTab.count()) await studentTab.click();
await fillLoginForm(page, { username: STUDENT, password: "Test123!" });
await submitLoginForm(page);
await page.waitForTimeout(2000);

const sparkBefore = await page.evaluate(async () => {
  const res = await fetch("/api/student/study-recommendations/spark", { credentials: "same-origin" });
  const body = await res.json();
  return body.todayPoints;
});
console.log("spark before:", sparkBefore);

// 打开平台内嵌演示页
await page.goto(base + "/?demo=memory-system", { waitUntil: "domcontentloaded" });
await page.waitForSelector(".hosted-demo-frame", { timeout: 30000 });
// 父窗口监听刷新事件（reload 后需重新挂）
const listenParent = () => page.evaluate(() => { window.__evts = 0; window.addEventListener("study-evidence-changed", () => { window.__evts++; }); });
await listenParent();
const frame = page.frameLocator(".hosted-demo-frame");
await frame.locator("#modeTabs button[data-mode=\"quiz\"]").waitFor({ state: "visible", timeout: 20000 });
await frame.locator("#modeTabs button[data-mode=\"quiz\"]").click();
await page.waitForTimeout(600);

// 答题：逐个选项试到答对为止（保证产生 correct:true 的证据）
let solved = false;
for (let k = 0; k < 8 && !solved; k++) {
  try {
    await frame.locator(".quiz-choice").first().waitFor({ state: "visible", timeout: 8000 });
    const idx = k % 4;
    await frame.locator(".quiz-choice").nth(idx).click();
    await frame.locator("#quizSubmit").click();
    await page.waitForTimeout(700);
    const feedback = await frame.locator("#quizFeedback").innerText();
    solved = feedback.includes("答对");
    console.log(`try ${k}: ${solved ? "correct" : "wrong"}`);
    if (!solved) {
      await frame.locator("#quizNext").click();
      await page.waitForTimeout(500);
    }
  } catch (err) {
    console.log(`try ${k} error:`, err.message.split("\n")[0]);
    await page.screenshot({ path: `qa-artifacts/spark-e2e-fail-${k}.png` });
    // 刷新 iframe 后重来（重新挂父窗口监听）
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector(".hosted-demo-frame", { timeout: 30000 });
    await listenParent();
    await frame.locator("#modeTabs button[data-mode=\"quiz\"]").waitFor({ state: "visible", timeout: 20000 });
    await frame.locator("#modeTabs button[data-mode=\"quiz\"]").click();
    await page.waitForTimeout(600);
  }
}

// 等待 iframe 内 fetch 完成 + 父窗口事件
await page.waitForTimeout(2500);
const events = await page.evaluate(() => window.__evts);
console.log("parent study-evidence-changed events:", events);

const sparkAfter = await page.evaluate(async () => {
  const res = await fetch("/api/student/study-recommendations/spark", { credentials: "same-origin" });
  return (await res.json()).todayPoints;
});
console.log("spark after:", sparkAfter);

let pass = 0, fail = 0;
const check = (cond, name) => { if (cond) { pass++; console.log("PASS:", name); } else { fail++; console.log("FAIL:", name); } };
check(events >= 1, "parent receives study-evidence-changed from iframe demo");
check(sparkAfter > sparkBefore, `spark increments (${sparkBefore} -> ${sparkAfter})`);
check(errors.length === 0, "no console errors: " + errors.join("|"));

await page.screenshot({ path: "qa-artifacts/spark-iframe-e2e.png" });
console.log(`pass=${pass} fail=${fail}`);
await browser.close();
await cleanup();
process.exit(fail ? 1 : 0);
