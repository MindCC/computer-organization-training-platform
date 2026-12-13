import { useState } from "react";
import { REFERENCE_IMAGES } from "../../labs/freeform/referenceImages.js";

/**
 * 讲义对照图：把多思原图缩略放在步骤栏里。
 * 点画布器件时，在缩略图上高亮它在讲义中的位置；
 * 也能反过来点缩略图上的框，提示学生这个器件在画布叫什么。
 */
export function ReferenceImagePanel({ labId, focusIds = [], onPickDevice }) {
  const reference = REFERENCE_IMAGES[labId];
  const [open, setOpen] = useState(false);
  if (!reference) return null;
  const { src, width, height, boxes, caption, crop } = reference;
  const viewHeight = crop?.height ?? height;
  const entries = Object.entries(boxes);
  const active = focusIds.filter(id => boxes[id]);

  return <details className="cl-reference" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>讲义对照图 · {caption}</summary>
    <div className="cl-reference-canvas">
      <div className="cl-reference-frame" style={{ aspectRatio: `${width} / ${viewHeight}` }}>
        <img src={src} alt={caption} width={width} height={height} loading="lazy" />
        {entries.map(([id, [x, y, w, h]]) => {
          const selected = active.includes(id);
          return <button
            key={id}
            type="button"
            className={`cl-reference-box${selected ? " is-active" : ""}`}
            style={{ left: `${(x / width) * 100}%`, top: `${(y / viewHeight) * 100}%`, width: `${(w / width) * 100}%`, height: `${(h / viewHeight) * 100}%` }}
            title={selected ? `${id}（当前定位）` : `定位画布上的 ${id}`}
            aria-label={`定位画布上的 ${id}`}
            aria-pressed={selected}
            onClick={() => onPickDevice?.(id)}
          >{selected ? <span>{id}</span> : null}</button>;
        })}
      </div>
    </div>
    <p className="cl-reference-note">
      {active.length
        ? `画布当前定位：${active.join(" / ")}。图上描边的框就是它在讲义里的位置。`
        : "点画布上的器件，图上会自动描出它在讲义中的位置；也可以直接点图上的框去画布定位。"}
    </p>
  </details>;
}