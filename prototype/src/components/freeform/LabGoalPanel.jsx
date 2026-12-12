import { LAB_GOALS } from "../../labs/freeform/labGoals.js";
import { LAB_REAL_LIFE } from "../../labs/freeform/labRealLife.js";

/**
 * 实验目标面板：常驻右侧步骤栏。
 * 与导览里的「实验目标」页同源（labGoals.js），学生跳过导览后仍能随时回看。
 */
export function LabGoalPanel({ labId }) {
  const goal = LAB_GOALS[labId];
  const realLife = LAB_REAL_LIFE[labId];
  if (!goal) return null;
  return <details className="cl-goal-panel">
    <summary>实验目标 · {goal.title}</summary>
    <div className="cl-goal-body">
      <section>
        <span className="cl-goal-label">学完要会</span>
        <ol>{goal.learn.map((line, index) => <li key={index}>{line}</li>)}</ol>
      </section>
      <section>
        <span className="cl-goal-label">做完要达到</span>
        <ol>{goal.achieve.map((line, index) => <li key={index}>{line}</li>)}</ol>
      </section>
      <p className="cl-goal-pass">{goal.pass}</p>
      {realLife ? <section className="cl-goal-life">
        <span className="cl-goal-label">这在生活里有什么用</span>
        <ul>{realLife.items.map((item, index) => <li key={index}><strong>{item.scene}</strong><span>{item.link}</span></li>)}</ul>
        <p className="cl-goal-life-takeaway">{realLife.takeaway}</p>
      </section> : null}
    </div>
  </details>;
}