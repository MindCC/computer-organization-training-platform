import assert from "node:assert/strict";
import test from "node:test";

import { CONTROL_STORE, CONTROL_STORE_WIDTH, CPU_LAB_WIRES, EXPECTED_BRANCHES, applyCpuLabAction, createCpuLabState, decodeControlWord } from "../cpuLab.js";
import { addComponent, addWire, createCircuit, evaluate, pinIndices, serializeCircuit, deserializeCircuit } from "./engine.js";

/** 控存芯片 + 一片把 A0~A5/CE/OE 拉低的开关，最小可读控制字的电路。 */
function storeCircuit() {
  let circuit = createCircuit({ powered: true });
  circuit = addComponent(circuit, "EPROM2716C3", 0, 0, { id: "U1" });
  circuit = addComponent(circuit, "Switch", 0, 0, { id: "S0", state: { on: 0 } });
  const { byName } = pinIndices("EPROM2716C3");
  for (const pin of ["-CE", "-OE", "A0", "A1", "A2", "A3", "A4", "A5"]) {
    circuit = addWire(circuit, { comp: "S0", pin: 0 }, { comp: "U1", pin: byName.get(pin) });
  }
  return circuit;
}

const drivenBits = (result, count) => Array.from({ length: count }, (unused, i) => result.pinValue("U1", `Q${i}`))
  .filter((value) => value === 0 || value === 1).length;

test("控存只有 24 位：位 23~0 全部有输出，位 24 以上不存在", () => {
  assert.equal(CONTROL_STORE_WIDTH, 24);
  const { result } = evaluate(storeCircuit());
  assert.equal(drivenBits(result, 24), 24, "Q0~Q23 应全部有确定电平");
});

test("控存共 15 条 24 位控制字，下标即八进制微地址 00～16", () => {
  assert.equal(CONTROL_STORE.length, 15);
  for (const [index, word] of CONTROL_STORE.entries()) {
    assert.ok(word >= 0 && word <= 0xffffff, `第 ${index} 条超出 24 位`);
  }
});

/** 接线 → 开电源 → 解除清零 → 设定 IR7～IR5，再单步 n 拍，返回走过的微地址标签。 */
function stepLabels(irBits, steps) {
  let state = createCpuLabState();
  for (const wire of CPU_LAB_WIRES) state = applyCpuLabAction(state, { type: "wire", id: wire.id }).state;
  state = applyCpuLabAction(state, { type: "power" }).state;
  state = applyCpuLabAction(state, { type: "clr", value: 1 }).state;
  state = applyCpuLabAction(state, { type: "ir", value: irBits }).state;
  for (let i = 0; i < steps; i += 1) state = applyCpuLabAction(state, { type: "start" }).state;
  return state.trace.map((cycle) => cycle.label);
}

test("控存自己走出取指回路与三条分支，与流程图一致", () => {
  // 每条控制字的低 4 位都要指向表内单元，控存才是闭合的。
  for (const [index, word] of CONTROL_STORE.entries()) {
    assert.ok((word & 0x0f) < CONTROL_STORE.length, `第 ${index} 条的后继微地址越界`);
  }
  const has = (labels, sequence) => labels.some((unused, start) => sequence.every((label, offset) => labels[start + offset] === label));
  const flows = { ADD: [1, 10], STA: [2, 8], JMP: [3, 7] };
  for (const [name, [irBits, steps]] of Object.entries(flows)) {
    const labels = stepLabels(irBits, steps);
    assert.ok(has(labels, EXPECTED_BRANCHES[name]), `${name} 分支应走出 ${EXPECTED_BRANCHES[name].join("→")}，实走 ${labels.join("→")}`);
  }
  // IR7～IR5=000（IN）时回到 10 号，再回 02，构成反复取指的回路。
  assert.ok(has(stepLabels(0, 12), ["02", "03", "10", "02"]), "取指回路应为 02→03→10→02");
});

test("逐条微指令都能按表 7-2 的字段解码", () => {
  for (const [index, word] of CONTROL_STORE.entries()) {
    const fields = decodeControlWord(word);
    assert.equal(fields.microAddress, word & 0x0f, `第 ${index} 条的 μA3~μA0 应取自低位`);
    assert.ok([0, 1].includes(fields.s3), `第 ${index} 条的 S3 应是单比特`);
  }
});

test("电路存档不带控存版本概念，旧存档里的多余字段会被忽略", () => {
  const circuit = storeCircuit();
  const restored = deserializeCircuit(JSON.parse(JSON.stringify(serializeCircuit(circuit))));
  assert.equal("storeVersion" in restored, false);
  // 兼容早期存档：多出来的 storeVersion 不会影响求值
  const legacy = deserializeCircuit({ ...serializeCircuit(circuit), storeVersion: "C4" });
  assert.equal(evaluate(legacy).result.conflicts.length, 0);
});
