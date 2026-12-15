// 本次资料：检索 → 逐条勾选（≤3）→ 发送预览。
// 只调 POST /api/student/xiaoxin/search；不提交正文，正式发送由答疑流程带上 refs。
import { useEffect, useId, useRef, useState } from 'react';
import { apiRequest } from '../../apiClient.js';
import { XiaoxinAvatar } from './XiaoxinAvatar.jsx';
import './xiaoxin.css';
import './xiaoxinPhase2.css';

export const SEARCH_PATH = '/api/student/xiaoxin/search';
export const QUERY_MIN = 1;
export const QUERY_MAX = 160;
export const MAX_SELECTED_REFS = 3;
export const SCOPES = Object.freeze([
  Object.freeze({ id: 'course', label: '课程公开资料', hint: '默认可用' }),
  Object.freeze({ id: 'class', label: '本班已发布资料', hint: '需要当前班级与实验' }),
  Object.freeze({ id: 'mine', label: '我的笔记', hint: '只查本平台本人笔记' }),
]);

export const KIND_LABELS = Object.freeze({
  course: '课程资料',
  class: '班级资料',
  publication: '班级资料',
  mine: '个人资料',
  note: '个人资料',
});

export const NO_HIT_TEXT = '没找到能支持这条解释的资料';

export function kindLabel(kind) {
  return KIND_LABELS[kind] ?? '课程资料';
}

/** 长度校验按去空白后的字符数，与服务端 1..160 对齐。 */
export function normalizeQuery(value) {
  return String(value ?? '').trim();
}

export function queryError(value) {
  const text = normalizeQuery(value);
  if (text.length < QUERY_MIN) return `请输入 1～${QUERY_MAX} 字的检索内容`;
  if (text.length > QUERY_MAX) return `请把检索内容缩到 ${QUERY_MAX} 字以内（当前 ${text.length} 字）`;
  return '';
}

export function toggleSelection(list, ref, limit = MAX_SELECTED_REFS) {
  const keys = list.map(item => item.ref);
  if (keys.includes(ref.ref)) return list.filter(item => item.ref !== ref.ref);
  if (list.length >= limit) return list;
  return [...list, { ref: ref.ref, title: ref.title, version: ref.version, digest: ref.digest, kind: ref.kind, locator: ref.locator }];
}

/**
 * @param {{
 *   chapterId: string, challengeId?: string|null, classId?: string|number|null,
 *   onSelectionChange?: (refs:Array<{ref:string,version:number|string,digest:string}>)=>void,
 *   disabled?: boolean,
 * }} props
 */
