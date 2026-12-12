import { computed, ref, shallowRef } from "vue";
import { SCENE_MOCKUP_TEMPLATES } from "../config/sceneMockups.js";
import {
  createSceneId,
  deleteSceneImage,
  findSceneMetadata,
  readSceneImage,
  readSceneLibrary,
  saveSceneImage,
  writeSceneLibrary,
  DEFAULT_CUSTOM_SCENE_CORNER_RADIUS,
} from "../storage/sceneLibrary.js";
import { autoFitQuad } from "../utils/sceneAutoFit.js";
import { normalizeQuad } from "../utils/sceneMockup.js";
import { defaultSceneQuad, prepareScenePhoto } from "../utils/scenePhoto.js";

// Built-in scene geometry is shipped; custom scenes live beside it in local
// storage and are hydrated into object URLs once per session. One module-level
// catalogue keeps the picker, the export dialog, the gallery compositor and the
// calibration store looking at the same list instead of each holding a copy.
const library = shallowRef(readSceneLibrary());
const customScenes = shallowRef([]);
const removedIds = ref(new Set(library.value.removed));
// Shipped scenes the user permanently removed: they never reach the shelf and
// never appear in the restore list, which is why this is a separate set from
// `removedIds` instead of a marker on the same entry.
const purgedIds = ref(new Set(library.value.purged || []));
const runtimeImages = new Map();
let hydratePromise = null;

function rebuildCustomScenes() {
  customScenes.value = library.value.custom.map((record) => ({
    ...record,
    image: runtimeImages.get(record.id) || "",
  }));
}

function applyLibrary(next) {
  library.value = next;
  removedIds.value = new Set(next.removed);
  purgedIds.value = new Set(next.purged || []);
  rebuildCustomScenes();
}

rebuildCustomScenes();

// Every custom scene is offered, including one whose photo has not hydrated yet
// (or could not be read): the picker and the scene library must list the same
// shelf, and a missing photo is drawn as a placeholder instead of quietly
// removing the entry the user added. Compositing guards on `scene.image`.
const sceneCatalog = computed(() => [
  ...SCENE_MOCKUP_TEMPLATES.filter(
    (scene) => !removedIds.value.has(scene.id) && !purgedIds.value.has(scene.id),
  ),
  ...customScenes.value,
]);

// `findSceneTemplate` excludes removed built-ins too: a stored work that points
// at one normalizes back to "no scene" instead of rendering a scene the user
// deliberately deleted. The metadata lookup in storage still sees the template,
// because its calibration must survive until it is restored.
const allScenes = sceneCatalog;

const customSceneList = computed(() => customScenes.value);

export function findSceneTemplate(id) {
  if (typeof id !== "string" || !id) return null;
  return allScenes.value.find((scene) => scene.id === id) || null;
}

// Works persist only the scene id; removing a built-in clears that reference on
// the next load, and restoring it makes it resolvable again.
export function normalizeSceneId(value) {
  return findSceneTemplate(value) ? value : "";
}

export function sceneLabel(scene, translate) {
  if (!scene) return "";
  return scene.custom ? scene.label : translate(scene.labelKey);
}

export function sceneIsRemoved(sceneId) {
  return removedIds.value.has(sceneId);
}

export function sceneIsPurged(sceneId) {
  return purgedIds.value.has(sceneId);
}

function persistLibrary() {
  const saved = writeSceneLibrary({
    custom: library.value.custom,
    removed: [...removedIds.value],
    purged: [...purgedIds.value],
  });
  applyLibrary(saved);
}

// Hydration is one IPC read per custom scene. It is deliberately not part of
// module import: opening the app must not block on scene photos, and the picker
// simply shows built-ins until the custom ones arrive.
//
// The promise is released once settled so a later call retries the photos that
// are still missing; scenes already in `runtimeImages` are skipped, so a retry
// only costs the reads that failed the first time.
export function hydrateSceneLibrary() {
  if (hydratePromise) return hydratePromise;
  hydratePromise = (async () => {
    let changed = false;
    for (const record of library.value.custom) {
      if (runtimeImages.has(record.id)) continue;
      try {
        const blob = await readSceneImage(record.id);
        if (!blob) continue;
        runtimeImages.set(record.id, URL.createObjectURL(blob));
        changed = true;
      } catch (error) {
        console.warn("Scene photo could not be loaded", record.id, error);
      }
    }
    if (changed) rebuildCustomScenes();
  })().finally(() => {
    hydratePromise = null;
  });
  return hydratePromise;
}

