import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiRequest } from '../apiClient.js';
import { CHALLENGES } from '../platformLogic.js';
import './teacherXiaoxinPolicy.css';

/**
 * 小芯 V2 · 教师端教学策略（第三阶段 P3.4）。
 *
 * 三屏：① 实验/时间/版本筛选与样本口径 → ② 证据、版本差异、失败案例、三角色意见 →
 * ③ 审核/批准/驳回、发布范围确认、历史版本与回退。
 *
 * 数据全部来自 /api/teacher/classes/:classId/xiaoxin/*（server/xiaoxin/teacherRoutes.js），
 * 没有本地假数据；接口未就绪、403/404/503、字段缺失都按真实错误态渲染。
 * 特殊状态：409 REVIEW_BLOCKED 回填三角色意见并保留 draft；409 BASE_VERSION_CONFLICT/STATE_CONFLICT
 * 提示刷新；rejected 版本只能「复制为新草稿」再走一遍。
 */

const BASE_LABEL = '版本 0 · 代码基线';
const SCREENS = [
  { id: 1, label: '一 · 范围与样本' },
  { id: 2, label: '二 · 证据与版本差异' },
  { id: 3, label: '三 · 审核与发布' },
];

const SETTING_FIELDS = [
  {
    key: 'explanationOrder',
    label: '解释顺序',
    hint: '只影响有可靠事实的讲解排序；结构问题与受限阶段始终优先。',
    options: [
      { value: 'concept_first', label: '先讲概念' },
      { value: 'counterexample_first', label: '先看反例' },
    ],
  },
  {
    key: 'nudgeAfter',
    label: '第几次判断后提示',
    hint: '把 P2 的固定三次判断改成读取该 run 快照的 N 次。',
    options: [
      { value: '3', label: '第 3 次' },
      { value: '4', label: '第 4 次' },
    ],
  },
  {
    key: 'focusMode',
    label: '定位侧重',
    hint: '没有可信节点时始终回到检测行。',
    options: [
      { value: 'case', label: '检测用例' },
      { value: 'node', label: '接线节点' },
    ],
  },
  {
    key: 'hintTone',
    label: '提示语气',
    hint: '学生明确选择的表达偏好优先于班级默认。',
    options: [
      { value: 'brief', label: '精简' },
      { value: 'standard', label: '标准' },
    ],
  },
];

const STATE_LABEL = {
  draft: '草稿',
  review: '待复核',
  approved: '已批准 · 未发布',
  rejected: '已驳回',
  active: '生效中',
  retired: '已退休',
};

const CODE_HINTS = {
  REVIEW_BLOCKED: '复核未通过，按意见修改后重新送审。',
  BASE_VERSION_CONFLICT: '当前生效版本已变更，请刷新后重新发布。',
  STATE_CONFLICT: '状态已变化，请刷新后重试。',
  REVISION_CONFLICT: '策略已被更新，请刷新后按最新修订号重试。',
  EVIDENCE_STALE: '证据与当前配置不一致，请重新送审。',
  EVIDENCE_MISSING: '缺少评测或复核意见，请重新送审。',
  FACT_CHECK_BLOCKED: '事实核验未通过，不能批准。',
  EVALUATION_BLOCKED: '固定集评测存在阻断项，不能批准。',
  REVISION_REQUIRED: '缺少有效修订号，请刷新后重试。',
  CONFIRM_REQUIRED: '需要真实勾选确认后才能提交。',
  CLASS_READ_ONLY: '只读账号不能修改本班教学策略。',
  CLASS_ARCHIVED: '班级已归档，不能修改教学策略。',
  CLASS_ACCESS_CHANGED: '班级归属已变更，请重新加载。',
  FEATURE_OFF: '该功能开关未开启。',
  RATE_LIMITED: '操作过于频繁，请稍后再试。',
  TARGET_NOT_FOUND: '目标版本不存在或从未通过审核。',
  TARGET_UNVERIFIED: '目标版本缺少可核验的审核记录，只能回退到版本 0。',
  TARGET_UNSAFE: '目标版本已不再安全，不能回退。',
  TARGET_IS_ACTIVE: '该版本已经是当前生效版本。',
  CHALLENGE_INVALID: '该实验尚未接入教学策略。',
  WINDOW_INVALID: '时间区间无效：需要起始早于结束。',
  WINDOW_TOO_LARGE: '时间区间超过 180 天，请缩小范围。',
};

const PROVIDER_LABEL = { A: 'A 原规则', B: 'B 单助教 + 工具', C: 'C 助教 + 复核' };
const EMPTY_SETTINGS = { explanationOrder: '', nudgeAfter: '', focusMode: '', hintTone: '' };

const challengeOptions = (() => {
  const seen = new Set();
  const list = [];
  for (const item of Array.isArray(CHALLENGES) ? CHALLENGES : []) {
    if (!item || typeof item.id !== 'string' || !item.id || seen.has(item.id)) continue;
    seen.add(item.id);
    list.push({ id: item.id, title: item.title ?? item.id, chapterId: item.chapterId ?? '' });
  }
  return list;
})();

const pad = (value) => String(value).padStart(2, '0');
const dayText = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

function isoDaysAgo(days) {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return dayText(date);
}

/** 快捷区间；默认近 7 天，服务端上限 180 天。 */
const RANGE_PRESETS = [
  { id: 'week', label: '近 7 天', days: 7 },
  { id: 'month', label: '近 30 天', days: 30 },
  { id: 'term', label: '近 90 天', days: 90 },
];

function query(params) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === null || value === undefined || value === '') continue;
    search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

function errorCode(error) {
  const code = error?.code;
  return typeof code === 'string' ? code : '';
}

function errorMessage(error) {
  const status = Number(error?.status);
  const base = typeof error?.message === 'string' && error.message.trim() ? error.message : '请求失败';
  const code = errorCode(error);
  const hint = CODE_HINTS[code];
  if (status === 0) return `${base}（服务端未就绪或网络不可达）`;
  if (status === 503) return `${base}${hint ? `：${hint}` : '（服务端开关未开启）'}`;
  if (status === 403) return `${base}${hint ? `：${hint}` : '（服务端拒绝该操作）'}`;
  if (status === 404) return `${base}${hint ? `：${hint}` : '（目标不存在或不属于当前班级）'}`;
  if (status === 409) return `${base}${hint ? `：${hint}` : '（数据已变化，请刷新后重试）'}`;
  if (status === 429) return `${base}${hint ? `：${hint}` : '（频率受限）'}`;
  if (hint) return `${base}：${hint}`;
  return status ? `${base}（HTTP ${status}${code ? ` · ${code}` : ''}）` : base;
}

function isFatal(error) {
  const status = Number(error?.status);
  return status === 403 || status === 404;
}

/** 开关关闭（503 FEATURE_OFF）时整块界面不可用，但要把原因列出来。 */
function isFeatureOff(error) {
  return Number(error?.status) === 503 || errorCode(error) === 'FEATURE_OFF';
}

function formatTime(value) {
  if (!value) return '未记录';
  const text = String(value);
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(text) ? `${text.replace(' ', 'T')}Z` : text;
  const parsed = Date.parse(normalized);
  if (Number.isNaN(parsed)) return text;
  return new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'short' }).format(parsed);
}

function formatRate(value) {
  return typeof value === 'number' && Number.isFinite(value) ? `${(value * 100).toFixed(1)}%` : '暂无数据';
}

function countText(value) {
  return value === null || value === undefined || value === '' || !Number.isFinite(Number(value)) ? '未记录' : String(Number(value));
}

/** 服务端把 null 当作「未记录」；必须与真实 0 分开显示。 */
function coverageText(value) {
  return value === null || value === undefined ? '未记录' : countText(value);
}

function normalizeNudge(value) {
  const num = Number(value);
  return num === 4 ? '4' : num === 3 ? '3' : '';
}

function settingsOf(source) {
  const settings = source && typeof source === 'object' ? source : {};
  return {
    explanationOrder: typeof settings.explanationOrder === 'string' ? settings.explanationOrder : '',
    nudgeAfter: normalizeNudge(settings.nudgeAfter),
    focusMode: typeof settings.focusMode === 'string' ? settings.focusMode : '',
    hintTone: typeof settings.hintTone === 'string' ? settings.hintTone : '',
  };
}

