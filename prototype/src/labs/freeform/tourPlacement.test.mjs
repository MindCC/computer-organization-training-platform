import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

/**
 * 导览卡片的置放规则：卡片必须落在画布内，且不能压住当前高亮的器件。
 * 这里锁住实现要点，避免以后改回「固定上方/下方」导致又挡住元件。
 */
test("导览卡片按避让顺序选位，优先放在器件右侧", () => {
  const source = readFileSync(new URL("../../components/freeform/DeviceTourOverlay.jsx", import.meta.url), "utf8");

  assert.ok(source.includes("const hits ="), "缺少与高亮框的相交判断");
  assert.ok(source.includes("candidates.find"), "缺少候选位置择优");
  assert.ok(source.includes("rect.left + rect.width + gap"), "缺少「器件右侧」首选位置");
  assert.ok(source.includes("clampX") && source.includes("clampY"), "缺少画布内边界约束");

  // 右侧必须排在左侧和上下之前
  const right = source.indexOf("rect.left + rect.width + gap");
  const left = source.indexOf("rect.left - cardW - gap");
  const below = source.indexOf("rect.top + rect.height + gap");
  assert.ok(right < left, "右侧应优先于左侧");
  assert.ok(left < below, "左右应优先于上下");
});

test("卡片尺寸取自实测，不用固定高度猜测", () => {
  const source = readFileSync(new URL("../../components/freeform/DeviceTourOverlay.jsx", import.meta.url), "utf8");
  assert.ok(source.includes("setCardSize"), "没有记录卡片实测尺寸");
  assert.ok(source.includes("const { width: cardW, height: cardH } = cardSize"), "置放没有使用实测尺寸");
});