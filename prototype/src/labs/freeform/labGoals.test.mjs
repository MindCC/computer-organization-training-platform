import assert from "node:assert/strict";
import test from "node:test";
import { LAB_GOALS } from "./labGoals.js";
import { DEVICE_TOURS } from "./deviceTours.js";
import { COURSE_LABS } from "../labCatalog.js";

test("四个讲义实验都有实验目标，且分「学完要会 / 做完要达到 / 计分构成」", () => {
  for (const { id } of COURSE_LABS) {
    const goal = LAB_GOALS[id];
    assert.ok(goal, `${id} 缺少实验目标`);
    assert.ok(goal.title && goal.title.length > 4, `${id} 缺少目标标题`);
    assert.ok(goal.learn.length >= 3, `${id} 的「学完要会」少于 3 条`);
    assert.ok(goal.achieve.length >= 3, `${id} 的「做完要达到」少于 3 条`);
    assert.ok(goal.pass && goal.pass.includes("100 分"), `${id} 的计分说明缺失或不完整`);
    for (const line of [...goal.learn, ...goal.achieve]) {
      assert.ok(line.length > 10, `${id} 有一条目标写得过短：${line}`);
    }
  }
});

test("目标与导览一一对应，且每项实验的达到条件包含可核对的数量", () => {
  for (const [labId, goal] of Object.entries(LAB_GOALS)) {
    assert.ok(DEVICE_TOURS[labId], `${labId} 有目标但缺少导览`);
    const text = goal.achieve.join("");
    assert.match(text, /\d/, `${labId} 的「做完要达到」没有任何可核对的数字`);
  }
});