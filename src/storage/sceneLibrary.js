import { invoke } from "@tauri-apps/api/core";
import { SCENE_CATEGORIES, SCENE_MOCKUP_TEMPLATES } from "../config/sceneMockups.js";
import { normalizeQuad } from "../utils/sceneMockup.js";

const LIBRARY_KEY = "markcard_scene_library_v1";
const BROWSER_DB_NAME = "markcard-scene-library-v1";
const BROWSER_DB_VERSION = 1;
const BROWSER_STORE_NAME = "images";
const MAX_LABEL_LENGTH = 40;
const SCENE_ID_PATTERN = /^[A-Za-z0-9_-]{1,80}$/;
const FITS = ["contain", "cover", "fill"];

// A custom scene has no shipped calibration, so it starts from a centred card
// frame and is aligned in the same corner dialog as every other scene.
export const DEFAULT_CUSTOM_SCENE_QUAD = {
  tl: [0.2, 0.16],
  tr: [0.8, 0.16],
  br: [0.8, 0.72],
  bl: [0.2, 0.72],
};
export const DEFAULT_CUSTOM_SCENE_CORNER_RADIUS = 0.03;

function isTauriRuntime() {
  return typeof window !== "undefined" && Boolean(window.__TAURI_INTERNALS__);
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function createSceneId() {
  const stamp = Date.now().toString(36);
  const random = Math.random().toString(36).slice(2, 8);
  return `custom-${stamp}-${random}`;
}

export function isCustomSceneId(value) {
  return typeof value === "string" && value.startsWith("custom-");
}

function normalizeLabel(value) {
  return String(value || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_LABEL_LENGTH);
}

function normalizeCategory(value) {
  return SCENE_CATEGORIES.some((category) => category.id === value) ? value : "lifestyle";
}

function normalizeFit(value) {
  return FITS.includes(value) ? value : "contain";
}

function normalizeCustomScene(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const id = typeof raw.id === "string" ? raw.id.trim() : "";
  if (!SCENE_ID_PATTERN.test(id) || !isCustomSceneId(id)) return null;
  const label = normalizeLabel(raw.label);
  if (!label) return null;
  const quad = normalizeQuad(raw.quad, DEFAULT_CUSTOM_SCENE_QUAD);
  return {
    id,
    custom: true,
    label,
    category: normalizeCategory(raw.category),
    surface: "screen",
    fit: normalizeFit(raw.fit),
    image: "",
    imageVersion: Number.isFinite(Number(raw.imageVersion)) ? Number(raw.imageVersion) : 1,
    quad,
    cornerRadius: Number.isFinite(Number(raw.cornerRadius))
      ? clamp(Number(raw.cornerRadius), 0, 0.2)
      : DEFAULT_CUSTOM_SCENE_CORNER_RADIUS,
    lighting: null,
    createdAt: Number.isFinite(Number(raw.createdAt)) ? Number(raw.createdAt) : 0,
  };
}

let libraryCache = null;

// Scene metadata is untrusted localStorage like every other versioned key: the
// custom records are dropped individually so one corrupt entry cannot take the
// whole shelf with it. `removed` only applies to shipped scenes — a custom
// scene is deleted outright, while a built-in can be removed from the shelf
// and restored later because its photo ships with the app. `purged` is the
// second, irreversible state for a shipped scene: its id is kept out of both
// the shelf and the restore list, and its calibrations are dropped by the
// caller, because clearing `removed` alone would bring the scene back.
export function readSceneLibrary() {
  if (libraryCache) return libraryCache;
  let stored = null;
  try {
    stored = JSON.parse(localStorage.getItem(LIBRARY_KEY) || "null");
  } catch {
    stored = null;
  }
  const custom = [];
  const removed = [];
  const purged = [];
  if (stored && typeof stored === "object" && !Array.isArray(stored)) {
    const rawCustom = Array.isArray(stored.custom) ? stored.custom : [];
    for (const entry of rawCustom) {
      const scene = normalizeCustomScene(entry);
      if (scene) custom.push(scene);
    }
    // The first release stored this list as `hidden`; both mean "not offered on
    // the shelf", so the old key is read as the removed list once.
    const rawRemoved = Array.isArray(stored.removed)
      ? stored.removed
      : Array.isArray(stored.hidden)
        ? stored.hidden
        : [];
    const builtinIds = new Set(SCENE_MOCKUP_TEMPLATES.map((scene) => scene.id));
    for (const id of rawRemoved) {
      if (builtinIds.has(id) && !removed.includes(id)) removed.push(id);
    }
    const rawPurged = Array.isArray(stored.purged) ? stored.purged : [];
    for (const id of rawPurged) {
      if (builtinIds.has(id) && !purged.includes(id)) purged.push(id);
    }
  }
  libraryCache = { custom, removed, purged };
  return libraryCache;
}

export function writeSceneLibrary(value) {
  const custom = (value?.custom || []).map(normalizeCustomScene).filter(Boolean);
  const builtinIds = new Set(SCENE_MOCKUP_TEMPLATES.map((scene) => scene.id));
  const removed = (value?.removed || []).filter((id) => builtinIds.has(id));
  const purged = (value?.purged || []).filter(
    (id) => builtinIds.has(id) && !removed.includes(id),
  );
  libraryCache = { custom, removed, purged };
  try {
    localStorage.setItem(
      LIBRARY_KEY,
      JSON.stringify({ version: 3, custom, removed, purged }),
    );
  } catch {
    // The in-memory library still works for this session when storage is full;
    // scene photos can be large, so this is not worth failing the import over.
  }
  return libraryCache;
}

// One lookup for every consumer that only needs the scene geometry: signature
// validation, quad fallbacks and id normalisation must see custom scenes even
// before their photo has been hydrated into a runtime URL.
export function findSceneMetadata(id) {
  if (!SCENE_ID_PATTERN.test(String(id || ""))) return null;
  const builtin = SCENE_MOCKUP_TEMPLATES.find((scene) => scene.id === id);
  if (builtin) return builtin;
  return readSceneLibrary().custom.find((scene) => scene.id === id) || null;
}

/* ------------------------------------------------------------------ *
 * Scene photo bytes
 *
 * Desktop writes the normalised JPEG into the app data directory through
 * Rust; browser mode keeps the blob in IndexedDB. Both return a Blob, and the
 * composable turns it into one object URL per scene for the session.
 * ------------------------------------------------------------------ */

let databasePromise = null;

function openBrowserDatabase() {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("IndexedDB is not available in this environment"));
  }
  if (databasePromise) return databasePromise;
  databasePromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(BROWSER_DB_NAME, BROWSER_DB_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(BROWSER_STORE_NAME)) {
        database.createObjectStore(BROWSER_STORE_NAME, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Failed to open the scene database"));
    request.onblocked = () => reject(new Error("The scene database is blocked by another tab"));
  });
  return databasePromise;
}

