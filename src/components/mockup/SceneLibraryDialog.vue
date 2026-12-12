<script setup>
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { invoke } from "@tauri-apps/api/core";
import AppIcon from "../AppIcon.vue";
import AppIconButton from "../AppIconButton.vue";
import SceneCalibrationDialog from "./SceneCalibrationDialog.vue";
import { SCENE_CATEGORIES, SCENE_MOCKUP_TEMPLATES } from "../../config/sceneMockups.js";
import {
  createCustomScene,
  customSceneList,
  deleteCustomScene,
  hydrateSceneLibrary,
  purgeBuiltInScene,
  removeBuiltInScene,
  restoreBuiltInScene,
  sceneIsPurged,
  sceneIsRemoved,
  sceneLabel,
} from "../../composables/useSceneLibrary.js";
import { clearSceneCalibrations } from "../../storage/sceneMockupTemplates.js";
import { readFileAsDataUrl } from "../../utils/imageFiles.js";

const props = defineProps({
  open: {
    type: Boolean,
    default: false,
  },
  // The picker passes the active gallery card so a new scene can be aligned
  // against the content it will actually carry.
  cardSrc: {
    type: String,
    default: "",
  },
  // The picker's "upload scene photo" action opens this dialog with the add
  // form already expanded, so the user does not have to find the manage entry
  // and press "add scene" as a second step.
  startInAdd: {
    type: Boolean,
    default: false,
  },
});

const emit = defineEmits(["close", "changed"]);
const { t } = useI18n();
const isTauri = Boolean(window.__TAURI_INTERNALS__);

const builtInScenes = SCENE_MOCKUP_TEMPLATES;
const activeBuiltInScenes = computed(() =>
  builtInScenes.filter((scene) => !sceneIsRemoved(scene.id)),
);
const removedBuiltInScenes = computed(() =>
  builtInScenes.filter(
    (scene) => sceneIsRemoved(scene.id) && !sceneIsPurged(scene.id),
  ),
);
const addOpen = ref(false);
const photo = ref(null);
const sceneName = ref("");
const category = ref("lifestyle");
const fit = ref("contain");
const busy = ref(false);
const error = ref("");
const notice = ref("");
const calibrateId = ref("");
const confirmingDeleteId = ref("");
const confirmingPurgeId = ref("");
const fileInput = ref(null);
let confirmTimer = 0;
let purgeConfirmTimer = 0;

function resetForm() {
  addOpen.value = false;
  photo.value = null;
  sceneName.value = "";
  category.value = "lifestyle";
  fit.value = "contain";
  error.value = "";
}

function openAddForm() {
  addOpen.value = true;
  notice.value = "";
  error.value = "";
}

function handleClose() {
  if (busy.value) return;
  resetForm();
  confirmingDeleteId.value = "";
  confirmingPurgeId.value = "";
  emit("close");
}

async function pickPhoto() {
  if (busy.value) return;
  error.value = "";
  if (!isTauri) {
    fileInput.value?.click();
    return;
  }
  busy.value = true;
  try {
    const picked = await invoke("pick_scene_image_file");
    if (!picked?.dataUrl) return;
    photo.value = picked;
    if (!sceneName.value.trim()) {
      sceneName.value = String(picked.fileName || "")
        .replace(/\.(png|jpe?g|webp|avif|bmp)$/i, "")
        .slice(0, 40);
    }
  } catch (err) {
    error.value = t("sceneMockup.sceneImportFailed", { error: err?.message || err });
  } finally {
    busy.value = false;
  }
}

async function handleBrowserFile(event) {
  const file = event.target.files?.[0];
  event.target.value = "";
  if (!file) return;
  busy.value = true;
  error.value = "";
  try {
    const dataUrl = await readFileAsDataUrl(file);
    photo.value = { dataUrl, fileName: file.name };
    if (!sceneName.value.trim()) {
      sceneName.value = file.name.replace(/\.(png|jpe?g|webp|avif|bmp)$/i, "").slice(0, 40);
    }
  } catch (err) {
    error.value = t("sceneMockup.sceneImportFailed", { error: err?.message || err });
  } finally {
    busy.value = false;
  }
}

