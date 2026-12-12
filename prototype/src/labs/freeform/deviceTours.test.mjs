import assert from "node:assert/strict";
import test from "node:test";
import { DEVICE_TOURS } from "./deviceTours.js";
import { REFERENCE_IMAGES } from "./referenceImages.js";
import { COURSE_LABS } from "../labCatalog.js";

test("四个讲义实验都有元件导览，且覆盖主要器件", () => {
  for (const { id } of COURSE_LABS) {
    const tour = DEVICE_TOURS[id];
    assert.ok(tour, `${id} 缺少元件导览`);
    assert.ok(tour.order.length >= 7, `${id} 的导览元件太少（${tour.order.length}）`);
    assert.ok(tour.principle.length >= 3, `${id} 的原理说明至少 3 条`);
    assert.ok(tour.intro.length >= 20, `${id} 缺少开场说明`);
    for (const deviceId of tour.order) {
      const item = tour.devices[deviceId];
      assert.ok(item, `${id} 的导览顺序里 ${deviceId} 没有文案`);
      for (const key of ["name", "what", "role", "mistake"]) {
        assert.ok(item[key] && item[key].length > 6, `${id}.${deviceId} 缺少 ${key}`);
      }
    }
    // 导览里提到的器件必须在对照图里有热区（否则高亮会落空）
    for (const deviceId of tour.order) {
      assert.ok(REFERENCE_IMAGES[id].boxes[deviceId], `${id} 的导览器件 ${deviceId} 在对照图里没有热区`);
    }
  }
});

test("导览文案不重复堆砌同一句话，且每件都有易错点", () => {
  for (const [labId, tour] of Object.entries(DEVICE_TOURS)) {
    const whats = tour.order.map(id => tour.devices[id].what);
    assert.equal(new Set(whats).size, whats.length, `${labId} 的「它是什么」有重复文案`);
    const mistakes = tour.order.map(id => tour.devices[id].mistake);
    assert.equal(new Set(mistakes).size, mistakes.length, `${labId} 的「容易错的地方」有重复文案`);
  }
});