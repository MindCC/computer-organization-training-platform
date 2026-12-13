import assert from "node:assert/strict";
import test from "node:test";
import {
  addComponent, advanceTimer, createCircuit, runTimerCycle, simulate,
} from "./engine.js";
import {
  TIMER_PHASES, cycleSummary, phaseTrack, timerLevels, timerPhase, timersOf,
} from "./timeScope.js";

function withTimer(phase = 0) {
  let circuit = createCircuit({ powered: true });
  circuit = addComponent(circuit, "SequeTimer", 0, 0, { id: "TGen" });
  circuit = {
    ...circuit,
    components: circuit.components.map(item => ({ ...item, state: { ...item.state, phase } })),
  };
  return circuit;
}

test("相位夹在 T1～T4 内，越界折回 T1", () => {
  assert.equal(timerPhase({ state: { phase: 2 } }), 2);
  assert.equal(timerPhase({ state: { phase: 9 } }), 0);
  assert.equal(timerPhase({ state: { phase: -1 } }), -1);
  assert.equal(timerPhase({ state: {} }), 0);
  assert.equal(timerPhase(null), 0);
});

test("讲义 Start 结束后四路全低，等待下一次启动", () => {
  const { circuit, result } = runTimerCycle(withTimer(-1), "TGen");
  const timer = timersOf(circuit)[0];
  const levels = timerLevels(timer);
  for (const name of TIMER_PHASES) {
    assert.equal(levels[name], 0);
    assert.equal(result.pinValue("TGen", name), levels[name]);
  }
  assert.equal(phaseTrack(timer).active, -1);
  assert.match(cycleSummary([], [timer]).text, /等待 Start/);
});

test("当前拍只有一根 T 输出为高，与引擎求值一致", () => {
  for (const phase of [0, 1, 2, 3]) {
    const circuit = withTimer(phase);
    const result = simulate(circuit);
    const levels = timerLevels(circuit.components[0]);
    for (const [index, name] of TIMER_PHASES.entries()) {
      assert.equal(levels[name], result.pinValue("TGen", name), `${name} 第 ${phase} 拍`);
      assert.equal(levels[name], index === phase ? 1 : 0);
    }
  }
});

test("轨道把每一拍标成 done/current/ahead，并给出下一拍与剩余步数", () => {
  const track = phaseTrack(withTimer(2).components[0]);
  assert.equal(track.active, 2);
  assert.equal(track.next, 3);
  assert.equal(track.remaining, 2);
  assert.deepEqual(track.phases.map(item => item.state), ["done", "done", "current", "ahead"]);
  const wrap = phaseTrack(withTimer(3).components[0]);
  assert.equal(wrap.next, 0);
  assert.equal(wrap.remaining, 1);
});

test("节拍 +1 会真的推动相位，走满四拍回到 T1", () => {
  let circuit = withTimer(0);
  const seen = [timerPhase(circuit.components[0])];
  for (let step = 0; step < 4; step += 1) {
    circuit = advanceTimer(circuit, "TGen");
    seen.push(timerPhase(circuit.components[0]));
  }
  assert.deepEqual(seen, [0, 1, 2, 3, 0]);
});

test("timersOf 只挑节拍发生器", () => {
  let circuit = withTimer(1);
  circuit = addComponent(circuit, "Switch", 100, 0, { id: "SW" });
  assert.deepEqual(timersOf(circuit).map(item => item.id), ["TGen"]);
  assert.deepEqual(timersOf(createCircuit()), []);
});

test("周期摘要只统计真正的时钟边沿，不把节拍器自身的跳变算进去", () => {
  let circuit = withTimer(0);
  circuit = addComponent(circuit, "74LS273", 200, 0, { id: "DR1" });
  const cycle = runTimerCycle(circuit, "TGen");
  const summary = cycleSummary(cycle.edges, timersOf(circuit));
  const timerEdges = cycle.edges.filter(edge => edge.id === "TGen").length;
  assert.equal(summary.edges, cycle.edges.length - timerEdges);
  assert.match(summary.text, /当前 T\d/);
});

test("没有节拍发生器时给明确提示，而不是空字符串", () => {
  const summary = cycleSummary([], []);
  assert.equal(summary.text, "画布上还没有节拍发生器");
  assert.equal(summary.phase, null);
});