async function submitScene() {
  if (busy.value) return;
  if (!photo.value?.dataUrl) {
    error.value = t("sceneMockup.scenePhotoRequired");
    return;
  }
  if (!sceneName.value.trim()) {
    error.value = t("sceneMockup.sceneNameRequired");
    return;
  }
  busy.value = true;
  error.value = "";
  try {
    const scene = await createCustomScene({
      dataUrl: photo.value.dataUrl,
      label: sceneName.value,
      category: category.value,
      fit: fit.value,
    });
    if (!scene) throw new Error("The scene could not be created");
    resetForm();
    notice.value = t("sceneMockup.sceneAdded");
    emit("changed", { type: "added", sceneId: scene.id });
    calibrateId.value = scene.id;
  } catch (err) {
    error.value = t("sceneMockup.sceneImportFailed", { error: err?.message || err });
  } finally {
    busy.value = false;
  }
}

function requestRemoveBuiltIn(scene) {
  confirmingPurgeId.value = "";
  if (confirmingDeleteId.value !== scene.id) {
    confirmingDeleteId.value = scene.id;
    clearTimeout(confirmTimer);
    confirmTimer = setTimeout(() => {
      if (confirmingDeleteId.value === scene.id) confirmingDeleteId.value = "";
    }, 3200);
    return;
  }
  confirmingDeleteId.value = "";
  clearTimeout(confirmTimer);
  removeBuiltInScene(scene.id);
  notice.value = t("sceneMockup.builtInSceneRemoved");
  emit("changed", { type: "removed", sceneId: scene.id });
}

function restoreBuiltIn(scene) {
  confirmingDeleteId.value = "";
  confirmingPurgeId.value = "";
  restoreBuiltInScene(scene.id);
  notice.value = t("sceneMockup.builtInSceneRestored");
  emit("changed", { type: "restored", sceneId: scene.id });
}

// Purging is irreversible, so it asks for a second click like delete does. The
// calibrations are dropped while the scene still resolves, then the id moves to
// the purged list so neither the shelf nor this restore section shows it again.
function requestPurgeBuiltIn(scene) {
  if (confirmingPurgeId.value !== scene.id) {
    confirmingPurgeId.value = scene.id;
    clearTimeout(purgeConfirmTimer);
    purgeConfirmTimer = setTimeout(() => {
      if (confirmingPurgeId.value === scene.id) confirmingPurgeId.value = "";
    }, 3200);
    return;
  }
  confirmingPurgeId.value = "";
  clearTimeout(purgeConfirmTimer);
  clearSceneCalibrations(scene.id);
  purgeBuiltInScene(scene.id);
  if (calibrateId.value === scene.id) calibrateId.value = "";
  notice.value = t("sceneMockup.builtInScenePurged");
  emit("changed", { type: "purged", sceneId: scene.id });
}

function requestDelete(scene) {
  if (confirmingDeleteId.value !== scene.id) {
    confirmingDeleteId.value = scene.id;
    clearTimeout(confirmTimer);
    confirmTimer = setTimeout(() => {
      if (confirmingDeleteId.value === scene.id) confirmingDeleteId.value = "";
    }, 3200);
    return;
  }
  confirmingDeleteId.value = "";
  clearTimeout(confirmTimer);
  removeScene(scene);
}

async function removeScene(scene) {
  busy.value = true;
  error.value = "";
  try {
    // The calibration store resolves a scene through its metadata, so the
    // corrections have to be dropped while the record still exists; deleting
    // the scene first would make them invisible but leave them in storage.
    clearSceneCalibrations(scene.id);
    await deleteCustomScene(scene.id);
    if (calibrateId.value === scene.id) calibrateId.value = "";
    emit("changed", { type: "removed", sceneId: scene.id });
  } catch (err) {
    error.value = t("sceneMockup.sceneDeleteFailed", { error: err?.message || err });
  } finally {
    busy.value = false;
  }
}

function handleCalibrated() {
  emit("changed", { type: "calibrated", sceneId: calibrateId.value });
}

