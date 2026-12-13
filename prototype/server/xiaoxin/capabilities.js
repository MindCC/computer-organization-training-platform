// 小芯 V2 服务端能力开关。默认全关：未启用时不改变第一阶段行为。
// 只从注入的 env（options.env ?? process.env）读取，便于测试固定实验配置。
export const CAPABILITY_KEYS = Object.freeze(['retrieval', 'preferences', 'nudges', 'labLink']);
export const CONFIG_KEYS = Object.freeze([
  ...CAPABILITY_KEYS,
  'evaluation',
  'policyReview',
  'policyApply',
  'expertReview',
]);

const ENV_NAMES = Object.freeze({
  retrieval: 'XX_RETRIEVAL',
  preferences: 'XX_PREFERENCES',
  nudges: 'XX_NUDGES',
  labLink: 'XX_LAB_LINK',
  evaluation: 'XX_EVALUATION',
  policyReview: 'XX_POLICY_REVIEW',
  policyApply: 'XX_POLICY_APPLY',
  expertReview: 'XX_EXPERT_REVIEW',
});

function truthy(value) {
  if (value === true) return true;
  if (value == null) return false;
  return ['1', 'true', 'yes', 'on'].includes(String(value).trim().toLowerCase());
}

/**
 * 读取八项开关。依赖关系在读取处收敛，不允许出现「依赖未开但自己开着」的矛盾状态：
 * - nudges 需要 preferences
 * - policyReview 需要 evaluation
 * - policyApply 需要 evaluation + policyReview
 */
export function readXiaoxinConfig(env = process.env) {
  const raw = {};
  for (const key of CONFIG_KEYS) raw[key] = truthy(env?.[ENV_NAMES[key]]);
  const config = {
    retrieval: raw.retrieval,
    preferences: raw.preferences,
    nudges: raw.nudges && raw.preferences,
    labLink: raw.labLink,
    evaluation: raw.evaluation,
    policyReview: raw.policyReview && raw.evaluation,
    policyApply: raw.policyApply && raw.evaluation && raw.policyReview,
    expertReview: raw.expertReview,
  };
  return config;
}

/** 学生可见的四项能力键，按登录态取交集。 */
export function studentCapabilities(env = process.env) {
  const config = readXiaoxinConfig(env);
  return Object.fromEntries(CAPABILITY_KEYS.map(key => [key, Boolean(config[key])]));
}

/** 教师可见的四项能力键（第三阶段）。 */
export function teacherCapabilities(env = process.env) {
  const config = readXiaoxinConfig(env);
  return {
    evaluation: config.evaluation,
    policyReview: config.policyReview,
    policyApply: config.policyApply,
    expertReview: config.expertReview,
  };
}

export function envNameFor(key) {
  return ENV_NAMES[key] ?? null;
}