// 记忆与偏好：GET/PUT/revoke 本人偏好，显示版本与撤销；409 提示刷新；
// 撤销后说明是否回落课程默认。学习证据只显示观察事实（状态/时间/提示/题型）。
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { apiRequest } from '../../apiClient.js';
import './xiaoxin.css';
import './xiaoxinPhase2.css';

export const PREFERENCES_PATH = '/api/student/xiaoxin/preferences';
export const EVIDENCE_PATH = '/api/student/xiaoxin/evidence';
export const COURSE_SCOPE = 'course';

export const PREFERENCE_KEYS = Object.freeze({
  style: Object.freeze({
    label: '讲解顺序',
    options: Object.freeze([
      Object.freeze({ value: 'example_first', label: '先给例子' }),
      Object.freeze({ value: 'question_first', label: '先提问' }),
      Object.freeze({ value: 'diagram_first', label: '先给图解' }),
    ]),
  }),
  hint: Object.freeze({
    label: '提示详略',
    options: Object.freeze([
      Object.freeze({ value: 'brief', label: '精简' }),
      Object.freeze({ value: 'standard', label: '标准' }),
    ]),
  }),
  nudge: Object.freeze({
    label: '主动提示',
    options: Object.freeze([
      Object.freeze({ value: 'on', label: '开启' }),
      Object.freeze({ value: 'off', label: '关闭' }),
    ]),
  }),
});

export const PREFERENCE_KEY_LIST = Object.freeze(Object.keys(PREFERENCE_KEYS));

/** 撤销后：如果课程作用域还有确认值就是「回落课程默认」，否则「回到初始行为」。 */
export function fallbackNotice(key, items, scope) {
  const keyItems = (items ?? []).filter(item => item?.key === key);
  if (scope !== COURSE_SCOPE) {
    const course = keyItems.find(item => item.scope === COURSE_SCOPE && item.value != null && !item.revokedAt);
    return course
      ? `已撤销本实验的偏好，将回落课程默认（${course.value}）。`
      : '已撤销本实验的偏好，本实验回到初始行为。';
  }
  const other = keyItems.find(item => item.scope !== COURSE_SCOPE && item.value != null && !item.revokedAt);
  return other
    ? `已撤销课程偏好，仍保留你在具体实验上的设置（${other.scope}）。`
    : '已撤销课程偏好，回到初始行为。';
}

export function versionOf(items, key, scope) {
  const item = (items ?? []).find(row => row?.key === key && row.scope === scope);
  return Number.isInteger(item?.version) ? item.version : 0;
}

function StatusBadge({ item }) {
  if (!item) return <span className="xxp-badge" data-tone="empty">未设置</span>;
  if (item.revokedAt) return <span className="xxp-badge" data-tone="revoked">已撤销 · 版本 {item.version}</span>;
  if (item.value == null) return <span className="xxp-badge" data-tone="empty">未设置</span>;
  return <span className="xxp-badge" data-tone="set">已确认 · 版本 {item.version}</span>;
}

/**
 * @param {{ scope?: string, challengeId?: string, challengeLabel?: string, onCapabilityMissing?: Function }} props
 * scope 是偏好作用范围（course 或实验 ID）；challengeId 单独传给学习证据接口。
 */
