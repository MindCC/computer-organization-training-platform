import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_UI_VERSION,
  PROJECTION_STORAGE_KEY,
  UI_VERSIONS,
  UI_VERSION_STORAGE_KEY,
  applyProjectionMode,
  applyUiVersion,
  normalizeUiVersion,
  persistProjectionMode,
  persistUiVersion,
  readProjectionMode,
  readStoredUiVersion,
  resolveUiVersion,
} from "./uiVersion.js";

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)); },
  };
}

test("A07 UI 版本解析：地址栏优先于本地偏好，非法值回落默认", () => {
  assert.equal(DEFAULT_UI_VERSION, UI_VERSIONS.COA_V1);
  assert.equal(resolveUiVersion("?ui=legacy", "coa-v1"), UI_VERSIONS.LEGACY);
  assert.equal(resolveUiVersion("?ui=coa-v1", "legacy"), UI_VERSIONS.COA_V1);
  assert.equal(resolveUiVersion("", "legacy"), UI_VERSIONS.LEGACY);
  assert.equal(resolveUiVersion("", null), UI_VERSIONS.COA_V1);
  assert.equal(resolveUiVersion("?ui=unknown", "legacy"), UI_VERSIONS.LEGACY);
  assert.equal(normalizeUiVersion("unknown"), null);
});

test("A07 UI 版本持久化与根节点标记", () => {
  const storage = memoryStorage();
  assert.equal(readStoredUiVersion(storage), null);
  assert.equal(persistUiVersion(storage, "legacy"), UI_VERSIONS.LEGACY);
  assert.equal(readStoredUiVersion(storage), UI_VERSIONS.LEGACY);
  assert.equal(persistUiVersion(storage, "bogus"), null);
  assert.equal(readStoredUiVersion(storage), UI_VERSIONS.LEGACY);

  const attributes = new Map();
  const root = {
    setAttribute: (name, value) => attributes.set(name, value),
    removeAttribute: (name) => attributes.delete(name),
  };
  assert.equal(applyUiVersion("legacy", root), UI_VERSIONS.LEGACY);
  assert.equal(attributes.get("data-ui-version"), "legacy");
  assert.equal(applyUiVersion("bogus", root), UI_VERSIONS.COA_V1);
  assert.equal(attributes.get("data-ui-version"), "coa-v1");
});

test("A07 投影模式：独立存储且可关闭还原", () => {
  const storage = memoryStorage();
  assert.equal(readProjectionMode(storage), false);
  assert.equal(persistProjectionMode(storage, true), true);
  assert.equal(storage.getItem(PROJECTION_STORAGE_KEY), "true");
  assert.equal(readProjectionMode(storage), true);

  const attributes = new Map();
  const root = {
    setAttribute: (name, value) => attributes.set(name, value),
    removeAttribute: (name) => attributes.delete(name),
  };
  assert.equal(applyProjectionMode(true, root), true);
  assert.equal(attributes.get("data-projection"), "true");
  assert.equal(applyProjectionMode(false, root), false);
  assert.equal(attributes.has("data-projection"), false);
});

test("A07 存储不可用时仍可切换本次会话布局", () => {
  const broken = {
    getItem() { throw new Error("blocked"); },
    setItem() { throw new Error("blocked"); },
  };
  assert.equal(readStoredUiVersion(broken), null);
  assert.equal(persistUiVersion(broken, "legacy"), UI_VERSIONS.LEGACY);
  assert.equal(readProjectionMode(broken), false);
  assert.equal(persistProjectionMode(broken, true), true);
  assert.equal(UI_VERSION_STORAGE_KEY, "zcyl:ui-version");
});
