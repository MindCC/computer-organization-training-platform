/**
 * 界面版本开关（A07）。
 *
 * 新版全站布局以 `data-ui-version="coa-v1"` 作用域挂在根节点上，旧布局保留为
 * `legacy`，随时可从个人设置或 `?ui=legacy` 回退，不需要重新登录。
 * 解析顺序：地址栏 `?ui=` > 本地偏好 > 默认（coa-v1）。
 */
export const UI_VERSIONS = Object.freeze({ LEGACY: "legacy", COA_V1: "coa-v1" });
export const DEFAULT_UI_VERSION = UI_VERSIONS.COA_V1;
export const UI_VERSION_STORAGE_KEY = "zcyl:ui-version";
export const PROJECTION_STORAGE_KEY = "zcyl:projection-mode";

export function normalizeUiVersion(value) {
  return value === UI_VERSIONS.LEGACY || value === UI_VERSIONS.COA_V1 ? value : null;
}

export function resolveUiVersion(search = "", stored = null) {
  const fromQuery = normalizeUiVersion(new URLSearchParams(search).get("ui"));
  if (fromQuery) return fromQuery;
  return normalizeUiVersion(stored) ?? DEFAULT_UI_VERSION;
}

export function readStoredUiVersion(storage) {
  try {
    return normalizeUiVersion(storage?.getItem?.(UI_VERSION_STORAGE_KEY));
  } catch {
    return null;
  }
}

export function persistUiVersion(storage, version) {
  const normalized = normalizeUiVersion(version);
  if (!normalized) return null;
  try {
    storage?.setItem?.(UI_VERSION_STORAGE_KEY, normalized);
  } catch {
    // 隐私模式或存储被禁用时仍允许本次会话切换。
  }
  return normalized;
}

export function applyUiVersion(version, root) {
  const normalized = normalizeUiVersion(version) ?? DEFAULT_UI_VERSION;
  root?.setAttribute?.("data-ui-version", normalized);
  return normalized;
}

export function readProjectionMode(storage) {
  try {
    return storage?.getItem?.(PROJECTION_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

export function persistProjectionMode(storage, enabled) {
  const next = Boolean(enabled);
  try {
    storage?.setItem?.(PROJECTION_STORAGE_KEY, next ? "true" : "false");
  } catch {
    // 同上，存储不可用时只影响持久化。
  }
  return next;
}

export function applyProjectionMode(enabled, root) {
  const next = Boolean(enabled);
  if (next) root?.setAttribute?.("data-projection", "true");
  else root?.removeAttribute?.("data-projection");
  return next;
}
