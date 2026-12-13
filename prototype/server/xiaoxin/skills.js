// 教学技能注册表（04-harness.md）。纯函数：只依据已保存的检测事实与运行状态返回有限枚举，
// 不给模型任何函数执行权限，也不写数据库。
export const SKILLS = Object.freeze([
  'restricted', 'resume', 'review', 'transfer', 'structure', 'counterexample', 'concept', 'clarify',
]);
export const SKILL_VERSION = 1;

const ACTIONS = Object.freeze({
  restricted: 'limited',
  resume: 'answer',
  review: 'summary',
  transfer: 'retest',
  structure: 'inspect',
  counterexample: 'compare',
  concept: 'explain',
  clarify: 'ask',
});

const ACTIVE_STATUSES = new Set(['diagnosed', 'repaired', 'retest_failed']);

function hasUnknownOutput(cases) {
  return cases.some(row => Object.values(row?.actual ?? {}).some(value => value === 'unknown'));
}

function firstFailedCaseIndex(cases) {
  const index = cases.findIndex(row => row?.passed === false);
  return index < 0 ? null : index;
}

/**
 * 按 04 的注册表顺序选出首个成立的技能。
 * 上下文失效、冲突、受限与进行中的复测优先于新的教学建议；服务端只判断已收到的事实。
 *
 * @returns {{skill: string, version: number, caseIndex: number|null, action: string}}
 */
export function selectSkill({ report = null, run = null, restricted = false, stale = false, unsupported = false } = {}) {
  const diagnosis = report ?? run?.diagnosis ?? null;
  const status = run?.status ?? null;
  const cases = Array.isArray(diagnosis?.cases) ? diagnosis.cases : [];
  const issues = Array.isArray(diagnosis?.issues) ? diagnosis.issues : [];
  const repaired = Boolean(run?.repaired ?? diagnosis?.passed);
  const settle = (skill, caseIndex = null) => ({ skill, version: SKILL_VERSION, caseIndex, action: ACTIONS[skill] });

  if (restricted) return settle('restricted');
  if (status === 'retesting') return settle('resume');
  if (status === 'retest_passed') return settle('review');
  if (unsupported) return settle('concept');
  if (!diagnosis) return settle('concept');
  if (repaired && !stale) return settle('transfer');
  if (issues.length > 0 || hasUnknownOutput(cases)) return settle('structure', firstFailedCaseIndex(cases));
  const caseIndex = firstFailedCaseIndex(cases);
  if (caseIndex !== null) return settle('counterexample', caseIndex);
  if (!cases.length) return settle('clarify');
  return settle('clarify');
}

/** 供 learningCoachRepository.view 派生 teaching 字段；旧响应缺字段时前端按既有 facts 保底。 */
export function teachingFor(row, diagnosis, { restricted = false } = {}) {
  if (!row) return null;
  const status = row.status ?? null;
  const result = selectSkill({
    report: diagnosis,
    run: { status, repaired: Boolean(row.repaired) },
    restricted,
  });
  return {
    skill: result.skill,
    version: result.version,
    caseIndex: result.caseIndex,
    action: result.action,
    // 回放旧报告时按当前规则推荐，不冒充历史决策。
    replayed: true,
  };
}