import assert from "node:assert/strict";
import test from "node:test";
import { DEVICE_REAL_LIFE } from "./deviceRealLife.js";
import { DEVICE_TOURS } from "./deviceTours.js";
import { COURSE_LABS } from "../labCatalog.js";

test("导览里每个元件都有「生活里的它」，且一句话说清对应关系", () => {
  for (const { id } of COURSE_LABS) {
    const deviceLife = DEVICE_REAL_LIFE[id];
    assert.ok(deviceLife, `${id} 缺少元件级生活说明`);
    for (const deviceId of DEVICE_TOURS[id].order) {
      const text = deviceLife[deviceId];
      assert.ok(text, `${id} 的导览元件 ${deviceId} 没有「生活里的它」`);
      assert.ok(text.length >= 15, `${id}.${deviceId} 的生活说明过短：${text}`);
      assert.ok(text.length <= 70, `${id}.${deviceId} 的生活说明过长（卡片放不下）：${text.length} 字`);
    }
  }
});

test("元件级生活说明互不重复，避免通用套话", () => {
  for (const [labId, deviceLife] of Object.entries(DEVICE_REAL_LIFE)) {
    const texts = Object.values(deviceLife);
    assert.equal(new Set(texts).size, texts.length, `${labId} 有重复的生活说明`);
    for (const key of Object.keys(deviceLife)) {
      assert.ok(DEVICE_TOURS[labId].order.includes(key), `${labId} 的生活说明 ${key} 不在导览顺序里`);
    }
  }
});