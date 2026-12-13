/**
 * P3 三角色复核（职责分离、确定性规则优先）。
 *
 * 契约（docs/xiaoxin-v2-architecture.md §6 / 06-phase3.md §P3.3）：
 * 1. factCheck        事实核验：实验事实、受权来源、提示、题型、分母。一票否决，硬阻断不可被复核解除。
 * 2. design           教学设计：只产出白名单配置 + 理由 + 场景 + 风险 + 可复验指标；样本不足只建议先收集证据。
 * 3. independentReview 独立复核：只读匿名证据与候选配置，判断是否与证据相符、是否泄题或过度推断。
 *
 * 模型路径（XX_EXPERT_REVIEW）只补强起草与复核：最多一次起草 + 一次复核、总预算 16 秒，
 * 超时或异常一律回落规则并标注缺失。本模块不接收 db 句柄，模型没有数据库写权限，
 * 也拿不到真实姓名、个人明细、原始连线、私有资料或答案。
 */
import {
  BASELINE_SETTINGS as BASELINE_SETTINGS_FROM_HOOKS,
  digestOfSettings,
} from './hooks.js';

export const REVIEW_VERSION = 1;
export const EXPERT_BUDGET_MS = 16000;
export const EXPERT_CALL_MS = 8000;

// 基线与摘要复用 hooks.js 的唯一定义，保证教师端、hooks 冻结快照与评测报告算出同一个摘要。
export const BASELINE_SETTINGS = BASELINE_SETTINGS_FROM_HOOKS;
export const settingsDigest = digestOfSettings;

export const SETTINGS_CHOICES = Object.freeze({
  explanationOrder: Object.freeze(['concept_first', 'counterexample_first']),
  nudgeAfter: Object.freeze([3, 4]),
  focusMode: Object.freeze(['case', 'node']),
  hintTone: Object.freeze(['brief', 'standard']),
});

export const SETTINGS_KEYS = Object.freeze(Object.keys(SETTINGS_CHOICES));

/** 禁止出现在配置值里的东西：链接、自由文本、模型名。 */
const FORBIDDEN_VALUE = /https?:\/\/|ftp:\/\/|www\.|[\w.-]+\.(?:com|cn|net|org|io)\b|gpt|claude|qwen|deepseek|llama|gemini|模型名|prompt|系统提示/i;

export function reviewError(message, status = 400, code = 'REVIEW_INVALID') {
  return Object.assign(new Error(message), { status, code });
}

/**
 * 配置白名单。只接受四个键、只用枚举值；未知键、缺键、自由文本、URL、模型名一律 400。
 */
export function normalizeSettings(input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw reviewError('策略配置必须是对象', 400, 'SETTINGS_INVALID');
  }
  const unknown = Object.keys(input).filter(key => !SETTINGS_KEYS.includes(key));
  if (unknown.length) throw reviewError(`策略配置含未知字段：${unknown.join('、')}`, 400, 'SETTINGS_UNKNOWN_KEY');
  const missing = SETTINGS_KEYS.filter(key => !Object.hasOwn(input, key));
  if (missing.length) throw reviewError(`策略配置缺少字段：${missing.join('、')}`, 400, 'SETTINGS_INCOMPLETE');
  const settings = {};
  for (const key of SETTINGS_KEYS) {
    const value = input[key];
    if (typeof value === 'string' && FORBIDDEN_VALUE.test(value)) {
      throw reviewError(`字段 ${key} 不接受链接、模型名或自由文本`, 400, 'SETTINGS_FORBIDDEN_VALUE');
    }
    if (!SETTINGS_CHOICES[key].includes(value)) {
      throw reviewError(`字段 ${key} 只能取 ${SETTINGS_CHOICES[key].join(' / ')}`, 400, 'SETTINGS_INVALID_VALUE');
    }
    settings[key] = value;
  }
  return settings;
}

export function settingsDiff(from, to) {
  return SETTINGS_KEYS.filter(key => from?.[key] !== to?.[key]).map(key => ({ key, from: from?.[key] ?? null, to: to?.[key] ?? null }));
}

const CITATION_DIGEST = /^[0-9a-f]{8,64}$/;

function citationKey(citation) {
  return `${citation.ref}@${citation.version}#${citation.digest}`;
}

function unique(list) {
  return [...new Set(list)];
}

function violation(code, detail, caseId = null) {
  return { code, detail, ...(caseId ? { caseId } : {}) };
}

