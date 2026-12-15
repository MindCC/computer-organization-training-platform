// 主动提示：单行文案 + 「看看 / 不用了 / 关闭主动提示」。
// 不抢焦点、无音效、不自动发模型请求；接受时才通过 onFocus 交给调用方定位。
// 提示本身由服务端 claim 签发，这里只负责展示与上报选择。
import { useEffect, useId, useRef, useState } from 'react';
import { apiRequest } from '../../apiClient.js';
import { XiaoxinAvatar } from './XiaoxinAvatar.jsx';
import './xiaoxin.css';
import './xiaoxinPhase2.css';

export const NUDGES_PATH = '/api/student/xiaoxin/nudges';
export const DEFAULT_NUDGE_TEXT = '连续几次都卡在进位，要对照一组输入吗？';

/** 规则文案：只用「观察到的模式」描述，不评价学生。 */
export const RULE_TEXT = Object.freeze({
  wiring: '连续几次都卡在结构接线，要一起看看是哪条线没接上吗？',
  structure: '连续几次都卡在结构接线，要一起看看是哪条线没接上吗？',
  sum: '连续几次和位结果不同，要对照一组输入吗？',
  carry: '连续几次都卡在进位，要对照一组输入吗？',
});

export function nudgeText(rule) {
  return RULE_TEXT[rule] ?? DEFAULT_NUDGE_TEXT;
}

/**
 * @param {{
 *   nudge: {runId:number, rule:string, scope?:string, text?:string}|null,
 *   onDecision?: (decision:'accepted'|'dismissed', payload:object)=>void,
 *   onFocus?: (nudge:object)=>void,
 *   onDismissAll?: ()=>void,
 *   onClaim?: ()=>void,
 *   busy?: boolean,
 *   disabled?: boolean,
 * }} props
 */
export function XiaoxinNudge({
  nudge = null,
  onDecision,
  onFocus,
  onDismissAll,
  onClaim,
  busy = false,
  disabled = false,
}) {
  const id = useId();
  const alive = useRef(true);
  const [pending, setPending] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  // 规则/run 变化后清空本地状态；提示不需要抢焦点，因此不做任何 focus 调用
  useEffect(() => { setPending(''); setError(''); }, [nudge?.runId, nudge?.rule]);

  async function decide(decision) {
    if (!nudge?.runId || !nudge?.rule || disabled) return;
    setPending(decision); setError('');
    try {
      await apiRequest(`${NUDGES_PATH}/decision`, {
        method: 'POST',
        timeoutMs: 15000,
        body: JSON.stringify({ runId: nudge.runId, rule: nudge.rule, decision }),
      });
      if (!alive.current) return;
      onDecision?.(decision, nudge);
      if (decision === 'accepted') onFocus?.(nudge);
    } catch (err) {
      if (!alive.current) return;
      if (err?.status === 409) setError('这条提示已经处理过，请继续作答。');
      else setError(`处理失败：${err.message ?? '请稍后再试'}`);
    } finally {
      if (alive.current) setPending('');
    }
  }

  if (!nudge) {
    return <div className="xx-shell xxp-nudge is-idle" data-testid="xiaoxin-nudge" data-state="idle">
      <span className="xxp-nudge-line">
        <XiaoxinAvatar state="idle" size={24} alt="" />
        <span>暂时没有需要打断你的提示。</span>
      </span>
      {onClaim ? <button type="button" className="xxp-link" onClick={onClaim} disabled={busy || disabled}>检查是否需要提示</button> : null}
    </div>;
  }

  return <div
    className="xx-shell xxp-nudge"
    data-testid="xiaoxin-nudge"
    data-rule={nudge.rule}
    role="status"
    aria-live="polite"
    aria-labelledby={`${id}-text`}
  >
    <span className="xxp-nudge-line">
      <XiaoxinAvatar state="attention" size={24} alt="" />
      <span id={`${id}-text`}>{nudge.text || nudgeText(nudge.signal ?? nudge.rule)}</span>
    </span>
    <span className="xxp-nudge-actions">
      <button type="button" className="xxp-primary" onClick={() => decide('accepted')} disabled={Boolean(pending) || disabled}>
        {pending === 'accepted' ? '处理中…' : '看看'}
      </button>
      <button type="button" onClick={() => decide('dismissed')} disabled={Boolean(pending) || disabled}>
        {pending === 'dismissed' ? '处理中…' : '不用了'}
      </button>
      <button type="button" className="xxp-link" onClick={() => onDismissAll?.(nudge)} disabled={Boolean(pending) || disabled}>
        关闭主动提示
      </button>
    </span>
    {error ? <span className="xxp-error" role="alert">{error}</span> : null}
    {busy ? <span className="xxp-hint" role="status">正在确认提示…</span> : null}
  </div>;
}

export default XiaoxinNudge;