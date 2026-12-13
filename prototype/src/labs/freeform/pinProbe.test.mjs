import assert from "node:assert/strict";
import test from "node:test";
import {
  addComponent, addWire, createCircuit, levelLabel, pinIndices, simulate,
} from "./engine.js";
import {
  componentProbe, datasheetOrder, pinProbe, probeSummary, probeText, DATASHEET_GROUPS, SUPPLY_ROLES,
} from "./pinProbe.js";

/** 两个开关接到一个与门：用来验证“接了线但没人驱动”和“真通电平”两种状态。 */
function andCircuit({ powered }) {
  let circuit = createCircuit({ powered });
  circuit = addComponent(circuit, "Switch", 0, 0, { id: "S1", label: "SW1" });
  circuit = addComponent(circuit, "Switch", 0, 80, { id: "S2", label: "SW2" });
  circuit = addComponent(circuit, "ANDgate", 120, 40, { id: "G1" });
  const pin = (type, name) => pinIndices(type).byName.get(name);
  const out = (type, name) => (type === "ANDgate" ? (name === "A" ? 0 : 1) : 0);
  circuit = addWire(circuit, { comp: "S1", pin: out("Switch", "") }, { comp: "G1", pin: 0 });
  circuit = addWire(circuit, { comp: "S2", pin: out("Switch", "") }, { comp: "G1", pin: 1 });
  void pin;
  return circuit;
}

test("接了线但没合电源：状态是 dead，不是 off", () => {
  const circuit = andCircuit({ powered: false });
  const result = simulate(circuit);
  const probe = pinProbe(result, circuit.components.find(item => item.id === "G1"), 0);
  assert.equal(probe.wired, true);
  assert.equal(probe.connection, "dead");
  assert.equal(probe.level, "Z");
});

test("合电源且开关拨到 1：引脚状态是 live", () => {
  let circuit = andCircuit({ powered: true });
  circuit = {
    ...circuit,
    components: circuit.components.map(item => (item.id === "S1" ? { ...item, state: { on: 1 } } : item)),
  };
  const result = simulate(circuit);
  const probe = pinProbe(result, circuit.components.find(item => item.id === "G1"), 0);
  assert.equal(probe.wired, true);
  assert.equal(probe.connection, "live");
  assert.equal(probe.level, 1);
});

test("没接线的引脚：wired=false、connection=off", () => {
  const circuit = andCircuit({ powered: true });
  const result = simulate(circuit);
  const probe = pinProbe(result, circuit.components.find(item => item.id === "G1"), 2);
  assert.equal(probe.wired, false);
  assert.equal(probe.connection, "off");
  assert.equal(probe.members.length, 1);
});

test("同网成员能列出来：确认这根线连到了谁", () => {
  const circuit = andCircuit({ powered: true });
  const result = simulate(circuit);
  const members = result.netMembers("G1", 0);
  assert.deepEqual(members.sort(), ["G1#0", "S1#0"]);
});

test("电源脚不进统计，也不需要学生去接", () => {
  let circuit = createCircuit({ powered: true });
  circuit = addComponent(circuit, "74LS273", 0, 0, { id: "DR1" });
  const result = simulate(circuit);
  const probe = componentProbe(result, circuit.components[0]);
  const vcc = probe.find(item => item.name === "VCC");
  assert.equal(vcc.supply, "vcc");
  assert.ok(SUPPLY_ROLES.has("gnd"));
  const summary = probeSummary(result, circuit);
  assert.ok(!summary.off.some(name => name.endsWith(".VCC") || name.endsWith(".GND")));
});

test("汇总口径：off + dead + live 等于可统计引脚数", () => {
  const circuit = andCircuit({ powered: true });
  const result = simulate(circuit);
  const summary = probeSummary(result, circuit);
  const { off, dead, live } = summary.counts;
  assert.equal(summary.total, off + dead + live);
  assert.equal(summary.counts.off, summary.off.length);
});

test("探针文案把电平、接线与同网数量都说清楚", () => {
  const circuit = andCircuit({ powered: true });
  const result = simulate(circuit);
  const probe = pinProbe(result, circuit.components.find(item => item.id === "G1"), 0);
  const text = probeText(probe);
  assert.match(text, /低（0）|高（1）/);
  assert.match(text, /同网 2 个引脚/);
  assert.equal(levelLabel("X"), "冲突（X）");
  assert.equal(levelLabel("Z"), "悬空（Z）");
});

test("器件手册顺序：画布上已有的器件排前，分组一个不落", () => {
  const ordered = datasheetOrder(["74LS181", "RAM6116"]);
  assert.equal(ordered[0].items[0], "74LS181");
  assert.equal(ordered[1].items[0], "RAM6116");
  const all = ordered.flatMap(group => group.items);
  assert.equal(all.length, Object.values(DATASHEET_GROUPS).flat().length);
  assert.equal(new Set(all).size, all.length);
});
