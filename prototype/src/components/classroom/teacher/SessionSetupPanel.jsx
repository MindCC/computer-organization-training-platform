import { useState } from "react";
import { ChalkboardTeacher, ClockCountdown } from "@phosphor-icons/react";

export function SessionSetupPanel({ className, createSession, loading = false, error = null }) {
  const [durationMinutes, setDurationMinutes] = useState(45);
  const [passScore, setPassScore] = useState(80);
  const [allowMakeup, setAllowMakeup] = useState(false);
  const [validationError, setValidationError] = useState("");

  async function handleSubmit(event) {
    event.preventDefault();
    const duration = Number(durationMinutes);
    const score = Number(passScore);
    if (!Number.isInteger(duration) || duration < 10 || duration > 180) {
      setValidationError("课堂时长必须是 10 至 180 分钟的整数");
      return;
    }
    if (!Number.isInteger(score) || score < 60 || score > 100) {
      setValidationError("及格分数必须是 60 至 100 的整数");
      return;
    }
    setValidationError("");
    try {
      await createSession?.({ templateKey: "computer-data-flow", durationMinutes: duration, passScore: score, allowMakeup });
    } catch {
      // The shared teacher hook exposes the structured error below without losing form state.
    }
  }

  return (
    <section className="teacher-session-setup" aria-labelledby="teacher-session-setup-title">
      <header>
        <span className="classroom-kicker">课堂任务控制</span>
        <h2 id="teacher-session-setup-title">为{className ?? "当前班级"}创建课堂场次</h2>
        <p>使用固定的四阶段计算机数据流任务，创建后可检查配置再开始。</p>
      </header>
      <form onSubmit={handleSubmit}>
        <label>
          <span>任务包</span>
          <select aria-label="任务包" value="computer-data-flow" disabled>
            <option value="computer-data-flow">计算机五大部件与数据流</option>
          </select>
        </label>
        <label>
          <span>课堂时长（分钟）</span>
          <input aria-label="课堂时长（分钟）" min="10" max="180" step="1" type="number" value={durationMinutes} onChange={(event) => setDurationMinutes(event.target.value)} />
        </label>
        <label>
          <span>及格分数</span>
          <input aria-label="及格分数" min="60" max="100" step="1" type="number" value={passScore} onChange={(event) => setPassScore(event.target.value)} />
        </label>
        <label className="teacher-session-makeup">
          <input aria-label="允许课后补做" checked={allowMakeup} type="checkbox" onChange={(event) => setAllowMakeup(event.target.checked)} />
          <span>允许课后补做</span>
        </label>
        {validationError ? <p className="teacher-session-error" role="alert">{validationError}</p> : null}
        {error ? <p className="teacher-session-error" role="alert">创建失败：{error.message ?? String(error)}</p> : null}
        <button className="classroom-primary-action" disabled={loading} type="submit">
          {loading ? <ClockCountdown size={18} /> : <ChalkboardTeacher size={18} />}
          {loading ? "正在创建" : "创建课堂场次"}
        </button>
      </form>
    </section>
  );
}
