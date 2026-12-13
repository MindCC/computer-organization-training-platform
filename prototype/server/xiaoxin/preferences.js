/**
 * 小芯 V2 第二阶段：跨会话偏好（xx_preferences）。
 *
 * 只保存「当前确认值」：撤销时清空值、版本 +1、保留失效标记，因此旧标签页拿着旧版本
 * 写入必然 changes!==1 → 409，不会用旧请求覆盖新设置。
 * ownerId 只来自 req.user.id（路由层传参），请求体里的 owner 字段一律忽略。
 */
import { coachExperiments } from '../learningCoach.js';

export const PREFERENCE_VALUES = Object.freeze({
  style: Object.freeze(['example_first', 'question_first', 'diagram_first']),
  hint: Object.freeze(['brief', 'standard']),
  nudge: Object.freeze(['on', 'off']),
});
export const PREFERENCE_KEYS = Object.freeze(Object.keys(PREFERENCE_VALUES));
export const PREFERENCE_SOURCES = Object.freeze(['settings', 'confirmed_in_chat']);
export const COURSE_SCOPE = 'course';

export function preferenceError(message, status = 400, code = null) {
  return Object.assign(new Error(message), { status, ...(code ? { code } : {}) });
}
const fail = preferenceError;

/** scope 只允许 course 或合法实验 ID；其余（含任意自由文本）一律 400。 */
export function normalizeScope(scope) {
  if (scope === undefined || scope === null || scope === '') return COURSE_SCOPE;
  if (typeof scope !== 'string') throw fail('偏好范围无效');
  const value = scope.trim();
  if (value === COURSE_SCOPE) return COURSE_SCOPE;
  if (coachExperiments().some((experiment) => experiment.id === value)) return value;
  throw fail('偏好范围无效');
}

export function normalizeKey(key) {
  if (typeof key !== 'string' || !PREFERENCE_KEYS.includes(key)) throw fail('偏好键无效');
  return key;
}

export function normalizeValue(key, value) {
  if (typeof value !== 'string' || !PREFERENCE_VALUES[key].includes(value)) {
    throw fail(`偏好取值无效：${PREFERENCE_VALUES[key].join(' / ')}`);
  }
  return value;
}

function normalizeSource(source) {
  if (source === undefined || source === null || source === '') return 'settings';
  if (!PREFERENCE_SOURCES.includes(source)) throw fail('偏好来源无效');
  return source;
}

function normalizeVersion(value, { allowZero }) {
  if (!Number.isSafeInteger(value) || value < (allowZero ? 0 : 1)) {
    throw fail(allowZero ? '请提交当前版本号（新建传 0）' : '请提交当前版本号');
  }
  return value;
}

function toItem(row) {
  return {
    key: row.pref_key,
    value: row.value ?? null,
    scope: row.scope,
    version: Number(row.version),
    source: row.source,
    confirmedAt: row.confirmed_at,
    revokedAt: row.revoked_at ?? null,
  };
}

