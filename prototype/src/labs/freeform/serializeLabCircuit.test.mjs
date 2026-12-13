import assert from "node:assert/strict";
import test from "node:test";
import {
  addComponent, addWire, createCircuit, pinIndices, serializeCircuit, simulate,
} from "./engine.js";
import { courseCanvasPreset } from "./presets.js";
import {
  CIRCUIT_FILE_KIND, circuitFileName, loadGuard, packCircuitFile, packCircuitText,
  unpackCircuitFile, unpackCircuitText,
} from "./serializeLabCircuit.js";

function sample() {
  let circuit = createCircuit({ powered: true });
  circuit = addComponent(circuit, "Switch", 10, 20, { id: "SWALU", label: "ALU-BUS" });
  circuit = addComponent(circuit, "74LS181", 200, 60, { id: "ALU1", label: "181 低位" });
  circuit = addWire(circuit, { comp: "SWALU", pin: 0 }, { comp: "ALU1", pin: pinIndices("74LS181").byName.get("M") });
  return circuit;
}

test("导出的存档带文件头，能原样读回同一块电路", () => {
  const circuit = sample();
  const file = packCircuitFile({ labId: "dsvlab-alu", circuit, title: "第一版" });
  assert.equal(file.kind, CIRCUIT_FILE_KIND);
  assert.equal(file.labId, "dsvlab-alu");
  const loaded = unpackCircuitFile(JSON.parse(JSON.stringify(file)), { labId: "dsvlab-alu" });
  assert.equal(loaded.circuit.components.length, 2);
  assert.equal(loaded.circuit.wires.length, 1);
  assert.equal(loaded.circuit.powered, true);
  assert.equal(loaded.circuit.components[0].label, "ALU-BUS");
});

test("存回来再求值，引脚电平与导出前一致", () => {
  const circuit = sample();
  const before = simulate(circuit);
  const restored = unpackCircuitFile(packCircuitFile({ labId: "dsvlab-alu", circuit }), { labId: "dsvlab-alu" });
  const after = simulate(restored.circuit);
  assert.equal(after.pinValue("ALU1", "M"), before.pinValue("ALU1", "M"));
  assert.equal(after.pinWired("ALU1", "M"), true);
});

test("存入的存储器内容与器件状态不丢", () => {
  let circuit = createCircuit({ powered: false });
  circuit = addComponent(circuit, "RAM6116", 0, 0, { id: "U1" });
  const cells = Uint8Array.from({ length: 2048 }, (unused, index) => (index === 3 ? 0x5a : 0));
  circuit = { ...circuit, components: circuit.components.map(item => ({ ...item, state: { cells } })) };
  const restored = unpackCircuitFile(packCircuitFile({ labId: "dsvlab-memory", circuit }), { labId: "dsvlab-memory" });
  assert.equal(restored.circuit.components[0].state.cells[3], 0x5a);
  assert.ok(restored.circuit.components[0].state.cells instanceof Uint8Array);
});

test("跨实验的存档被拒绝", () => {
  const file = packCircuitFile({ labId: "dsvlab-alu", circuit: sample() });
  assert.throws(() => unpackCircuitFile(file, { labId: "dsvlab-cpu" }), /属于「dsvlab-alu」/);
});

test("没有文件头的老存档仍然能读", () => {
  const bare = serializeCircuit(sample());
  const loaded = unpackCircuitFile(bare, { labId: "dsvlab-alu" });
  assert.equal(loaded.circuit.components.length, 2);
  assert.equal(loaded.labId, "dsvlab-alu");
});

test("坏文件按格式错误拒绝，不做半修复", () => {
  assert.throws(() => unpackCircuitFile(null), /不是一个电路存档/);
  assert.throws(() => unpackCircuitFile({ kind: "something-else" }), /文件类型不对/);
  assert.throws(() => unpackCircuitFile({ kind: CIRCUIT_FILE_KIND, version: 99, circuit: serializeCircuit(sample()) }), /版本 99 暂不支持/);
  assert.throws(() => unpackCircuitFile({ kind: CIRCUIT_FILE_KIND, circuit: { components: [{ type: "不存在的芯片" }] } }), /不认识的器件/);
  assert.throws(() => unpackCircuitText("not json"), /不是合法的 JSON/);
});

test("器件或导线超出上限时拒绝", () => {
  const many = { components: Array.from({ length: 401 }, () => ({ type: "Switch" })) };
  assert.throws(() => unpackCircuitFile({ kind: CIRCUIT_FILE_KIND, circuit: many }), /器件数量超出上限/);
});

test("文件名稳定可读", () => {
  assert.equal(circuitFileName("dsvlab-alu", new Date(2026, 11, 13)), "dsvlab-alu-电路-20261213.json");
});

test("整条讲义参考电路可以完整往返", () => {
  for (const labId of ["dsvlab-alu", "dsvlab-memory", "dsvlab-datapath", "dsvlab-cpu"]) {
    const circuit = courseCanvasPreset(labId);
    const text = packCircuitText({ labId, circuit });
    const loaded = unpackCircuitText(text, { labId });
    assert.equal(loaded.circuit.components.length, circuit.components.length, `${labId} 器件数`);
    assert.equal(loaded.circuit.wires.length, circuit.wires.length, `${labId} 导线数`);
    assert.deepEqual(
      simulate(loaded.circuit).pinValues,
      simulate(circuit).pinValues,
      `${labId} 每个引脚电平`,
    );
  }
});

test("空画布存档会提示，已有进度时不静默清空", () => {
  const empty = unpackCircuitFile(packCircuitFile({ labId: "dsvlab-alu", circuit: createCircuit() }), { labId: "dsvlab-alu" });
  assert.match(loadGuard(sample(), empty.circuit), /空画布/);
  assert.equal(loadGuard(createCircuit(), empty.circuit), null);
});
