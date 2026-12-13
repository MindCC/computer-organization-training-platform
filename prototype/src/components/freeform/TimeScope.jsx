import { TIMER_PHASES, phaseTrack, timerLevels } from "../../labs/freeform/timeScope.js";

/**
 * 节拍观测条：把 SequeTimer 的 T1~T4 画成一条可见的轨道。
 *
 * 为什么值得单独占一条：讲义里「一个机器周期 = 四个节拍」是学生最抽象的一关，
 * 引擎里它只是一个 0~3 的相位数字，光靠“节拍 +1”按钮根本看不出走到哪。
 * 这里只读 phase，不参与求值，也不改变判分。
 */
export function TimeScope({ timer, text, onStep }) {
  const track = phaseTrack(timer);
  const levels = timerLevels(timer);
  return (
    <div className="ff-time-scope" role="group" aria-label="节拍观测">
      <span className="ff-time-title">节拍</span>
      <ol className="ff-time-track">
        {TIMER_PHASES.map((name, index) => (
          <li
            aria-current={index === track.active ? "step" : undefined}
            className={`ff-time-phase is-${track.phases[index].state}${levels[name] ? " is-high" : ""}`}
            key={name}
          >
            <b>{name}</b>
            <em>{levels[name] ? 1 : 0}</em>
          </li>
        ))}
      </ol>
      <span className="ff-time-note">
        {text}
        {timer && (onStep ? `，再走 ${track.remaining} 步回到 T1` : "。每次走完 T1～T4 后全部回到低电平。")}
      </span>
      {onStep ? <button className="ff-time-step" onClick={onStep} type="button">节拍 +1</button> : null}
    </div>
  );
}

export default TimeScope;