function runBrowserTransaction(mode, executor) {
  return openBrowserDatabase().then(
    (database) =>
      new Promise((resolve, reject) => {
        const transaction = database.transaction(BROWSER_STORE_NAME, mode);
        const store = transaction.objectStore(BROWSER_STORE_NAME);
        let result;
        try {
          result = executor(store);
        } catch (error) {
          reject(error);
          return;
        }
        transaction.oncomplete = () => resolve(result);
        transaction.onerror = () =>
          reject(transaction.error || new Error("Scene database transaction failed"));
        transaction.onabort = () =>
          reject(transaction.error || new Error("Scene database transaction was aborted"));
      }),
  );
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error || new Error("Failed to read the scene image"));
    reader.readAsDataURL(blob);
  });
}

export async function saveSceneImage(sceneId, blob) {
  if (!SCENE_ID_PATTERN.test(sceneId) || !isCustomSceneId(sceneId)) {
    throw new Error("Invalid scene id");
  }
  if (!(blob instanceof Blob) || !blob.size) {
    throw new Error("The scene image is empty");
  }
  if (isTauriRuntime()) {
    const dataUrl = await blobToDataUrl(blob);
    await invoke("store_scene_image", { sceneId, dataUrl });
    return;
  }
  await runBrowserTransaction("readwrite", (store) => {
    store.put({ id: sceneId, blob });
  });
}

export async function readSceneImage(sceneId) {
  if (!SCENE_ID_PATTERN.test(sceneId) || !isCustomSceneId(sceneId)) return null;
  if (isTauriRuntime()) {
    try {
      const response = await invoke("read_scene_image", { sceneId });
      if (!response?.dataUrl) return null;
      const fetched = await fetch(response.dataUrl);
      return await fetched.blob();
    } catch {
      return null;
    }
  }
  const record = await runBrowserTransaction("readonly", (store) => {
    const request = store.get(sceneId);
    const holder = { value: null };
    request.onsuccess = () => {
      holder.value = request.result || null;
    };
    return holder;
  });
  const blob = record?.value?.blob;
  return blob instanceof Blob && blob.size ? blob : null;
}

export async function deleteSceneImage(sceneId) {
  if (!SCENE_ID_PATTERN.test(sceneId) || !isCustomSceneId(sceneId)) return;
  if (isTauriRuntime()) {
    try {
      await invoke("delete_scene_image", { sceneId });
    } catch {
      // Deleting metadata is what matters; a missing file is already gone.
    }
    return;
  }
  await runBrowserTransaction("readwrite", (store) => {
    store.delete(sceneId);
  });
}