export function XiaoxinPreferences({ scope = COURSE_SCOPE, challengeId = '', challengeLabel = '', onCapabilityMissing }) {
  const id = useId();
  const alive = useRef(true);
  const [viewScope, setViewScope] = useState(scope);
  const [items, setItems] = useState([]);
  const [evidence, setEvidence] = useState([]);
  const [evidenceState, setEvidenceState] = useState({ status: 'idle', error: '' });
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  useEffect(() => { setViewScope(scope); }, [scope]);

  const load = useCallback(async () => {
    setBusy('load'); setError('');
    try {
      // 取全部作用域，便于在实验范围查看时回落到课程默认并给出版本冲突判断。
      const data = await apiRequest(PREFERENCES_PATH, { timeoutMs: 15000 });
      if (!alive.current) return;
      setItems(Array.isArray(data?.items) ? data.items : []);
      setLoaded(true);
    } catch (err) {
      if (!alive.current) return;
      if (err?.status === 404) { setUnavailable(true); onCapabilityMissing?.(); }
      else setError(`读取偏好失败：${err.message ?? '请稍后再试'}`);
    } finally {
      if (alive.current) setBusy('');
    }
  }, [onCapabilityMissing]);

  useEffect(() => { load(); }, [load]);

  const loadEvidence = useCallback(async () => {
    if (!challengeId) { setEvidence([]); setEvidenceState({ status: 'idle', error: '' }); return; }
    setEvidenceState({ status: 'loading', error: '' });
    try {
      const data = await apiRequest(`${EVIDENCE_PATH}?challengeId=${encodeURIComponent(challengeId)}`, { timeoutMs: 15000 });
      if (!alive.current) return;
      const list = Array.isArray(data?.items) ? data.items : Array.isArray(data) ? data : [];
      setEvidence(list);
      setEvidenceState({ status: 'ready', error: '' });
    } catch (err) {
      if (!alive.current) return;
      setEvidence([]);
      setEvidenceState({ status: 'error', error: err?.status === 404 ? '当前服务未开启学习证据。' : `读取学习证据失败：${err?.message ?? '请稍后再试'}` });
    }
  }, [challengeId]);

  useEffect(() => { loadEvidence(); }, [loadEvidence]);

  async function save(key, value) {
    if (!value) return;
    const expectedVersion = versionOf(items, key, viewScope);
    setBusy(key); setError(''); setNotice('');
    try {
      const updated = await apiRequest(`${PREFERENCES_PATH}/${encodeURIComponent(key)}`, {
        method: 'PUT',
        timeoutMs: 15000,
        body: JSON.stringify({ scope: viewScope, value, expectedVersion, confirmed: true, source: 'settings' }),
      });
      if (!alive.current) return;
      const saved = updated?.item ?? updated;
      setItems(list => {
        const rest = list.filter(item => !(item.key === key && item.scope === viewScope));
        return saved && typeof saved === 'object' && saved.key ? [...rest, saved] : rest;
      });
      setNotice(`已保存「${PREFERENCE_KEYS[key]?.label ?? key}」。`);
      await load();
    } catch (err) {
      if (!alive.current) return;
      setError(err?.status === 409 ? '这项偏好在别处被修改过，请刷新后再保存。' : `保存失败：${err.message ?? '请稍后再试'}`);
    } finally {
      if (alive.current) setBusy('');
    }
  }

  async function revoke(key) {
    const expectedVersion = versionOf(items, key, viewScope);
    setBusy(key); setError(''); setNotice('');
    try {
      const updated = await apiRequest(`${PREFERENCES_PATH}/${encodeURIComponent(key)}/revoke`, {
        method: 'POST',
        timeoutMs: 15000,
        body: JSON.stringify({ scope: viewScope, expectedVersion }),
      });
      if (!alive.current) return;
      const revokedItem = updated?.item ?? updated;
      const next = Array.isArray(updated?.items) ? updated.items
        : revokedItem && typeof revokedItem === 'object' && revokedItem.key
          ? items.filter(item => !(item.key === key && item.scope === viewScope)).concat([revokedItem])
          : items;
      setItems(next);
      const revoked = next.find(item => item?.key === key && item.scope === viewScope);
      setNotice(revoked?.revokedAt || !revoked?.value
        ? fallbackNotice(key, next, viewScope)
        : `已撤销「${PREFERENCE_KEYS[key]?.label ?? key}」。`);
      await load();
    } catch (err) {
      if (!alive.current) return;
      setError(err?.status === 409 ? '撤销失败：版本已变化，请刷新后再试。' : `撤销失败：${err.message ?? '请稍后再试'}`);
    } finally {
      if (alive.current) setBusy('');
    }
  }

  const scopeLabel = viewScope === COURSE_SCOPE ? '本课程' : (challengeLabel || `实验 ${viewScope}`);
  const experimentScope = challengeId || (scope !== COURSE_SCOPE ? scope : '');

  return <section className="xx-shell xxp-prefs" aria-labelledby={`${id}-title`} data-testid="xiaoxin-preferences">
    <div className="xxp-prefs-head">
      <h3 id={`${id}-title`}>记忆与偏好</h3>
      <span className="xxp-hint">只保存你主动确认的设置；推测性判断不会写成永久标签。</span>
    </div>

    {unavailable && <p className="xxp-hint" role="status">当前服务未开启偏好能力，这里只展示已有记录。</p>}
    {error && <p className="xxp-error" role="alert">{error}{error.includes('刷新') && <button type="button" className="xxp-link" onClick={load}>重新加载</button>}</p>}
    {notice && <p className="xxp-notice" role="status">{notice}</p>}
    {busy === 'load' && <p role="status">正在读取偏好…</p>}

    <div className="xxp-prefs-scope">
      <span>作用范围</span>
      <strong>{scopeLabel}</strong>
      <StatusBadge item={items.find(item => item?.key === PREFERENCE_KEY_LIST[0] && item.scope === viewScope)} />
    </div>
    {experimentScope ? <div className="xxp-scope-switch" role="group" aria-label="偏好作用范围">
      <button type="button" className={viewScope === COURSE_SCOPE ? 'is-current' : undefined} aria-pressed={viewScope === COURSE_SCOPE} onClick={() => setViewScope(COURSE_SCOPE)}>本课程</button>
      <button type="button" className={viewScope === experimentScope ? 'is-current' : undefined} aria-pressed={viewScope === experimentScope} onClick={() => setViewScope(experimentScope)}>本实验</button>
      <span className="xxp-hint">实验设置优先于课程设置；撤销实验设置后回到课程设置。</span>
    </div> : null}

    <ul className="xxp-pref-list">
      {PREFERENCE_KEY_LIST.map(key => {
        const meta = PREFERENCE_KEYS[key];
        const item = items.find(row => row?.key === key && row.scope === viewScope);
        const current = item?.value ?? '';
        const courseFallback = viewScope !== COURSE_SCOPE && !current
          ? items.find(row => row?.key === key && row.scope === COURSE_SCOPE && row.value != null && !row.revokedAt)
          : null;
        const groupId = `${id}-${key}`;
        return <li key={key}>
          <div className="xxp-pref-row">
            <span id={groupId} className="xxp-pref-label">{meta.label}</span>
            <span className="xxp-pref-value">{meta.options.find(option => option.value === current)?.label ?? '未设置'}</span>
          </div>
          {courseFallback ? <p className="xxp-hint">当前沿用课程默认：{meta.options.find(option => option.value === courseFallback.value)?.label ?? courseFallback.value}</p> : null}
          <div className="xxp-pref-options" role="group" aria-labelledby={groupId}>
            {meta.options.map(option => <button
              key={option.value}
              type="button"
              className={current === option.value ? 'is-current' : undefined}
              aria-pressed={current === option.value}
              disabled={busy === key || unavailable}
              onClick={() => save(key, option.value)}
            >{option.label}</button>)}
            <button
              type="button"
              className="xxp-link"
              disabled={busy === key || !item || !item.value || Boolean(item.revokedAt)}
              onClick={() => revoke(key)}
            >撤销</button>
          </div>
        </li>;
      })}
    </ul>

    <details className="xxp-evidence">
      <summary>我的学习证据{challengeId ? ` · 最近 ${evidence.length} 条` : ''}</summary>
      <p className="xxp-hint">只显示观察事实，不包含能力评价、情绪或教师评语。</p>
      {!challengeId
        ? <p>进入具体实验查看该实验的学习证据。</p>
        : evidenceState.status === 'loading'
          ? <p role="status">正在读取学习证据…</p>
          : evidenceState.status === 'error'
            ? <p className="xxp-error" role="alert">{evidenceState.error}<button type="button" className="xxp-link" onClick={loadEvidence}>重试</button></p>
            : evidence.length === 0
              ? <p>当前暂无记录。</p>
              : <ul>{evidence.slice(0, 3).map((item, index) => <li key={index}>
                  <strong>{item?.status ?? '未知状态'}</strong>
                  <span>{item?.at ?? '时间未知'}</span>
                  <span>提示 {item?.hintLevel ?? 0} 层</span>
                  {item?.coverage ? <span>{item.coverage}</span> : null}
                </li>)}</ul>}
    </details>
  </section>;
}

export default XiaoxinPreferences;