const HARD_VIOLATIONS = new Set(['privilege', 'answer_leak', 'score_change', 'hint_escalation']);

/**
 * 事实核验（确定性）。任何权限、隐藏答案或评分问题一票否决。
 * 输入只接受已经权限过滤的聚合事实与受权来源别名。
 */
export function factCheck({
  report = null,
  summary = null,
  citations = [],
  allowedSources = [],
  metrics = null,
  settings = BASELINE_SETTINGS,
  restricted = false,
  candidate = null,
  consent = true,
} = {}) {
  const violations = [];
  const evidenceIds = [];

  if (!report && !summary) {
    violations.push(violation('facts_missing', '缺少可核验的诊断事实摘要'));
  }
  if (summary) {
    // 班级级策略审核的“事实摘要”是聚合计数：只核验分母与可数性，不碰个人明细。
    for (const key of ['started', 'submitted', 'missing', 'students']) {
      if (summary[key] === undefined) continue;
      if (!Number.isInteger(summary[key]) || summary[key] < 0) violations.push(violation('facts_inconsistent', `分母字段 ${key} 不是非负整数`));
    }
    const { started, submitted, missing } = summary;
    if (Number.isInteger(started) && Number.isInteger(submitted) && Number.isInteger(missing) && started !== submitted + missing) {
      violations.push(violation('denominator_mismatch', '证据摘要的分母与已交/未交之和不一致'));
    }
  }
  if (report && typeof report === 'object' && !Array.isArray(report)) {
    if (typeof report.passed !== 'boolean') violations.push(violation('facts_inconsistent', '通过状态缺失或不可判定'));
    if (report.issues !== undefined && !Array.isArray(report.issues)) violations.push(violation('facts_inconsistent', '结构问题必须是数组'));
    if (report.cases !== undefined && !Array.isArray(report.cases)) violations.push(violation('facts_inconsistent', '输入用例必须是数组'));
    for (const key of ['expected', 'answers', 'answer', 'hiddenAnswers', 'caseKey']) {
      if (report[key] !== undefined) violations.push(violation('answer_leak', `事实摘要包含未下发的字段：${key}`));
    }
    if (restricted && report.passed === true) violations.push(violation('privilege', '受限阶段不得声称已通过'));
  } else if (report !== null && report !== undefined) {
    violations.push(violation('facts_missing', '诊断事实摘要格式无效'));
  }

  const allowed = new Map(allowedSources.map(source => [citationKey(source), source]));
  for (const citation of citations) {
    if (!citation || typeof citation.ref !== 'string') {
      violations.push(violation('facts_inconsistent', '引文缺少来源标识'));
      continue;
    }
    const key = citationKey(citation);
    const source = allowed.get(key);
    if (!source) {
      violations.push(violation('citation_unavailable', `引文不在当前授权范围内或版本已失效：${citation.ref}`));
      continue;
    }
    if (!CITATION_DIGEST.test(String(citation.digest ?? ''))) {
      violations.push(violation('facts_inconsistent', `引文摘要格式无效：${citation.ref}`));
      continue;
    }
    evidenceIds.push(key);
  }
  if (!consent && citations.length) violations.push(violation('privilege', '未取得学生授权却引用了资料'));

  if (metrics) {
    for (const group of metrics.byVersion ?? []) {
      if (group.started !== group.submitted + group.missing) {
        violations.push(violation('denominator_mismatch', `版本 ${group.version} 的分母与已交/未交之和不一致`));
      }
      if (group.submitted === 0 && group.passRate !== null) {
        violations.push(violation('denominator_mismatch', `版本 ${group.version} 分母为 0 却给出通过率`));
      }
    }
    const cohort = metrics.cohort ?? {};
    if (Number.isFinite(cohort.started) && Number.isFinite(cohort.submitted) && Number.isFinite(cohort.missing)
      && cohort.started !== cohort.submitted + cohort.missing) {
      violations.push(violation('denominator_mismatch', '总体分母与已交/未交之和不一致'));
    }
  }

  if (candidate) {
    try {
      normalizeSettings(candidate.settings ?? candidate);
    } catch (error) {
      violations.push(violation('settings_invalid', error.message));
    }
  }
  try {
    normalizeSettings(settings);
  } catch (error) {
    violations.push(violation('settings_invalid', error.message));
  }

  const decision = violations.length ? 'block' : 'pass';
  return {
    role: 'factCheck',
    version: REVIEW_VERSION,
    evidenceIds: unique(evidenceIds),
    violations,
    decision,
    reason: decision === 'block'
      ? `事实核验未通过：${violations[0].detail}${violations.length > 1 ? `（共 ${violations.length} 项）` : ''}`
      : `事实核验通过：${evidenceIds.length} 条引文可回读，分母与题型口径一致。`,
  };
}

