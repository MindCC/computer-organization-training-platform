// 实验页右侧面板外壳（纯布局 / 开合 / 标签）。
// 契约：内部只管理标签与开合，不发任何请求；内容由调用方以 children 或具名插槽传入。
//   <XiaoxinPanel chat={…} diagnosis={…} sources={…} memory={…} /> 或 <XiaoxinPanel>{…}</XiaoxinPanel>
// 布局：≥1060px 固定侧栏 360–400px；<1060px 抽屉；≤680px 底部面板（max-height 82dvh）。
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { XiaoxinAvatar } from './XiaoxinAvatar.jsx';
import './xiaoxin.css';
import './xiaoxinPanel.css';

export const XIAOXIN_TABS = Object.freeze([
  Object.freeze({ id: 'chat', label: '对话' }),
  Object.freeze({ id: 'diagnosis', label: '诊断' }),
  Object.freeze({ id: 'sources', label: '本次资料' }),
  Object.freeze({ id: 'memory', label: '记忆与偏好' }),
]);

/** 拖动阈值：超过 5px 才算拖动，不误触点击。 */
export const DRAG_THRESHOLD_PX = 5;
/** 方向键单次位移。 */
export const DRAG_KEY_STEP_PX = 20;

function readViewport() {
  if (typeof window === 'undefined') return { width: 1280, height: 800 };
  const viewport = window.visualViewport;
  return { width: window.innerWidth, height: viewport?.height ?? window.innerHeight };
}

/** 入口默认停靠点：右下，离安全区 16px。 */
export function defaultTriggerPosition(viewport = readViewport()) {
  return {
    x: Math.max(16, viewport.width - 96 - 16),
    y: Math.max(16, viewport.height - 96 - 16),
  };
}

export function clampTriggerPosition(next, viewport = readViewport()) {
  const base = next ?? defaultTriggerPosition(viewport);
  return {
    x: Math.max(8, Math.min(Number.isFinite(base.x) ? base.x : 0, Math.max(8, viewport.width - 104))),
    y: Math.max(8, Math.min(Number.isFinite(base.y) ? base.y : 0, Math.max(8, viewport.height - 104))),
  };
}

function useViewportWidth() {
  const [width, setWidth] = useState(() => readViewport().width);
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const run = () => setWidth(readViewport().width);
    window.addEventListener('resize', run);
    window.visualViewport?.addEventListener('resize', run);
    return () => {
      window.removeEventListener('resize', run);
      window.visualViewport?.removeEventListener('resize', run);
    };
  }, []);
  return width;
}

/**
 * 单一入口的拖动 + 键盘复位。位置由调用方持有（面板只读它）。
 * @returns {{positionRef, handlersFactory}} handlersFactory(position) 生成按钮事件
 */
export function useXiaoxinTrigger(position, setPosition) {
  const positionRef = useRef(position);
  positionRef.current = position;
  const drag = useRef(null);
  const suppressClick = useRef(false);

  return useMemo(() => ({
    positionRef,
    /** @param {(event:{detail:number})=>void} onClick */
    bind(onClick) {
      return {
        onPointerDown(event) {
          if (event.button !== 0) return;
          suppressClick.current = false;
          drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, origin: positionRef.current };
          event.currentTarget.setPointerCapture?.(event.pointerId);
        },
        onPointerMove(event) {
          const start = drag.current;
          if (!start || event.pointerId !== start.id) return;
          const dx = event.clientX - start.x;
          const dy = event.clientY - start.y;
          if (!start.moved && Math.hypot(dx, dy) <= DRAG_THRESHOLD_PX) return;
          start.moved = true;
          suppressClick.current = true;
          setPosition(clampTriggerPosition({ x: start.origin.x + dx, y: start.origin.y + dy }));
        },
        onPointerUp(event) {
          if (drag.current?.id !== event.pointerId) return;
          drag.current = null;
          if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
        },
        onPointerCancel(event) {
          if (drag.current?.id !== event.pointerId) return;
          drag.current = null;
          if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
        },
        onKeyDown(event) {
          const step = { ArrowLeft: [-DRAG_KEY_STEP_PX, 0], ArrowRight: [DRAG_KEY_STEP_PX, 0], ArrowUp: [0, -DRAG_KEY_STEP_PX], ArrowDown: [0, DRAG_KEY_STEP_PX] }[event.key];
          if (step) {
            event.preventDefault();
            const current = positionRef.current;
            setPosition(clampTriggerPosition({ x: current.x + step[0], y: current.y + step[1] }));
            return;
          }
          if (event.key === 'Home') {
            event.preventDefault();
            setPosition(defaultTriggerPosition());
          }
        },
        onClick(event) {
          if (suppressClick.current && event.detail > 0) {
            suppressClick.current = false;
            return;
          }
          suppressClick.current = false;
          onClick?.(event);
        },
      };
    },
  }), [setPosition]);
}

/**
 * 唯一入口按钮。可拖动、方向键移动、Home 复位；点击开合面板。
 * 名字由按钮的 aria-label 提供，所以头像 alt 留空。
 */
