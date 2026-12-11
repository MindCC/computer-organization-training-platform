import assert from "node:assert/strict";
import test from "node:test";
import { courseCanvasPreset } from "./presets.js";
import { buildNets, blueprintOf } from "./engine.js";
import { PHYSICAL_CHANNELS, PHYSICAL_LAYOUT, inPhysicalPosition, pinPoint, planOrthogonalRoute, planPhysicalRoutes } from "./physicalLayout.js";
import { COURSE_CANVAS_GUIDES } from "./courseCanvasGuide.js";

const LAB_IDS = ["dsvlab-alu", "dsvlab-memory", "dsvlab-datapath", "dsvlab-cpu"];

test("讲义版式覆盖全部器件，且与步骤定位元件一致", () => {
  for (const labId of LAB_IDS) {
    const layout = PHYSICAL_LAYOUT[labId];
    for (const device of courseCanvasPreset(labId).components) {
      assert.ok(layout[device.id], `${labId} 的 ${device.id} 没有讲义版式坐标`);
    }
    for (const step of COURSE_CANVAS_GUIDES[labId]) {
      for (const target of step.targets ?? []) {
        assert.ok(layout[target], `${labId} 的步骤「${step.title}」定位了版式里不存在的 ${target}`);
      }
    }
  }
});

test("讲义版式按行分层，不出现器件压叠", () => {
  for (const labId of LAB_IDS) {
    const layout = PHYSICAL_LAYOUT[labId];
    const placed = courseCanvasPreset(labId).components.map(device => {
      const [x, y] = layout[device.id];
      const blueprint = blueprintOf(device.type);
      return { id: device.id, x, y, w: blueprint.w, h: blueprint.h };
    });
    for (let i = 0; i < placed.length; i += 1) {
      for (let j = i + 1; j < placed.length; j += 1) {
        const a = placed[i], b = placed[j];
        const overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
        const overlapY = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
        assert.ok(overlapX <= 2 || overlapY <= 2, `${labId} 的 ${a.id} 与 ${b.id} 在讲义版式里压叠`);
      }
    }
  }
});

test("物理走线只使用水平与垂直段，且不穿过器件", () => {
  for (const labId of LAB_IDS) {
    const preset = courseCanvasPreset(labId);
    const devices = new Map(preset.components.map(device => [device.id, device]));
    const nets = buildNets(preset).netOf;
    const routes = planPhysicalRoutes(labId, preset.wires, devices, nets);
    assert.equal(routes.length, preset.wires.length, `${labId} 的每根线都要有走线规划`);
    // 总线本体是线的起点/终点，天然会被“穿过”，只把非总线器件当作障碍
    const boxes = [...devices.values()].map(device => {
      if (device.type === "BUS") return null;
      const [x, y] = PHYSICAL_LAYOUT[labId][device.id];
      const blueprint = blueprintOf(device.type);
      return { id: device.id, x: x + 4, y: y + 4, w: blueprint.w - 8, h: blueprint.h - 8 };
    }).filter(Boolean);
    for (const route of routes) {
      assert.ok(route && route.points.length >= 2, `${labId} 的 ${route?.id} 缺少折线点`);
      for (let index = 1; index < route.points.length; index += 1) {
        const [ax, ay] = route.points[index - 1], [bx, by] = route.points[index];
        assert.ok(Math.abs(ax - bx) < 0.5 || Math.abs(ay - by) < 0.5, `${labId} 的 ${route.id} 出现斜线段`);
      }
      // 折线中段（不含首尾引脚点）不得落进任何器件内部
      for (const [x, y] of route.points.slice(1, -1)) {
        for (const box of boxes) {
          assert.ok(!(x > box.x && x < box.x + box.w && y > box.y && y < box.y + box.h),
            `${labId} 的 ${route.id} 折线穿过了 ${box.id}`);
        }
      }
    }
  }
});

test("同一组信号的线优先共用同一条水平通道", () => {
  const lane = 400;
  const a = planOrthogonalRoute([100, 200], [300, 220], lane, 0);
  const b = planOrthogonalRoute([100, 200], [300, 260], lane, 0);
  assert.equal(a[1][1], lane);
  assert.equal(b[1][1], lane);
  for (const labId of LAB_IDS) assert.ok(PHYSICAL_CHANNELS[labId], `${labId} 缺少走线通道配置`);
});

test("移动过的器件退回自由走线，不误用讲义通道", () => {
  const preset = courseCanvasPreset("dsvlab-alu");
  const devices = new Map(preset.components.map(device => [device.id, device]));
  const nets = buildNets(preset).netOf;
  const moved = { ...devices.get("DR1"), x: 12, y: 34 };
  devices.set("DR1", moved);
  assert.equal(inPhysicalPosition("dsvlab-alu", moved), false);
  const routes = planPhysicalRoutes("dsvlab-alu", preset.wires, devices, nets);
  assert.ok(routes.some(route => route === null), "移动器件后应有线退回自动走线");
  assert.ok(pinPoint(devices.get("DR2"), 0), "引脚坐标应能计算");
});