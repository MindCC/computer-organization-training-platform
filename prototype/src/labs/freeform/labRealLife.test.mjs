import assert from "node:assert/strict";
import test from "node:test";
import { LAB_REAL_LIFE } from "./labRealLife.js";
import { DEVICE_TOURS } from "./deviceTours.js";
import { COURSE_LABS } from "../labCatalog.js";

test("四个讲义实验都有生活联系，且每条都给出场景与对应的电路信号", () => {
  for (const { id } of COURSE_LABS) {
    const life = LAB_REAL_LIFE[id];
    assert.ok(life, `${id} 缺少生活联系`);
    assert.ok(life.title && life.title.length > 4, `${id} 缺少标题`);
    assert.ok(life.items.length >= 3, `${id} 的生活场景少于 3 条`);
    assert.ok(life.takeaway.length > 15, `${id} 缺少一句总结`);
    for (const item of life.items) {
      assert.ok(item.scene.length > 5, `${id} 有场景描述过短：${item.scene}`);
      assert.ok(item.link.length > 20, `${id} 的场景「${item.scene}」没有说明对应哪个电路环节`);
    }
  }
});

test("生活联系的场景不重复，且与导览共用同一实验集合", () => {
  for (const [labId, life] of Object.entries(LAB_REAL_LIFE)) {
    assert.ok(DEVICE_TOURS[labId], `${labId} 有生活联系但缺少导览`);
    const scenes = life.items.map(item => item.scene);
    assert.equal(new Set(scenes).size, scenes.length, `${labId} 的场景有重复`);
  }
  assert.equal(Object.keys(LAB_REAL_LIFE).length, COURSE_LABS.length, "生活联系应覆盖全部讲义实验");
});