export function createPreferenceStore({ db, now = () => Date.now() }) {
  const selectAll = db.prepare(
    'SELECT pref_key,value,scope,version,source,confirmed_at,revoked_at FROM xx_preferences WHERE owner_id=? ORDER BY scope,pref_key',
  );
  const selectOne = db.prepare(
    'SELECT pref_key,value,scope,version,source,confirmed_at,revoked_at FROM xx_preferences WHERE owner_id=? AND scope=? AND pref_key=?',
  );
  const insert = db.prepare(
    `INSERT INTO xx_preferences(owner_id,scope,pref_key,value,version,source,confirmed_at,revoked_at)
     VALUES(?,?,?,?,1,?,?,NULL)`,
  );
  const update = db.prepare(
    `UPDATE xx_preferences SET value=?,version=version+1,source=?,confirmed_at=?,revoked_at=NULL
      WHERE owner_id=? AND scope=? AND pref_key=? AND version=?`,
  );
  const revoke = db.prepare(
    `UPDATE xx_preferences SET value=NULL,version=version+1,revoked_at=?
      WHERE owner_id=? AND scope=? AND pref_key=? AND version=? AND revoked_at IS NULL`,
  );

  /** GET /preferences：只返回本人；已撤销项只保留版本与失效标记。 */
  function list({ ownerId, scope = null }) {
    const normalizedScope = scope === null || scope === undefined || scope === '' ? null : normalizeScope(scope);
    const rows = selectAll.all(ownerId);
    return { items: rows.filter((row) => !normalizedScope || row.scope === normalizedScope).map(toItem) };
  }

  function put({ ownerId, key, scope, value, expectedVersion, source, confirmed }) {
    const prefKey = normalizeKey(key), prefScope = normalizeScope(scope);
    const prefValue = normalizeValue(prefKey, value);
    const expected = normalizeVersion(expectedVersion, { allowZero: true });
    const prefSource = normalizeSource(source);
    if (confirmed !== true) throw fail('请确认保存该偏好');
    const confirmedAt = new Date(now()).toISOString();
    return db.transaction(() => {
      if (expected === 0) {
        try {
          insert.run(ownerId, prefScope, prefKey, prefValue, prefSource, confirmedAt);
        } catch (error) {
          if (String(error?.code ?? '').startsWith('SQLITE_CONSTRAINT')) throw fail('偏好已存在，请刷新后重试', 409);
          throw error;
        }
        return { item: toItem(selectOne.get(ownerId, prefScope, prefKey)), created: true };
      }
      const info = update.run(prefValue, prefSource, confirmedAt, ownerId, prefScope, prefKey, expected);
      if (info.changes !== 1) throw fail('偏好已在别处修改，请刷新后重试', 409);
      return { item: toItem(selectOne.get(ownerId, prefScope, prefKey)), created: false };
    })();
  }

  /** 撤销：清值 + 版本 +1；同一请求重放幂等，其余情况 409。 */
  function revokeOne({ ownerId, key, scope, expectedVersion }) {
    const prefKey = normalizeKey(key), prefScope = normalizeScope(scope);
    const expected = normalizeVersion(expectedVersion, { allowZero: false });
    return db.transaction(() => {
      const info = revoke.run(new Date(now()).toISOString(), ownerId, prefScope, prefKey, expected);
      if (info.changes === 1) {
        return { item: toItem(selectOne.get(ownerId, prefScope, prefKey)), revokedNow: true };
      }
      const row = selectOne.get(ownerId, prefScope, prefKey);
      if (row && row.revoked_at && (Number(row.version) === expected + 1 || Number(row.version) === expected)) {
        return { item: toItem(row), revokedNow: false };
      }
      throw fail('偏好已在别处修改，请刷新后重试', 409);
    })();
  }

  /**
   * 生效值：实验覆盖课程默认。撤销后实验条目立即失效，回落课程值（可能为空）。
   * 返回 { style, hint, nudge, scopes }，scopes 说明每个键的来源。
   */
  function effective({ ownerId, challengeId = null }) {
    const rows = selectAll.all(ownerId);
    const pick = (key) => {
      if (challengeId) {
        const override = rows.find((row) => row.pref_key === key && row.scope === challengeId && !row.revoked_at);
        if (override) return { value: override.value, from: 'experiment', version: Number(override.version) };
      }
      const base = rows.find((row) => row.pref_key === key && row.scope === COURSE_SCOPE && !row.revoked_at);
      return base
        ? { value: base.value, from: 'course', version: Number(base.version) }
        : { value: null, from: null, version: 0 };
    };
    const picked = Object.fromEntries(PREFERENCE_KEYS.map((key) => [key, pick(key)]));
    return {
      style: picked.style.value,
      hint: picked.hint.value,
      nudge: picked.nudge.value,
      scopes: {
        style: picked.style.from, hint: picked.hint.from, nudge: picked.nudge.from,
      },
      versions: {
        style: picked.style.version, hint: picked.hint.version, nudge: picked.nudge.version,
      },
    };
  }

  return { list, put, revoke: revokeOne, effective };
}
