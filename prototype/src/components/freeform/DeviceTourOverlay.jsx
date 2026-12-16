import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { DEVICE_TOURS } from "../../labs/freeform/deviceTours.js";
import { LAB_GOALS } from "../../labs/freeform/labGoals.js";
import { LAB_REAL_LIFE } from "../../labs/freeform/labRealLife.js";
import { DEVICE_REAL_LIFE } from "../../labs/freeform/deviceRealLife.js";

/**
 * 元件导览：蒙版 + 逐个高亮 + 原理讲解。
 * 用 DOM 实测器件位置（不依赖画布内部坐标），缩放/滚动都能跟随。
 */
/**
 * 同一次页面会话里已经关掉的导览：即使画布因切换步骤/模式被重新挂载，
 * 也不再把蒙层弹回盖住开关和 Start。localStorage 被隐私模式禁用时这层兜底仍然有效。
 */
const dismissedThisSession = new Set();

export function DeviceTourOverlay({ labId, containerRef, onFinish }) {
  const tour = DEVICE_TOURS[labId];
  const dismissalKey = `ff-tour-seen:${labId}`;
  const [open, setOpen] = useState(() => {
    if (!tour || dismissedThisSession.has(labId)) return false;
    try { return localStorage.getItem(dismissalKey) !== "1"; } catch { return false; }
  });
  const [step, setStep] = useState(0);
  const [phase, setPhase] = useState("devices");
  const [rect, setRect] = useState(null);
  const [rects, setRects] = useState([]);
  const cardRef = useRef(null);
  // 卡片实际高度随文案变化（且受 max-height 限制），必须实测，
  // 否则定位用固定 210px 估算，底部按钮会被视口裁掉。
  const [cardSize, setCardSize] = useState({ width: 340, height: 305 });
  const total = tour?.order.length ?? 0;
  const goal = LAB_GOALS[labId];
  const realLife = LAB_REAL_LIFE[labId];
  const deviceLife = DEVICE_REAL_LIFE[labId]?.[tour?.order[step] ?? ""] ?? "";

  const currentId = tour?.order[step];
  const device = currentId ? tour.devices[currentId] : null;

  const measure = useCallback(() => {
    const container = containerRef.current;
    if (!container || !tour) return;
    const base = container.getBoundingClientRect();
    const found = [];
    for (const id of tour.order) {
      const node = container.querySelector(`.react-flow__node[data-id="${id}"]`);
      if (!node) continue;
      const r = node.getBoundingClientRect();
      found.push({ id, left: r.left - base.left, top: r.top - base.top, width: r.width, height: r.height });
    }
    setRects(found);
    if (phase === "devices" && currentId) {
      const hit = found.find(item => item.id === currentId);
      setRect(hit ?? null);
    } else {
      setRect(null);
    }
  }, [containerRef, tour, phase, currentId]);

  useLayoutEffect(() => {
    if (!open) return undefined;
    const container = containerRef.current;
    const observer = container ? new ResizeObserver(measure) : null;
    if (container && observer) observer.observe(container);
    window.addEventListener("resize", measure);
    // ReactFlow 首帧可能还没渲染完器件：轮询几次直到测到位置
    let cancelled = false;
    let tries = 0;
    const tick = () => {
      if (cancelled) return;
      measure();
      tries += 1;
      if (tries < 20) window.setTimeout(tick, 120);
    };
    tick();
    return () => {
      cancelled = true;
      if (observer && container) observer.unobserve(container);
      window.removeEventListener("resize", measure);
      observer?.disconnect();
    };
  }, [open, measure, containerRef]);

  useLayoutEffect(() => {
    if (!open) return undefined;
    const node = cardRef.current;
    if (!node) return undefined;
    const measureCard = () => {
      const rect = node.getBoundingClientRect();
      if (rect.width && rect.height) {
        setCardSize(previous => (
          Math.abs(previous.width - rect.width) > 1 || Math.abs(previous.height - rect.height) > 1
            ? { width: rect.width, height: rect.height }
            : previous
        ));
      }
    };
    measureCard();
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measureCard) : null;
    observer?.observe(node);
    window.addEventListener("resize", measureCard);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measureCard);
    };
  }, [open, phase, step]);

  const finish = useCallback(() => {
    setOpen(false);
    dismissedThisSession.add(labId);
    try { localStorage.setItem(dismissalKey, "1"); } catch { /* 忽略隐私模式 */ }
    onFinish?.();
  }, [onFinish, dismissalKey, labId]);

  const next = () => {
    if (phase === "devices" && step < total - 1) { setStep(value => value + 1); return; }
    if (phase === "devices") { setPhase("goal"); return; }
    if (phase === "goal") { setPhase("real-life"); return; }
    if (phase === "real-life") { setPhase("principle"); return; }
    finish();
  };
  const prev = () => {
    if (phase === "principle") { setPhase("real-life"); return; }
    if (phase === "real-life") { setPhase("goal"); return; }
    if (phase === "goal") { setPhase("devices"); setStep(total - 1); return; }
    if (step > 0) setStep(value => value - 1);
  };

  useEffect(() => {
    if (!open) return undefined;
    const onKey = event => {
      if (event.key === "Escape") finish();
      if (event.key === "Enter" || event.key === "ArrowRight") next();
      if (event.key === "ArrowLeft") prev();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (!tour) return null;

  if (!open) {
    return <button type="button" className="ff-tour-launch" onClick={() => { setOpen(true); setPhase("devices"); setStep(0); }}>
      导览 · 先认识元件
    </button>;
  }

  const pad = 10;
  const gap = 16;
  // 容器尺寸：卡片必须落在画布内，且不能压住当前高亮的器件
  const container = containerRef.current?.getBoundingClientRect();
  const stageWidth = container?.width ?? 900;
  const stageHeight = container?.height ?? 640;
  // 画布容器可能比可视窗口更高：卡片必须落在「容器 ∩ 视口」内，
  // 否则贴底放置时底部按钮会掉到屏幕外被裁掉（1123×706 实测复现）。
  const visibleBottom = Math.min(stageHeight, (window.innerHeight || stageHeight) - (container?.top ?? 0));
  const visibleRight = Math.min(stageWidth, (window.innerWidth || stageWidth) - (container?.left ?? 0));
  const { width: cardW, height: cardH } = cardSize;
  const clampX = value => Math.max(gap, Math.min(value, visibleRight - cardW - gap));
  const clampY = value => Math.max(gap, Math.min(value, visibleBottom - cardH - gap));
  // 与高亮框是否相交（留 12px 安全边）
  const hits = (left, top) => Boolean(rect) && !(
    left + cardW + 12 < rect.left ||
    left > rect.left + rect.width + 12 ||
    top + cardH + 12 < rect.top ||
    top > rect.top + rect.height + 12
  );

  // 候选位置：右侧 → 左侧 → 下方 → 上方 → 右下/左下角；取第一个不压住器件的
  let cardStyle;
  if (!rect) {
    cardStyle = { left: "50%", top: "50%", transform: "translate(-50%, -50%)" };
  } else {
    const centerY = rect.top + rect.height / 2 - cardH / 2;
    const candidates = [
      { left: rect.left + rect.width + gap * 2, top: clampY(centerY) },
      { left: rect.left - cardW - gap * 2, top: clampY(centerY) },
      { left: clampX(rect.left), top: rect.top + rect.height + gap * 2 },
      { left: clampX(rect.left), top: rect.top - cardH - gap * 2 },
      { left: clampX(visibleRight - cardW - gap), top: clampY(visibleBottom - cardH - gap) },
      { left: gap, top: clampY(visibleBottom - cardH - gap) },
    ];
    const inBounds = ({ left, top }) =>
      left >= gap && top >= gap && left + cardW <= visibleRight - gap && top + cardH <= visibleBottom - gap;
    let chosen = candidates.find(item => !hits(item.left, item.top) && inBounds(item));
    if (!chosen) chosen = candidates.find(item => !hits(item.left, item.top));
    if (!chosen) {
      // 全部候选都压住高亮元件：从可行位置里挑「重叠面积最小」的一个，
      // 而不是固定退回第一个（那样在小屏幕上必然盖住元件）。
      const xs = [gap, clampX(rect.left + rect.width + gap), clampX(rect.left - cardW - gap), visibleRight - cardW - gap];
      const ys = [gap, clampY(rect.top + rect.height + gap), clampY(rect.top - cardH - gap), visibleBottom - cardH - gap];
      const overlapArea = (left, top) => {
        const w = Math.min(left + cardW, rect.left + rect.width) - Math.max(left, rect.left);
        const h = Math.min(top + cardH, rect.top + rect.height) - Math.max(top, rect.top);
        return Math.max(0, w) * Math.max(0, h);
      };
      let best = null;
      for (const left of xs) {
        for (const top of ys) {
          const l = clampX(left);
          const t = clampY(top);
          const area = overlapArea(l, t);
          if (!best || area < best.area) best = { left: l, top: t, area };
        }
      }
      chosen = best ?? candidates[0];
    }
    cardStyle = { left: clampX(chosen.left), top: clampY(chosen.top) };
  }

  return (
    <div className="ff-tour" role="dialog" aria-modal="true" aria-label="元件导览">
      <svg className="ff-tour-mask" width="100%" height="100%" aria-hidden="true">
        <defs>
          <mask id="ff-tour-hole">
            <rect width="100%" height="100%" fill="white" />
            {rect ? <rect x={rect.left - pad} y={rect.top - pad} width={rect.width + pad * 2} height={rect.height + pad * 2} rx="10" fill="black" /> : null}
          </mask>
        </defs>
        <rect width="100%" height="100%" fill="rgba(12, 22, 30, 0.72)" mask="url(#ff-tour-hole)" />
      </svg>

      {rect ? <div className="ff-tour-ring" style={{ left: rect.left - pad, top: rect.top - pad, width: rect.width + pad * 2, height: rect.height + pad * 2 }} /> : null}

      {phase === "devices" ? (
        <div className="ff-tour-card" ref={cardRef} style={{ ...cardStyle, maxHeight: Math.max(180, visibleBottom - gap) }}>
          <header>
            <span className="ff-tour-step">元件 {step + 1} / {total}</span>
            <button type="button" className="ff-tour-skip" onClick={finish}>跳过导览</button>
          </header>
          <h4>{device.name}</h4>
          <p><b>它是什么：</b>{device.what}</p>
          <p><b>在这里干什么：</b>{device.role}</p>
          <p className="ff-tour-warn"><b>容易错的地方：</b>{device.mistake}</p>
          {deviceLife ? <p className="ff-tour-device-life"><b>生活里的它：</b>{deviceLife}</p> : null}
          <footer>
            <button type="button" className="ghost-button" onClick={prev} disabled={step === 0}>上一个</button>
            <button type="button" className="primary-button" onClick={next}>{step === total - 1 ? "看实验目标" : "下一个元件"}</button>
          </footer>
        </div>
      ) : phase === "goal" ? (
        <div className="ff-tour-card is-goal" style={cardStyle}>
          <header>
            <span className="ff-tour-step">实验目标</span>
            <button type="button" className="ff-tour-skip" onClick={finish}>跳过导览</button>
          </header>
          <h4>{goal?.title ?? "这次要练什么"}</h4>
          <div className="ff-tour-goal-block">
            <span className="ff-tour-goal-label">学完要会</span>
            <ol className="ff-tour-goal-list">{goal?.learn.map((line, index) => <li key={index}>{line}</li>)}</ol>
          </div>
          <div className="ff-tour-goal-block">
            <span className="ff-tour-goal-label">做完要达到</span>
            <ol className="ff-tour-goal-list">{goal?.achieve.map((line, index) => <li key={index}>{line}</li>)}</ol>
          </div>
          <p className="ff-tour-pass">{goal?.pass}</p>
          <footer>
            <button type="button" className="ghost-button" onClick={prev}>回看元件</button>
            <button type="button" className="primary-button" onClick={next}>看实验原理</button>
          </footer>
        </div>
      ) : phase === "real-life" ? (
        <div className="ff-tour-card is-real-life" style={cardStyle}>
          <header>
            <span className="ff-tour-step">这在生活里有什么用</span>
            <button type="button" className="ff-tour-skip" onClick={finish}>跳过导览</button>
          </header>
          <h4>{realLife?.title ?? "它在你身边的哪里"}</h4>
          <ul className="ff-tour-life-list">{realLife?.items.map((item, index) => <li key={index}>
            <strong>{item.scene}</strong>
            <span>{item.link}</span>
          </li>)}</ul>
          <p className="ff-tour-takeaway">{realLife?.takeaway}</p>
          <footer>
            <button type="button" className="ghost-button" onClick={prev}>回看实验目标</button>
            <button type="button" className="primary-button" onClick={next}>看实验原理</button>
          </footer>
        </div>
      ) : (
        <div className="ff-tour-card is-principle" style={cardStyle}>
          <header>
            <span className="ff-tour-step">实验原理</span>
            <button type="button" className="ff-tour-skip" onClick={finish}>跳过导览</button>
          </header>
          <p className="ff-tour-intro">{tour.intro}</p>
          <ol className="ff-tour-principle">
            {tour.principle.map((line, index) => <li key={index}>{line}</li>)}
          </ol>
          <footer>
            <button type="button" className="ghost-button" onClick={prev}>回看元件</button>
            <button type="button" className="primary-button" onClick={finish}>开始接线</button>
          </footer>
        </div>
      )}

      <div className="ff-tour-hint">按 Enter 下一个 · Esc 退出导览</div>
    </div>
  );
}