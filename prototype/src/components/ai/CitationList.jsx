// 回答末尾的依据列表：依据 1 / 依据 2 可展开，展开时才 POST /read 回读原文。
// grounding 为 insufficient / unavailable / none 时不显示任何页码或勾选图标（不补造出处）。
import { useEffect, useId, useRef, useState } from 'react';
import { apiRequest } from '../../apiClient.js';
import './xiaoxin.css';
import './xiaoxinPhase2.css';

export const READ_PATH = '/api/student/xiaoxin/read';

export const GROUNDING = Object.freeze({
  grounded: '引文可定位',
  insufficient: '资料不足以支撑结论',
  unavailable: '原资料已不可用',
  none: '本次未使用资料',
});

/** 只有 grounded 才允许展示带出处/引文的结论。 */
export function showcitable(grounding) {
  return grounding === 'grounded';
}

export function groundingLabel(grounding) {
  return GROUNDING[grounding] ?? GROUNDING.none;
}

/** 引用来源归类：个人笔记必须明确标为「个人资料」。 */
export function citationKind(citation) {
  const kind = citation?.kind;
  if (kind === 'mine' || kind === 'note' || String(citation?.ref ?? '').startsWith('m/')) return '个人资料';
  if (kind === 'class' || kind === 'publication' || String(citation?.ref ?? '').startsWith('b/')) return '班级资料';
  return '课程资料';
}

/** 未带 ref/version/digest 的引用一律视为不可回读，显示为「原资料已不可用」。 */
export function readableCitation(citation) {
  return Boolean(citation && typeof citation.ref === 'string' && citation.ref && citation.digest);
}

function CitationItem({ citation, index, disabled }) {
  const id = useId();
  const [state, setState] = useState({ open: false, busy: false, data: null, error: '' });
  const alive = useRef(true);

  useEffect(() => () => { alive.current = false; }, []);

  const ok = readableCitation(citation) && !disabled;
  const kind = citationKind(citation);

  async function toggle() {
    if (state.open) { setState(prev => ({ ...prev, open: false })); return; }
    if (!ok) return;
    if (state.data) { setState(prev => ({ ...prev, open: true })); return; }
    setState(prev => ({ ...prev, open: true, busy: true, error: '' }));
    try {
      const result = await apiRequest(READ_PATH, {
        method: 'POST',
        timeoutMs: 15000,
        body: JSON.stringify({ ref: citation.ref, version: citation.version, digest: citation.digest }),
      });
      if (!alive.current) return;
      setState(prev => ({ ...prev, busy: false, data: result }));
    } catch (err) {
      if (!alive.current) return;
      const message = err?.status === 409 ? '资料已更新，请重新选择依据后再展开'
        : err?.status === 404 ? '原资料已不可用'
          : `读取失败：${err.message ?? '请稍后再试'}`;
      setState(prev => ({ ...prev, busy: false, error: message }));
    }
  }

  return <li className="xxp-citation" data-kind={kind}>
    <button
      type="button"
      className="xxp-citation-toggle"
      aria-expanded={state.open}
      aria-controls={`${id}-body`}
      onClick={toggle}
      disabled={!ok}
    >
      <span className="xxp-citation-label">依据 {index + 1}</span>
      <span className="xxp-citation-title">{citation?.title || '未命名资料'}</span>
      <span className="xxp-citation-kind">{kind}</span>
      {ok ? <span aria-hidden="true">{state.open ? '收起' : '展开'}</span> : <span>不可展开</span>}
    </button>
    <div id={`${id}-body`} className="xxp-citation-body" hidden={!state.open}>
      {state.busy && <p role="status">正在读取原文…</p>}
      {state.error && <p className="xxp-error" role="alert">{state.error}</p>}
      {state.data && <>
        <p className="xxp-citation-excerpt">{state.data.excerpt || '（原文为空）'}</p>
        <p className="xxp-citation-meta">
          <span>{state.data.kind === 'mine' || state.data.kind === 'note' ? '个人资料' : '出处'}：{state.data.locator || `第 ${index + 1} 段`}</span>
          <span>版本 {state.data.version ?? citation.version ?? '—'}</span>
        </p>
        {!state.data.locator && <p className="xxp-hint" role="status">资料未标注页码，已按第 {index + 1} 段定位。</p>}
        {citation.verifiedQuote === false && <p className="xxp-hint" role="status">模型给出的引句未能在原文中逐字定位，本依据不作为逐字引文展示。</p>}
      </>}
    </div>
  </li>;
}

/**
 * @param {{ citations?: Array, grounding?: string, disabled?: boolean, note?: string }} props
 */
export function CitationList({ citations = [], grounding = 'none', disabled = false, note = '' }) {
  const list = Array.isArray(citations) ? citations.filter(Boolean) : [];
  const citable = showcitable(grounding);
  if (!list.length) {
    return <div className="xx-shell xxp-citations is-empty" data-testid="xiaoxin-citations" data-grounding={grounding || 'none'}>
      <p className="xxp-citation-none" role="status">{groundingLabel(grounding) || GROUNDING.none}。</p>
      {note ? <p className="xxp-hint">{note}</p> : null}
    </div>;
  }
  return <section className="xx-shell xxp-citations" data-testid="xiaoxin-citations" data-grounding={grounding || 'none'} aria-label="回答依据">
    <div className="xxp-citations-head">
      <h4>回答依据</h4>
      <span className={citable ? 'xxp-ok' : 'xxp-warn'}>{groundingLabel(grounding)}</span>
    </div>
    {!citable && <p className="xxp-hint" role="status">
      {list.some(citation => citation.verifiedQuote === false)
        ? '引句未能在资料原文中定位，本次不展示引文出处，只列出可回读的标识。'
        : '本次未使用可核对的资料，下面只列出可回读的标识，不提供页码与引文。'}
    </p>}
    <ol>
      {list.map((citation, index) => <CitationItem key={citation.ref ?? index} citation={citation} index={index} disabled={disabled || !citable} />)}
    </ol>
  </section>;
}

export default CitationList;