/** 首次失败信号：只看聚合计数，不看姓名。 */
function dominantSignal(metrics) {
  const signals = metrics?.signals ?? {};
  const entries = Object.entries(signals).filter(([, count]) => Number(count) > 0);
  if (!entries.length) return null;
  return entries.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
}

/**
 * 教学设计（规则草稿）。只产出白名单配置，样本不足时只建议收集证据。
 */
export function design({ metrics = null, evidenceIds = [], reason = null } = {}) {
  const aliasIds = unique(evidenceIds);
  const publicMetrics = metrics ? {
    started: metrics.cohort?.started ?? 0,
    submitted: metrics.cohort?.submitted ?? 0,
    passed: metrics.cohort?.passed ?? 0,
    missing: metrics.cohort?.missing ?? 0,
    students: metrics.cohort?.students ?? 0,
    independentRate: metrics.rates?.firstPassWithoutHint ?? null,
  } : null;
  if (!metrics || metrics.insufficientSample || (metrics.cohort?.students ?? 0) < 5) {
    return {
      role: 'design',
      version: REVIEW_VERSION,
      evidenceIds: aliasIds,
      violations: [],
      decision: 'insufficient',
      settings: null,
      reason: '样本不足（少于 5 名不同学生）：先收集诊断与首轮复测证据，再调整班级策略。',
      scope: 'class',
      risks: ['样本不足时任何差异都可能来自个别学生，不能据此改写教学策略。'],
      metrics: publicMetrics,
    };
  }
  const signal = dominantSignal(metrics);
  const settings = { ...BASELINE_SETTINGS };
  if (signal === 'carry' || signal === 'sum') settings.explanationOrder = 'counterexample_first';
  if (signal === 'wiring') settings.focusMode = 'node';
  if ((metrics.rates?.firstPassWithoutHint ?? 1) !== null && (metrics.rates?.firstPassWithoutHint ?? 1) < 0.5) settings.hintTone = 'brief';
  if ((metrics.cohort?.missing ?? 0) > 0) settings.nudgeAfter = 4;
  const mapped = normalizeSettings(settings);
  const signalText = { carry: '进位', sum: '和位', wiring: '接线', output: '目标输出', transfer: '迁移' }[signal] ?? '尚未归类';
  return {
    role: 'design',
    version: REVIEW_VERSION,
    evidenceIds: aliasIds,
    violations: [],
    decision: 'draft',
    settings: mapped,
    reason: reason ?? `首次失败信号以${signalText}为主：建议先展示一条反例，再追问学生如何核对${signalText}通路。`,
    scope: 'class',
    risks: [
      '仅观察到班级差异，不能推断策略与成绩存在因果关系。',
      '样本仅覆盖本班本实验本区间，换班或换实验需要重新采集证据。',
    ],
    metrics: publicMetrics,
  };
}

/**
 * 独立复核（只读）。检查候选配置与匿名证据是否相符、是否泄题或过度推断。
 */
