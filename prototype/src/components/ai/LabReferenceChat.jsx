// 用所选资料提问：先展示本次勾选的资料预览，学生确认后再发问。
// 请求只发 ref/version/digest 与显式授权 referenceConsent；正文由服务端回读。
// 「已选资料」只在本次资料标签展示；回答引用只渲染服务端返回的 citations/grounding。
import { useEffect, useId, useRef, useState } from 'react';
import { apiRequest } from '../../apiClient.js';
import { CitationList } from './CitationList.jsx';
import { kindLabel } from './SourcePicker.jsx';
import './xiaoxin.css';
import './xiaoxinPhase2.css';

export const ASK_PATH = '/api/student/study-assistant';
export const QUESTION_MAX = 1600;

export function refsPayload(selected = []) {
  return selected.map(item => ({ ref: item.ref, version: item.version, digest: item.digest }));
}

/**
 * @param {{
 *   chapterId?: string, challengeId?: string|null, classId?: string|number|null, taskId?: string|number|null,
 *   selected?: Array<{ref:string,title?:string,kind?:string,version?:number|string,digest:string}>,
 *   accountKey?: string,
 *   disabled?: boolean,
 * }} props
 */
export function LabReferenceChat({
  chapterId = '',
  challengeId = null,
  classId = null,
  taskId = null,
  selected = [],
  accountKey = '',
  disabled = false,
}) {
  const id = useId();
  const [question, setQuestion] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [answer, setAnswer] = useState(null);
  const sequence = useRef(0);
  const alive = useRef(true);
  const selectionKey = selected.map(item => `${item.ref}@${item.version}#${item.digest}`).join('|');

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; sequence.current += 1; };
  }, []);

  // 账号 / 班级 / 实验 / 所选资料版本变化后清空本轮临时选择与回答，并丢弃迟到结果。
  useEffect(() => {
    sequence.current += 1;
    setConfirmed(false);
    setAnswer(null);
    setError('');
    setBusy(false);
  }, [accountKey, chapterId, challengeId, classId, taskId, selectionKey]);

  const problem = (() => {
    const text = question.trim();
    if (!text) return '请输入要问小芯的问题';
    if (text.length > QUESTION_MAX) return `问题请控制在 ${QUESTION_MAX} 字以内`;
    if (!selected.length) return '请先在「本次资料」里检索并勾选要作为依据的资料';
    if (!confirmed) return '请先确认本次使用所选资料作为回答依据';
    return '';
  })();

  async function ask(event) {
    event?.preventDefault();
    if (problem || busy || disabled) return;
    const requestId = ++sequence.current;
    setBusy(true); setError(''); setAnswer(null);
    try {
      const result = await apiRequest(ASK_PATH, {
        method: 'POST',
        timeoutMs: 60000,
        body: JSON.stringify({
          question: question.trim(),
          consent: 'deepseek-public-question',
          referenceConsent: 'selected-references',
          refs: refsPayload(selected),
          context: {
            chapterId,
            ...(challengeId ? { challengeId } : {}),
            ...(classId ? { classId: Number(classId) } : {}),
          },
          ...(taskId ? { taskId: Number(taskId) } : {}),
        }),
      });
      if (!alive.current || requestId !== sequence.current) return;
      setAnswer(result);
    } catch (err) {
      if (!alive.current || requestId !== sequence.current) return;
      if (err?.status === 409 && err?.code === 'REFERENCES_CHANGED') {
        // 保留学生的问题输入，提示重新选择资料。
        setError('课程资料已变更，请重新选择后再提问（问题已保留）。');
      } else {
        setError(`提问失败：${err?.message ?? '请稍后再试'}`);
      }
    } finally {
      if (alive.current && requestId === sequence.current) setBusy(false);
    }
  }

  return <section className="xx-shell xxp-refchat" aria-labelledby={`${id}-title`} data-testid="xiaoxin-ref-chat">
    <div className="xxp-headline"><h3 id={`${id}-title`}>用所选资料提问</h3></div>
    <p className="xxp-hint">资料只作为讲解依据；电路诊断仍以当前画布的检测事实为准。</p>

    {selected.length === 0
      ? <p className="xxp-empty" role="status">还没有选择资料。请先在「本次资料」里检索并勾选资料，再回来确认提问。</p>
      : <div className="xxp-selected-preview" aria-label="本次所选资料">
          <p>本次将使用 {selected.length} 条资料：</p>
          <ol>
            {selected.map(item => <li key={item.ref}>
              <strong>{item.title || item.ref}</strong>
              <span>{kindLabel(item.kind)} · 版本 {item.version ?? '—'}</span>
              <code>{item.ref}</code>
            </li>)}
          </ol>
        </div>}

    <form className="xxp-refchat-form" onSubmit={ask}>
      <label htmlFor={`${id}-question`}>你的问题</label>
      <textarea
        id={`${id}-question`}
        value={question}
        maxLength={QUESTION_MAX}
        rows={3}
        disabled={disabled || busy}
        placeholder="例如：全加器的进位是怎么产生的？"
        onChange={event => { setQuestion(event.target.value); setError(''); }}
      />
      <label className="xxp-confirm">
        <input
          type="checkbox"
          checked={confirmed}
          disabled={disabled || busy || selected.length === 0}
          onChange={event => setConfirmed(event.target.checked)}
        />
        <span>我已确认本次用所选资料作为回答依据（最多 3 条）</span>
      </label>
      {error && <p className="xxp-error" role="alert">{error}</p>}
      {problem && !error && question.trim() && <p className="xxp-hint" role="status">{problem}</p>}
      <button type="submit" className="xxp-primary" disabled={disabled || busy || Boolean(problem)}>
        {busy ? '小芯思考中…' : '用所选资料提问'}
      </button>
    </form>

    {answer && <article className="xxp-refchat-answer" data-testid="xiaoxin-reference-answer">
      <p className="xxp-refchat-explanation">{answer.explanation}</p>
      {Array.isArray(answer.steps) && answer.steps.length > 0 && <ol>{answer.steps.map((step, index) => <li key={index}>{step}</li>)}</ol>}
      {answer.check ? <p className="xxp-refchat-check">自测：{answer.check}</p> : null}
      {answer.source && answer.source !== 'ai' ? <p className="xxp-hint" role="status">{answer.reason === 'AI_DISABLED' ? '当前使用本地课程资料回答。' : '本次为课程范围内的保守回答。'}</p> : null}
      <CitationList citations={answer.citations ?? []} grounding={answer.grounding ?? (answer.citations?.length ? 'grounded' : 'none')} note="正文由服务器回读，回答历史只保留安全摘要。" />
    </article>}
  </section>;
}

export default LabReferenceChat;