watch(
  () => props.open,
  (open) => {
    if (!open) {
      resetForm();
      calibrateId.value = "";
      confirmingDeleteId.value = "";
      confirmingPurgeId.value = "";
      clearTimeout(confirmTimer);
      clearTimeout(purgeConfirmTimer);
      return;
    }
    notice.value = "";
    error.value = "";
    // Entered from the picker's upload action: show the add form immediately.
    if (props.startInAdd) openAddForm();
    // A photo that failed to read earlier in the session is retried here, so a
    // scene never sits in the library without its picture.
    hydrateSceneLibrary().catch(() => {});
  },
);

onBeforeUnmount(() => {
  clearTimeout(confirmTimer);
  clearTimeout(purgeConfirmTimer);
});
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open && !calibrateId"
      class="fixed inset-0 z-dialog flex items-center justify-center bg-slate-950/55 p-3 backdrop-blur-sm sm:p-5"
      role="dialog"
      aria-modal="true"
      :aria-label="t('sceneMockup.libraryTitle')"
      @click.self="handleClose"
    >
      <div
        class="flex max-h-[min(92vh,860px)] w-[min(96vw,780px)] min-w-0 flex-col overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-2xl dark:border-slate-700/80 dark:bg-slate-900"
      >
        <header
          class="flex items-start justify-between gap-4 border-b border-slate-200/80 px-5 py-3.5 dark:border-slate-700/70"
        >
          <div class="min-w-0">
            <h2 class="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-50">
              <AppIcon name="layout-grid" :size="16" class="text-blue-600 dark:text-blue-400" />
              {{ t("sceneMockup.libraryTitle") }}
            </h2>
            <p class="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {{ t("sceneMockup.librarySubtitle") }}
            </p>
          </div>
          <AppIconButton small :aria-label="t('common.close')" :title="t('common.close')" @click="handleClose">
            <AppIcon name="x" :size="16" />
          </AppIconButton>
        </header>

        <div class="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          <div
            v-if="error"
            class="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300"
          >
            {{ error }}
          </div>
          <div
            v-else-if="notice"
            class="mb-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300"
          >
            {{ notice }}
          </div>

          <div class="mb-4 flex items-center justify-between gap-3">
            <p class="text-xs text-slate-500 dark:text-slate-400">
              {{ t("sceneMockup.libraryManageHint") }}
            </p>
            <button
              v-if="!addOpen"
              type="button"
              class="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-blue-600 px-3 text-xs font-bold text-white shadow-sm transition hover:bg-blue-700"
              @click="openAddForm"
            >
              <AppIcon name="plus" :size="14" />
              {{ t("sceneMockup.addScene") }}
            </button>
          </div>

          <div
            v-if="addOpen"
            class="mb-4 rounded-xl border border-blue-200 bg-blue-50/50 p-3 dark:border-blue-900/50 dark:bg-blue-950/20"
          >
            <div class="grid gap-3 sm:grid-cols-[140px_minmax(0,1fr)]">
              <div>
                <p class="mb-1.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  {{ t("sceneMockup.scenePhoto") }}
                </p>
                <button
                  type="button"
                  class="relative flex aspect-[3/4] w-full items-center justify-center overflow-hidden rounded-lg border border-dashed border-slate-300 bg-white text-slate-400 transition hover:border-blue-400 hover:text-blue-500 dark:border-slate-600 dark:bg-slate-900"
                  @click="pickPhoto"
                >
                  <img v-if="photo" :src="photo.dataUrl" :alt="t('sceneMockup.scenePhoto')" class="absolute inset-0 h-full w-full object-cover" />
                  <span v-else class="flex flex-col items-center gap-1 px-2 text-center text-[11px]">
                    <AppIcon name="image-plus" :size="18" />
                    {{ t("sceneMockup.selectPhoto") }}
                  </span>
                </button>
                <button
                  v-if="photo"
                  type="button"
                  class="mt-1.5 h-7 w-full rounded-md border border-slate-200 bg-white text-[11px] font-semibold text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                  @click="pickPhoto"
                >
                  {{ t("sceneMockup.replacePhoto") }}
                </button>
                <input
                  ref="fileInput"
                  type="file"
                  accept="image/*"
                  class="hidden"
                  @change="handleBrowserFile"
                />
              </div>
              <div class="flex min-w-0 flex-col gap-2">
                <label class="block">
                  <span class="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    {{ t("sceneMockup.sceneName") }}
                  </span>
                  <input
                    v-model="sceneName"
                    type="text"
                    maxlength="40"
                    class="h-8 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700 outline-none focus:border-blue-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    :placeholder="t('sceneMockup.sceneNamePlaceholder')"
                  />
                </label>
                <div class="grid grid-cols-2 gap-2">
                  <label class="block">
                    <span class="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      {{ t("sceneMockup.sceneCategory") }}
                    </span>
                    <select
                      v-model="category"
                      class="h-8 w-full rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700 outline-none focus:border-blue-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      <option v-for="item in SCENE_CATEGORIES" :key="item.id" :value="item.id">
                        {{ t(item.labelKey) }}
                      </option>
                    </select>
                  </label>
                  <label class="block">
                    <span class="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      {{ t("sceneMockup.sceneFit") }}
                    </span>
                    <select
                      v-model="fit"
                      class="h-8 w-full rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700 outline-none focus:border-blue-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      <option value="contain">{{ t("sceneMockup.sceneFits.contain") }}</option>
                      <option value="cover">{{ t("sceneMockup.sceneFits.cover") }}</option>
                      <option value="fill">{{ t("sceneMockup.sceneFits.fill") }}</option>
                    </select>
                  </label>
                </div>
                <p class="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                  {{ t("sceneMockup.addSceneHint") }}
                </p>
                <div class="mt-auto flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    class="h-8 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                    @click="resetForm"
                  >
                    {{ t("common.cancel") }}
                  </button>
                  <button
                    type="button"
                    class="inline-flex h-8 items-center gap-1.5 rounded-lg bg-blue-600 px-3 text-xs font-bold text-white shadow-sm hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
                    :disabled="busy || !photo"
                    @click="submitScene"
                  >
                    <AppIcon :name="busy ? 'loader' : 'check'" :size="13" :class="{ 'animate-spin': busy }" />
                    {{ busy ? t("sceneMockup.sceneImporting") : t("sceneMockup.addScene") }}
                  </button>
                </div>
              </div>
            </div>
          </div>

          <section v-if="activeBuiltInScenes.length" class="mb-5">
            <h3 class="mb-2 text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              {{ t("sceneMockup.builtInScenes") }}
            </h3>
            <div class="grid gap-2 sm:grid-cols-2">
              <div
                v-for="scene in activeBuiltInScenes"
                :key="scene.id"
                class="flex items-center gap-2.5 rounded-xl border border-slate-200 p-2 dark:border-slate-700"
              >
                <img
                  :src="scene.image"
                  :alt="sceneLabel(scene, t)"
                  class="h-12 w-12 shrink-0 rounded-lg object-cover"
                  loading="lazy"
                />
                <div class="min-w-0 flex-1">
                  <p class="truncate text-xs font-semibold text-slate-800 dark:text-slate-100">
                    {{ sceneLabel(scene, t) }}
                  </p>
                  <p class="mt-0.5 text-[10px] text-slate-400 dark:text-slate-500">
                    {{ t(`sceneMockup.categories.${scene.category}`) }}
                  </p>
                </div>
                <button
                  type="button"
                  class="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border px-2 text-[11px] font-semibold transition"
                  :class="confirmingDeleteId === scene.id
                    ? 'border-rose-500 bg-rose-600 text-white'
                    : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400'"
                  @click="requestRemoveBuiltIn(scene)"
                >
                  <AppIcon name="trash-2" :size="12" />
                  {{ confirmingDeleteId === scene.id ? t("sceneMockup.deleteBuiltInConfirm") : t("sceneMockup.deleteBuiltInScene") }}
                </button>
              </div>
            </div>
          </section>

          <section v-if="removedBuiltInScenes.length" class="mb-5">
            <h3 class="mb-2 text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              {{ t("sceneMockup.deletedBuiltInScenes") }}
            </h3>
            <div class="grid gap-2 sm:grid-cols-2">
              <div
                v-for="scene in removedBuiltInScenes"
                :key="scene.id"
                class="flex items-center gap-2.5 rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-2 dark:border-slate-700 dark:bg-slate-900/40"
              >
                <img
                  :src="scene.image"
                  :alt="sceneLabel(scene, t)"
                  class="h-12 w-12 shrink-0 rounded-lg object-cover opacity-50 grayscale"
                  loading="lazy"
                />
                <div class="min-w-0 flex-1">
                  <p class="truncate text-xs font-semibold text-slate-800 dark:text-slate-100">
                    {{ sceneLabel(scene, t) }}
                  </p>
                  <p class="mt-0.5 text-[10px] text-slate-400 dark:text-slate-500">
                    {{ t(`sceneMockup.categories.${scene.category}`) }}
                  </p>
                </div>
                <div class="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    class="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-[11px] font-semibold text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                    @click="restoreBuiltIn(scene)"
                  >
                    <AppIcon name="eye" :size="12" />
                    {{ t("sceneMockup.restoreScene") }}
                  </button>
                  <button
                    type="button"
                    class="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border px-2 text-[11px] font-semibold transition"
                    :class="confirmingPurgeId === scene.id
                      ? 'border-rose-500 bg-rose-600 text-white'
                      : 'border-slate-200 bg-white text-slate-500 hover:border-rose-300 hover:text-rose-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400'"
                    @click="requestPurgeBuiltIn(scene)"
                  >
                    <AppIcon name="trash-2" :size="12" />
                    {{ confirmingPurgeId === scene.id ? t("sceneMockup.permanentlyRemoveConfirm") : t("sceneMockup.permanentlyRemove") }}
                  </button>
                </div>
              </div>
            </div>
          </section>

          <section>
            <h3 class="mb-2 text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              {{ t("sceneMockup.customScenes") }}
            </h3>
            <div v-if="customSceneList.length" class="grid gap-2 sm:grid-cols-2">
              <div
                v-for="scene in customSceneList"
                :key="scene.id"
                class="flex items-center gap-2.5 rounded-xl border border-slate-200 p-2 dark:border-slate-700"
              >
                <img
                  v-if="scene.image"
                  :src="scene.image"
                  :alt="sceneLabel(scene, t)"
                  class="h-12 w-12 shrink-0 rounded-lg object-cover"
                  loading="lazy"
                />
                <div v-else class="grid h-12 w-12 shrink-0 place-items-center rounded-lg bg-slate-100 text-slate-400 dark:bg-slate-800">
                  <AppIcon name="image" :size="16" />
                </div>
                <div class="min-w-0 flex-1">
                  <p class="truncate text-xs font-semibold text-slate-800 dark:text-slate-100">
                    {{ sceneLabel(scene, t) }}
                  </p>
                  <p class="mt-0.5 text-[10px] text-slate-400 dark:text-slate-500">
                    {{ t(`sceneMockup.categories.${scene.category}`) }}
                  </p>
                </div>
                <button
                  type="button"
                  class="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border px-2 text-[11px] font-semibold transition"
                  :class="confirmingDeleteId === scene.id
                    ? 'border-rose-500 bg-rose-600 text-white'
                    : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400'"
                  @click="requestDelete(scene)"
                >
                  <AppIcon name="trash-2" :size="12" />
                  {{ confirmingDeleteId === scene.id ? t("sceneMockup.deleteSceneConfirm") : t("sceneMockup.deleteScene") }}
                </button>
              </div>
            </div>
            <p v-else class="rounded-lg border border-dashed border-slate-200 px-3 py-5 text-center text-[11px] text-slate-500 dark:border-slate-700 dark:text-slate-400">
              {{ t("sceneMockup.noCustomScenes") }}
            </p>
          </section>
        </div>

        <footer class="flex items-center justify-between gap-3 border-t border-slate-200/80 px-5 py-3 dark:border-slate-700/70">
          <span class="text-xs text-slate-500 dark:text-slate-400">
            {{ t("sceneMockup.libraryCount", { count: customSceneList.length }) }}
          </span>
          <button
            type="button"
            class="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-600 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
            @click="handleClose"
          >
            {{ t("common.close") }}
          </button>
        </footer>
      </div>
    </div>

    <SceneCalibrationDialog
      :open="open && Boolean(calibrateId)"
      :scene-id="calibrateId"
      :card-src="cardSrc"
      @saved="handleCalibrated"
      @close="calibrateId = ''"
    />
  </Teleport>
</template>
