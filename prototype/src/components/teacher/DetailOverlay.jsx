import { useEffect } from "react";
import "./detailOverlay.css";

/** 通用覆盖式明细窗口：遮罩覆盖当前页，Esc/点遮罩/关闭按钮退出，背景不滚动。 */
export function DetailOverlay({ title, subtitle = "", onClose, children, className = "" }) {
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (event) => { if (event.key === "Escape") onClose?.(); };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  return (
    <div className="detail-overlay" role="presentation" onClick={() => onClose?.()}>
      <section
        aria-modal="true"
        className={`detail-overlay-dialog ${className}`}
        onClick={(event) => event.stopPropagation()}
        role="dialog"
        aria-label={title}
      >
        <header className="detail-overlay-header">
          <div>
            <h2>{title}</h2>
            {subtitle ? <p>{subtitle}</p> : null}
          </div>
          <button aria-label="关闭明细" className="detail-overlay-close" onClick={() => onClose?.()} type="button">✕</button>
        </header>
        <div className="detail-overlay-body">{children}</div>
      </section>
    </div>
  );
}
