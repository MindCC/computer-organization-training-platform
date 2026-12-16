import { chromium } from "@playwright/test";
import { loginAsDemo } from './lib/qaLogin.mjs';
import { openDatabase } from "../server/db.js";

// 轻量验证：教师端「讲义实验」页内的全班进度视图
// 覆盖三条渲染分支：实验进行中 / 撰写报告 / 已提交（含分数明细与下载）
// 只在本地预览库插入临时数据，跑完即删。

const db = openDatabase("qa-artifacts/preview.sqlite");
const student = db.prepare("SELECT id, display_name AS name FROM users WHERE username='demo-student'").get();
const klass = db.prepare("SELECT class_id AS id FROM class_members WHERE student_id=? LIMIT 1").get(student.id);
if (!student || !klass) { console.error("找不到演示学生或班级"); process.exit(1); }

const details = { total: 87, wiring: 10, example: 52, independent: 25, operation: 15, readout: 10, diagnosis: 0 };
db.prepare(`INSERT INTO course_lab_reports
    (student_id, class_id, lab_id, filename, size, score, passed, content, request_id, score_details)
  VALUES (?, ?, 'dsvlab-datapath', ?, ?, 87, 1, ?, 'qa-light-verify', ?)`)
  .run(student.id, klass.id, `${student.name}-03-数据通路.docx`, 24, Buffer.from("PK\x03\x04placeholder"), JSON.stringify(details));
db.prepare(`INSERT OR REPLACE INTO course_lab_progress (class_id, student_id, lab_id, stage, wired, wire_total, filled, field_total)
  VALUES (?, ?, 'dsvlab-cpu', 'writing', 50, 50, 3, 15)`)
  .run(klass.id, student.id);
console.log("临时数据：1 条已提交报告（87 分）+ 1 条撰写中进度");

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1800, height: 1200 } });
const errors = [];
page.on("pageerror", e => errors.push(e.message));

await page.goto("http://127.0.0.1:8791/", { waitUntil: "domcontentloaded" });
await page.waitForTimeout(900);
await page.getByRole("button", { name: "登录", exact: true }).first().click();
await page.waitForTimeout(600);
await loginAsDemo(page, 'teacher');
await page.locator(".profile-button").waitFor({ state: "visible", timeout: 20000 });
await page.waitForTimeout(1000);
await page.getByRole("button", { name: "实训平台", exact: true }).first().click();
await page.waitForTimeout(1000);
await page.getByRole("button", { name: "讲义实验", exact: true }).first().click();
await page.waitForTimeout(3500);

const result = await page.evaluate(() => {
  const panel = [...document.querySelectorAll(".project-review-queue")].find(s => s.textContent.includes("讲义实验进度与报告"));
  if (!panel) return { found: false };
  const inCatalogue = Boolean(panel.closest(".training-course-lab-review"));
  const rows = [...panel.querySelectorAll("tbody tr")].map(tr => [...tr.children].map(td => ({
    text: td.innerText.replace(/\s+/g, " ").trim(),
    href: td.querySelector("a")?.getAttribute("href") ?? null,
  })));
  return { found: true, inCatalogue, rows };
});

const cells = result.rows?.[0] ?? [];
const [aluCell, memoryCell, datapathCell, cpuCell] = cells.slice(1);
const checks = {
  "面板在讲义实验页内": result.inCatalogue === true,
  "已提交状态": (datapathCell?.text ?? "").includes("已提交"),
  "总分 87/100": (datapathCell?.text ?? "").includes("87/100"),
  "接线分项 10/10": (datapathCell?.text ?? "").includes("接线 10/10"),
  "讲义分项 52/60": (datapathCell?.text ?? "").includes("讲义 52/60"),
  "独立分项 25/30": (datapathCell?.text ?? "").includes("独立 25/30"),
  "下载链接": Boolean(datapathCell?.href?.includes("/api/course-lab-reports/")),
  "撰写中进度": (cpuCell?.text ?? "").includes("撰写报告"),
  "报告项数 3/15": (cpuCell?.text ?? "").includes("3/15"),
  "进行中进度": (aluCell?.text ?? "").includes("接线") && (memoryCell?.text ?? "").includes("接线"),
};

for (const [name, ok] of Object.entries(checks)) console.log(`${ok ? "✔" : "✘"} ${name}`);

const panel = page.locator(".project-review-queue").filter({ hasText: "讲义实验进度与报告" }).first();
await panel.scrollIntoViewIfNeeded();
await page.waitForTimeout(500);
await panel.screenshot({ path: "qa-artifacts/teacher-submitted-state.png" });

const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
console.log("横向溢出:", overflow, "| pageerror:", errors.length);
console.log("已提交行:", JSON.stringify(datapathCell?.text));

db.prepare("DELETE FROM course_lab_reports WHERE request_id='qa-light-verify'").run();
db.prepare("DELETE FROM course_lab_progress WHERE student_id=? AND lab_id='dsvlab-cpu'").run(student.id);
db.close();
console.log("已清理临时数据");

const allOk = Object.values(checks).every(Boolean) && !overflow && errors.length === 0;
console.log("\n结论:", allOk ? "全部通过" : "存在失败项");
await browser.close();
process.exit(allOk ? 0 : 1);