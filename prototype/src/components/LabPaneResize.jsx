import { useRef } from 'react';

export function LabPaneResize({ label, controls, minWidth, maxShare, onResize }) {
  const drag = useRef(null);

  function paneWidth(handle) {
    return handle.nextElementSibling.offsetWidth;
  }

  function resize(handle, width) {
    const maxWidth = Math.floor(handle.parentElement.clientWidth * maxShare);
    onResize(Math.round(Math.max(minWidth, Math.min(width, maxWidth))));
  }

  return <div className="cl-pane-resize" role="separator" aria-orientation="vertical" aria-label={label}
    aria-controls={controls} tabIndex={0}
    onPointerDown={event => {
      if (event.button !== 0) return;
      const handle = event.currentTarget;
      drag.current = { x: event.clientX, width: paneWidth(handle) };
      handle.setPointerCapture(event.pointerId);
    }}
    onPointerMove={event => {
      if (drag.current) resize(event.currentTarget, drag.current.width + drag.current.x - event.clientX);
    }}
    onLostPointerCapture={() => { drag.current = null; }}
    onKeyDown={event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const width = event.key === 'Home' ? minWidth : event.key === 'End' ? Infinity :
        paneWidth(event.currentTarget) + (event.key === 'ArrowLeft' ? 16 : -16);
      resize(event.currentTarget, width);
    }} />;
}
