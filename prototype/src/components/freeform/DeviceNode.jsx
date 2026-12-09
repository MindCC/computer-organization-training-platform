import { Handle, Position } from "@xyflow/react";

/** 电平配色：高红、低绿、高阻灰、冲突橙——和实验台的“灯泡/导线”读数一致。 */
export function levelColor(level) {
  if (level === 1) return "#e2564f";
  if (level === 0) return "#2f9e5f";
  if (level === "X") return "#ef9c1e";
  return "#b9c4cf";
}

const GATE_SYMBOL = { and: "&", or: "≥1", xor: "=1", nand: "&̸", not: "1", tri: "▷" };

function pinOffset(pin, blueprint) {
  const usable = blueprint.w - blueprint.pad * 2;
  return blueprint.pad + usable * pin.at;
}

/** 引脚名去掉低有效前缀，改用上划线表示（和讲义写法一致）。 */
function pinLabel(name) {
  return String(name ?? "").replace(/^-/, "");
}

function ChipBody({ blueprint, levels, selected, readout }) {
  return (
    <div className={`ff-chip ${selected ? "is-selected" : ""}`} style={{ width: blueprint.w, height: blueprint.h }}>
      <span className="ff-chip-face">
        <span className="ff-chip-name">{blueprint.name}</span>
        {readout && <span className="ff-chip-readout">{readout}</span>}
      </span>
      {blueprint.pins.map((pin, index) => {
        const left = pinOffset(pin, blueprint);
        const bottom = pin.side === "bottom";
        return (
          <span
            className={`ff-pin-name ${bottom ? "is-bottom" : "is-top"} ${pin.low ? "is-low" : ""}`}
            key={`${pin.name}-${index}`}
            style={{ left }}
            title={`${pinLabel(pin.name) || "引脚"} · ${levels[index] === "Z" ? "悬空" : levels[index] === "X" ? "冲突" : levels[index]}`}
          >
            {pinLabel(pin.name)}
          </span>
        );
      })}
    </div>
  );
}

function SwitchBody({ on, onToggle, selected, label }) {
  return (
    <button
      className={`ff-switch nodrag ${on ? "is-on" : ""} ${selected ? "is-selected" : ""}`}
      aria-label={label || "开关"}
      aria-pressed={on}
      onClick={(event) => { event.stopPropagation(); onToggle(); }}
      title={on ? "开关闭合（输出高）" : "开关断开（输出低）"}
      type="button"
    >
      <span className="ff-switch-lever" />
      <span className="ff-switch-text">{on ? "1" : "0"}</span>
    </button>
  );
}

const ledStates = {
  1: { symbol: "1", description: "灯亮，高电平", className: "is-lit" },
  0: { symbol: "0", description: "灯灭，低电平", className: "is-off" },
  Z: { symbol: "Z", description: "高阻，总线无人驱动或引脚悬空", className: "is-floating" },
  X: { symbol: "X", description: "电平冲突，读数无效", className: "is-conflict" },
};

function LedBody({ level, label, selected }) {
  const { symbol, description, className } = ledStates[level] ?? ledStates.Z;
  return (
    <div className={`ff-led ${className} ${selected ? "is-selected" : ""}`} role="img" aria-label={`${label || "指示灯"}，${description}`}>
      <span className="ff-led-lens" aria-hidden="true">{symbol}</span>
      <span className="ff-led-base" aria-hidden="true" />
    </div>
  );
}

function PulseBody({ on, onPress, onFire, selected, label }) {
  return (
    <button
      className={`ff-pulse nodrag ${on ? "is-high" : ""} ${selected ? "is-selected" : ""}`}
      aria-label={label || "发出单脉冲"}
      onClick={onFire}
      onMouseDown={onFire ? undefined : () => onPress(true)}
      onMouseUp={onFire ? undefined : () => onPress(false)}
      onMouseLeave={onFire ? undefined : () => onPress(false)}
      title="按住发一个正脉冲（松开回低）"
      type="button"
    >
      <span />
    </button>
  );
}

function ClockBody({ on, onToggle, selected }) {
  return (
    <button
      className={`ff-clock nodrag ${on ? "is-high" : ""} ${selected ? "is-selected" : ""}`}
      onClick={(event) => { event.stopPropagation(); onToggle(); }}
      title="连续脉冲：点一下翻转时钟电平"
      type="button"
    >
      <span />
    </button>
  );
}

function GateBody({ blueprint, selected }) {
  return (
    <div className={`ff-gate ${selected ? "is-selected" : ""}`} style={{ width: blueprint.w, height: blueprint.h }}>
      <span>{GATE_SYMBOL[blueprint.behavior] ?? "&"}</span>
    </div>
  );
}

export function FreeformDeviceNode({ data, selected }) {
  const { id, blueprint, levels = [], label, readout, onToggle, onPulse, onFire, onStart, focusedPins, guided } = data;
  const isSmall = blueprint.w <= 40;

  return (
    <div className={`ff-node${guided ? " ff-node-guided" : ""}`} data-device-id={id}
      title={blueprint.behavior === "led" ? (ledStates[levels[0]] ?? ledStates.Z).description : undefined}
      style={{ width: blueprint.w, height: blueprint.h }}>
      {blueprint.pins.map((pin, index) => {
        const left = pinOffset(pin, blueprint);
        return (
          <Handle
            className={`ff-handle${focusedPins?.has(index) ? " ff-handle-traced" : ""}`}
            id={String(index)}
            key={`${pin.name}-${index}`}
            position={pin.side === "bottom" ? Position.Bottom : Position.Top}
            style={{ left, background: levelColor(levels[index]) }}
            title={`${pinLabel(pin.name) || "引脚"}（${levels[index] === "Z" ? "悬空" : levels[index]}）`}
            type="source"
          />
        );
      })}

      {blueprint.behavior === "switch" ? <SwitchBody on={levels[0] === 1} onToggle={onToggle} selected={selected} label={label} /> : null}
      {blueprint.behavior === "led" ? <LedBody level={levels[0]} label={label} selected={selected} /> : null}
      {blueprint.behavior === "pulse" ? <PulseBody on={levels[0] === 1} onPress={onPulse} onFire={onFire} selected={selected} label={label} /> : null}
      {blueprint.behavior === "clock" ? <ClockBody on={levels[0] === 1} onToggle={onToggle} selected={selected} /> : null}
      {isSmall && !["switch", "led", "pulse", "clock"].includes(blueprint.behavior) ? <GateBody blueprint={blueprint} selected={selected} /> : null}
      {!isSmall && !onStart ? <ChipBody blueprint={blueprint} levels={levels} selected={selected} readout={readout} /> : null}
      {onStart ? <div className="ff-chip ff-timer" style={{ width: blueprint.w, height: blueprint.h }}>
        <button className="nodrag" onClick={onStart} type="button">Start</button>
      </div> : null}

      {label ? <span className="ff-node-label" style={{ top: -16 }}>{label}</span> : null}
    </div>
  );
}

export default FreeformDeviceNode;
