export const MAP_SESSION_PREFIX = "zcyl:adventure-map:";
export const MAP_MIN_SIZE = 180;

export function mapSessionKey(userId = "anonymous") {
  return `${MAP_SESSION_PREFIX}${userId || "anonymous"}`;
}

function finite(value) {
  return typeof value === "number" && Number.isFinite(value);
}

export function normalizeMapPosition(input, { regionIds = [], mapWidth, mapHeight, margin = 80 } = {}) {
  if (!input || typeof input !== "object") return null;
  const selectedId = typeof input.selectedId === "string" && regionIds.includes(input.selectedId) ? input.selectedId : null;
  const view = input.view;
  if (view && typeof view === "object"
    && finite(view.x) && finite(view.y) && finite(view.width) && finite(view.height)
    && view.width >= MAP_MIN_SIZE && view.height >= MAP_MIN_SIZE
    && view.width <= mapWidth * 2 && view.height <= mapHeight * 2) {
    return {
      selectedId,
      view: {
        x: Math.min(mapWidth - view.width + margin, Math.max(-margin, view.x)),
        y: Math.min(mapHeight - view.height + margin, Math.max(-margin, view.y)),
        width: view.width,
        height: view.height,
      },
    };
  }
  return selectedId ? { selectedId, view: null } : null;
}

export function readMapPosition(storage, key, options = {}) {
  try {
    const raw = storage?.getItem(key);
    if (!raw) return null;
    return normalizeMapPosition(JSON.parse(raw), options);
  } catch {
    return null;
  }
}

export function writeMapPosition(storage, key, position) {
  try {
    if (!position || typeof position !== "object") return false;
    storage?.setItem(key, JSON.stringify(position));
    return true;
  } catch {
    return false;
  }
}
