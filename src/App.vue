<script setup>
import { invoke, isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import AppCloseConfirmDialog from "./components/AppCloseConfirmDialog.vue";
import AppUpdateDialog from "./components/AppUpdateDialog.vue";
import AppIcon from "./components/AppIcon.vue";
import AppStatusbar from "./components/AppStatusbar.vue";
import AppSettingsDialog from "./components/AppSettingsDialog.vue";
import AppTitlebar from "./components/AppTitlebar.vue";
import AppToolbar from "./components/AppToolbar.vue";
import AssetLibraryBrowser from "./components/assets/AssetLibraryBrowser.vue";
import AssetsWorkspace from "./components/workspaces/AssetsWorkspace.vue";
import CoverStudioDialog from "./components/cover/CoverStudioDialog.vue";
import CreationModePlaceholder from "./components/CreationModePlaceholder.vue";
import GallerySequencePanel from "./components/gallery/GallerySequencePanel.vue";
import GridExportDialog from "./components/GridExportDialog.vue";
import InspectorPanel from "./components/InspectorPanel.vue";
import MarkdownEditor from "./components/MarkdownEditor.vue";
import OpsWorkspace from "./components/workspaces/OpsWorkspace.vue";
import PreviewPanel from "./components/PreviewPanel.vue";
import PublishDialog from "./components/publish/PublishDialog.vue";
import PublishWorkspace from "./components/workspaces/PublishWorkspace.vue";
import QrPreviewDialog from "./components/preview/QrPreviewDialog.vue";
import SceneMockupDialog from "./components/mockup/SceneMockupDialog.vue";
import ScenePickerDialog from "./components/mockup/ScenePickerDialog.vue";
import SceneLibraryDialog from "./components/mockup/SceneLibraryDialog.vue";
import SceneCalibrationDialog from "./components/mockup/SceneCalibrationDialog.vue";
import StickerPickerDialog from "./components/StickerPickerDialog.vue";
import { useAssetLibrary } from "./composables/useAssetLibrary";
import { useCardExport } from "./composables/useCardExport";
import { useGalleryScene } from "./composables/useGalleryScene";
import { hydrateSceneLibrary, sceneCatalog } from "./composables/useSceneLibrary.js";
import { usePublishBundle } from "./composables/usePublishBundle";
import { usePublishHistory } from "./composables/usePublishHistory";
import { usePublishPlan } from "./composables/usePublishPlan";
import { useStudioDocument } from "./composables/useStudioDocument";
import { useUpdater } from "./composables/useUpdater";
import { useQrPreview } from "./composables/useQrPreview";
import { useWork } from "./composables/useWork";
import { createTint } from "./utils/imageTint.js";
import { readImageDimensions } from "./utils/imageFiles.js";
import { isOriginalSizePlatform, originalPageSize, resolvePagePlatform } from "./utils/pageCanvas.js";
import { useWorkspaceUi } from "./composables/useWorkspaceUi";
import { useAppPreferences } from "./i18n/index.js";
import { getThemeByName } from "./config/themes.js";
import { clearImageQuadOverrides } from "./storage/sceneMockupTemplates.js";

const exportFormats = ["PNG", "JPG", "PDF", "长图(PNG)"];
const settingTabs = ["平台", "分页", "背景", "字体", "标头"];
const { t } = useI18n();
const runtimeIsTauri = isTauri();

const {
  markdownSource,
  sourcePath,
  savedContent,
  isDirty,
  pages,
  selectedPage,
  activePageIndex,
  isLoadingDocument,
  isExporting,
  exportMessage,
  autoSaveStatus,
  showPageNumber,
  showTopLeft,
  showTopRight,
  showBottomLeft,
  showBottomRight,
  selectedTheme,
  selectedPlatformName,
  selectedFormat,
  scale,
  transparentBackground,
  solidBackground,
  backgroundColor,
  exportPath,
  openExportFolderPicker,
  zoom,
  activeTab,
  customWidth,
  customHeight,
  customFonts,
  selectedFontId,
  customFontFamily,
  customFontEmbedCss,
  isLoadingCustomFonts,
  customFontError,
  isCustomFontRuntimeAvailable,
  lineCount,
  wordCount,
  platforms,
  selectedPlatform,
  canvasSizeLabel,
  selectedThemeClass,
  canGoPrevious,
  canGoNext,
  canUndo,
  canRedo,
  undo,
  redo,
  backgroundType,
  backgroundValue,
  paginationMode,
  customDelimiter,
  maxPageLength,
  setPaginationMode,
  setCustomDelimiter,
  setMaxPageLength,
  setBackgroundType,
  setBackgroundValue,
  updateGlobalMeta,
  loadDocumentFromContent,
  openDocumentFromDialog,
  saveDocument,
  createNewDocument,
  setDocumentTitle,
  addPageTemplate,
  movePage,
  selectPage,
  nextPage,
  previousPage,
  setZoom,
  toggleTheme,
  setCustomWidth,
  setCustomHeight,
  setCustomDimensions,
  swapDimensions,
  importCustomFont,
  selectCustomFont,
  deleteCustomFont,
  coverStickerSelection,
  setCoverStickerSelection,
  setGallerySource,
} = useStudioDocument();

const {
  activeWorkspace,
  creationMode,
  setWorkspace,
  setCreationMode,
  assetLibraryOpen,
  openAssetLibrary,
  closeAssetLibrary,
  stickerPickerOpen,
  openStickerPicker,
  closeStickerPicker,
  coverStudioOpen,
  openCoverStudio,
  closeCoverStudio,
} = useWorkspaceUi();

const assetLibrary = useAssetLibrary();
const {
  currentWork,
  workTitle,
  imageCount,
  galleryLayout,
  ensureWork,
  createWork,
  syncFromDocument,
  addImage,
  removeImage,
  clearImages,
  moveImage,
  reorderImages,
  updateImage,
  updateWork,
  setCoverDesign,
  setGalleryLayout,
  hydrateImages,
  upsertVariant,
  markVariantStatus,
  resetVariant,
} = useWork();

const assetPickerMode = ref(false);
const documentTitle = computed(
  () => pages.value[0]?.title || selectedPage.value?.title || workTitle.value || "",
);
const coverTheme = computed(() => getThemeByName(selectedTheme.value));
const coverDate = computed(() => {
  const now = new Date();
  return `${now.getFullYear()}.${String(now.getMonth() + 1).padStart(2, "0")}`;
});

// The active gallery page maps straight back to its work image entry, so the
// overlay panel always edits the picture the preview is showing.
const activeGalleryImageIndex = computed(() => {
  if (creationMode.value !== "gallery") return -1;
  const index = selectedPage.value?.gallery?.index;
  return Number.isInteger(index) ? index : -1;
});

const activeGalleryImage = computed(() => {
  if (activeGalleryImageIndex.value < 0) return null;
  return currentWork.value?.images?.[activeGalleryImageIndex.value] || null;
});

ensureWork({ sourcePath: sourcePath.value, title: documentTitle.value });
const galleryScene = useGalleryScene({
  workRef: currentWork,
  platformRef: selectedPlatform,
  activeImageRef: activeGalleryImage,
});
// Custom scene photos are read from local storage after first paint; the picker
// shows built-ins until they arrive, so startup never waits on disk.
hydrateSceneLibrary().catch(() => {});
setGallerySource(creationMode, currentWork, galleryScene.backdrops);

function syncWorkNow() {
  syncFromDocument({
    title: documentTitle.value,
    sourcePath: sourcePath.value,
    theme: selectedTheme.value,
    canvas: {
      width: selectedPlatform.value?.width,
      height: selectedPlatform.value?.height,
    },
    mode: creationMode.value,
    markdown: markdownSource.value,
  });
}

syncWorkNow();

let workSyncTimer = null;
function scheduleWorkSync() {
  if (workSyncTimer) clearTimeout(workSyncTimer);
  workSyncTimer = setTimeout(() => {
    workSyncTimer = null;
    syncWorkNow();
  }, 400);
}

watch(
  [sourcePath, markdownSource, selectedTheme, selectedPlatformName, customWidth, customHeight, documentTitle, creationMode],
  scheduleWorkSync,
);

async function syncGalleryUsage() {
  const work = currentWork.value;
  if (!work) return;
  await assetLibrary.init();
  const refs = new Set(work.images.map((image) => `gallery:${image.id}`));
  for (const asset of assetLibrary.assets.value) {
    for (const usage of [...asset.usage]) {
      if (
        usage.workId === work.id &&
        usage.ref.startsWith("gallery:") &&
        !refs.has(usage.ref)
      ) {
        await assetLibrary.removeUsage(asset.assetId, usage);
      }
    }
  }
  for (const image of work.images) {
    assetLibrary.addUsage(image.assetId, {
      workId: work.id,
      ref: `gallery:${image.id}`,
    });
  }
}

watch(
  [() => currentWork.value?.images.map((image) => image.assetId).join("|"), () => assetLibrary.assets.value.length],
  async () => {
    await hydrateImages((assetId) => assetLibrary.getAssetDataUrl(assetId));
    await syncGalleryUsage();
  },
  { immediate: true },
);

const previewPanelRef = ref(null);
const settingsDialogOpen = ref(false);
const publishDialogOpen = ref(false);
const gridExportOpen = ref(false);
const sceneMockupOpen = ref(false);
const scenePickerOpen = ref(false);
const sceneLibraryOpen = ref(false);
const sceneLibraryStartInAdd = ref(false);
watch(sceneCatalog, () => {
  if (scenePickerOpen.value) galleryScene.ensurePreviews();
});
// Per-image corner correction: the gallery opens this for the image being
// judged, so fixing one card never moves the rest of the gallery.
const sceneCalibrationOpen = ref(false);
const sceneCalibrationImageId = ref("");
const closeDialogOpen = ref(false);
const isClosingApplication = ref(false);
const viewportWidth = ref(typeof window !== "undefined" ? window.innerWidth : 1600);
const leftSidebarDocked = computed(() => viewportWidth.value >= 1240);
const rightSidebarDocked = computed(() => viewportWidth.value >= 1180);
const leftDrawerOpen = ref(false);
const rightDrawerOpen = ref(false);
const showLeftDrawerToggle = computed(() => !leftSidebarDocked.value);
const showRightDrawerToggle = computed(() => !rightSidebarDocked.value);
const layoutStyle = computed(() => ({
  gridTemplateColumns:
    leftSidebarDocked.value && rightSidebarDocked.value
      ? "minmax(320px, 386px) minmax(0,1fr) minmax(300px, 332px)"
      : leftSidebarDocked.value
        ? "minmax(320px, 386px) minmax(0,1fr)"
        : rightSidebarDocked.value
          ? "minmax(0,1fr) minmax(300px, 332px)"
          : "minmax(0,1fr)",
}));
let removeCloseRequestedListener = null;
let removeExitRequestedListener = null;
let appIsUnmounted = false;

// Export has to start from a complete set of images. The first hydration pass
// can lose the race with the asset index, and the page would then be captured as
// a blank card (which is why re-importing a picture used to "fix" an export).
// So before any capture: make sure the library is initialised, retry the missing
// sources, wait for the scene composites, let Vue paint them into the DOM, and
// refuse to write a partial set when something is still missing.
async function ensurePagesReadyForExport() {
  if (creationMode.value === "gallery") {
    await assetLibrary.init();
    await hydrateImages((assetId) => assetLibrary.getAssetDataUrl(assetId), { retry: 3 });
    // 原图尺寸 renders from these numbers; an old work must not export 3:4.
    backfillGalleryImageSizes();
  }
  await galleryScene.ensureReady();
  await nextTick();
  if (creationMode.value !== "gallery") return;
  const missing = (pages.value || []).filter(
    (page) => page?.gallery && !page.gallery.empty && page.gallery.missing,
  );
  if (missing.length) {
    throw new Error(t("runtime.exportMissingImages", { count: missing.length }));
  }
}

const { exportCurrentPage, exportGridImages, exportToAssetLibrary, exportAction } = useCardExport({
  activePageIndex,
  pages,
  sourcePath,
  selectedPlatform,
  exportMessage,
  isExporting,
  scale,
  selectedFormat,
  transparentBackground,
  backgroundColor,
  backgroundType,
  backgroundValue,
  selectedThemeClass,
  exportPath,
  showPageNumber,
  showTopLeft,
  showTopRight,
  showBottomLeft,
  showBottomRight,
  customFontFamily,
  customFontEmbedCss,
  assetLibrary,
  ensurePagesReady: ensurePagesReadyForExport,
});

const publishPlan = usePublishPlan({
  pages,
  currentWork,
  markdownSource,
  sourcePath,
  selectedPlatform,
  isDirty,
  transparentBackground,
  scale,
  upsertVariant,
  markVariantStatus,
  resetVariant,
});

const publishBundle = usePublishBundle({
  pages,
  sourcePath,
  themeClass: selectedThemeClass,
  selectedTheme,
  backgroundColor,
  backgroundType,
  backgroundValue,
  transparentBackground,
  scale,
  showTopLeft,
  showTopRight,
  showPageNumber,
  showBottomLeft,
  showBottomRight,
  customFontFamily,
  customFontEmbedCss,
  ensurePagesReady: ensurePagesReadyForExport,
});

const publishHistory = usePublishHistory();

function openPublishDialog() {
  publishHistory.refresh();
  publishDialogOpen.value = true;
}

// Shared per-page render options for every "real card pixels" consumer
// (scene mockups, scan-to-preview). It must keep matching renderPageToImage,
// including the 原图尺寸 canvas the gallery page is rendered at.
const cardRenderOptions = computed(() => {
  const pagePlatform = resolvePagePlatform(selectedPlatform.value, selectedPage.value);
  return {
    width: pagePlatform?.width || 1080,
    height: pagePlatform?.height || 1440,
    themeClass: selectedThemeClass.value,
    transparent: transparentBackground.value,
    backgroundColor: backgroundColor.value,
    backgroundType: backgroundType.value,
    backgroundValue: backgroundValue.value,
    showTopLeft: showTopLeft.value,
    showTopRight: showTopRight.value,
    showPageNumber: showPageNumber.value,
    showBottomLeft: showBottomLeft.value,
    showBottomRight: showBottomRight.value,
    // Same scale→quality mapping the exporter uses, so the phone sees the bytes
    // the export would write instead of renderPageToImage's default.
    quality: scale.value === 1 ? 0.8 : scale.value === 3 ? 0.95 : 0.9,
    customFontFamily: customFontFamily.value,
    customFontEmbedCss: customFontEmbedCss.value,
  };
});

// 原图尺寸 gives every gallery page its own canvas, so the status bar reports
// the page on screen instead of the preset's fallback numbers.
const statusCanvasLabel = computed(() => {
  if (!isOriginalSizePlatform(selectedPlatform.value)) return canvasSizeLabel.value;
  if (!originalPageSize(selectedPage.value)) return t("publish.platforms.原图尺寸.name");
  const pagePlatform = resolvePagePlatform(selectedPlatform.value, selectedPage.value);
  return `${pagePlatform.width} x ${pagePlatform.height}`;
});

const qrPreview = useQrPreview({
  pages,
  renderOptions: cardRenderOptions,
  selectedFormat,
  // The phone must get the same finished pages the exporter writes: hydrated
  // image sources, scene composites painted, and no page silently missing its
  // picture. Handing over the ready-and-verified set is what keeps the two
  // surfaces from drifting apart.
  ensurePagesReady: ensurePagesReadyForExport,
});
const {
  isOpen: qrPanelOpen,
  status: qrStatus,
  progressText: qrProgressText,
  errorText: qrErrorText,
  url: qrUrl,
  reachable: qrReachable,
  qrSvg: qrQrSvg,
  pageCount: qrPageCount,
  sizeLabel: qrSizeLabel,
  formatLabel: qrFormatLabel,
  remainingSecs: qrRemainingSecs,
  phoneOpened: qrPhoneOpened,
  thumbs: qrThumbs,
  openQrPreview,
  regeneratePreview: qrRegenerate,
} = qrPreview;

function openScenePicker() {
  galleryScene.ensurePreviews();
  scenePickerOpen.value = true;
}

function openSceneMockup() {
  // Gallery mode treats a scene as a generated backdrop for every image, so it
  // opens the picker; write mode still needs the export dialog (page preview,
  // calibration, multi-scene export).
  if (creationMode.value === "gallery") {
    openScenePicker();
    return;
  }
  sceneMockupOpen.value = true;
}

function handleScenePickerSelect(sceneId) {
  if (!sceneId) return;
  setGalleryLayout({ mode: "raw", background: "scene", sceneId });
  scenePickerOpen.value = false;
}

function handleScenePickerClear() {
  setGalleryLayout({ background: "theme", sceneId: "" });
  scenePickerOpen.value = false;
}

function handleScenePickerCalibrated() {
  galleryScene.refreshCalibration();
  galleryScene.ensurePreviews();
}

// `options.add` comes from the picker's upload action: open the library with the
// add form already expanded instead of making "add scene" a second click.
function openSceneLibrary(options = {}) {
  sceneLibraryStartInAdd.value = options?.add === true;
  sceneLibraryOpen.value = true;
}

function closeSceneLibrary() {
  sceneLibraryOpen.value = false;
  sceneLibraryStartInAdd.value = false;
}

// Scene management can delete the scene the gallery is currently built on. That
// reference is cleared before previews refresh so the page returns to raw photos
// instead of waiting for a composite that can never arrive.
function handleSceneLibraryChanged(event = {}) {
  const sceneGone = event.type === "removed" || event.type === "purged";
  if (sceneGone && galleryLayout.value?.sceneId === event.sceneId) {
    setGalleryLayout({ mode: "raw", background: "theme", sceneId: "" });
  }
  galleryScene.refreshCalibration();
  if (scenePickerOpen.value) galleryScene.ensurePreviews();
}

// Corner corrections belong to one image: the gallery opens this for the card
// the user is looking at, and only that composite is rebuilt.
const sceneLookActive = computed(
  () =>
    creationMode.value === "gallery" &&
    Boolean(galleryLayout.value?.sceneId) &&
    galleryLayout.value?.background === "scene",
);

const sceneCalibrationCardSrc = computed(() => {
  const id = sceneCalibrationImageId.value;
  if (!id) return "";
  const image = (currentWork.value?.images || []).find((item) => item.id === id);
  return image?.src || "";
});

function openImageCalibration(image) {
  const target = image?.id ? image : activeGalleryImage.value;
  const sceneId = galleryLayout.value?.sceneId;
  if (!target?.id || !sceneId) return;
  sceneCalibrationImageId.value = target.id;
  sceneCalibrationOpen.value = true;
}

function handleImageCalibrationSaved() {
  galleryScene.refreshCalibration();
  if (scenePickerOpen.value) galleryScene.ensurePreviews();
}

function handleImageCalibrationClose() {
  sceneCalibrationOpen.value = false;
  sceneCalibrationImageId.value = "";
}

function handleSceneMockupClose() {
  sceneMockupOpen.value = false;
  galleryScene.refreshCalibration();
}

function applyChannelCanvas(channel) {
  const match = platforms.find(
    (platform) =>
      !platform.custom &&
      platform.width === channel.canvas.width &&
      platform.height === channel.canvas.height,
  );
  if (match) {
    selectedPlatformName.value = match.name;
    return;
  }
  setCustomDimensions(channel.canvas.width, channel.canvas.height);
  selectedPlatformName.value = "自定义尺寸";
}

function backToCreation() {
  publishDialogOpen.value = false;
  setWorkspace("create");
}

function handlePublishAction(issue) {
  const actionType = issue?.action?.type;
  if (actionType === "switch-canvas") {
    applyChannelCanvas(publishPlan.channel.value);
    return;
  }
  if (actionType === "truncate-title" || actionType === "truncate-body" || actionType === "trim-tags") {
    applyContentFix(actionType);
    return;
  }
  backToCreation();
}

function applyContentFix(actionType) {
  const channel = publishPlan.channel.value;
  const plan = publishPlan.plan.value;
  if (!channel || !plan) return;
  const truncate = (text, max) => {
    const points = Array.from(String(text || ""));
    return points.length > max ? points.slice(0, max).join("") : String(text || "");
  };
  if (actionType === "truncate-title") {
    publishPlan.updateOverrides({ title: truncate(plan.content.title, channel.limits.title.max) });
    return;
  }
  if (actionType === "truncate-body") {
    publishPlan.updateOverrides({ body: truncate(plan.content.body, channel.limits.body.max) });
    return;
  }
  const tags = Array.isArray(plan.content.tags) ? plan.content.tags : [];
  publishPlan.updateOverrides({ tags: tags.slice(0, channel.limits.tags.max) });
}

const { resolvedAppearance, setAppearancePreference } = useAppPreferences();
const isDarkMode = computed(() => resolvedAppearance.value === "dark");

function toggleDarkMode() {
  setAppearancePreference(isDarkMode.value ? "light" : "dark");
}

function openAssetManager() {
  assetPickerMode.value = false;
  openAssetLibrary();
}

function openAssetPicker() {
  assetPickerMode.value = true;
  assetLibrary.clearSelection();
  openAssetLibrary();
}

function closeAssetDialog() {
  assetPickerMode.value = false;
  closeAssetLibrary();
}

function handleSelectCreationMode(mode) {
  setCreationMode(mode);
  scheduleWorkSync();
}

// The preset a write-mode document should fall back to when the gallery-only
// 原图尺寸 is released, so switching modes keeps the user's real platform.
let lastFramePlatformName =
  selectedPlatformName.value && !isOriginalSizePlatform(selectedPlatform.value)
    ? selectedPlatformName.value
    : "小红书";

// 原图尺寸 only exists in the gallery, so entering the gallery syncs the source
// sizes the preset needs, and leaving it releases the now-hidden selection.
watch(creationMode, (mode) => {
  if (mode === "gallery") {
    backfillGalleryImageSizes();
    return;
  }
  if (isOriginalSizePlatform(selectedPlatform.value)) {
    selectedPlatformName.value = lastFramePlatformName;
  }
});

// A restored setting can carry the gallery-only preset into the write mode.
if (creationMode.value !== "gallery" && isOriginalSizePlatform(selectedPlatform.value)) {
  selectedPlatformName.value = lastFramePlatformName;
}

function handleNewDocument() {
  createNewDocument();
  createWork({ title: t("document.title") });
  scheduleWorkSync();
}

async function handleAssetInsert(asset) {
  if (!asset?.assetId) return false;
  if (!sourcePath.value) {
    exportMessage.value = t("assets.saveBeforeInsert");
    return false;
  }
  const snippet = await assetLibrary.buildMarkdownSnippet(
    asset.assetId,
    sourcePath.value,
    asset.alt || asset.name,
  );
  if (!snippet) {
    exportMessage.value = t("assets.insertFailed");
    return false;
  }
  const nextMarkdown = `${markdownSource.value.replace(/\s+$/, "")}\n\n${snippet.markdown}\n`;
  recordDiscreteChange(nextMarkdown);
  assetLibrary.addUsage(asset.assetId, {
    workId: currentWork.value?.id || "",
    ref: "markdown",
  });
  exportMessage.value = snippet.mirrored
    ? t("assets.inserted", { name: asset.name || asset.fileName })
    : t("assets.mirrorFailed");
  closeAssetDialog();
  return true;
}

// The workspace has no export/insert panel, so failures must surface in the
// library's own message area instead of an invisible exportMessage.
async function handleWorkspaceInsert(asset) {
  const ok = await handleAssetInsert(asset);
  if (!ok) assetLibrary.error.value = exportMessage.value || t("assets.insertFailed");
}

function tintableSource(source) {
  return typeof source === "string" && /^(data:|blob:|https?:|\/)/i.test(source);
}

// Deferred so the gallery card appears immediately; the tint only paints the
// backdrop and every backdrop consumer already falls back to the wallpaper.
function scheduleGalleryTint(image, source) {
  if (!tintableSource(source)) return;
  window.setTimeout(async () => {
    try {
      const tint = await createTint(source);
      if (tint) updateImage(image.id, { tint });
    } catch {
      // Sampling is decorative; keep the wallpaper fallback.
    }
  }, 0);
}

// The sequence panel labels each image with its original file name. Work
// images only persist an assetId, so the name is resolved from the library and
// falls back to the short hash when the asset is gone.
function galleryAssetName(assetId) {
  const asset = assetLibrary.getAsset(assetId);
  return asset?.name || asset?.fileName || "";
}

// The 原图尺寸 canvas needs each photo's pixel size. Images added before that
// field existed (and works restored from storage) are backfilled from the asset
// library, so switching the preset never silently falls back to 3:4.
function backfillGalleryImageSizes() {
  const work = currentWork.value;
  if (!work?.images?.length) return;
  for (const image of work.images) {
    if (image.width > 0 && image.height > 0) continue;
    const asset = assetLibrary.getAsset(image.assetId);
    if (!asset?.width || !asset?.height) continue;
    updateImage(image.id, { width: asset.width, height: asset.height });
  }
}

async function addGalleryAssets(assets = []) {
  if (!currentWork.value) return;
  let added = 0;
  for (const asset of assets) {
    if (!asset?.assetId) continue;
    const src = await assetLibrary.getAssetDataUrl(asset.assetId);
    // The index usually knows the size; a source that was imported without it
    // is measured here so 原图尺寸 still has a real canvas.
    let width = Number(asset.width) || 0;
    let height = Number(asset.height) || 0;
    if ((!width || !height) && src) {
      const measured = await readImageDimensions(src).catch(() => null);
      width = measured?.width || 0;
      height = measured?.height || 0;
    }
    const image = addImage({
      assetId: asset.assetId,
      src,
      alt: asset.alt || "",
      caption: "",
      width,
      height,
    });
    if (image) {
      added += 1;
      // Sampling runs in the background: a large photo must never delay the
      // image from appearing, and older callers already handle a missing tint.
      scheduleGalleryTint(image, asset.thumbDataUrl || src);
      assetLibrary.addUsage(asset.assetId, {
        workId: currentWork.value.id,
        ref: `gallery:${image.id}`,
      });
      if (sourcePath.value) {
        assetLibrary.ensureMirror(asset.assetId, sourcePath.value);
      }
    }
  }
  if (added) {
    backfillGalleryImageSizes();
    selectPage(
      Math.max(0, galleryCoverPageOffset() + currentWork.value.images.length - 1),
    );
  }
  closeAssetDialog();
}

function handleAssetPick(assets) {
  if (!Array.isArray(assets) || !assets.length) return;
  if (!assetPickerMode.value) return;
  addGalleryAssets(assets);
}

// The assets workspace is document-independent, so sending a picture to the
// gallery has to land the user back in 创作/图集 where the result is visible.
async function handleWorkspaceAddToGallery(assets) {
  const list = (Array.isArray(assets) ? assets : [assets]).filter((asset) => asset?.assetId);
  if (!list.length) return;
  ensureWork({ sourcePath: sourcePath.value, title: documentTitle.value });
  setWorkspace("create");
  setCreationMode("gallery");
  await addGalleryAssets(list);
}

function handleAddToGalleryFromDialog(assets) {
  closeAssetDialog();
  handleWorkspaceAddToGallery(assets);
}

function handleAddPage() {
  if (creationMode.value === "gallery") {
    openAssetPicker();
    return;
  }
  addPageTemplate();
}

function removeGalleryImage(image) {
  if (!image) return;
  removeImage(image.id);
  // Its per-image corner corrections are keyed by a never-reused id.
  clearImageQuadOverrides(image.id);
  assetLibrary.removeUsage(image.assetId, {
    workId: currentWork.value?.id || "",
    ref: `gallery:${image.id}`,
  });
}

function handleRemoveGalleryImage(image) {
  const offset = galleryCoverPageOffset();
  const index = currentWork.value?.images.findIndex((item) => item.id === image.id) ?? -1;
  removeGalleryImage(image);
  const lastImagePage = offset + Math.max(0, currentWork.value.images.length - 1);
  const target = index >= 0 ? offset + index : lastImagePage;
  const lastPage = Math.max(0, (pages.value?.length || 1) - 1);
  selectPage(Math.max(0, Math.min(target, Math.min(lastImagePage, lastPage))));
}

// Clearing is a bulk removal, so it has to release the same bookkeeping each
// single removal does: asset usage refs and per-image corner corrections.
function handleClearGalleryImages() {
  const images = currentWork.value?.images || [];
  if (!images.length) return;
  if (!window.confirm(t("gallery.clearConfirm", { count: images.length }))) return;
  const workId = currentWork.value?.id || "";
  for (const image of images) {
    clearImageQuadOverrides(image.id);
    assetLibrary.removeUsage(image.assetId, {
      workId,
      ref: `gallery:${image.id}`,
    });
  }
  clearImages();
  selectPage(0);
}

function handleMovePage({ fromIndex, toIndex }) {
  if (creationMode.value === "gallery") {
    if (moveImage(fromIndex, toIndex)) selectPage(galleryCoverPageOffset() + toIndex);
    return;
  }
  movePage({ fromIndex, toIndex });
}

// Sorting rewrites the stored sequence, so the preview has to keep following
// the same picture rather than jumping to whatever now sits at its old index.
function handleSortGalleryImages(imageIds) {
  const activeId = currentWork.value?.images?.[activeGalleryImageIndex.value]?.id;
  if (!reorderImages(imageIds)) return;
  const index = currentWork.value.images.findIndex((image) => image.id === activeId);
  if (index >= 0) selectPage(galleryCoverPageOffset() + index);
}

function handleGalleryOverlay({ imageId, overlay }) {
  updateImage(imageId, { overlay });
}

// Dragging a decoration in the preview writes the final position once, on drop.
function handleOverlayMove({ id, x, y, size } = {}) {
  const image = activeGalleryImage.value;
  if (!image || !id) return;
  const overlay = image.overlay && typeof image.overlay === "object" ? image.overlay : { items: [] };
  const items = Array.isArray(overlay.items) ? overlay.items : [];
  if (!items.some((item) => item.id === id)) return;
  updateImage(image.id, {
    overlay: {
      ...overlay,
      items: items.map((item) => {
        if (item.id !== id) return item;
        const next = { ...item, x, y };
        if (Number.isFinite(size)) next.size = size;
        return next;
      }),
    },
  });
}

// The sequence panel speaks in image indices while preview pages may start with
// a designed cover page, so selecting an image needs that page offset.
function galleryCoverPageOffset() {
  return currentWork.value?.coverDesign ? 1 : 0;
}

function handleGalleryImageSelect(index) {
  const safeIndex = Number.isInteger(index) ? index : 0;
  selectPage(Math.max(0, galleryCoverPageOffset() + safeIndex));
}

function handleGalleryLayout(patch) {
  setGalleryLayout(patch);
  const background = patch?.background;
  if (background !== "blurred" && background !== "tint") return;
  // Older works predate tint sampling: fill in what is missing so switching the
  // backdrop on never leaves a card with nothing to paint.
  ensureGalleryTints();
}

async function ensureGalleryTints() {
  const work = currentWork.value;
  if (!work) return;
  for (const image of [...work.images]) {
    if (image.tint?.average || image.tint?.backdrop) continue;
    try {
      const source = image.src || (await assetLibrary.getAssetDataUrl(image.assetId));
      if (!tintableSource(source)) continue;
      const tint = await createTint(source);
      if (tint) updateImage(image.id, { tint });
    } catch {
      // A missing source or an unreadable picture keeps the wallpaper fallback.
    }
  }
}

function handleGalleryTitle(title) {
  const nextTitle = String(title ?? "").trim();
  updateWork({ title: nextTitle });
  if (currentWork.value?.coverDesign) {
    setCoverDesign({ ...currentWork.value.coverDesign, title: nextTitle });
  }
  // The Markdown heading cannot be emptied, but a gallery cover title can;
  // leaving it untouched keeps the write document intact.
  if (nextTitle) setDocumentTitle(nextTitle);
}

function handleCoverSave(design) {
  if (!design) return;
  setCoverDesign(design);
  updateWork({ title: design.title });
  setDocumentTitle(design.title);
  setCreationMode("gallery");
  selectPage(0);
  closeCoverStudio();
}

function handleRemoveCoverDesign() {
  setCoverDesign(null);
  selectPage(0);
}

const inspectorProps = computed(() => ({
  activePageIndex: activePageIndex.value,
  activePage: selectedPage.value,
  activeTab: activeTab.value,
  exportFormats,
  exportMessage: exportMessage.value,
  isExporting: isExporting.value,
  exportAction: exportAction.value,
  pagesLength: pages.value.length,
  platforms,
  scale: scale.value,
  selectedFormat: selectedFormat.value,
  selectedPlatformName: selectedPlatformName.value,
  selectedPlatform: selectedPlatform.value,
  customWidth: customWidth.value,
  customHeight: customHeight.value,
  paginationMode: paginationMode.value,
  customDelimiter: customDelimiter.value,
  maxPageLength: maxPageLength.value,
  backgroundType: backgroundType.value,
  backgroundValue: backgroundValue.value,
  settingTabs,
  solidBackground: solidBackground.value,
  transparentBackground: transparentBackground.value,
  backgroundColor: backgroundColor.value,
  exportPath: exportPath.value,
  showPageNumber: showPageNumber.value,
  showTopLeft: showTopLeft.value,
  showTopRight: showTopRight.value,
  showBottomLeft: showBottomLeft.value,
  showBottomRight: showBottomRight.value,
  customFonts: customFonts.value,
  selectedFontId: selectedFontId.value,
  customFontRuntimeAvailable: isCustomFontRuntimeAvailable.value,
  customFontLoading: isLoadingCustomFonts.value,
  customFontMessage: customFontError.value,
  creationMode: creationMode.value,
  galleryLayout: galleryLayout.value,
  galleryCount: imageCount.value,
  galleryTitle: workTitle.value,
  galleryImage: activeGalleryImage.value,
  galleryImageIndex: activeGalleryImageIndex.value,
  gallerySceneStatus: galleryScene.status.value,
  gallerySceneProgress: galleryScene.progress.value,
  gallerySceneFailedCount: galleryScene.failedCount.value,
  hasCoverDesign: Boolean(currentWork.value?.coverDesign),
  publish: publishPlan,
}));

const inspectorEvents = {
  export: exportCurrentPage,
  "export-to-library": exportToAssetLibrary,
  "open-grid-export": () => {
    gridExportOpen.value = true;
  },
  "select-format": (value) => {
    selectedFormat.value = value;
  },
  "select-platform": (value) => {
    // Keep the last framed platform so leaving 原图尺寸 restores it.
    const preset = platforms.find((platform) => platform.name === value);
    if (preset && !preset.original) lastFramePlatformName = value;
    selectedPlatformName.value = value;
  },
  "set-active-tab": (value) => {
    activeTab.value = value;
  },
  "set-scale": (value) => {
    scale.value = value;
  },
  "toggle-solid-background": () => {
    solidBackground.value = !solidBackground.value;
  },
  "toggle-transparent-background": () => {
    transparentBackground.value = !transparentBackground.value;
  },
  "set-background-color": (value) => {
    backgroundColor.value = value;
  },
  "set-export-path": (value) => {
    exportPath.value = value;
  },
  "set-custom-width": setCustomWidth,
  "set-custom-height": setCustomHeight,
  "set-custom-dimensions": (...args) => setCustomDimensions(...args),
  "swap-dimensions": swapDimensions,
  "set-pagination-mode": setPaginationMode,
  "set-custom-delimiter": setCustomDelimiter,
  "set-max-page-length": setMaxPageLength,
  "set-background-type": setBackgroundType,
  "set-background-value": setBackgroundValue,
  "import-font": importCustomFont,
  "select-font": selectCustomFont,
  "select-gallery-font": selectCustomFont,
  "delete-font": deleteCustomFont,
  "update-global-meta": updateGlobalMeta,
  "update:showPageNumber": (value) => {
    showPageNumber.value = value;
  },
  "update:showTopLeft": (value) => {
    showTopLeft.value = value;
  },
  "update:showTopRight": (value) => {
    showTopRight.value = value;
  },
  "update:showBottomLeft": (value) => {
    showBottomLeft.value = value;
  },
  "update:showBottomRight": (value) => {
    showBottomRight.value = value;
  },
  "update-gallery-layout": handleGalleryLayout,
  "update-gallery-title": handleGalleryTitle,
  "update-gallery-overlay": handleGalleryOverlay,
  "add-gallery-images": openAssetPicker,
  "open-asset-library": openAssetManager,
  "open-cover-studio": openCoverStudio,
  "open-gallery-scene": openScenePicker,
  "retry-gallery-scene": galleryScene.retry,
  "calibrate-gallery-image": () => openImageCalibration(activeGalleryImage.value),
  "open-publish-center": () => setWorkspace("publish"),
};

function handleResize() {
  viewportWidth.value = window.innerWidth;
}

function isInputFocused(e) {
  const target = e.target;
  if (!target) return false;
  const tagName = target.tagName?.toUpperCase();
  if (tagName === "INPUT" || tagName === "TEXTAREA" || target.isContentEditable) {
    if (target.classList?.contains("cm-content") || target.closest(".cm-editor")) {
      return true;
    }
    return true;
  }
  return false;
}

function handleGlobalKeydown(e) {
  const isMod = e.metaKey || e.ctrlKey;
  if (!isMod) return;

  const key = e.key.toLowerCase();

  if (["1", "2", "3", "4"].includes(key) && !e.shiftKey && !e.altKey) {
    e.preventDefault();
    setWorkspace({ 1: "create", 2: "publish", 3: "assets", 4: "ops" }[key]);
    return;
  }

  if (key === "z" && !e.shiftKey) {
    if (isInputFocused(e)) return;
    e.preventDefault();
    undo();
    return;
  }

  if ((key === "z" && e.shiftKey) || key === "y") {
    if (isInputFocused(e)) return;
    e.preventDefault();
    redo();
    return;
  }
}

function handleBeforeUnload(event) {
  event.preventDefault();
  event.returnValue = "";
}

function requestApplicationClose() {
  closeDialogOpen.value = true;
}

function cancelApplicationClose() {
  closeDialogOpen.value = false;
}

async function confirmApplicationClose() {
  if (isClosingApplication.value) return;

  isClosingApplication.value = true;
  try {
    await invoke("exit_application");
  } catch (error) {
    console.error("Failed to close the application:", error);
    isClosingApplication.value = false;
  }
}

function openLeftDrawer() {
  rightDrawerOpen.value = false;
  leftDrawerOpen.value = true;
}

function openRightDrawer() {
  leftDrawerOpen.value = false;
  rightDrawerOpen.value = true;
}

watch([leftSidebarDocked, rightSidebarDocked], ([leftDocked, rightDocked]) => {
  if (leftDocked) {
    leftDrawerOpen.value = false;
  }

  if (rightDocked) {
    rightDrawerOpen.value = false;
  }
});

const { checkForUpdates } = useUpdater();

onMounted(async () => {
  handleResize();
  syncGalleryUsage();
  window.addEventListener("resize", handleResize);
  window.addEventListener("keydown", handleGlobalKeydown);

  setTimeout(() => {
    checkForUpdates(true);
  }, 2000);

  if (!isTauri()) {
    window.addEventListener("beforeunload", handleBeforeUnload);
    return;
  }

  const appWindow = getCurrentWindow();
  const [removeCloseRequested, removeExitRequested] = await Promise.all([
    appWindow.onCloseRequested((event) => {
      event.preventDefault();
      requestApplicationClose();
    }),
    appWindow.listen("app-exit-requested", requestApplicationClose),
  ]);

  if (appIsUnmounted) {
    removeCloseRequested();
    removeExitRequested();
    return;
  }

  removeCloseRequestedListener = removeCloseRequested;
  removeExitRequestedListener = removeExitRequested;
});

onBeforeUnmount(() => {
  appIsUnmounted = true;
  if (workSyncTimer) clearTimeout(workSyncTimer);
  window.removeEventListener("resize", handleResize);
  window.removeEventListener("keydown", handleGlobalKeydown);
  window.removeEventListener("beforeunload", handleBeforeUnload);
  removeCloseRequestedListener?.();
  removeExitRequestedListener?.();
  qrPreview.dispose();
});
</script>

<template>
  <div
    class="flex h-screen min-h-0 min-w-0 flex-col overflow-hidden border border-slate-200 dark:border-slate-800 bg-[radial-gradient(circle_at_52%_34%,rgba(255,244,223,0.72),transparent_24rem),linear-gradient(180deg,#fbfcff_0%,#f2f5fb_100%)] dark:bg-[radial-gradient(circle_at_52%_34%,rgba(30,27,75,0.45),transparent_24rem),linear-gradient(180deg,#090d16_0%,#0f172a_100%)] text-slate-900 dark:text-slate-100 transition-colors duration-200">
    <AppTitlebar
      :active-workspace="activeWorkspace"
      @open-settings="settingsDialogOpen = true"
      @select-workspace="setWorkspace"
    />
    <AppToolbar
      :selected-theme="selectedTheme"
      :is-dark-mode="isDarkMode"
      :can-undo="canUndo"
      :can-redo="canRedo"
      :is-exporting="isExporting"
      :export-action="exportAction"
      :active-workspace="activeWorkspace"
      :creation-mode="creationMode"
      @export="exportCurrentPage"
      @new-document="handleNewDocument"
      @open-markdown="openDocumentFromDialog"
      @save-markdown="saveDocument"
      @open-settings="settingsDialogOpen = true"
      @select-theme="selectedTheme = $event"
      @toggle-dark-mode="toggleDarkMode"
      @undo="undo"
      @redo="redo"
      @select-creation-mode="handleSelectCreationMode"
      @open-asset-library="openAssetManager"
      @open-sticker-picker="openStickerPicker"
      @open-scene-mockup="openSceneMockup"
      @open-qr-preview="openQrPreview"
    />

    <main v-if="activeWorkspace === 'create'" class="relative grid min-h-0 min-w-0 flex-1 overflow-hidden transition-[grid-template-columns] duration-200"
      :style="layoutStyle">
      <MarkdownEditor
        v-if="creationMode === 'write' && leftSidebarDocked"
        class="min-h-0 min-w-0"
        v-model="markdownSource"
        :line-count="lineCount"
        :document-path="sourcePath"
        :is-dirty="isDirty"
        :loading="isLoadingDocument"
        :word-count="wordCount"
        @open-markdown="openDocumentFromDialog"
        @open-markdown-content="loadDocumentFromContent"
        @save-markdown="saveDocument"
        @undo="undo"
        @redo="redo"
      />

      <GallerySequencePanel
        v-else-if="creationMode === 'gallery' && leftSidebarDocked"
        class="min-h-0 min-w-0"
        :work="currentWork"
        :active-index="activeGalleryImageIndex"
        :cover-active="Boolean(currentWork?.coverDesign) && activePageIndex === 0"
        :get-thumb="assetLibrary.getThumbUrl"
        :get-asset-name="galleryAssetName"
        :is-desktop="assetLibrary.isDesktop.value"
        :scene-thumbs="galleryScene.thumbs.value"
        :scene-active="sceneLookActive"
        @add-images="openAssetPicker"
        @clear-images="handleClearGalleryImages"
        @remove-image="handleRemoveGalleryImage"
        @move-image="handleMovePage"
        @sort-images="handleSortGalleryImages"
        @select-image="handleGalleryImageSelect"
        @open-cover-studio="openCoverStudio"
        @remove-cover="handleRemoveCoverDesign"
        @calibrate-image="openImageCalibration"
      />

      <template v-if="creationMode !== 'poster'">
        <PreviewPanel ref="previewPanelRef" class="min-h-0 min-w-0" :active-page="selectedPage"
          :active-page-index="activePageIndex" :can-go-next="canGoNext" :can-go-previous="canGoPrevious"
          :selected-platform="selectedPlatform" :pages="pages" :selected-theme-class="selectedThemeClass" :zoom="zoom"
          :transparent-background="transparentBackground" :background-color="backgroundColor"
          :background-type="backgroundType" :background-value="backgroundValue"
          :show-page-number="showPageNumber"
          :show-top-left="showTopLeft"
          :show-top-right="showTopRight"
          :show-bottom-left="showBottomLeft"
          :show-bottom-right="showBottomRight"
          :custom-font-family="customFontFamily"
          @add-page="handleAddPage" @next-page="nextPage"
          @previous-page="previousPage" @select-page="selectPage" @set-zoom="setZoom"
          @move-overlay-item="handleOverlayMove" />

        <InspectorPanel
          v-if="rightSidebarDocked"
          class="min-h-0 min-w-0"
          v-bind="inspectorProps"
          v-on="inspectorEvents"
        />

        <button v-if="showLeftDrawerToggle" type="button" class="sidebar-hint left-sidebar-hint"
          :aria-label="creationMode === 'gallery' ? $t('gallery.title') : $t('editor.title')" @click="openLeftDrawer">
          <span class="sidebar-hint__icon">
            <AppIcon name="panel-left-open" :size="15" />
          </span>
          <span class="sidebar-hint__label">{{ creationMode === "gallery" ? $t("gallery.title") : $t("sidebar.editor") }}</span>
        </button>

        <button v-if="showRightDrawerToggle" type="button" class="sidebar-hint right-sidebar-hint" :aria-label="$t('publish.title')"
          @click="openRightDrawer">
          <span class="sidebar-hint__icon">
            <AppIcon name="panel-right-open" :size="15" />
          </span>
          <span class="sidebar-hint__label">{{ $t("sidebar.publish") }}</span>
        </button>
      </template>

      <CreationModePlaceholder
        v-else
        mode="poster"
        @switch-write="setCreationMode('write')"
      />
    </main>

    <main v-else class="relative flex min-h-0 min-w-0 flex-1 overflow-hidden p-3">
      <PublishWorkspace
        v-if="activeWorkspace === 'publish'"
        :publish="publishPlan"
        :bundle="publishBundle"
        :history="publishHistory"
        :is-tauri="runtimeIsTauri"
        @quick-publish="openPublishDialog"
        @select-channel="publishPlan.selectChannel"
        @apply-action="handlePublishAction"
      />
      <AssetsWorkspace
        v-else-if="activeWorkspace === 'assets'"
        :library="assetLibrary"
        :work-title="workTitle"
        @add-to-gallery="handleWorkspaceAddToGallery"
        @insert="handleWorkspaceInsert"
      />
      <OpsWorkspace v-else :library="assetLibrary" :history="publishHistory" />
    </main>

    <teleport to="body">
      <div v-if="leftDrawerOpen && !leftSidebarDocked" class="fixed inset-0 z-40 bg-slate-900/18 backdrop-blur-[2px]"
        @click="leftDrawerOpen = false"></div>
      <div v-if="leftDrawerOpen && !leftSidebarDocked"
        class="fixed inset-y-0 left-0 z-50 h-screen w-[min(386px,88vw)] p-3">
        <MarkdownEditor
          v-if="creationMode === 'write'"
          class="h-full min-h-0 min-w-0"
          v-model="markdownSource"
          :line-count="lineCount"
          :document-path="sourcePath"
          :is-dirty="isDirty"
          :loading="isLoadingDocument"
          :word-count="wordCount"
          @open-markdown="openDocumentFromDialog"
          @open-markdown-content="loadDocumentFromContent"
          @save-markdown="saveDocument"
          @undo="undo"
          @redo="redo"
        />
        <GallerySequencePanel
          v-else
          class="h-full min-h-0 min-w-0"
          :work="currentWork"
          :active-index="activeGalleryImageIndex"
          :cover-active="Boolean(currentWork?.coverDesign) && activePageIndex === 0"
          :get-thumb="assetLibrary.getThumbUrl"
          :get-asset-name="galleryAssetName"
          :is-desktop="assetLibrary.isDesktop.value"
          :scene-thumbs="galleryScene.thumbs.value"
          :scene-active="sceneLookActive"
          @add-images="openAssetPicker"
          @clear-images="handleClearGalleryImages"
          @remove-image="handleRemoveGalleryImage"
          @move-image="handleMovePage"
          @sort-images="handleSortGalleryImages"
          @select-image="handleGalleryImageSelect"
          @open-cover-studio="openCoverStudio"
          @remove-cover="handleRemoveCoverDesign"
          @calibrate-image="openImageCalibration"
        />
      </div>

      <div v-if="rightDrawerOpen && !rightSidebarDocked" class="fixed inset-0 z-40 bg-slate-900/18 backdrop-blur-[2px]"
        @click="rightDrawerOpen = false"></div>
      <div v-if="rightDrawerOpen && !rightSidebarDocked"
        class="fixed inset-y-0 right-0 z-50 h-screen w-[min(340px,88vw)] p-3">
        <InspectorPanel
          class="h-full min-h-0 min-w-0"
          v-bind="inspectorProps"
          v-on="inspectorEvents"
        />
      </div>
    </teleport>

    <AppCloseConfirmDialog
      :open="closeDialogOpen"
      :closing="isClosingApplication"
      @cancel="cancelApplicationClose"
      @confirm="confirmApplicationClose"
    />
    <AppSettingsDialog :open="settingsDialogOpen" @close="settingsDialogOpen = false" />
    <AssetLibraryBrowser
      v-if="activeWorkspace !== 'assets'"
      :open="assetLibraryOpen"
      :picker-mode="assetPickerMode"
      :library="assetLibrary"
      :work-title="workTitle"
      @close="closeAssetDialog"
      @insert="handleAssetInsert"
      @pick="handleAssetPick"
      @add-to-gallery="handleAddToGalleryFromDialog"
    />
    <CoverStudioDialog
      :open="coverStudioOpen"
      :work="currentWork"
      :theme-color="coverTheme.color"
      accent-color="#f59e0b"
      :default-subtitle="t('cover.defaultSubtitle')"
      :date="coverDate"
      @close="closeCoverStudio"
      @save="handleCoverSave"
    />
    <PublishDialog
      :open="publishDialogOpen"
      :publish="publishPlan"
      :bundle="publishBundle"
      :history="publishHistory"
      @close="publishDialogOpen = false"
      @switch-canvas="applyChannelCanvas"
      @goto-create="backToCreation"
    />
    <StickerPickerDialog
      :open="stickerPickerOpen"
      :model-value="coverStickerSelection"
      @update:model-value="setCoverStickerSelection"
      @close="closeStickerPicker"
    />
    <SceneMockupDialog
      :open="sceneMockupOpen"
      :pages="pages"
      :page-index="activePageIndex"
      :render-options="cardRenderOptions"
      :export-path="exportPath"
      :source-path="sourcePath"
      :is-tauri="runtimeIsTauri"
      @close="handleSceneMockupClose"
      @folder-picked="exportPath = $event"
      @exported="exportMessage = $event"
      @manage="openSceneLibrary"
    />
    <QrPreviewDialog
      :open="qrPanelOpen"
      :status="qrStatus"
      :progress-text="qrProgressText"
      :error-text="qrErrorText"
      :url="qrUrl"
      :reachable="qrReachable"
      :qr-svg="qrQrSvg"
      :page-count="qrPageCount"
      :size-label="qrSizeLabel"
      :format-label="qrFormatLabel"
      :remaining-secs="qrRemainingSecs"
      :phone-opened="qrPhoneOpened"
      :thumbs="qrThumbs"
      @close="qrPanelOpen = false"
      @regenerate="qrRegenerate"
    />
    <ScenePickerDialog
      :open="scenePickerOpen"
      :selected-id="galleryLayout.sceneId || ''"
      :previews="galleryScene.previews.value"
      :preview-pending="galleryScene.previewPending.value"
      :card-src="galleryScene.previewImage.value?.src || ''"
      @close="scenePickerOpen = false"
      @select="handleScenePickerSelect"
      @clear="handleScenePickerClear"
      @calibrated="handleScenePickerCalibrated"
      @manage="openSceneLibrary"
    />
    <SceneLibraryDialog
      :open="sceneLibraryOpen"
      :start-in-add="sceneLibraryStartInAdd"
      :card-src="creationMode === 'gallery' ? galleryScene.previewImage.value?.src || '' : ''"
      @close="closeSceneLibrary"
      @changed="handleSceneLibraryChanged"
    />
    <SceneCalibrationDialog
      :open="sceneCalibrationOpen"
      :scene-id="galleryLayout.sceneId || ''"
      :image-id="sceneCalibrationImageId"
      :card-src="sceneCalibrationCardSrc"
      @saved="handleImageCalibrationSaved"
      @close="handleImageCalibrationClose"
    />
    <GridExportDialog
      :open="gridExportOpen"
      :pages-length="pages.length"
      :platform="selectedPlatform"
      :export-path="exportPath"
      :is-exporting="isExporting"
      :export-action="exportAction"
      :export-message="exportMessage"
      @close="gridExportOpen = false"
      @choose-folder="openExportFolderPicker"
      @export="exportGridImages"
    />
    <AppUpdateDialog />
    <AppStatusbar
      :canvas-size-label="statusCanvasLabel"
      :pages-length="pages.length"
      :asset-count="assetLibrary.activeAssets.value.length"
      :auto-save-status="autoSaveStatus"
      :export-message="exportMessage"
      :is-exporting="isExporting"
    />
  </div>
</template>

<style scoped>
.sidebar-hint {
  position: absolute;
  top: 50%;
  z-index: 20;
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  min-height: 96px;
  width: 38px;
  padding: 10px 6px;
  border: 1px solid rgba(226, 232, 240, 0.9);
  background: rgba(255, 255, 255, 0.88);
  box-shadow: 0 12px 24px rgba(30, 42, 62, 0.08);
  transform: translateY(-50%);
  transition:
    background 160ms ease,
    box-shadow 160ms ease,
    transform 160ms ease;
}

.sidebar-hint:hover {
  background: rgba(255, 255, 255, 0.98);
  box-shadow: 0 16px 30px rgba(30, 42, 62, 0.12);
}

.dark .sidebar-hint {
  border-color: rgba(51, 65, 85, 0.8);
  background: rgba(30, 41, 59, 0.92);
}

.dark .sidebar-hint:hover {
  background: rgba(51, 65, 85, 0.95);
}

.left-sidebar-hint {
  left: 0;
  border-left: 0;
  border-radius: 0 14px 14px 0;
}

.right-sidebar-hint {
  right: 0;
  border-right: 0;
  border-radius: 14px 0 0 14px;
}

.sidebar-hint__label {
  writing-mode: vertical-rl;
  font-size: 12px;
  font-weight: 600;
  color: #334155;
  white-space: nowrap;
}

.dark .sidebar-hint__label {
  color: #cbd5e1;
}

.sidebar-hint__icon {
  display: inline-grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border-radius: 10px;
  background: #f8fafc;
  color: #4f46e5;
}

.dark .sidebar-hint__icon {
  background: #0f172a;
  color: #818cf8;
}

@media (max-width: 640px) {
  .sidebar-hint {
    top: auto;
    bottom: 96px;
    min-height: 86px;
    width: 34px;
    padding: 8px 5px;
    transform: none;
  }

  .sidebar-hint__label {
    font-size: 11px;
  }

  .sidebar-hint__icon {
    width: 26px;
    height: 26px;
  }
}
</style>
