/**
 * 悬停引脚不应压暗其他导线（需先载入讲义参考电路，才有真实导线）
 */
import { chromium } from "playwright";
const BASE_URL = process.env.QA_BASE_URL ?? "http://127.0.0.1:5173";
const results = [];
const check = (n, ok, d = "") => { results.push({ name: n, passed: Boolean(ok), detail: d }); console.log(`${ok ? "✔" : "✖"} ${n}${d ? ` — ${d}` : ""}`); };

const browser = await chromium.launch({ headless: true });
try {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  const errs = []; page.on("pageerror", e => errs.push(String(e)));

  await page.goto(`${BASE_URL}/`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await page.getByRole("button", { name: /学生演示/ }).click();
  await page.waitForTimeout(3000);
  await page.getByRole("button", { name: "开始第一个实验" }).click();
  await page.waitForTimeout(3000);
  await page.getByText("讲义实验").first().click();
  await page.waitForTimeout(800);
  await page.getByText("双端口存储器").first().click();
  await page.waitForTimeout(4500);

  await page.getByRole("button", { name: /载入讲义参考电路/ }).click();
  await page.waitForTimeout(3000);

  const edgeCount = await page.locator(".react-flow__edge").count();
  check("参考电路已生成导线", edgeCount > 5, `edge=${edgeCount}`);

  // 悬停一个引脚，统计 muted 边数量变化
  const mutedBefore = await page.locator('.react-flow__edge[data-wire-muted="true"]').count();
  const handle = page.locator(".react-flow__handle.ff-handle").nth(5);
  await handle.hover({ force: true });
  await page.waitForTimeout(600);
  const mutedAfter = await page.locator('.react-flow__edge[data-wire-muted="true"]').count();

  check("悬停引脚不会成片压暗其他导线",
    mutedAfter <= mutedBefore && mutedAfter <= 2,
    `边数=${edgeCount} muted ${mutedBefore}→${mutedAfter}`);

  // 对照：显式选中一根导线时，其他线才应被压暗
  // 注意：必须沿导线真实路径取点（包围盒中心常落在空白处，点了等于没点）
  const point = await page.evaluate(() => {
    for (const el of document.querySelectorAll(".react-flow__edge-interaction")) {
      const length = el.getTotalLength ? el.getTotalLength() : 0;
      if (!length) continue;
      const at = el.getPointAtLength(length / 2);
      const matrix = el.getScreenCTM();
      const x = at.x * matrix.a + at.y * matrix.c + matrix.e;
      const y = at.x * matrix.b + at.y * matrix.d + matrix.f;
      if (y > 120 && y < 820 && x > 350 && x < 1350) return { x, y };
    }
    return null;
  });
  check("导线可取到真实路径点", Boolean(point), point ? `${Math.round(point.x)},${Math.round(point.y)}` : "无");
  if (point) await page.mouse.click(point.x, point.y);
  await page.waitForTimeout(700);
  const selectedEdges = await page.locator(".react-flow__edge.selected").count();
  const mutedOnSelect = await page.locator('.react-flow__edge[data-wire-muted="true"]').count();
  check("显式选中导线时才淡化其他线（保留追踪能力）",
    selectedEdges === 1 && mutedOnSelect > 0,
    `selected=${selectedEdges} muted=${mutedOnSelect} / ${edgeCount}`);

  // 拆线：Delete 后导线数应减少
  const beforeDelete = await page.locator(".react-flow__edge").count();
  await page.keyboard.press("Delete");
  await page.waitForTimeout(800);
  const afterDelete = await page.locator(".react-flow__edge").count();
  check("选中导线后 Delete 可拆线", afterDelete === beforeDelete - 1, `${beforeDelete}→${afterDelete}`);

  check("无运行期错误", errs.length === 0, errs.join(" | ").slice(0, 200));
} finally { await browser.close(); }

const failed = results.filter(r => !r.passed);
console.log(`\n${results.length - failed.length}/${results.length} 通过`);
if (failed.length) { console.log("失败项："); failed.forEach(f => console.log(` - ${f.name} ${f.detail}`)); process.exit(1); }
