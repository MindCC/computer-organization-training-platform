import { useEffect, useState } from "react";

import { endpointText } from "../../labs/freeform/wiringGuide.js";

/**
 * 接线指引面板：按「先把控制脚接完、再拉数据/地址、最后接灯」的顺序，
 * 把参考电路的每一根线摊成可以照着做的一步。
 */
export function WiringGuide({
  guide,
  progress,
  activeStepId,
  onPickStep,
  onPlaceDevices,
  onLoadPreset,
  showGhost,
  onToggleGhost,
  endpoints,
  signals,
}) {
  const next = progress.next;
  // 折叠：默认只展开「下一根」所在的那一组，其余收起来，否则几十根线铺满侧栏
  const [expanded, setExpanded] = useState(() => new Set());
  const nextGroupId = next?.groupId;
  useEffect(() => {
    if (!nextGroupId) return;
    setExpanded((current) => (current.has(nextGroupId) ? current : new Set(current).add(nextGroupId)));
  }, [nextGroupId]);

  if (!guide) {
    return <div className="ff-guide ff-guide-empty">这个实验还没有接线指引，可以先点「怎么用？」看基本操作。</div>;
  }
  const step = activeStepId ? guide.steps.find(item => item.id === activeStepId) ?? next : next;
  const percent = guide.total ? Math.round((progress.count / guide.total) * 100) : 0;
  // 接通 = 有电平的线；和“接了线”分开数，学生才知道差的是电源或上游
  const liveCount = signals ? [...signals.values()].filter(value => value === "live").length : 0;
  const deadCount = signals ? [...signals.values()].filter(value => value === "dead").length : 0;

  return (
    <div className="ff-guide" data-guide-progress={progress.count} data-guide-total={guide.total}>
      <div className="ff-guide-head">
        <strong>接线指引</strong>
        <span>{progress.count} / {guide.total} 根{liveCount || deadCount ? ` · 接通 ${liveCount}` : ""}</span>
      </div>
      <div className="ff-guide-bar" aria-hidden="true"><i style={{ width: `${percent}%` }} /></div>
      <p className="ff-guide-intro">
        按下面的顺序一根一根接。点某一步，画布会把要连的两个引脚圈出来。
      </p>
      {deadCount ? (
        <p className="ff-guide-signal-note" data-guide-dead={deadCount}>
          有 {deadCount} 根线接好了但还没有电平：先合上电源，或先把上游器件的接线补齐。
        </p>
      ) : null}

      {progress.missing.length ? (
        <section className="ff-guide-devices">
          <h4>第一步：把器件摆上画布</h4>
          <ul>
            {guide.components.map((need) => {
              const have = need.labels.length - (progress.missing.find(item => item.type === need.type)?.shortage ?? 0);
              return (
                <li className={have >= need.labels.length ? "ok" : ""} key={need.type}>
                  <span>{have >= need.labels.length ? "✓" : "○"}</span>
                  <b>{need.title}</b>
                  <em>{have}/{need.labels.length}</em>
                </li>
              );
            })}
          </ul>
          {onPlaceDevices ? (
            <button className="ff-guide-place" onClick={onPlaceDevices} type="button">
              按讲义位置摆放全部器件（不接线）
            </button>
          ) : null}
          {onLoadPreset ? (
            <button className="ff-guide-link" onClick={onLoadPreset} type="button">
              或者直接载入已接好的参考电路
            </button>
          ) : null}
        </section>
      ) : null}

      {progress.complete ? (
        <div className="ff-guide-done" data-guide-complete="true">
          <strong>接线完成 ✓</strong>
          <span>合上电源，再按讲义步骤操作开关和脉冲。</span>
        </div>
      ) : (
        <div
          className="ff-guide-next"
          data-guide-from={endpoints ? `${endpoints[0].comp}#${endpoints[0].pin}` : ""}
          data-guide-next={next?.id ?? ""}
          data-guide-to={endpoints ? `${endpoints[1].comp}#${endpoints[1].pin}` : ""}
        >
          <span>下一步 · 第 {positionOf(guide, next)} 根</span>
          <div className="ff-guide-pair">
            <b>{next ? endpointText(next.from) : ""}</b>
            <i aria-hidden="true">⟷</i>
            <b>{next ? endpointText(next.to) : ""}</b>
          </div>
          <button onClick={() => next && onPickStep(next)} type="button">在画布上指出来</button>
        </div>
      )}

      <label className="ff-guide-ghost">
        <input checked={showGhost} onChange={onToggleGhost} type="checkbox" />
        在画布上画出这一步的走线
      </label>

      <ol className="ff-guide-groups">
        {guide.groups.map((group) => {
          const doneCount = group.steps.filter(item => progress.done.has(item.id)).length;
          const open = expanded.has(group.id);
          const isActive = group.steps.some(item => item.id === step?.id);
          return (
            <li className={`ff-guide-group${open ? " is-open" : ""}${isActive ? " is-active" : ""}`} data-guide-group={group.id} key={group.id}>
              <button
                aria-expanded={open}
                className="ff-guide-group-head"
                onClick={() => setExpanded((current) => {
                  const nextSet = new Set(current);
                  if (nextSet.has(group.id)) nextSet.delete(group.id);
                  else nextSet.add(group.id);
                  return nextSet;
                })}
                type="button"
              >
                <span className="ff-guide-caret" aria-hidden="true">{open ? "▾" : "▸"}</span>
                <span className="ff-guide-group-title">{group.index}. {group.title}</span>
                <em className={doneCount === group.steps.length ? "is-done" : ""}>{doneCount}/{group.steps.length}</em>
              </button>
              {open ? (
                <ul>
                  {group.steps.map((item) => {
                    const done = progress.done.has(item.id);
                    const picked = step?.id === item.id;
                    const signal = signals?.get(item.id) ?? null;
                    return (
                      <li key={item.id}>
                        <button
                          aria-pressed={picked}
                          className={`ff-guide-step${done ? " is-done" : ""}${picked ? " is-picked" : ""}${signal ? ` is-${signal}` : ""}`}
                          data-guide-done={done}
                          data-guide-signal={signal ?? undefined}
                          data-guide-step={item.id}
                          onClick={() => onPickStep(item)}
                          title={signal === "dead" ? "线接上了，但这个网还没有电平：先合上电源，或先把上游器件接完" : undefined}
                          type="button"
                        >
                          <span className="ff-guide-check">{done ? "✓" : "○"}</span>
                          <span className="ff-guide-pair-mini">
                            <b>{endpointText(item.from)}</b>
                            <i aria-hidden="true">⟷</i>
                            <b>{endpointText(item.to)}</b>
                          </span>
                          {signal === "dead" ? <em className="ff-guide-signal">无电平</em> : null}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              ) : null}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function positionOf(guide, step) {
  if (!step) return guide.total;
  return guide.steps.findIndex(item => item.id === step.id) + 1;
}

export default WiringGuide;
