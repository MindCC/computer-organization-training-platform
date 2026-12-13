import assert from "node:assert/strict";
import test from "node:test";
import { buildWiringGuide, guideProgress, stepSignals } from "./wiringGuide.js";
import { courseCanvasPreset } from "./presets.js";
import { simulate } from "./engine.js";

function context(labId, patch = null) {
  const reference = courseCanvasPreset(labId);
  const guide = buildWiringGuide(reference, labId);
  const circuit = patch ? patch(reference) : reference;
  const progress = guideProgress(guide, circuit);
  return { guide, progress, result: simulate(circuit), circuit };
}

test("参考电路全接好但没合电源：每根线都是接上但无电平", () => {
  const unpowered = courseCanvasPreset("dsvlab-alu");
  const { guide, progress, result } = context("dsvlab-alu", reference => ({ ...reference, powered: false }));
  assert.equal(progress.complete, true);
  const signals = stepSignals(guide, progress, result);
  assert.equal(signals.size, guide.total);
  assert.ok([...signals.values()].every(value => value === "dead"), "断电时不应有 live");
  void unpowered;
});

test("合上电源后参考电路里出现真正接通（live）的线", () => {
  const { guide, progress, result } = context("dsvlab-alu", reference => ({ ...reference, powered: true }));
  const signals = stepSignals(guide, progress, result);
  const live = [...signals.values()].filter(value => value === "live").length;
  // 参考电路里也有“接了但上游还没驱动”的线（例如尚未拨动的开关支路），所以只断言“有 live、不是全 dead”
  assert.ok(live > 0, "合上电源后应当有带电平的线");
  assert.ok(live < guide.total, "仍应保留部分暂时没有电平的线，用于提示学生先接上游");
});

test("还没接的线是 off，不会被算成接通", () => {
  const { guide, progress, result } = context("dsvlab-alu");
  const empty = guideProgress(guide, { components: [], wires: [], seq: 0 });
  assert.equal(empty.count, 0);
  const signals = stepSignals(guide, empty, result);
  assert.ok([...signals.values()].every(value => value === "off"));
});

test("缺一根线时，只有那根是 off，其余按电平分 live/dead", () => {
  const { guide, progress, result } = context("dsvlab-alu", reference => ({
    ...reference, wires: reference.wires.slice(0, reference.wires.length - 1),
  }));
  assert.equal(progress.count, guide.total - 1);
  const signals = stepSignals(guide, progress, result);
  const off = [...signals.values()].filter(value => value === "off").length;
  assert.equal(off, 1);
});

test("没有 result 或 guide 时安全返回空表，不抛错", () => {
  assert.equal(stepSignals(null, null, null).size, 0);
  const { guide, progress } = context("dsvlab-memory");
  assert.equal(stepSignals(guide, progress, null).size, 0);
});

test("四个实验都能算出逐线状态，键与步骤一一对应", () => {
  for (const labId of ["dsvlab-alu", "dsvlab-memory", "dsvlab-datapath", "dsvlab-cpu"]) {
    const { guide, progress, result } = context(labId);
    const signals = stepSignals(guide, progress, result);
    assert.equal(signals.size, guide.steps.length, `${labId} 步数一致`);
    for (const step of guide.steps) assert.ok(signals.has(step.id), `${labId} 缺 ${step.id}`);
  }
});