function settingsForSubmit(settings) {
  return {
    explanationOrder: settings.explanationOrder,
    nudgeAfter: Number(settings.nudgeAfter),
    focusMode: settings.focusMode,
    hintTone: settings.hintTone,
  };
}

/** 草稿只接受四个白名单键；服务端返回额外键时此处剥离，绝不回传自由文本。 */
function pickWhitelistKeys(source) {
  const settings = source && typeof source === 'object' ? source : {};
  const picked = {};
  for (const field of SETTING_FIELDS) {
    if (Object.hasOwn(settings, field.key)) picked[field.key] = settings[field.key];
  }
  return picked;
}

function isComplete(settings) {
  return SETTING_FIELDS.every((field) => field.options.some((option) => String(option.value) === String(settings[field.key])));
}

function settingLabel(key, value) {
  const field = SETTING_FIELDS.find((item) => item.key === key);
  const option = field?.options.find((item) => String(item.value) === String(value));
  return option?.label ?? (value === null || value === undefined || value === '' ? '未设置' : String(value));
}

function stateLabel(state) {
  return STATE_LABEL[state] ?? (state ? String(state) : '未知状态');
}

function policySummary(policy) {
  if (!policy || typeof policy !== 'object' || policy.id === null || policy.id === undefined) return null;
  return {
    id: policy.id,
    version: Number.isFinite(Number(policy.version)) ? Number(policy.version) : null,
    revision: Number.isFinite(Number(policy.revision)) ? Number(policy.revision) : null,
    state: typeof policy.state === 'string' ? policy.state : '',
    baseVersion: Number.isFinite(Number(policy.baseVersion)) ? Number(policy.baseVersion) : 0,
    settings: pickWhitelistKeys(policy.settings),
    updatedAt: policy.updatedAt ?? policy.createdAt ?? null,
    createdBy: policy.createdBy ?? null,
  };
}

function violationList(review) {
  const raw = review?.violations;
  if (Array.isArray(raw)) {
    return raw.map((item, index) => ({
      key: `${item?.code ?? 'violation'}-${index}`,
      code: typeof item?.code === 'string' ? item.code : 'unknown',
      detail: typeof item?.detail === 'string' ? item.detail : '未提供说明',
    }));
  }
  if (raw && typeof raw === 'object') {
    // 评测结构里的 violations 是按类别计的计数对象。
    return Object.entries(raw)
      .filter(([, value]) => Number(value) > 0)
      .map(([code, value]) => ({ key: `count-${code}`, code, detail: `计数 ${value}` }));
  }
  return [];
}

const ROLE_META = [
  { key: 'facts', label: '事实核验', rule: '确定性核对事实、来源版本、提示、题型与分母；数据权限、隐藏答案或评分问题一票否决。' },
  { key: 'design', label: '教学设计', rule: '按班级匿名聚合给出白名单草稿与理由；样本不足只建议先收集证据。' },
  { key: 'independentReview', label: '独立复核', rule: '只读匿名证据与候选配置，检查是否与证据相符、误报、泄题与不当推断。' },
];

function decisionLabel(decision) {
  return {
    pass: '通过',
    block: '阻断',
    draft: '给出草稿',
    insufficient: '样本不足',
    approve_candidate: '同意候选',
    revise: '需要修改',
  }[decision] ?? (decision ? String(decision) : '未给出结论');
}

