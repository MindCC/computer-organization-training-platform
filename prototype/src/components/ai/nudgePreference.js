// 关闭主动提示时的偏好来源与版本判定（纯函数，便于单测）。
export const NUDGE_KEY = 'nudge';

/**
 * 关闭主动提示前读取当前有效偏好：实验级开启覆盖课程级，撤销/空值不算。
 * 返回本次应写入的 scope 与 expectedVersion；没有已确认值时按课程作用域从版本 0 新建。
 */
export function nudgeClosePlan(items, challengeId = null) {
  const list = Array.isArray(items) ? items : [];
  const active = (item) => item && item.key === NUDGE_KEY && item.value != null && !item.revokedAt;
  const experiment = challengeId ? list.find(item => active(item) && item.scope === challengeId) : null;
  const course = list.find(item => active(item) && item.scope === 'course');
  const target = experiment ?? course;
  return {
    scope: target?.scope ?? 'course',
    expectedVersion: Number.isInteger(target?.version) ? target.version : 0,
  };
}
