import { useEffect, useRef, useState } from "react";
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
  // 整块开关都能拖：按在开关上移动超过 4px 视为拖动（不拨动），原地按下松开才算拨动。
  // 之前整块带 nodrag，只有上方 13px 的标签能拖；画布缩到 0.2 倍时那条只剩两三像素，抓不到。
  const down = useRef(null);

  return (
    <div
      className={`ff-switch ${on ? "is-on" : ""} ${selected ? "is-selected" : ""}`}
      title={`当前拨位 ${on ? 1 : 0} · 单击切换，按住可拖动`}
    >
      <button
        className="ff-switch-btn"
        aria-label={label || "开关"}
        aria-pressed={on}
        onPointerDown={(event) => { down.current = { x: event.clientX, y: event.clientY }; }}
        onClick={(event) => {
          event.stopPropagation();
          const start = down.current;
          down.current = null;
          if (event.detail > 0 && start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 4) return;
          onToggle();
        }}
        type="button"
      >
        <span className="ff-switch-lever" />
        <span className="ff-switch-text">{on ? "1" : "0"}</span>
      </button>
    </div>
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

function PulseBody({ on, onPress, onFire, selected, label, powered }) {
  const [feedback, setFeedback] = useState(null);
  useEffect(() => {
    if (!feedback) return;
    const timer = setTimeout(() => setFeedback(null), 1000);
    return () => clearTimeout(timer);
  }, [feedback]);

  function trigger(event) {
    event.stopPropagation();
    if (powered) onFire();
    setFeedback(previous => ({ sent: powered, count: (previous?.count ?? 0) + 1 }));
  }

  return <>
    <button
      className={`ff-pulse nodrag${on ? " is-high" : ""}${selected ? " is-selected" : ""}`}
      aria-label={label || "发出单脉冲"}
      onClick={onFire ? trigger : undefined}
      onMouseDown={onFire ? undefined : () => onPress(true)}
      onMouseUp={onFire ? undefined : () => onPress(false)}
      onMouseLeave={onFire ? undefined : () => onPress(false)}
      title={onFire ? "点一下发一个正脉冲" : "按住发一个正脉冲（松开回低）"}
      type="button"
    >
      <span key={feedback?.count} className={feedback?.sent ? "ff-pulse-flash" : undefined} />
    </button>
    {onFire && <span className={`ff-pulse-status${feedback?.sent ? " is-sent" : ""}`} role="status">
      {feedback && (feedback.sent ? "脉冲已发出" : "请先合上总电源")}
    </span>}
  </>;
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
  const { id, blueprint, levels = [], label, readout, onToggle, onPulse, onFire, onStart, focusedPins, guided, powered, switchOn, timerFeedback,
    wiringStart, wiringEnd, wiringArmed, onWiringPin, pinConnections = [], pinPeers = [] } = data;
  /** 引脚探针提示：接没接、什么电平、连到哪——三段缺一不可，学生靠它判断接对了没。 */
  const pinProbeTitle = index => {
    const pin = blueprint.pins[index];
    const name = pinLabel(pin.name) || "引脚";
    const raw = levels[index];
    const level = raw === "Z" ? "悬空（Z）" : raw === "X" ? "冲突（X）" : raw === 1 || raw === "1" ? "高（1）" : "低（0）";
    const wired = (pinConnections[index] ?? "off") !== "off";
    const peers = pinPeers[index];
    const net = wired ? `接了线：${peers?.length ? peers.join("、") : "同一根网"}` : "没接进网络";
    return `${name} · ${level} · ${net}`;
  };
  const isSmall = blueprint.w <= 40;
  const isSwitch = blueprint.behavior === "switch";

  return (
    <div className={`ff-node${guided && !guided.flash ? " ff-node-guided" : ""}`} data-device-id={id}
      title={blueprint.behavior === "led" ? (ledStates[levels[0]] ?? ledStates.Z).description : undefined}
      style={{ width: blueprint.w, height: blueprint.h }}>
      {blueprint.pins.map((pin, index) => {
        const left = pinOffset(pin, blueprint);
        const wiringRole = wiringStart === index ? "start" : wiringEnd === index ? "end" : null;
        const wiringTag = wiringRole === "start" ? (wiringArmed ? "① 已选起点" : "① 起点") : "② 终点";
        const activate = event => { event.stopPropagation(); onWiringPin(wiringRole); };
        return (
          <Handle
            className={`ff-handle${focusedPins?.has(index) ? " ff-handle-traced" : ""}`}
            id={String(index)}
            key={`${pin.name}-${index}`}
            position={pin.side === "bottom" ? Position.Bottom : Position.Top}
            style={{ left, background: levelColor(levels[index]) }}
            title={pinProbeTitle(index)}
            data-connection={pinConnections?.[index] ?? "off"}
            type="source"
            {...(wiringRole && {
              "data-wiring-pin": wiringRole, "data-wiring-tag": wiringTag,
              "aria-label": `${wiringRole === "start" ? "接线起点" : "接线终点"} ${label || blueprint.name} ${pin.name || "唯一引脚"}`,
              role: "button", tabIndex: 0, onClick: activate,
              onKeyDown: event => {
                if (event.key !== "Enter" && event.key !== " ") return;
                event.preventDefault();
                activate(event);
              },
            })}
          />
        );
      })}

      {isSwitch ? <SwitchBody on={switchOn} onToggle={onToggle} selected={selected} label={label} /> : null}
      {blueprint.behavior === "led" ? <LedBody level={levels[0]} label={label} selected={selected} /> : null}
      {blueprint.behavior === "pulse" ? <PulseBody on={levels[0] === 1} onPress={onPulse} onFire={onFire} selected={selected} label={label} powered={powered} /> : null}
      {blueprint.behavior === "clock" ? <ClockBody on={levels[0] === 1} onToggle={onToggle} selected={selected} /> : null}
      {isSmall && !["switch", "led", "pulse", "clock"].includes(blueprint.behavior) ? <GateBody blueprint={blueprint} selected={selected} /> : null}
      {!isSmall && !onStart ? <ChipBody blueprint={blueprint} levels={levels} selected={selected} readout={readout} /> : null}
      {onStart ? <div className="ff-chip ff-timer" style={{ width: blueprint.w, height: blueprint.h }}>
        <button className="ff-timer-start nodrag" onClick={event => { event.stopPropagation(); onStart(); }}
          title="点击一次执行 T1～T4" type="button">
          Start
          {timerFeedback?.recorded && <span key={timerFeedback.sequence} className="ff-timer-flash" aria-hidden="true" />}
        </button>
        <span className={`ff-timer-status${timerFeedback ? timerFeedback.recorded ? " is-recorded" : " is-warning" : ""}`} role="status">
          {timerFeedback?.text ?? "T1–T4 单步"}
        </span>
      </div> : null}

      {isSwitch ? <span className="ff-node-label ff-switch-grip" title="点一下拨动开关；按住任意位置都能拖动">
        <span aria-hidden="true">⋮</span>{label}
      </span> : label ? <span className="ff-node-label" style={{ top: -16 }}>{label}</span> : null}
      {guided?.flash && <span key={guided.flash} className="ff-node-beacon" aria-hidden="true" />}
    </div>
  );
}

export default FreeformDeviceNode;
