/**
 * 节拍观测：把「节拍发生器 + 时钟步」的解释整理成时序条。
 *
 * DS-VLAB 的 SequeTimer 有 Ts/Stop/Step/Start 和 T1~T4，学生靠盯着 T 引脚亮灭理解
 * “一个机器周期由四个节拍组成”。本机的引擎里节拍只是一个 phase 数字，
 * 界面上只有“节拍 +1”按钮——学生看不到它到底走到第几拍、下一步会去哪。
 *
 * 这里只做呈现层的推导：读 circuit 里 SequeTimer 的 phase，算出当前拍与前后关系，
 * 不改电路、不参与判分。
 */

export const TIMER_PHASES = Object.freeze(["T1", "T2", "T3", "T4"]);

/** 单步模式在脉冲之间停在 -1，四路均为低电平。 */
export function timerPhase(component) {
  const phase = Number(component?.state?.phase ?? 0);
  if (phase === -1) return -1;
  if (!Number.isInteger(phase) || phase < 0 || phase > 3) return 0;
  return phase;
}

/** 器件当前该点亮哪根 T 输出（与 engine 里 sequeTimer 的 drive 口径一致）。 */
export function timerLevels(component) {
  const active = timerPhase(component);
  return TIMER_PHASES.reduce((levels, name, index) => {
    levels[name] = index === active ? 1 : 0;
    return levels;
  }, {});
}

/**
 * 相位轨道：给界面画“T1 → T2 → T3 → T4 → 回到 T1”的圆环/长条。
 * 返回每一拍的 id、当前标记、下一拍、以及走完整个周期的剩余步数。
 */
export function phaseTrack(component) {
  const active = timerPhase(component);
  return {
    active,
    next: (active + 1) % 4,
    remaining: active === -1 ? 1 : 4 - active,
    phases: TIMER_PHASES.map((name, index) => ({
      name,
      index,
      state: index === active ? "current" : index < active ? "done" : "ahead",
    })),
  };
}

/** 画布上所有节拍发生器；没有就返回空数组（界面据此决定是否显示时序条）。 */
export function timersOf(circuit) {
  return (circuit?.components ?? []).filter(component => component.type === "SequeTimer");
}

/**
 * 节拍 + 时钟边的合并摘要：一次 Start 走完 T1~T4 后，告诉学生这一周期动了哪些寄存器。
 * 只统计 engine 真正报出来的边沿（edges），不推测。
 */
export function cycleSummary(edges = [], timers = []) {
  const timed = new Set(timers.map(component => component.id));
  const clocked = edges.filter(edge => !timed.has(edge.id));
  return {
    timerId: timers[0]?.id ?? null,
    phase: timers[0] ? timerPhase(timers[0]) : null,
    edges: clocked.length,
    text: timers.length
      ? (timerPhase(timers[0]) === -1 ? "等待 Start" : `当前 ${TIMER_PHASES[timerPhase(timers[0])]}`)
        + (clocked.length ? `，上次操作产生 ${clocked.length} 次时钟跳变` : "")
      : "画布上还没有节拍发生器",
  };
}
