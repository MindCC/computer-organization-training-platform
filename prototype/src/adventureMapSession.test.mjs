import test from "node:test";
import assert from "node:assert/strict";
import { mapSessionKey, normalizeMapPosition, readMapPosition, writeMapPosition } from "./adventureMapSession.js";

function memoryStorage() {
  const values = new Map();
  return {
    getItem: (key) => values.has(key) ? values.get(key) : null,
    setItem: (key, value) => { values.set(key, String(value)); },
  };
}

const options = { regionIds: ["ch1", "ch2", "ch8"], mapWidth: 1440, mapHeight: 900 };

test("map position round-trips selected chapter and zoomed view per user", () => {
  const storage = memoryStorage();
  const key = mapSessionKey("stu-1");
  assert.notEqual(key, mapSessionKey("stu-2"));
  assert.equal(writeMapPosition(storage, key, { selectedId: "ch8", view: { x: 100, y: 80, width: 720, height: 450 } }), true);
  const restored = readMapPosition(storage, key, options);
  assert.deepEqual(restored, { selectedId: "ch8", view: { x: 100, y: 80, width: 720, height: 450 } });
});

test("invalid chapter or view is rejected and view is clamped to map margins", () => {
  const storage = memoryStorage();
  const key = mapSessionKey();
  writeMapPosition(storage, key, { selectedId: "missing", view: { x: 99999, y: -99999, width: 720, height: 450 } });
  assert.deepEqual(readMapPosition(storage, key, options), { selectedId: null, view: { x: 800, y: -80, width: 720, height: 450 } });
  writeMapPosition(storage, key, { selectedId: "ch2", view: { x: 0, y: 0, width: 10, height: 10 } });
  assert.deepEqual(readMapPosition(storage, key, options), { selectedId: "ch2", view: null });
  assert.equal(normalizeMapPosition({ selectedId: "ch2", view: { x: 0, y: 0, width: Number.NaN, height: 300 } }, options).view, null);
});

test("storage failures and corrupt JSON degrade silently", () => {
  const broken = { getItem() { throw new Error("denied"); }, setItem() { throw new Error("quota"); } };
  assert.equal(readMapPosition(broken, "k", options), null);
  assert.equal(writeMapPosition(broken, "k", { selectedId: "ch1" }), false);
  const storage = memoryStorage();
  storage.setItem("k", "{bad json");
  assert.equal(readMapPosition(storage, "k", options), null);
  assert.equal(writeMapPosition(storage, "k", null), false);
});