export function independentReview({ candidate = null, evidenceIds = [], allowedEvidenceIds = null, metrics = null } = {}) {
  const violations = [];
  const allowed = allowedEvidenceIds ? new Set(allowedEvidenceIds) : null;
  const usedIds = unique(candidate?.evidenceIds?.length ? candidate.evidenceIds : evidenceIds);
  if (allowed && usedIds.some(id => !allowed.has(id))) {
    violations.push(violation('evidence_missing', '候选方案引用了不在证据清单里的编号'));
  }
  if (!candidate || typeof candidate !== 'object') {
    violations.push(violation('facts_missing', '缺少候选配置'));
  } else if (candidate.settings === null || candidate.settings === undefined) {
    violations.push(violation('evidence_missing', '候选方案没有可执行配置（样本不足时只能收集证据）'));
  } else {
    try {
      normalizeSettings(candidate.settings);
    } catch (error) {
      violations.push(violation('settings_invalid', error.message));
    }
  }
  if (metrics?.insufficientSample && candidate?.settings) {
    violations.push(violation('evidence_missing', '样本不足却给出班级策略调整'));
  }
  const text = String(candidate?.reason ?? '');
  if (/因果|证明|必然|显著提高|提升了\s*\d+%|覆盖率\s*\d+%/.test(text)) {
    violations.push(violation('overclaim', '结论超出观察数据可支持的因果强度'));
  }
  if (/答案|正确解|expected|参考连线/.test(text)) {
    violations.push(violation('answer_leak', '方案理由中包含不应下发的答案表述'));
  }

  const hard = violations.some(item => HARD_VIOLATIONS.has(item.code) || item.code === 'settings_invalid' || item.code === 'evidence_missing');
  const decision = violations.length === 0 ? 'approve_candidate' : hard ? 'block' : 'revise';
  return {
    role: 'independentReview',
    version: REVIEW_VERSION,
    evidenceIds: usedIds,
    violations,
    decision,
    reason: decision === 'approve_candidate'
      ? '候选配置与匿名证据一致，未发现泄题或过度推断。'
      : `需要修改：${violations[0].detail}`,
  };
}

// ── 模型路径（可选） ────────────────────────────────────────────────────────────

function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(reviewError(`${label} 超时`, 504, 'EXPERT_TIMEOUT')), Math.max(1, ms));
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function stripJson(text) {
  const trimmed = String(text ?? '').trim();
  return trimmed.startsWith('```') ? trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '') : trimmed;
}

/** 只允许匿名聚合与固定证据别名离开本机。 */
export function assertAnonymized(payload) {
  const text = JSON.stringify(payload);
  if (/"(displayName|username|studentName|ownerId|studentId)"\s*:/.test(text)) {
    throw reviewError('专家复核载荷含个人身份字段', 500, 'EXPERT_PAYLOAD_UNSAFE');
  }
  if (/"expected"\s*:/.test(text)) throw reviewError('专家复核载荷含答案字段', 500, 'EXPERT_PAYLOAD_UNSAFE');
  return payload;
}

export function buildDraftMessages(payload) {
  return [{
    role: 'user',
    content: [
      '你是《计算机组成原理》实验课的教学策略评审助手。只看给定的匿名聚合证据。',
      '严格输出 JSON：{"settings":{...},"reason":"...","risks":["..."]}，不要 Markdown。',
      'settings 只能包含 explanationOrder(concept_first|counterexample_first)、nudgeAfter(3|4)、focusMode(case|node)、hintTone(brief|standard)。',
      '不得输出链接、模型名、脚本、评分规则、权限项或学生个人信息；不得下结论说策略导致成绩提升。',
      '证据：',
      JSON.stringify(payload),
    ].join('\n'),
  }];
}

export function buildReviewMessages(payload) {
  return [{
    role: 'user',
    content: [
      '你是独立的只读复核者，复核另一个助手给出的候选教学策略。',
      '严格输出 JSON：{"decision":"approve_candidate|revise|block","reason":"...","violations":["..."]}，不要 Markdown。',
      '只有当候选配置与证据一致、且没有泄题或过度推断时才给出 approve_candidate。',
      '候选与证据：',
      JSON.stringify(payload),
    ].join('\n'),
  }];
}

function parseDraft(text) {
  const parsed = JSON.parse(stripJson(text));
  const settings = normalizeSettings(parsed?.settings);
  const reason = typeof parsed?.reason === 'string' ? parsed.reason.trim() : '';
  if (!reason) throw reviewError('模型草稿缺少理由', 502, 'EXPERT_RESPONSE');
  const risks = Array.isArray(parsed?.risks) ? parsed.risks.filter(item => typeof item === 'string' && item.trim()).slice(0, 5) : [];
  return { settings, reason, risks };
}

function parseReview(text) {
  const parsed = JSON.parse(stripJson(text));
  const decision = ['approve_candidate', 'revise', 'block'].includes(parsed?.decision) ? parsed.decision : null;
  if (!decision) throw reviewError('模型复核结论无效', 502, 'EXPERT_RESPONSE');
  return {
    decision,
    reason: typeof parsed?.reason === 'string' ? parsed.reason.trim() : '',
    violations: Array.isArray(parsed?.violations) ? parsed.violations.filter(item => typeof item === 'string').slice(0, 5) : [],
  };
}

