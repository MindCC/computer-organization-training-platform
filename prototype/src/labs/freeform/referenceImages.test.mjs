import assert from "node:assert/strict";
import test from "node:test";
import { existsSync } from "node:fs";
import { REFERENCE_IMAGES } from "./referenceImages.js";
import { COURSE_LABS } from "../labCatalog.js";

const PUBLIC_ROOT = new URL("../../../public/", import.meta.url);

test("四个讲义实验都有对照图，且图片文件真实存在", () => {
  for (const { id } of COURSE_LABS) {
    const reference = REFERENCE_IMAGES[id];
    assert.ok(reference, `${id} 缺少讲义对照图配置`);
    const path = new URL(reference.src.replace(/^\//, ""), PUBLIC_ROOT);
    assert.ok(existsSync(path), `${id} 的对照图文件不存在：${reference.src}`);
    assert.ok(reference.width > 0 && reference.height > 0, `${id} 的对照图缺少尺寸`);
    assert.ok(reference.caption.length > 0, `${id} 的对照图缺少图注`);
  }
});

test("对照图热区都在图片范围内，且不越界", () => {
  for (const [labId, reference] of Object.entries(REFERENCE_IMAGES)) {
    const viewHeight = reference.crop?.height ?? reference.height;
    for (const [id, [x, y, w, h]] of Object.entries(reference.boxes)) {
      assert.ok(x >= 0 && y >= 0, `${labId}.${id} 起点越界`);
      assert.ok(w > 0 && h > 0, `${labId}.${id} 尺寸非正`);
      assert.ok(x + w <= reference.width + 1, `${labId}.${id} 右边界越界`);
      assert.ok(y + h <= viewHeight + 1, `${labId}.${id} 下边界越界`);
    }
  }
});

test("对照图热区不与画布器件 ID 冲突（点画布能对上框）", () => {
  const layoutKeys = {
    "dsvlab-alu": ["U245A", "ALU1", "ALU2", "DR1", "DR2", "U245S", "SWALU", "SWSW", "DIR", "SWMR", "SWC", "SWM"],
    "dsvlab-memory": ["RAM1", "AR", "U245", "GAR", "GWE", "SWLDAR", "SWE", "DIR"],
    "dsvlab-datapath": ["ALU_LO", "ALU_HI", "DR1", "DR2", "T1", "RAM1", "AR", "U245A", "U245B", "BUS1", "SWAR"],
    "dsvlab-cpu": ["U_CTRL", "U_uAR", "OR0", "OR1", "OR2", "AND0", "AND1", "AND2", "IR0", "IR1", "IR2", "T1"],
  };
  for (const [labId, ids] of Object.entries(layoutKeys)) {
    const boxes = REFERENCE_IMAGES[labId].boxes;
    for (const id of ids) assert.ok(boxes[id], `${labId} 的画布器件 ${id} 在对照图里没有热区`);
  }
});