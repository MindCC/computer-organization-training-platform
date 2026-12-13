import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

test("步骤栏常驻实验目标面板，且与导览共用同一份目标数据", () => {
  const panel = readFileSync(new URL("../../components/freeform/LabGoalPanel.jsx", import.meta.url), "utf8");
  assert.ok(panel.includes("LAB_GOALS"), "目标面板必须从 labGoals.js 取数据");
  for (const key of ["学完要会", "做完要达到", "cl-goal-pass"]) {
    assert.ok(panel.includes(key), `目标面板缺少「${key}」`);
  }

  const workbench = readFileSync(new URL("../../components/CourseLabWorkbench.jsx", import.meta.url), "utf8");
  assert.ok(workbench.includes("<LabGoalPanel"), "步骤栏没有挂载实验目标面板");
  assert.ok(workbench.includes("<ReferenceImagePanel"), "讲义对照图应同时保留");
  assert.ok(
    workbench.indexOf("<LabGoalPanel") < workbench.indexOf("<ReferenceImagePanel"),
    "实验目标应排在讲义对照图之前",
  );
});