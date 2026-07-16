import { ArrowCounterClockwise, ArrowLeft, Medal, Star } from "@phosphor-icons/react";

export function MissionSettlement({
  badge,
  score = 0,
  xp = 0,
  stars = 0,
  strength,
  weakness,
  review,
  onReview,
  onOptimizeAgain,
  onReturn,
}) {
  return (
    <main className="mission-settlement" aria-labelledby="mission-settlement-title">
      <header className="mission-settlement__header">
        <Medal aria-hidden="true" size={42} weight="fill" />
        <span className="classroom-kicker">任务结算</span>
        <h1 id="mission-settlement-title">{badge || "课堂任务已完成"}</h1>
      </header>
      <div className="mission-settlement__metrics" aria-label="结算指标">
        <span><small>得分</small><strong>{score}</strong></span>
        <span><small>XP</small><strong>{xp}</strong></span>
        <span><small>星级</small><strong><Star aria-hidden="true" size={18} weight="fill" /> {stars}</strong></span>
      </div>
      <div className="mission-settlement__review">
        <section><small>优势</small><strong>{strength || "数据通路识别稳定"}</strong></section>
        <section><small>待加强</small><strong>{weakness || "按复盘建议再优化一次"}</strong></section>
        <p>{review || "回看关键步骤，确认数据、地址与控制信号的路径。"}</p>
      </div>
      <div className="mission-settlement__actions">
        <button className="ghost-button" onClick={onReview} type="button">复盘过程</button>
        <button className="ghost-button" onClick={onOptimizeAgain} type="button"><ArrowCounterClockwise aria-hidden="true" size={17} />再优化一次</button>
        <button className="classroom-primary-action" onClick={onReturn} type="button"><ArrowLeft aria-hidden="true" size={17} />返回课程路线</button>
      </div>
    </main>
  );
}
