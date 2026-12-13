import assert from "node:assert/strict";
import test from "node:test";

import { courseCanvasPreset } from "./presets.js";
import { buildWiringGuide, guideProgress, mapReferenceDevices, wirePairKey } from "./wiringGuide.js";

const LABS = ["dsvlab-alu", "dsvlab-memory", "dsvlab-datapath", "dsvlab-cpu"];

test("四个实验的指引把参考线全部拆成步骤，没有落到「其它连线」", () => {
  for (const labId of LABS) {
    const preset = courseCanvasPreset(labId);
    const guide = buildWiringGuide(preset, labId);
    assert.ok(guide, `${labId} 应有指引`);
    assert.equal(guide.total, preset.wires.length, `${labId} 步骤数应等于参考线数`);
    assert.equal(guide.unplanned, 0, `${labId} 有 ${guide.unplanned} 根线没排进接线顺序`);
    assert.ok(guide.groups.length > 1, `${labId} 应分成多个阶段`);
  }
});

test("步骤文案带器件名与引脚名，不出现 undefined", () => {
  for (const labId of LABS) {
    const guide = buildWiringGuide(courseCanvasPreset(labId), labId);
    for (const step of guide.steps) {
      assert.match(step.text, /⟷/);
      assert.doesNotMatch(step.text, /undefined|null/);
      assert.ok(step.from.label && step.to.label);
    }
  }
});

test("接线顺序从源头开始：第一组是开关或脉冲", () => {
  for (const labId of LABS) {
    const guide = buildWiringGuide(courseCanvasPreset(labId), labId);
    const first = guide.groups[0];
    assert.ok(
      ["Switch", "SinglePulse", "SequeTimer", "ContinuousPulse"].includes(first.steps[0].from.type),
      `${labId} 第一组应以开关/脉冲开头，实际是 ${first.steps[0].from.type}`,
    );
  }
});

test("空画布进度为 0，并列出缺失器件", () => {
  for (const labId of LABS) {
    const preset = courseCanvasPreset(labId);
    const guide = buildWiringGuide(preset, labId);
    const empty = { ...preset, components: [], wires: [] };
    const progress = guideProgress(guide, empty);
    assert.equal(progress.count, 0);
    assert.equal(progress.complete, false);
    assert.equal(progress.next?.id, guide.steps[0].id);
    assert.equal(progress.missing.length, guide.components.length);
  }
});

test("载入参考电路后进度拉满", () => {
  for (const labId of LABS) {
    const preset = courseCanvasPreset(labId);
    const guide = buildWiringGuide(preset, labId);
    const progress = guideProgress(guide, preset);
    assert.equal(progress.count, guide.total, `${labId} 应全部接好`);
    assert.equal(progress.complete, true);
    assert.equal(progress.next, null);
  }
});

test("接了一半时，下一根指向还没接的那根", () => {
  const preset = courseCanvasPreset("dsvlab-alu");
  const guide = buildWiringGuide(preset, "dsvlab-alu");
  const wired = new Set(guide.steps.slice(0, 3).map(step => step.id));
  const half = { ...preset, wires: preset.wires.filter(wire => wired.has(wire.id)) };
  const progress = guideProgress(guide, half);
  assert.equal(progress.count, 3);
  assert.equal(progress.next.id, guide.steps[3].id);
});

test("学生自己摆放的同类型器件（编号不同）也能对上进度", () => {
  const preset = courseCanvasPreset("dsvlab-alu");
  const guide = buildWiringGuide(preset, "dsvlab-alu");

  // 造一份“换了编号、标号保留”的电路：模拟学生从器件栏拖入后由引擎自动编号
  const renamed = new Map(preset.components.map((device, index) => [device.id, `U${index + 1}`]));
  const circuit = {
    ...preset,
    components: preset.components.map(device => ({ ...device, id: renamed.get(device.id) })),
    wires: preset.wires.map(wire => ({
      ...wire,
      a: { comp: renamed.get(wire.a.comp), pin: wire.a.pin },
      b: { comp: renamed.get(wire.b.comp), pin: wire.b.pin },
    })),
  };
  const mapping = mapReferenceDevices(preset, circuit);
  assert.equal(mapping.size, preset.components.length, "每个参考器件都应找到画布上的对应器件");
  const progress = guideProgress(guide, circuit);
  assert.equal(progress.complete, true, "换编号后进度仍应判定为接好");
});

test("pin 对键与方向无关", () => {
  assert.equal(wirePairKey({ comp: "A", pin: 1 }, { comp: "B", pin: 2 }), wirePairKey({ comp: "B", pin: 2 }, { comp: "A", pin: 1 }));
  assert.notEqual(wirePairKey({ comp: "A", pin: 1 }, { comp: "B", pin: 2 }), wirePairKey({ comp: "A", pin: 1 }, { comp: "B", pin: 3 }));
});