export function SourcePicker({
  chapterId,
  challengeId = null,
  classId = null,
  accountKey = '',
  onSelectionChange,
  disabled = false,
  initialQuery = '',
}) {
  const id = useId();
  const [query, setQuery] = useState(initialQuery);
  const canUseClass = Boolean(chapterId && challengeId && classId);
  const [scopes, setScopes] = useState(() => ['course', ...(canUseClass ? ['class'] : [])]);
  const [hits, setHits] = useState([]);
  const [selected, setSelected] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [searched, setSearched] = useState(false);
  const sequence = useRef(0);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; sequence.current += 1; };
  }, []);

  // 切换账号 / 章节 / 班级 / 实验后清空：上一现场的命中与临时选择绝不能带过来
  useEffect(() => {
    sequence.current += 1;
    setHits([]); setSelected([]); setSearched(false); setError(''); setBusy(false);
  }, [chapterId, challengeId, classId, accountKey]);
  useEffect(() => {
    // 没有可用的班级上下文时自动取消班级范围，回到公开课程搜索。
    if (canUseClass) setScopes(list => (list.includes('class') ? list : [...list, 'class']));
    else setScopes(list => list.filter(scope => scope !== 'class'));
  }, [canUseClass]);
  useEffect(() => {
    setSelected([]);
  }, [hits]);

  const effectiveScopes = scopes.filter(scope => scope !== 'class' || canUseClass);

  function toggleScope(scope) {
    setScopes(list => (list.includes(scope) ? list.filter(item => item !== scope) : [...list, scope]));
  }

  async function search(event) {
    event?.preventDefault();
    const problem = queryError(query);
    if (problem) { setError(problem); return; }
    if (!chapterId) { setError('请先选定章节再检索资料'); return; }
    const requestId = ++sequence.current;
    setBusy(true); setError(''); setHits([]); setSelected([]);
    try {
      const result = await apiRequest(SEARCH_PATH, {
        method: 'POST',
        timeoutMs: 15000,
        body: JSON.stringify({
          query: normalizeQuery(query),
          chapterId,
          ...(challengeId ? { challengeId } : {}),
          ...(classId ? { classId } : {}),
          scopes: effectiveScopes.length ? effectiveScopes : ['course'],
        }),
      });
      if (!alive.current || requestId !== sequence.current) return;
      const list = Array.isArray(result?.hits) ? result.hits : [];
      setHits(list.map(hit => ({
        ref: String(hit.ref ?? ''),
        kind: hit.kind ?? 'course',
        title: String(hit.title ?? '').slice(0, 200),
        excerpt: String(hit.excerpt ?? '').slice(0, 240),
        locator: String(hit.locator ?? ''),
        version: hit.version,
        digest: String(hit.digest ?? ''),
      })).filter(hit => hit.ref && hit.digest));
      setSearched(true);
    } catch (err) {
      if (alive.current && requestId === sequence.current) {
        // 旧服务 404 = 未开启检索能力，安静降级成「没找到」
        if (err?.status === 404) { setHits([]); setSearched(true); }
        else setError(`检索失败：${err.message ?? '请稍后再试'}`);
      }
    } finally {
      if (alive.current && requestId === sequence.current) setBusy(false);
    }
  }

  useEffect(() => {
    onSelectionChange?.(selected.map(({ ref, version, digest, title, kind, locator }) => ({ ref, version, digest, title, kind, locator })));
  }, [selected]); // eslint-disable-line react-hooks/exhaustive-deps

  const limitReached = selected.length >= MAX_SELECTED_REFS;

  return <section className="xx-shell xx-source-picker" aria-labelledby={`${id}-title`} data-testid="xiaoxin-source-picker">
    <div className="xxp-headline">
      <XiaoxinAvatar state={busy ? 'searching' : hits.length ? 'idle' : 'thinking'} size={28} alt="" />
      <h3 id={`${id}-title`}>本次资料</h3>
    </div>
    <p className="xxp-hint">默认只用公开课程内容{canUseClass ? '与本班已发布资料' : ''}。勾选后可以看到发送预览，再决定是否作为依据。</p>

    <form className="xxp-search" onSubmit={search}>
      <label htmlFor={`${id}-query`}>检索这条解释需要的资料</label>
      <div className="xxp-search-row">
        <input
          id={`${id}-query`}
          type="text"
          value={query}
          maxLength={QUERY_MAX}
          disabled={disabled || busy}
          placeholder="例如：全加器 进位链"
          onChange={event => setQuery(event.target.value)}
        />
        <button type="submit" className="xxp-primary" disabled={disabled || busy || Boolean(queryError(query))}>
          {busy ? '检索中…' : '查资料'}
        </button>
      </div>
      <fieldset className="xxp-scopes" disabled={disabled || busy}>
        <legend>检索范围</legend>
        {SCOPES.map(scope => {
          const unavailable = scope.id === 'class' && !canUseClass;
          return <label key={scope.id} className={unavailable ? 'is-unavailable' : undefined}>
            <input
              type="checkbox"
              checked={scopes.includes(scope.id) && !unavailable}
              disabled={unavailable}
              onChange={() => toggleScope(scope.id)}
            />
            <span>{scope.label}<small>{unavailable ? '当前没有班级实验，暂不可选' : scope.hint}</small></span>
          </label>;
        })}
      </fieldset>
      {!canUseClass && <p className="xxp-hint">未加入班级或未选择班级时，直接使用公开课程搜索。</p>}
    </form>

    {error && <p className="xxp-error" role="alert">{error}</p>}
    {busy && <p role="status" className="xxp-status">正在查找课程资料…</p>}

    {searched && !busy && hits.length === 0 && !error && <p className="xxp-empty" role="status">{NO_HIT_TEXT}。可以补充原文，或直接说明你的疑问。</p>}

    {hits.length > 0 && <ul className="xxp-hits" aria-label="检索命中">
      {hits.map(hit => {
        const checked = selected.some(item => item.ref === hit.ref);
        return <li key={hit.ref} data-kind={hit.kind}>
          <label>
            <input
              type="checkbox"
              checked={checked}
              disabled={disabled || (!checked && limitReached)}
              onChange={() => setSelected(list => toggleSelection(list, hit))}
            />
            <span className="xxp-hit-main">
              <strong>{hit.title || '未命名资料'}</strong>
              <span className="xxp-hit-meta">
                <em>{kindLabel(hit.kind)}</em>
                {hit.locator ? <span>{hit.locator}</span> : null}
                <span>用途：作为本次讲解依据</span>
              </span>
              <span className="xxp-excerpt">{hit.excerpt}{hit.excerpt && hit.excerpt.length >= 240 ? '…' : ''}</span>
            </span>
          </label>
        </li>;
      })}
    </ul>}

    {hits.length > 0 && <p className="xxp-limit" role="status">已选 {selected.length} / {MAX_SELECTED_REFS} 条{limitReached ? '（最多 3 条，取消一条可换选）' : ''}</p>}

    {selected.length > 0 && <details className="xxp-preview" open>
      <summary>发送预览 · {selected.length} 条依据</summary>
      <p>下面是本次会随问题发送的引用标识，正文由服务器回读，不由页面提交。</p>
      <ol>
        {selected.map(item => <li key={item.ref}>
          <strong>{item.title || item.ref}</strong>
          <span>{kindLabel(item.kind)} · 版本 {item.version ?? '—'}</span>
          <code>{item.ref}</code>
        </li>)}
      </ol>
    </details>}
  </section>;
}

export default SourcePicker;