export function XiaoxinTrigger({ open = false, onToggle, position, setPosition, subtitle = '实验助教', hero = false, buttonRef }) {
  const { bind } = useXiaoxinTrigger(position, setPosition);
  // 定位：给了坐标就用 left/top（拖拽后的位置），否则靠右下角停靠，
  // 始终留在视觉视口内——工作台祖先可能带 transform，所以入口挂在 body 上。
  const style = position && Number.isFinite(position.x) && Number.isFinite(position.y)
    ? { left: `${position.x}px`, top: `${position.y}px`, right: 'auto', bottom: 'auto' }
    : { right: '16px', bottom: '16px' };
  return <button
    ref={buttonRef}
    type="button"
    style={style}
    className="xiaoxin-trigger xx-shell"
    data-testid="xiaoxin-trigger"
    aria-label={open ? '收起小芯实验助教' : '打开小芯实验助教'}
    aria-expanded={open}
    aria-haspopup="dialog"
    title="点击开合；拖动或用方向键移动，Home 键复位，Esc 收起"
    {...bind(onToggle)}
  >
    <XiaoxinAvatar state={open ? 'listening' : 'idle'} hero={hero} size={52} alt="" />
    <strong>小芯</strong>
    <small>{subtitle}</small>
  </button>;
}

export function XiaoxinPanel({
  open = false,
  onOpenChange,
  defaultTab = 'chat',
  tabs,
  title = '小芯',
  subtitle = '实验助教',
  face = 'idle',
  context = '',
  status = '',
  actions = null,
  children = null,
  chat = null,
  diagnosis = null,
  sources = null,
  memory = null,
  returnFocusRef = null,
  className = '',
  ...rest
}) {
  const id = useId();
  const titleRef = useRef(null);
  const width = useViewportWidth();
  const available = useMemo(
    () => (tabs ?? XIAOXIN_TABS.map(tab => tab.id)).filter(name => XIAOXIN_TABS.some(tab => tab.id === name)),
    [tabs],
  );
  const [tab, setTab] = useState(() => (available.includes(defaultTab) ? defaultTab : available[0] ?? 'chat'));
  const openBefore = useRef(open);

  useEffect(() => {
    if (available.length && !available.includes(tab)) setTab(available[0]);
  }, [available, tab]);

  useEffect(() => {
    if (!open) {
      openBefore.current = false;
      return undefined;
    }
    const wasOpen = openBefore.current;
    openBefore.current = true;
    // 打开：聚焦标题（不是输入框，避免抢走学生正在写的焦点）
    const timer = setTimeout(() => { if (!wasOpen) titleRef.current?.focus?.(); }, 0);
    return () => clearTimeout(timer);
  }, [open]);

  const close = useCallback(() => {
    onOpenChange?.(false);
    const target = returnFocusRef?.current;
    if (target && typeof target.focus === 'function') setTimeout(() => target.focus(), 0);
  }, [onOpenChange, returnFocusRef]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.stopPropagation();
      close();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, close]);

  if (!open) return null;

  const mode = width >= 1060 ? 'sidebar' : width <= 680 ? 'sheet' : 'drawer';
  const slotContent = { chat, diagnosis, sources, memory }[tab];
  const body = children ?? slotContent ?? null;
  const titleId = `${id}-title`;
  const bodyId = `${id}-body`;
  const tabId = index => `${id}-tab-${index}`;
  const activeIndex = Math.max(0, available.indexOf(tab));

  function onTabsKeyDown(event) {
    if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key) || !available.length) return;
    event.preventDefault();
    const next = event.key === 'Home' ? 0
      : event.key === 'End' ? available.length - 1
        : event.key === 'ArrowRight' ? (activeIndex + 1) % available.length
          : (activeIndex - 1 + available.length) % available.length;
    setTab(available[next]);
    document.getElementById(tabId(next))?.focus();
  }

  return <aside
    {...rest}
    id={`${id}-panel`}
    className={['xx-shell', 'xiaoxin-panel', `is-${mode}`, open ? 'is-open' : '', className].filter(Boolean).join(' ')}
    data-testid="xiaoxin-panel"
    data-mode={mode}
    aria-labelledby={titleId}
    role={mode === 'sidebar' ? 'complementary' : 'dialog'}
    aria-modal={mode === 'sidebar' ? undefined : 'true'}
    tabIndex={-1}
  >
    <header className="xiaoxin-panel-head">
      <XiaoxinAvatar state={face} size={42} alt="" />
      <div className="xx-headline">
        <h2 id={titleId} ref={titleRef} tabIndex={-1}>{title}</h2>
        <p>{subtitle}{context ? ` · ${context}` : ''}</p>
      </div>
      {status ? <span className="xx-badge" data-state={face}>{status}</span> : null}
      <button type="button" className="xiaoxin-panel-close" aria-label="关闭小芯实验助教" onClick={close}>
        <span aria-hidden="true">×</span>
      </button>
    </header>

    <div className="xiaoxin-panel-tabs" role="tablist" aria-label="小芯面板标签" onKeyDown={onTabsKeyDown}>
      {available.map((name, index) => {
        const meta = XIAOXIN_TABS.find(item => item.id === name);
        const selected = tab === name;
        return <button
          key={name}
          id={tabId(index)}
          type="button"
          role="tab"
          aria-selected={selected}
          aria-controls={bodyId}
          tabIndex={selected ? 0 : -1}
          className={selected ? 'is-active' : undefined}
          onClick={() => setTab(name)}
        >{meta.label}</button>;
      })}
    </div>

    <div className="xiaoxin-panel-body" id={bodyId} role="tabpanel" aria-labelledby={tabId(activeIndex)} tabIndex={0}>
      {body}
    </div>

    {actions ? <footer className="xiaoxin-panel-foot">{actions}</footer> : null}
  </aside>;
}

export default XiaoxinPanel;