export async function createCustomScene({ dataUrl, label, category = "lifestyle", fit = "contain" }) {
  const name = String(label || "").trim().slice(0, 40);
  if (!name) throw new Error("A scene name is required");
  const id = createSceneId();
  const photo = await prepareScenePhoto(dataUrl);
  let runtimeUrl = URL.createObjectURL(photo.blob);
  try {
    const image = await new Promise((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error("The scene photo could not be decoded"));
      element.src = runtimeUrl;
    });
    const fallback = defaultSceneQuad(photo.width, photo.height);
    // Auto-align is a convenience: a photo with no findable bezel keeps the
    // centred frame and stays importable.
    let fitted = null;
    try {
      fitted = autoFitQuad(image, fallback);
    } catch {
      fitted = null;
    }
    const quad = normalizeQuad(fitted || fallback, fallback);
    await saveSceneImage(id, photo.blob);
    const record = {
      id,
      custom: true,
      label: name,
      category,
      surface: "screen",
      fit,
      imageVersion: 1,
      quad,
      cornerRadius: DEFAULT_CUSTOM_SCENE_CORNER_RADIUS,
      lighting: null,
      createdAt: Date.now(),
    };
    runtimeImages.set(id, runtimeUrl);
    applyLibrary(
      writeSceneLibrary({
        custom: [...library.value.custom, record],
        removed: [...removedIds.value],
        purged: [...purgedIds.value],
      }),
    );
    return findSceneTemplate(id);
  } catch (error) {
    URL.revokeObjectURL(runtimeUrl);
    runtimeImages.delete(id);
    throw error;
  }
}

export async function deleteCustomScene(sceneId) {
  const record = library.value.custom.find((scene) => scene.id === sceneId);
  if (!record) return false;
  const url = runtimeImages.get(sceneId);
  runtimeImages.delete(sceneId);
  if (url) URL.revokeObjectURL(url);
  applyLibrary(
    writeSceneLibrary({
      custom: library.value.custom.filter((scene) => scene.id !== sceneId),
      removed: [...removedIds.value],
      purged: [...purgedIds.value],
    }),
  );
  try {
    await deleteSceneImage(sceneId);
  } catch {
    // The metadata is gone; an orphaned photo in app data is harmless and can be
    // overwritten by a future scene that reuses the id.
  }
  return true;
}

// Built-in photos ship with the app, so "delete" removes them from the user's
// shelf rather than from the installation: their calibrations stay in storage so
// a later restore brings the corners back with the scene.
export function removeBuiltInScene(sceneId) {
  if (!findSceneMetadata(sceneId) || removedIds.value.has(sceneId)) return false;
  if (purgedIds.value.has(sceneId)) return false;
  if (!SCENE_MOCKUP_TEMPLATES.some((scene) => scene.id === sceneId)) return false;
  removedIds.value = new Set(removedIds.value).add(sceneId);
  persistLibrary();
  return true;
}

export function restoreBuiltInScene(sceneId) {
  if (!removedIds.value.has(sceneId)) return false;
  const next = new Set(removedIds.value);
  next.delete(sceneId);
  removedIds.value = next;
  persistLibrary();
  return true;
}

// Irreversible removal of a shipped scene. The id leaves `removedIds` (staying
// there would only keep it restorable) and joins `purgedIds`, which both the
// shelf and the restore list skip. The caller drops the scene's calibrations,
// since the corners can no longer be shown or reused.
export function purgeBuiltInScene(sceneId) {
  if (!SCENE_MOCKUP_TEMPLATES.some((scene) => scene.id === sceneId)) return false;
  if (purgedIds.value.has(sceneId)) return false;
  const removed = new Set(removedIds.value);
  removed.delete(sceneId);
  removedIds.value = removed;
  purgedIds.value = new Set(purgedIds.value).add(sceneId);
  persistLibrary();
  return true;
}

export function useSceneLibrary() {
  return {
    sceneCatalog,
    customSceneList,
    findSceneTemplate,
    normalizeSceneId,
    sceneLabel,
    sceneIsRemoved,
    sceneIsPurged,
    hydrateSceneLibrary,
    createCustomScene,
    deleteCustomScene,
    removeBuiltInScene,
    restoreBuiltInScene,
    purgeBuiltInScene,
  };
}

export { sceneCatalog, customSceneList };