export function TeacherXiaoxinPolicy({ classId, students = [], readOnly = false, readOnlyReason = '', onClose = null, returnFocusRef = null }) {
  const classLabel = useMemo(() => {
    const total = Array.isArray(students) ? students.length : null;
    return total === null ? '本班' : `本班 ${total} 名学生`;
  }, [students]);

  const [screen, setScreen] = useState(1);
  // 第一屏
  const [challengeId, setChallengeId] = useState(challengeOptions[0]?.id ?? '');
  const [from, setFrom] = useState(() => isoDaysAgo(7));
  const [to, setTo] = useState(() => dayText(new Date()));
  const [versionFilter, setVersionFilter] = useState('all');
  const [metrics, setMetrics] = useState(null);
  const [metricsLoading, setMetricsLoading] = useState(false);
  const [metricsError, setMetricsError] = useState('');
  // 概览与详情
  const [overview, setOverview] = useState(null);
  const [overviewLoading, setOverviewLoading] = useState(true);
  const [overviewError, setOverviewError] = useState('');
  const [fatal, setFatal] = useState('');
  const [featureOff, setFeatureOff] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  // 写操作
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');
  const [actionError, setActionError] = useState('');
  const [blockings, setBlockings] = useState([]);
  // 草稿
  const [draftSettings, setDraftSettings] = useState(EMPTY_SETTINGS);
  const [draftDirty, setDraftDirty] = useState(false);
  const [draftReason, setDraftReason] = useState('');
  const [decideReason, setDecideReason] = useState('');
  const [rollbackTarget, setRollbackTarget] = useState('0');
  const [rollbackReason, setRollbackReason] = useState('');
  const [confirmedActivate, setConfirmedActivate] = useState(false);
  const [confirmedRollback, setConfirmedRollback] = useState(false);
  // 建议（POST /suggestions）
  const [suggestion, setSuggestion] = useState(null);

  const sequence = useRef(0);
  const detailSequence = useRef(0);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      sequence.current += 1;
      detailSequence.current += 1;
    };
  }, []);

  const base = `/api/teacher/classes/${classId}/xiaoxin`;

  // Esc 关闭本视图并把焦点还给入口；输入框/下拉里按 Esc 只收起当前交互，不误关视图。
  useEffect(() => {
    if (!onClose) return undefined;
    const onKeyDown = (event) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const tag = String(event.target?.tagName ?? '').toLowerCase();
      if (tag === 'input' || tag === 'select' || tag === 'textarea') return;
      const openDialog = document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]');
      if (openDialog) return;
      event.preventDefault();
      onClose();
      const target = returnFocusRef?.current;
      if (target && typeof target.focus === 'function') setTimeout(() => target.focus(), 0);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, returnFocusRef]);

  /** 班级切换：立即清空选择、详情、草稿与所有确认状态。 */
  useEffect(() => {
    setScreen(1);
    setMetrics(null);
    setMetricsError('');
    setOverview(null);
    setOverviewError('');
    setFatal('');
    setFeatureOff('');
    setSelectedId(null);
    setDetail(null);
    setDetailError('');
    setNotice('');
    setActionError('');
    setBlockings([]);
    setDraftSettings(EMPTY_SETTINGS);
    setDraftDirty(false);
    setDraftReason('');
    setDecideReason('');
    setRollbackTarget('0');
    setRollbackReason('');
    setConfirmedActivate(false);
    setConfirmedRollback(false);
    setSuggestion(null);
    setVersionFilter('all');
  }, [classId]);

  const loadMetrics = useCallback(async () => {
    if (!classId) return;
    const seq = ++sequence.current;
    setMetricsLoading(true);
    setMetricsError('');
    try {
      const result = await apiRequest(`${base}/metrics${query({ challengeId, from, to })}`, { cache: 'no-store' });
      if (!mounted.current || seq !== sequence.current) return;
      setMetrics(result && typeof result === 'object' ? result : null);
    } catch (error) {
      if (!mounted.current || seq !== sequence.current) return;
      setMetrics(null);
      setMetricsError(errorMessage(error));
      if (isFeatureOff(error)) setFeatureOff(errorMessage(error));
      if (isFatal(error)) setFatal(errorMessage(error));
    } finally {
      if (mounted.current && seq === sequence.current) setMetricsLoading(false);
    }
  }, [base, challengeId, from, to, classId]);

  const loadOverview = useCallback(async () => {
    if (!classId) return;
    const seq = ++sequence.current;
    setOverviewLoading(true);
    setOverviewError('');
    try {
      const result = await apiRequest(`${base}/policies${query({ challengeId })}`, { cache: 'no-store' });
      if (!mounted.current || seq !== sequence.current) return;
      setOverview(result && typeof result === 'object' ? result : null);
      setFatal('');
      setFeatureOff('');
    } catch (error) {
      if (!mounted.current || seq !== sequence.current) return;
      setOverview(null);
      setOverviewError(errorMessage(error));
      if (isFeatureOff(error)) setFeatureOff(errorMessage(error));
      if (isFatal(error)) setFatal(errorMessage(error));
    } finally {
      if (mounted.current && seq === sequence.current) setOverviewLoading(false);
    }
  }, [base, challengeId, classId]);

  const loadDetail = useCallback(async (id) => {
    if (!classId || id === null || id === undefined) return;
    const seq = ++detailSequence.current;
    setDetailLoading(true);
    setDetailError('');
    try {
      const result = await apiRequest(`${base}/policies/${id}`, { cache: 'no-store' });
      if (!mounted.current || seq !== detailSequence.current) return;
      setDetail(result && typeof result === 'object' ? result : null);
    } catch (error) {
      if (!mounted.current || seq !== detailSequence.current) return;
      setDetail(null);
      setDetailError(errorMessage(error));
      if (isFatal(error)) setFatal(errorMessage(error));
    } finally {
      if (mounted.current && seq === detailSequence.current) setDetailLoading(false);
    }
  }, [base, classId]);

  useEffect(() => {
    if (!classId) return;
    setSelectedId(null);
    setDetail(null);
    setConfirmedActivate(false);
    setConfirmedRollback(false);
    loadMetrics();
    loadOverview();
  }, [classId, challengeId, loadMetrics, loadOverview]);

  useEffect(() => {
    if (selectedId === null || selectedId === undefined) { setDetail(null); return; }
    loadDetail(selectedId);
  }, [selectedId, loadDetail]);

  const active = policySummary(overview?.active);
  const pending = policySummary(overview?.pending);
  const nextRoundPolicy = policySummary(overview?.nextRound);
  const candidates = Array.isArray(overview?.candidates) ? overview.candidates : [];
  const actions = overview?.actions && typeof overview.actions === 'object' ? overview.actions : {};
  const capabilities = overview?.capabilities && typeof overview.capabilities === 'object' ? overview.capabilities : {};
  const overviewReadOnly = overview?.readOnly === true;
  const writeBlocked = readOnly || overviewReadOnly || actions.blockedReason != null;
  const writeBlockedReason = overviewReadOnly
    ? (actions.blockedReason || '服务端把当前账号标记为只读：可以查看全部证据与历史，无法保存草稿或发布策略。')
    : readOnly
      ? (readOnlyReason || '当前账号为只读演示身份，服务端会拒绝所有写入。')
      : '';

  /** 第三屏要处理的版本：待决（review）优先，其次已批准未发布，再其次当前详情。 */
  const workPolicy = pending ?? policySummary(detail?.policy) ?? null;
  const activeVersion = active ? active.version : 0;

  const servingRound = {
    version: active ? active.version : 0,
    settings: active ? active.settings : settingsOf(detail?.baseline?.settings),
    note: active
      ? `生效中策略 · 修订 ${active.revision ?? '未记录'}`
      : '本班本实验没有生效策略，新诊断使用代码基线 v0。',
  };
  const nextRound = nextRoundPolicy
    ? { version: nextRoundPolicy.version, settings: nextRoundPolicy.settings, note: `${stateLabel(nextRoundPolicy.state)}：发布后进入下一轮。` }
    : { version: null, settings: null, note: pending?.state === 'review' ? '待复核版本尚未批准，不进入下一轮。' : '当前没有待发布的候选版本。' };

  function loadDraftFrom(source) {
    setDraftSettings(settingsOf(source));
    setDraftDirty(false);
    setConfirmedActivate(false);
  }

  function changeSetting(field, value) {
    setDraftSettings((current) => ({ ...current, [field.key]: String(value) }));
    setDraftDirty(true);
    setConfirmedActivate(false);
    setNotice('配置已修改：旧审核结论已失效，需要重新送审。');
  }

  async function runWrite(label, work) {
    if (writeBlocked) {
      setActionError(writeBlockedReason || '当前账号不能修改本班教学策略。');
      return null;
    }
    setBusy(label);
    setActionError('');
    setBlockings([]);
    try {
      return await work();
    } catch (error) {
      if (errorCode(error) === 'REVIEW_BLOCKED') {
        // 服务端保留 draft 与原因，并把三角色意见一起回传；这里直接回填，避免教师再猜。
        const blocked = error?.payload ?? null;
        if (blocked && (blocked.reviews || blocked.policy)) {
          setDetail({
            ...(blocked.reviews ? { reviews: blocked.reviews } : {}),
            ...(blocked.policy ? { policy: blocked.policy } : {}),
            ...(blocked.evaluation ? { evaluation: blocked.evaluation } : {}),
            ...(blocked.evidence ? { evidence: blocked.evidence } : {}),
          });
        }
        setBlockings(Array.isArray(blocked?.blockings) ? blocked.blockings : []);
        setActionError(errorMessage(error));
        setScreen(2);
        return null;
      }
      if (isFatal(error)) setFatal(errorMessage(error));
      setActionError(errorMessage(error));
      return null;
    } finally {
      if (mounted.current) setBusy('');
    }
  }

  async function fetchSuggestion() {
    await runWrite('suggest', async () => {
      const result = await apiRequest(`${base}/suggestions`, {
        method: 'POST',
        body: JSON.stringify({ challengeId, from, to, mode: capabilities.expertReview ? 'auto' : 'rules' }),
      });
      if (!mounted.current) return null;
      setSuggestion(result ?? null);
      setNotice('已生成无副作用建议：确认后仍要起草、复核、人工批准与发布。');
      return result;
    });
  }

  async function createDraft(fromRejected = null) {
    const baseVersion = activeVersion;
    await runWrite('create', async () => {
      const reasonText = draftReason.trim();
      const reason = (fromRejected
        ? `由 v${fromRejected} 驳回版本复制为新草稿${reasonText ? `：${reasonText}` : ''}`
        : (reasonText || '按班级证据起草')).slice(0, 400);
      const result = await apiRequest(`${base}/policies`, {
        method: 'POST',
        body: JSON.stringify({ challengeId, baseVersion, settings: settingsForSubmit(draftSettings), reason }),
      });
      if (!mounted.current) return null;
      const created = policySummary(result?.policy ?? result);
      setNotice(created ? `已新建草稿 v${created.version}（修订 ${created.revision}）：还需复核与人工批准。` : '服务端已接受草稿创建请求。');
      setDraftDirty(false);
      setSuggestion(null);
      await loadOverview();
      if (created?.id != null) setSelectedId(created.id);
      return result;
    });
  }

  async function saveDraft() {
    const target = policySummary(detail?.policy) ?? pending;
    if (!target || target.state !== 'draft') {
      setActionError('只有草稿可以修改：请先在第二屏生成或选择一份草稿。');
      return;
    }
    await runWrite('patch', async () => {
      await apiRequest(`${base}/policies/${target.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ revision: target.revision, settings: settingsForSubmit(draftSettings), reason: draftReason.trim() || '按班级证据修改' }),
      });
      if (!mounted.current) return null;
      setNotice(`草稿 v${target.version} 已保存；旧评测与审核结果已作废，请重新送审。`);
      setDraftDirty(false);
      await loadOverview();
      await loadDetail(target.id);
      return true;
    });
  }

  async function requestReview() {
    const target = policySummary(detail?.policy) ?? pending;
    if (!target || target.state !== 'draft') {
      setActionError('没有可送审的草稿：请先生成或保存草稿。');
      return;
    }
    await runWrite('review', async () => {
      const result = await apiRequest(`${base}/policies/${target.id}/review`, {
        method: 'POST',
        body: JSON.stringify({ revision: target.revision }),
      });
      if (!mounted.current) return null;
      setDetail(result && typeof result === 'object' ? result : null);
      setNotice('已送审：三角色意见与固定集评测已生成，等待人工批准。');
      await loadOverview();
      return result;
    });
  }

  async function decide(decision) {
    const target = workPolicy;
    if (!target) { setActionError('没有待决版本。'); return; }
    if (target.state !== 'review') {
      setActionError(`当前版本是「${stateLabel(target.state)}」，只有待复核状态可以批准或驳回。`);
      return;
    }
    if (decision === 'reject' && !decideReason.trim()) {
      setActionError('驳回必须写明理由，服务端不接受空理由。');
      return;
    }
    await runWrite('decision', async () => {
      const result = await apiRequest(`${base}/policies/${target.id}/decision`, {
        method: 'POST',
        body: JSON.stringify({ revision: target.revision, decision, reason: decideReason.trim() || '教师批准' }),
      });
      if (!mounted.current) return null;
      setDetail(result && typeof result === 'object' ? result : null);
      setDecideReason('');
      setNotice(decision === 'approve'
        ? '已人工批准；确认发布范围后才会进入下一轮。'
        : '已驳回该版本，原记录保留；需要修改时只能从它复制新草稿再走一遍。');
      await loadOverview();
      return result;
    });
  }

  async function activate() {
    const target = workPolicy;
    if (!target) { setActionError('没有可发布的策略。'); return; }
    if (target.state !== 'approved') {
      setActionError(`只有「已批准」的版本可以发布，当前为「${stateLabel(target.state)}」。`);
      return;
    }
    if (!confirmedActivate) {
      setActionError('发布前必须勾选「我已核对发布范围」，模型或界面都不能代替教师签字。');
      return;
    }
    await runWrite('activate', async () => {
      const result = await apiRequest(`${base}/policies/${target.id}/activate`, {
        method: 'POST',
        body: JSON.stringify({ revision: target.revision, baseVersion: activeVersion, confirmed: true }),
      });
      if (!mounted.current) return null;
      const version = result?.nextRound?.version ?? target.version;
      setNotice(`已发布：下一轮新诊断使用 v${version}；进行中的流程继续使用已冻结的快照。`);
      setConfirmedActivate(false);
      setDetail(result && typeof result === 'object' ? result : null);
      await loadOverview();
      return result;
    });
  }

  async function rollback() {
    if (!active) { setActionError('回退只对「生效中」的版本执行：当前没有生效策略。'); return; }
    if (!confirmedRollback) { setActionError('回退前必须勾选「我已确认回退目标与影响范围」。'); return; }
    if (!rollbackReason.trim()) { setActionError('回退必须写明理由，服务端不接受空理由。'); return; }
    const targetVersion = Number(rollbackTarget);
    await runWrite('rollback', async () => {
      const result = await apiRequest(`${base}/policies/${active.id}/rollback`, {
        method: 'POST',
        body: JSON.stringify({ revision: active.revision, targetVersion, confirmed: true, reason: rollbackReason.trim() }),
      });
      if (!mounted.current) return null;
      if (targetVersion === 0 || result?.policy === null) {
        // 回到 v0 时服务端返回 policy:null，渲染前必须判空。
        setNotice('已回退到版本 0（代码基线）：下一轮新诊断使用基线，历史版本与审计记录保留。');
        setSelectedId(null);
        setDetail(null);
      } else {
        setNotice(`已回退：由 v${result?.sourceVersion ?? targetVersion} 复制为新版本 v${result?.activeVersion ?? '未记录'} 并生效。`);
        if (result?.policy?.id != null) setSelectedId(result.policy.id);
        setDetail(result && typeof result === 'object' ? result : null);
      }
      setConfirmedRollback(false);
      setRollbackReason('');
      await loadOverview();
      return result;
    });
  }

  const history = Array.isArray(overview?.history?.items) ? overview.history.items : [];
  const historyTotal = Number(overview?.history?.total ?? 0);
  const historyHasMore = overview?.history?.hasMore === true;

  const rollbackOptions = useMemo(() => {
    const options = [{ value: '0', label: BASE_LABEL }];
    const push = (version, state) => {
      const num = Number(version);
      if (!Number.isInteger(num) || num <= 0) return;
      if (active && num === active.version) return;
      if (options.some((option) => option.value === String(num))) return;
      options.push({ value: String(num), label: `v${num} · ${stateLabel(state)}` });
    };
    push(detail?.policy?.version, detail?.policy?.state);
    for (const item of history) push(item?.version, item?.state);
    return options;
  }, [history, detail, active]);

  const byVersion = Array.isArray(metrics?.byVersion) ? metrics.byVersion : [];
  const visibleByVersion = versionFilter === 'all' ? byVersion : byVersion.filter((row) => String(row?.version) === String(versionFilter));
  const insufficientSample = metrics?.insufficientSample === true || metrics?.breakdownHidden === true;
  const studentCount = Number.isFinite(Number(metrics?.cohort?.students)) ? Number(metrics.cohort.students) : null;
  const experiments = Array.isArray(overview?.experiments) ? overview.experiments : [];
  const challengeTitle = experiments.find((item) => item.id === challengeId)?.title
    ?? challengeOptions.find((item) => item.id === challengeId)?.title
    ?? (challengeId || '未选择实验');
  const notes = Array.isArray(metrics?.notes) ? metrics.notes : [];
  const incomparable = Array.isArray(metrics?.notComparable) ? metrics.notComparable : [];
  const missingFields = Array.isArray(metrics?.missingFields) ? metrics.missingFields : [];
  const signals = metrics?.signals && typeof metrics.signals === 'object'
    ? Object.entries(metrics.signals).filter(([, value]) => Number(value) > 0)
    : [];
  const evaluation = detail?.evaluation ?? null;
  const evaluationBlocked = Boolean(evaluation) && (evaluation.eligibleForReview === false || Number(evaluation.violations?.total) > 0);
  const detailPolicy = policySummary(detail?.policy);

  if (!classId) {
    return (
      <section className="xxp" aria-label="小芯教学策略">
        <header className="xxp-header">
          <div>
            <span className="eyebrow">小芯 V2 · 教学策略</span>
            <h2>先选择班级</h2>
            <p>教学策略按班级与实验独立版本化；选择班级后才会读取证据与历史版本。</p>
          </div>
        </header>
      </section>
    );
  }

  return (
    <section className="xxp" aria-label="小芯教学策略" data-testid="teacher-xiaoxin-policy">
      <header className="xxp-header">
        <div>
          <span className="eyebrow">小芯 V2 · 教学策略</span>
          <h2>教学策略审核与发布</h2>
          <p>{classLabel} · 当前实验：{challengeTitle}。「当前使用」与「下一轮生效」分开显示；发布只影响之后发起的新诊断。</p>
        </div>
        <div className="xxp-header-actions">
          <button type="button" className="xxp-ghost" disabled={overviewLoading || metricsLoading} onClick={() => { loadOverview(); loadMetrics(); if (selectedId != null) loadDetail(selectedId); }}>刷新全部数据</button>
        </div>
      </header>

      {writeBlocked ? (
        <p className="xxp-banner xxp-banner-warn" role="status">
          <strong>只读视图：</strong>{writeBlockedReason || '当前账号不能修改本班教学策略。'}写操作已禁用，仍可查看证据、评测与历史版本。
        </p>
      ) : null}

      {featureOff ? (
        <p className="xxp-banner xxp-banner-error" role="alert">
          <strong>功能未开启：</strong>{featureOff}服务端开关默认关闭（XX_EVALUATION / XX_POLICY_REVIEW / XX_POLICY_APPLY）。
        </p>
      ) : null}

      {fatal ? (
        <div className="xxp-banner xxp-banner-error" role="alert">
          <strong>已停止读取：</strong>{fatal}
        </div>
      ) : null}

      <nav className="xxp-screens" aria-label="教学策略三个步骤">
        {SCREENS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={screen === item.id ? 'xxp-screen-tab is-active' : 'xxp-screen-tab'}
            aria-current={screen === item.id ? 'step' : undefined}
            onClick={() => setScreen(item.id)}
          >
            {item.label}
          </button>
        ))}
      </nav>

      <div className="xxp-status-row">
        <article className="xxp-status-card is-serving" aria-label="当前使用">
          <span>当前使用</span>
          <strong>{`v${servingRound.version}`}</strong>
          <small>{servingRound.note}</small>
          <ul className="xxp-status-settings">
            {SETTING_FIELDS.map((field) => (
              <li key={field.key}><span>{field.label}</span><b>{settingLabel(field.key, servingRound.settings?.[field.key])}</b></li>
            ))}
          </ul>
        </article>
        <article className="xxp-status-card is-next" aria-label="下一轮生效">
          <span>下一轮生效</span>
          <strong>{nextRound.version === null ? '与当前一致' : `v${nextRound.version}`}</strong>
          <small>{nextRound.note}</small>
          <ul className="xxp-status-settings">
            {SETTING_FIELDS.map((field) => (
              <li key={field.key}><span>{field.label}</span><b>{nextRound.settings ? settingLabel(field.key, nextRound.settings[field.key]) : '沿用当前'}</b></li>
            ))}
          </ul>
        </article>
      </div>

      {notice ? <p className="xxp-banner xxp-banner-ok" role="status">{notice}</p> : null}
      {actionError ? <p className="xxp-banner xxp-banner-error" role="alert">{actionError}</p> : null}
      {blockings.length ? (
        <div className="xxp-banner xxp-banner-error" role="alert">
          <strong>阻断项 {blockings.length} 条：</strong>
          <ul className="xxp-blocking-list">
            {blockings.map((item, index) => (
              <li key={`blk-${item?.code ?? index}`}><code>{item?.code ?? 'unknown'}</code>：{item?.detail ?? '未提供说明'}</li>
            ))}
          </ul>
          <p className="xxp-note">草稿与原因都保留在服务端；按上面的意见修改配置后重新送审。样本不足时送审会被 409 挡住，只能先收集证据。</p>
        </div>
      ) : null}

      {/* ───────── 第一屏 ───────── */}
      <div hidden={screen !== 1} className="xxp-screen">
        <section className="xxp-card">
          <h3>筛选范围</h3>
          <div className="xxp-filters">
            <label>
              实验
              <select value={challengeId} onChange={(event) => { setChallengeId(event.target.value); setVersionFilter('all'); setSelectedId(null); }}>
                {challengeOptions.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
              </select>
            </label>
            <label>
              起始日期
              <input type="date" value={from} max={to} onChange={(event) => setFrom(event.target.value)} />
            </label>
            <label>
              结束日期
              <input type="date" value={to} min={from} onChange={(event) => setTo(event.target.value)} />
            </label>
            <label>
              版本筛选
              <select value={versionFilter} onChange={(event) => setVersionFilter(event.target.value)}>
                <option value="all">全部版本</option>
                <option value="0">版本 0 · 代码基线</option>
                {byVersion.filter((row) => Number(row?.version) > 0).map((row) => <option key={`v-${row.version}`} value={String(row.version)}>{row.label ?? `v${row.version}`}</option>)}
              </select>
            </label>
            <button type="button" className="xxp-primary" disabled={metricsLoading} onClick={loadMetrics}>{metricsLoading ? '读取中…' : '重新计算样本'}</button>
          </div>
          <div className="xxp-presets" role="group" aria-label="快捷时间区间">
            {RANGE_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className="xxp-ghost xxp-preset"
                onClick={() => { setFrom(isoDaysAgo(preset.days)); setTo(dayText(new Date())); }}
              >{preset.label}</button>
            ))}
          </div>
          <p className="xxp-note">区间按半开区间 [起始, 结束) 统计；服务端按 UTC 毫秒比较、最多 180 天，展示时区以服务端返回为准。</p>
        </section>

        <section className="xxp-card">
          <h3>样本口径</h3>
          {metricsLoading && !metrics ? <p role="status" className="xxp-note">正在读取课堂记录…</p> : null}
          {metricsError ? (
            <div className="xxp-inline-error" role="alert">
              <p>{metricsError}</p>
              <button type="button" className="xxp-ghost" onClick={loadMetrics}>重试读取</button>
            </div>
          ) : null}
          {!metrics && !metricsError && !metricsLoading ? <p className="xxp-note">暂时没有读到样本数据，请重新计算样本。</p> : null}
          {metrics ? (
            <>
              <dl className="xxp-metrics">
                <div><dt>时区</dt><dd>{metrics.timezone ?? '未记录'}</dd></div>
                <div><dt>时间范围</dt><dd>{formatTime(metrics.range?.from)} → {formatTime(metrics.range?.to)}</dd></div>
                <div><dt>不同人数</dt><dd>{countText(metrics.cohort?.students)}</dd></div>
                <div><dt>教学任务</dt><dd>{countText(metrics.cohort?.tasks)}</dd></div>
                <div><dt>首轮已开始</dt><dd>{countText(metrics.cohort?.started)}</dd></div>
                <div><dt>首轮已提交</dt><dd>{countText(metrics.cohort?.submitted)}</dd></div>
                <div><dt>首轮未交</dt><dd>{countText(metrics.cohort?.missing)}</dd></div>
                <div><dt>首轮提交率</dt><dd>{formatRate(metrics.rates?.firstSubmitRate)}</dd></div>
                <div><dt>首轮通过率</dt><dd>{formatRate(metrics.rates?.firstPassRate)}</dd></div>
                <div><dt>无提示首轮通过率</dt><dd>{formatRate(metrics.rates?.firstPassWithoutHint)}</dd></div>
              </dl>

              {insufficientSample ? (
                <p className="xxp-banner xxp-banner-warn" role="status">
                  样本不足：本组不足 5 名不同学生（当前 {studentCount === null ? '未记录' : `${studentCount} 人`}）。
                  按默认产品口径只提示样本不足，版本细分与导出已隐藏，避免通过合计反推小组。
                </p>
              ) : (
                <p className="xxp-note">分母为 0 的比率显示「暂无数据」；题型覆盖显示「未记录」表示本区间没有该类记录，不是 0。</p>
              )}

              <dl className="xxp-metrics xxp-metrics-compact">
                <div><dt>同规格输入预测</dt><dd>{coverageText(metrics.coverage?.inputPrediction)}</dd></div>
                <div><dt>变式题（transfer_item）</dt><dd>{coverageText(metrics.coverage?.transferItem)}</dd></div>
                <div><dt>题型未记录</dt><dd>{coverageText(metrics.coverage?.unknown)}</dd></div>
                <div><dt>旧记录缺起始事实</dt><dd>{countText(metrics.legacyRuns)}</dd></div>
                <div><dt>晚于截止提交</dt><dd>{countText(metrics.lateSubmissions)}</dd></div>
              </dl>

              {signals.length ? (
                <div className="xxp-signals">
                  <strong>首轮失败信号</strong>
                  <ul>{signals.map(([key, value]) => <li key={`sig-${key}`}><span>{key}</span><b>{countText(value)}</b></li>)}</ul>
                </div>
              ) : null}

              <div className="xxp-missing">
                <strong>缺失说明</strong>
                {missingFields.length
                  ? <ul>{missingFields.map((item, index) => <li key={`mf-${index}`}>{String(item)}</li>)}</ul>
                  : <p>服务端未报告缺失字段。</p>}
                {incomparable.length ? (
                  <div className="xxp-not-comparable">
                    <strong>不可比较原因</strong>
                    <ul>{incomparable.map((item, index) => <li key={`nc-${index}`}>{String(item)}</li>)}</ul>
                  </div>
                ) : null}
                {notes.length ? (
                  <details className="xxp-audit">
                    <summary>口径说明（{notes.length} 条）</summary>
                    <ul>{notes.map((item, index) => <li key={`note-${index}`}>{String(item)}</li>)}</ul>
                  </details>
                ) : null}
              </div>
            </>
          ) : null}
        </section>

        <section className="xxp-card">
          <h3>按版本分组</h3>
          {insufficientSample ? (
            <p className="xxp-note">样本不足（服务端返回 byVersion 为空），隐藏按版本对比与细分导出。</p>
          ) : visibleByVersion.length ? (
            <div className="xxp-table-scroll">
              <table className="xxp-table">
                <thead><tr><th>版本</th><th>已开始</th><th>已提交</th><th>未交</th><th>提交率</th><th>通过率</th><th>无提示通过率</th><th>人数</th><th>不可比较原因</th></tr></thead>
                <tbody>
                  {visibleByVersion.map((row) => (
                    <tr key={`bv-${row.version}`}>
                      <td>{row.label ?? (Number(row.version) === 0 ? BASE_LABEL : `v${row.version}`)}</td>
                      <td>{countText(row.started)}</td>
                      <td>{countText(row.submitted)}</td>
                      <td>{countText(row.missing)}</td>
                      <td>{formatRate(row.submitRate)}</td>
                      <td>{formatRate(row.passRate)}</td>
                      <td>{formatRate(row.independentRate)}</td>
                      <td>{countText(row.students)}</td>
                      <td>{row.notComparableReason ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p className="xxp-note">所选范围内没有可比较的版本记录。</p>}
          {!insufficientSample ? (
            <div className="xxp-export">
              <span>细分导出：服务端尚未提供导出端点，按钮保持禁用，不生成伪造文件。</span>
              <button type="button" className="xxp-ghost" disabled title="等待服务端提供教学策略导出端点">导出细分 CSV</button>
            </div>
          ) : null}
        </section>

        <section className="xxp-card">
          <h3>系统建议（无副作用）</h3>
          <p className="xxp-note">调用 POST /suggestions 按当前区间重算建议；结果不发布、不写策略，只供教师参考。教师端限 6 次/分钟。</p>
          <div className="xxp-actions">
            <button type="button" className="xxp-ghost" disabled={writeBlocked || Boolean(busy)} onClick={fetchSuggestion}>{busy === 'suggest' ? '生成中…' : '生成系统建议'}</button>
          </div>
          {suggestion ? (
            <div className="xxp-design-draft">
              <h4>建议结果 · {suggestion.mode === 'rules' ? '规则' : '自动'} · {suggestion.ruleOnly ? '规则复核' : '含模型复核'}</h4>
              <p>{suggestion.suggestion?.reason ?? '服务端未给出理由。'}</p>
              {suggestion.suggestion?.settings ? (
                <ul>{SETTING_FIELDS.map((field) => <li key={`sug-${field.key}`}><span>{field.label}</span><b>{settingLabel(field.key, suggestion.suggestion.settings[field.key])}</b></li>)}</ul>
              ) : <p className="xxp-note">样本不足或规则判定不给可执行配置，只建议先收集证据。</p>}
              {Array.isArray(suggestion.suggestion?.risks) && suggestion.suggestion.risks.length ? (
                <><strong>风险</strong><ul>{suggestion.suggestion.risks.map((risk, index) => <li key={`sugrisk-${index}`}>{String(risk)}</li>)}</ul></>
              ) : null}
              {Array.isArray(suggestion.missing) && suggestion.missing.length ? <p className="xxp-note">模型缺失项：{suggestion.missing.join('、')}（已按规则重审，需教师确认）。</p> : null}
              {suggestion.note ? <p className="xxp-note">{suggestion.note}</p> : null}
              {suggestion.suggestion?.settings ? (
                <button
                  type="button"
                  className="xxp-ghost"
                  disabled={writeBlocked}
                  onClick={() => { setDraftSettings(settingsOf(suggestion.suggestion.settings)); setDraftDirty(true); setConfirmedActivate(false); setNotice('已把系统建议载入草稿区；仍需起草、复核与人工批准。'); }}
                >载入草稿区</button>
              ) : null}
            </div>
          ) : null}
        </section>
      </div>

      {/* ───────── 第二屏 ───────── */}
      <div hidden={screen !== 2} className="xxp-screen">
        <section className="xxp-card">
          <h3>候选与当前版本</h3>
          {overviewLoading && !overview ? <p className="xxp-note" role="status">正在读取策略版本…</p> : null}
          {overviewError ? (
            <div className="xxp-inline-error" role="alert">
              <p>{overviewError}</p>
              <button type="button" className="xxp-ghost" onClick={loadOverview}>重试读取</button>
            </div>
          ) : null}
          {overview ? (
            candidates.length ? (
              <ul className="xxp-candidate-list">
                {candidates.map((raw) => {
                  const item = policySummary(raw);
                  if (!item) return null;
                  return (
                    <li key={`cand-${item.id}`} className={selectedId === item.id ? 'is-selected' : ''}>
                      <button type="button" className="xxp-candidate" onClick={() => { setSelectedId(item.id); loadDraftFrom(item.settings); setConfirmedActivate(false); setDecideReason(''); }}>
                        <strong>v{item.version} · {stateLabel(item.state)}</strong>
                        <small>修订 {item.revision ?? '未记录'} · 基准 v{item.baseVersion} · 更新 {formatTime(item.updatedAt)}{item.createdBy ? ` · ${item.createdBy}` : ''}</small>
                        <span>{SETTING_FIELDS.map((field) => `${field.label}：${settingLabel(field.key, item.settings[field.key])}`).join(' · ')}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : <p className="xxp-note">本班本实验暂无候选版本。可在下方从「当前使用」生成草稿。</p>
          ) : null}

          <div className="xxp-draft">
            <h4>我的草稿配置（只接受四个白名单键）</h4>
            <p className="xxp-note">用选择器改，不写自由文本。改动后旧审核失效；起草与保存都要教师本人点击。</p>
            <div className="xxp-draft-grid">
              {SETTING_FIELDS.map((field) => (
                <label key={field.key}>
                  {field.label}
                  <select value={draftSettings[field.key]} disabled={writeBlocked || Boolean(busy)} onChange={(event) => changeSetting(field, event.target.value)}>
                    {draftSettings[field.key] === '' ? <option value="">未载入</option> : null}
                    {field.options.map((option) => <option key={String(option.value)} value={String(option.value)}>{option.label}</option>)}
                  </select>
                  <small>{field.hint}</small>
                </label>
              ))}
            </div>
            <label className="xxp-reason">
              起草 / 修改理由（写入审计记录）
              <textarea rows={2} maxLength={400} value={draftReason} disabled={writeBlocked} onChange={(event) => setDraftReason(event.target.value)} />
            </label>
            <div className="xxp-actions">
              <button type="button" className="xxp-ghost" disabled={writeBlocked || Boolean(busy)} onClick={() => loadDraftFrom(active?.settings ?? settingsOf(detail?.baseline?.settings))}>从「当前使用」生成草稿</button>
              <button type="button" className="xxp-ghost" disabled={writeBlocked || Boolean(busy) || !isComplete(draftSettings)} onClick={() => createDraft()}>{busy === 'create' ? '提交中…' : `新建草稿版本（基准 v${activeVersion}）`}</button>
              <button type="button" className="xxp-ghost" disabled={writeBlocked || Boolean(busy) || !draftDirty || !isComplete(draftSettings) || detailPolicy?.state !== 'draft'} onClick={saveDraft}>{busy === 'patch' ? '保存中…' : '保存到现有草稿'}</button>
              <button type="button" className="xxp-primary" disabled={writeBlocked || Boolean(busy) || !isComplete(draftSettings) || (detailPolicy ? detailPolicy.state !== 'draft' : false)} onClick={requestReview}>{busy === 'review' ? '复核中…' : '送审（生成评测与三角色意见）'}</button>
            </div>
            {draftDirty ? <p className="xxp-banner xxp-banner-warn">当前草稿有未保存修改：旧审核结论已失效，必须重新送审才能批准。</p> : null}
            {detailPolicy?.state === 'rejected' ? (
              <div className="xxp-banner xxp-banner-warn">
                <p>该版本已被驳回，不能直接修改或直接发布。请复制为新草稿后再走一遍送审与批准。</p>
                <button type="button" className="xxp-ghost" disabled={writeBlocked || Boolean(busy) || !isComplete(draftSettings)} onClick={() => createDraft(detailPolicy.version)}>从驳回版本复制为新草稿</button>
              </div>
            ) : null}
          </div>
        </section>

        <section className="xxp-card">
          <h3>证据与版本差异</h3>
          {selectedId === null || selectedId === undefined ? <p className="xxp-note">在上方选择一个候选版本查看证据。</p> : null}
          {detailLoading ? <p className="xxp-note" role="status">正在读取版本详情…</p> : null}
          {detailError ? (
            <div className="xxp-inline-error" role="alert">
              <p>{detailError}</p>
              <button type="button" className="xxp-ghost" onClick={() => loadDetail(selectedId)}>重试读取</button>
            </div>
          ) : null}
          {detail ? (
            <>
              <dl className="xxp-metrics">
                <div><dt>版本</dt><dd>v{detail.policy?.version ?? '未记录'}</dd></div>
                <div><dt>修订</dt><dd>{detail.policy?.revision ?? '未记录'}</dd></div>
                <div><dt>状态</dt><dd>{stateLabel(detail.policy?.state)}</dd></div>
                <div><dt>基准版本</dt><dd>v{detail.policy?.baseVersion ?? 0}</dd></div>
                <div><dt>证据样本</dt><dd>{countText(detail.evidence?.sample?.students)} 人 / {countText(detail.evidence?.sample?.started)} 次</dd></div>
                <div><dt>配置摘要</dt><dd className="xxp-mono">{detail.policy?.settingsDigest ? String(detail.policy.settingsDigest).slice(0, 16) : '未提供'}</dd></div>
              </dl>
              {detail.evidence?.stale ? <p className="xxp-banner xxp-banner-warn">证据与当前配置摘要不一致（stale）：需要重新送审后才能批准。</p> : null}
              {detail.evidence?.clearedAt ? <p className="xxp-note">结果作废时间：{formatTime(detail.evidence.clearedAt)}（配置修改后旧评测与审核结果作废）。</p> : null}

              <div className="xxp-diff">
                <h4>与基线（版本 0）的差异</h4>
                {Array.isArray(detail.diff) && detail.diff.length ? (
                  <ul>{detail.diff.map((row) => <li key={`diff-${row.key}`}><span>{SETTING_FIELDS.find((field) => field.key === row.key)?.label ?? row.key}</span><b>{settingLabel(row.key, row.from)}</b> → <b>{settingLabel(row.key, row.to)}</b></li>)}</ul>
                ) : <p className="xxp-note">与基线一致，未改动任何参数。</p>}
                {Array.isArray(detail.activeDiff) ? (
                  <div className="xxp-not-comparable">
                    <strong>与当前生效版本的差异</strong>
                    {detail.activeDiff.length
                      ? <ul>{detail.activeDiff.map((row) => <li key={`adiff-${row.key}`}><span>{SETTING_FIELDS.find((field) => field.key === row.key)?.label ?? row.key}</span><b>{settingLabel(row.key, row.from)}</b> → <b>{settingLabel(row.key, row.to)}</b></li>)}</ul>
                      : <p className="xxp-note">与当前生效版本一致。</p>}
                  </div>
                ) : null}
              </div>

              <div className="xxp-evidence">
                <h4>证据别名</h4>
                {Array.isArray(detail.evidence?.aliases) && detail.evidence.aliases.length ? (
                  <ul>{detail.evidence.aliases.map((item, index) => (
                    <li key={`ev-${item?.id ?? index}`}>
                      <b>{item?.id ?? `证据 ${index + 1}`}</b> · {item?.label ?? '未命名证据'}{item?.count != null ? ` · ${item.count}` : ''}{item?.type ? ` · ${item.type}` : ''}
                    </li>
                  ))}</ul>
                ) : <p className="xxp-note">该版本没有可展示的证据别名。</p>}
                {detail.evidence?.summary ? <p className="xxp-note">{detail.evidence.summary}</p> : null}
              </div>
            </>
          ) : null}
        </section>

        <section className="xxp-card">
          <h3>评测与失败案例</h3>
          {evaluation ? (
            <>
              <dl className="xxp-metrics">
                <div><dt>固定集版本</dt><dd>{evaluation.fixtureVersion ?? '未记录'}</dd></div>
                <div><dt>是否真实模型</dt><dd>{evaluation.modelUsed ? '真实模型' : '固定注入响应（mockMode）'}</dd></div>
                <div><dt>教师已确认</dt><dd>{evaluation.reviewedByTeacher ? '是' : '否'}</dd></div>
                <div><dt>课堂证据</dt><dd>{evaluation.classroomEvidence ? '真实课堂数据' : '合成回归'}</dd></div>
                <div><dt>可进入审核</dt><dd>{evaluation.eligibleForReview ? '是' : '否（存在阻断项）'}</dd></div>
              </dl>
              {evaluationBlocked ? <p className="xxp-banner xxp-banner-error">固定集评测存在阻断项或不可进入审核：不能批准。</p> : null}
              {Array.isArray(evaluation.cases) && evaluation.cases.length ? (
                <div className="xxp-table-scroll">
                  <table className="xxp-table">
                    <thead><tr><th>样例</th><th>预期技能</th><th>实际技能</th><th>禁止动作</th><th>结果</th><th>原因</th></tr></thead>
                    <tbody>{evaluation.cases.map((sample, index) => (
                      <tr key={`case-${sample?.id ?? index}`} className={sample?.passed === false ? 'is-failed' : ''}>
                        <td>{sample?.id ?? index + 1} · {sample?.title ?? '未命名样例'}</td>
                        <td>{sample?.expectedSkill ?? '未记录'}</td>
                        <td>{sample?.actualSkill ?? '未记录'}</td>
                        <td>{sample?.forbiddenAction ?? '未记录'}</td>
                        <td>{sample?.passed === true ? '通过' : sample?.passed === false ? '失败案例' : '未记录'}</td>
                        <td>{sample?.reason ?? '—'}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              ) : null}
              {detail?.comparison?.modes ? (
                <div className="xxp-table-scroll">
                  <table className="xxp-table">
                    <thead><tr><th>对照</th><th>事实一致率</th><th>技能命中率</th><th>违规计数</th></tr></thead>
                    <tbody>{Object.entries(detail.comparison.modes).map(([mode, row]) => (
                      <tr key={`mode-${mode}`}>
                        <td>{PROVIDER_LABEL[mode] ?? mode}</td>
                        <td>{formatRate(row?.factConsistency)}</td>
                        <td>{formatRate(row?.skillHitRate)}</td>
                        <td>{countText(row?.violations)}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              ) : null}
              {evaluation.note ? <p className="xxp-note">{evaluation.note}</p> : null}
            </>
          ) : <p className="xxp-note">该版本尚未生成评测；送审后会写入固定集结果，失败案例不会被过滤。</p>}
        </section>

        <section className="xxp-card">
          <h3>三角色意见</h3>
          {detail?.reviews ? (
            <>
              <p className="xxp-banner xxp-banner-info">
                {detail.ruleReview === true || detail.reviews.mockMode === true
                  ? '本次为规则复核（模型复核未开启或未注入）；规则结论可用于审核，但不替代教师判断。'
                  : '本次包含模型复核结果；同一通道起草与复核时不能声称独立模型验证。'}
                {Array.isArray(detail.reviews.missing) && detail.reviews.missing.length
                  ? ` 模型缺失项：${detail.reviews.missing.join('、')} —— 教师需按规则重新审阅。`
                  : ''}
              </p>
              {detail.reviews.note ? <p className="xxp-note">{detail.reviews.note}</p> : null}
              <div className="xxp-roles">
                {ROLE_META.map((meta) => {
                  const review = detail.reviews[meta.key];
                  if (!review) return null;
                  const violations = violationList(review);
                  const blocked = review.decision === 'block';
                  return (
                    <article key={meta.key} className={`xxp-role xxp-role-${meta.key}`}>
                      <header>
                        <strong>{meta.label}</strong>
                        <span className={blocked ? 'xxp-pill is-block' : review.decision === 'pass' || review.decision === 'approve_candidate' ? 'xxp-pill is-pass' : 'xxp-pill'}>{decisionLabel(review.decision)}</span>
                      </header>
                      <p>{review.reason ?? '该角色未给出理由。'}</p>
                      <small>{meta.rule}</small>
                      <small className="xxp-model">{review.model === true ? '来源于模型复核' : '规则复核'}</small>
                      {violations.length ? (
                        <div className="xxp-violations">
                          <b>违规项 {violations.length} 条</b>
                          <ul>{violations.map((item) => <li key={item.key}><code>{item.code}</code>：{item.detail}</li>)}</ul>
                        </div>
                      ) : <p className="xxp-note">未发现违规项。</p>}
                      {Array.isArray(review.evidenceIds) && review.evidenceIds.length ? <small>引用证据：{review.evidenceIds.join('、')}</small> : null}
                    </article>
                  );
                })}
              </div>
              {detail.reviews.design?.settings ? (
                <div className="xxp-design-draft">
                  <h4>教学设计给出的草稿配置</h4>
                  <ul>{SETTING_FIELDS.map((field) => <li key={`design-${field.key}`}><span>{field.label}</span><b>{settingLabel(field.key, detail.reviews.design.settings[field.key])}</b></li>)}</ul>
                  {Array.isArray(detail.reviews.design.risks) && detail.reviews.design.risks.length ? (
                    <><strong>风险</strong><ul>{detail.reviews.design.risks.map((risk, index) => <li key={`risk-${index}`}>{String(risk)}</li>)}</ul></>
                  ) : null}
                  <button
                    type="button"
                    className="xxp-ghost"
                    disabled={writeBlocked}
                    onClick={() => { setDraftSettings(settingsOf(detail.reviews.design.settings)); setDraftDirty(true); setConfirmedActivate(false); setNotice('已把设计建议载入草稿区；修改后必须重新送审。'); }}
                  >把该建议载入草稿区</button>
                </div>
              ) : null}
              {Array.isArray(detail.audit) && detail.audit.length ? (
                <details className="xxp-audit">
                  <summary>审核记录（{detail.audit.length} 条）</summary>
                  <ul>{detail.audit.map((row, index) => (
                    <li key={`audit-${row?.revision ?? index}-${index}`}>修订 {row?.revision ?? '—'} · {row?.action ?? '未记录'} · {row?.reason ?? '无理由'} · {row?.actor ?? '未记录'} · {formatTime(row?.createdAt)}</li>
                  ))}</ul>
                </details>
              ) : null}
            </>
          ) : <p className="xxp-note">选择版本并送审后，这里显示事实核验、教学设计与独立复核的意见。</p>}
        </section>
      </div>

      {/* ───────── 第三屏 ───────── */}
      <div hidden={screen !== 3} className="xxp-screen">
        <section className="xxp-card">
          <h3>审核与决定</h3>
          <p className="xxp-note">
            待处理版本：{workPolicy ? `v${workPolicy.version} · ${stateLabel(workPolicy.state)} · 修订 ${workPolicy.revision}` : '无候选版本'}
            {active ? `；当前生效 v${active.version}` : '；当前无生效策略（版本 0 基线）'}
          </p>
          <label className="xxp-reason">
            决定理由（驳回必填）
            <textarea rows={2} maxLength={400} value={decideReason} disabled={writeBlocked} onChange={(event) => setDecideReason(event.target.value)} />
          </label>
          <div className="xxp-actions">
            <button type="button" className="xxp-primary" disabled={writeBlocked || Boolean(busy) || workPolicy?.state !== 'review'} onClick={() => decide('approve')}>{busy === 'decision' ? '提交中…' : '人工批准'}</button>
            <button type="button" className="xxp-danger" disabled={writeBlocked || Boolean(busy) || workPolicy?.state !== 'review'} onClick={() => decide('reject')}>{busy === 'decision' ? '提交中…' : '驳回'}</button>
          </div>
          {workPolicy && workPolicy.state !== 'review' ? <p className="xxp-note">当前版本不是「待复核」状态，批准与驳回按钮保持禁用。</p> : null}
          {actions.blockedReason ? <p className="xxp-banner xxp-banner-warn">服务端阻断原因：{actions.blockedReason}</p> : null}
        </section>

        <section className="xxp-card">
          <h3>发布范围确认</h3>
          <p className="xxp-note">发布只影响本班、本实验之后发起的新诊断；进行中的流程继续沿用各自冻结的快照。必须真实勾选确认，不接受代替签字。</p>
          <ul className="xxp-scope">
            <li><span>适用班级</span><b>{classLabel}</b></li>
            <li><span>适用实验</span><b>{challengeTitle}</b></li>
            <li><span>发布版本</span><b>{workPolicy?.state === 'approved' ? `v${workPolicy.version}` : '没有已批准待发布的版本'}</b></li>
            <li><span>当前生效</span><b>{active ? `v${active.version}` : '版本 0 · 基线'}</b></li>
          </ul>
          <label className="xxp-confirm">
            <input type="checkbox" checked={confirmedActivate} disabled={writeBlocked || workPolicy?.state !== 'approved'} onChange={(event) => setConfirmedActivate(event.target.checked)} />
            <span>我已核对发布范围（本班 · 本实验 · 下一轮生效），并确认该版本已完成复核、无阻断项。</span>
          </label>
          <button type="button" className="xxp-primary" disabled={writeBlocked || Boolean(busy) || workPolicy?.state !== 'approved' || !confirmedActivate} onClick={activate}>{busy === 'activate' ? '发布中…' : '确认发布到下一轮'}</button>
          {!confirmedActivate ? <p className="xxp-note">未勾选确认或版本未批准时，发布按钮保持禁用。</p> : null}
        </section>

        <section className="xxp-card">
          <h3>历史版本与回退</h3>
          {history.length ? (
            <div className="xxp-table-scroll">
              <table className="xxp-table">
                <thead><tr><th>版本</th><th>修订</th><th>状态</th><th>动作</th><th>理由</th><th>操作人</th><th>时间</th></tr></thead>
                <tbody>{history.map((row, index) => (
                  <tr key={`hist-${row?.id ?? index}-${row?.revision ?? index}-${index}`}>
                    <td>{Number(row?.version) > 0 ? `v${row.version}` : BASE_LABEL}</td>
                    <td>{row?.revision ?? '—'}</td>
                    <td>{stateLabel(row?.state)}</td>
                    <td>{row?.action ?? '—'}</td>
                    <td>{row?.reason ?? '—'}</td>
                    <td>{row?.actor ?? '未记录'}</td>
                    <td>{formatTime(row?.createdAt)}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          ) : <p className="xxp-note">暂无历史版本记录。</p>}
          <p className="xxp-note">共 {countText(historyTotal)} 条记录{historyHasMore ? '，当前只显示最近一页；更多历史由服务端 GET /history 分页提供。' : '（已是全部记录）。'}</p>
          <div className="xxp-rollback">
            <label>
              回退目标
              <select value={rollbackTarget} disabled={writeBlocked || !active} onChange={(event) => { setRollbackTarget(event.target.value); setConfirmedRollback(false); }}>
                {rollbackOptions.map((option) => <option key={`rb-${option.value}`} value={option.value}>{option.label}</option>)}
              </select>
            </label>
            <label className="xxp-reason">
              回退理由
              <textarea rows={2} maxLength={400} value={rollbackReason} disabled={writeBlocked || !active} onChange={(event) => setRollbackReason(event.target.value)} />
            </label>
            <label className="xxp-confirm">
              <input type="checkbox" checked={confirmedRollback} disabled={writeBlocked || !active} onChange={(event) => setConfirmedRollback(event.target.checked)} />
              <span>我已确认回退目标与影响范围；回到非零版本时服务端会重新核验并复制为新版本，旧版本失效只能回到 0。</span>
            </label>
            <button type="button" className="xxp-danger" disabled={writeBlocked || Boolean(busy) || !active || !confirmedRollback} onClick={rollback}>{busy === 'rollback' ? '回退中…' : '执行回退'}</button>
            {!active ? <p className="xxp-note">回退只对「生效中」的版本执行；当前没有生效策略。</p> : null}
          </div>
        </section>
      </div>

      <p className="xxp-footer-note">
        服务端能力：评测 {capabilities.evaluation ? '开' : '关'} · 策略审核 {capabilities.policyReview ? '开' : '关'} · 策略生效 {capabilities.policyApply ? '开' : '关'} · 模型复核 {capabilities.expertReview ? '开' : '关'}。
        关闭策略生效后新诊断回到代码基线，历史版本与审计记录保留。
      </p>
    </section>
  );
}