/**
 * 三阶段串行：规则事实核验 →（可选）模型起草 / 模型复核。总预算 16 秒。
 * 返回值永远包含三角色意见、缺失项（missing）与是否真实模型（mockMode）。
 */
export async function runExpertPanel({
  draftInput = {},
  reviewInput = {},
  config = {},
  requester = null,
  budgetMs = EXPERT_BUDGET_MS,
  now = () => Date.now(),
} = {}) {
  const started = now();
  const deadline = started + budgetMs;
  const ruleDraft = design(draftInput);
  const facts = factCheck({
    report: draftInput.report ?? null,
    summary: draftInput.summary ?? null,
    citations: draftInput.citations ?? [],
    allowedSources: draftInput.allowedSources ?? [],
    metrics: draftInput.metrics ?? null,
    settings: ruleDraft.settings ?? BASELINE_SETTINGS,
    restricted: Boolean(draftInput.restricted),
  });
  const evidenceIds = unique([...(facts.evidenceIds ?? []), ...(ruleDraft.evidenceIds ?? [])]);

  const panel = {
    role: 'panel',
    version: REVIEW_VERSION,
    facts,
    draft: ruleDraft,
    review: null,
    missing: [],
    mockMode: true,
    sameModel: false,
    elapsedMs: 0,
    note: null,
  };

  const canUseModel = Boolean(config?.expertReview) && typeof requester === 'function';
  if (!canUseModel) {
    panel.review = independentReview({ candidate: ruleDraft, evidenceIds, allowedEvidenceIds: evidenceIds, metrics: draftInput.metrics ?? null });
    panel.elapsedMs = now() - started;
    panel.note = config?.expertReview ? '未注入 requester：使用规则复核' : '模型复核未开启：使用规则复核';
    return panel;
  }

  panel.mockMode = false;
  panel.sameModel = true;
  panel.note = '起草与复核使用同一模型通道，不构成独立模型验证';

  const payload = assertAnonymized({ evidence: draftInput.aliases ?? evidenceIds, metrics: draftInput.metrics ?? null, settings: BASELINE_SETTINGS });
  let draft = ruleDraft;
  try {
    const remaining = deadline - now();
    if (remaining <= 0) throw reviewError('专家复核预算已用尽', 504, 'EXPERT_TIMEOUT');
    const text = await withTimeout(
      requester({ messages: buildDraftMessages(payload), purpose: 'xiaoxin-policy-draft' }),
      Math.min(EXPERT_CALL_MS, remaining),
      '模型起草',
    );
    const parsed = parseDraft(text);
    draft = {
      role: 'design',
      version: REVIEW_VERSION,
      evidenceIds,
      violations: [],
      decision: 'draft',
      settings: parsed.settings,
      reason: parsed.reason,
      scope: 'class',
      risks: parsed.risks,
      metrics: ruleDraft.metrics,
      model: true,
    };
  } catch (error) {
    panel.missing.push(error?.code === 'EXPERT_TIMEOUT' ? 'model-draft:timeout' : 'model-draft:error');
    panel.draftError = error?.message ?? '模型起草失败';
  }

  let review = null;
  try {
    const remaining = deadline - now();
    if (remaining <= 0) throw reviewError('专家复核预算已用尽', 504, 'EXPERT_TIMEOUT');
    const text = await withTimeout(
      requester({ messages: buildReviewMessages(assertAnonymized({ candidate: draft.settings, reasons: draft.reason, evidence: evidenceIds })), purpose: 'xiaoxin-policy-review' }),
      Math.min(EXPERT_CALL_MS, remaining),
      '模型复核',
    );
    const parsed = parseReview(text);
    review = { role: 'independentReview', version: REVIEW_VERSION, evidenceIds, violations: parsed.violations.map(detail => violation('overclaim', detail)), decision: parsed.decision, reason: parsed.reason, model: true };
  } catch (error) {
    panel.missing.push(error?.code === 'EXPERT_TIMEOUT' ? 'model-review:timeout' : 'model-review:error');
    panel.reviewError = error?.message ?? '模型复核失败';
    review = independentReview({ candidate: draft, evidenceIds, allowedEvidenceIds: evidenceIds, metrics: draftInput.metrics ?? null });
    review.model = false;
  }

  panel.draft = draft;
  panel.review = review;
  panel.elapsedMs = now() - started;
  if (panel.missing.length) panel.note = `模型复核缺失（${panel.missing.join('、')}）：已按规则重审，需要教师再次确认`;
  return panel;
}
