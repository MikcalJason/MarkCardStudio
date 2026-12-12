<script setup>
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import AppIcon from "./AppIcon.vue";
import AppIconButton from "./AppIconButton.vue";
import {
  GRID_PRESETS,
  GRID_OUTPUT_WIDTHS,
  blankCellsFor,
  findGridPreset,
  gridMetrics,
} from "../config/gridExport.js";

const props = defineProps({
  open: {
    type: Boolean,
    default: false,
  },
  pagesLength: {
    type: Number,
    default: 0,
  },
  platform: {
    type: Object,
    default: () => ({ width: 1080, height: 1440 }),
  },
  exportPath: {
    type: String,
    default: "",
  },
  isExporting: {
    type: Boolean,
    default: false,
  },
  exportAction: {
    type: String,
    default: "",
  },
  exportMessage: {
    type: String,
    default: "",
  },
});

const emit = defineEmits(["close", "export", "choose-folder"]);
const { t } = useI18n();

// The choice is kept for the session so re-exporting after a tweak does not
// make the user rebuild the same preset every time.
const presetId = ref("9");
const gapStyle = ref("gutter");
const format = ref("PNG");
// "card" matches the single-page export width, which is what a shop detail image
// usually wants. 0 keeps one card pixel per card pixel; a number fixes the
// finished sheet width and scales every tile down to fit it.
const outputWidth = ref("card");

const preset = computed(() => findGridPreset(presetId.value));
const slotCount = computed(() => preset.value.columns * preset.value.rows);
const cardWidth = computed(() => props.platform?.width || 1080);
const metrics = computed(() =>
  gridMetrics(
    preset.value,
    cardWidth.value,
    props.platform?.height || 1440,
    gapStyle.value,
    outputWidth.value,
  ),
);
const sheetCount = computed(() =>
  Math.max(1, Math.ceil((props.pagesLength || 0) / slotCount.value)),
);
const blankCells = computed(() => blankCellsFor(props.pagesLength, slotCount.value));
const isGridExporting = computed(
  () => props.isExporting && props.exportAction === "grid",
);
const canExport = computed(() => props.pagesLength > 0 && !props.isExporting);

const gapOptions = computed(() => [
  { id: "gutter", label: t("publish.gridGapGutter") },
  { id: "seamless", label: t("publish.gridGapSeamless") },
]);

const widthOptions = computed(() =>
  GRID_OUTPUT_WIDTHS.map((value) => ({
    value,
    label:
      value === "card"
        ? t("publish.gridSizeCard", { width: cardWidth.value })
        : value === 0
          ? t("publish.gridSizeFull")
          : `${value} px`,
  })),
);

const formatOptions = ["PNG", "JPG"];

function handleExport() {
  if (!canExport.value) return;
  emit("export", {
    presetId: presetId.value,
    gapStyle: gapStyle.value,
    format: format.value,
    outputWidth: outputWidth.value,
  });
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-dialog flex items-center justify-center bg-slate-950/55 p-3 backdrop-blur-sm sm:p-5"
      role="dialog"
      aria-modal="true"
      :aria-label="t('publish.gridTitle')"
      @click.self="emit('close')"
    >
      <div
        class="flex max-h-[min(92vh,780px)] w-[min(96vw,620px)] min-w-0 flex-col overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-2xl dark:border-slate-700/80 dark:bg-slate-900"
      >
        <header
          class="flex items-start justify-between gap-4 border-b border-slate-200/80 px-5 py-3.5 dark:border-slate-700/70"
        >
          <div class="min-w-0">
            <h2 class="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-50">
              <AppIcon name="layout-grid" :size="16" class="text-blue-600 dark:text-blue-400" />
              {{ t("publish.gridTitle") }}
            </h2>
            <p class="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {{ t("publish.gridSubtitle") }}
            </p>
          </div>
          <AppIconButton small :aria-label="t('common.close')" :title="t('common.close')" @click="emit('close')">
            <AppIcon name="x" :size="16" />
          </AppIconButton>
        </header>

        <div class="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
          <section>
            <h3 class="mb-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
              {{ t("publish.gridPreset") }}
            </h3>
            <div class="grid grid-cols-3 gap-2.5">
              <button
                v-for="item in GRID_PRESETS"
                :key="item.id"
                type="button"
                class="flex flex-col items-center gap-1.5 rounded-xl border px-2 py-3 transition"
                :class="presetId === item.id
                  ? 'border-blue-500 bg-blue-50/60 ring-2 ring-blue-500/20 dark:border-blue-500 dark:bg-blue-950/30'
                  : 'border-slate-200 hover:border-blue-300 dark:border-slate-700 dark:hover:border-blue-500/70'"
                :aria-pressed="presetId === item.id"
                @click="presetId = item.id"
              >
                <span
                  class="grid gap-[3px]"
                  :style="{
                    gridTemplateColumns: `repeat(${item.columns}, 9px)`,
                    gridTemplateRows: `repeat(${item.rows}, 12px)`,
                  }"
                >
                  <span
                    v-for="cell in item.columns * item.rows"
                    :key="cell"
                    class="rounded-[2px]"
                    :class="presetId === item.id ? 'bg-blue-500' : 'bg-slate-300 dark:bg-slate-600'"
                  />
                </span>
                <span
                  class="text-[11px] font-bold"
                  :class="presetId === item.id ? 'text-blue-600 dark:text-blue-400' : 'text-slate-700 dark:text-slate-200'"
                >
                  {{ t(`publish.gridPresets.${item.id}`) }}
                </span>
                <span class="text-[10px] tabular-nums text-slate-400 dark:text-slate-500">
                  {{ item.columns }} × {{ item.rows }}
                </span>
              </button>
            </div>
          </section>

          <section>
            <h3 class="mb-2 flex items-baseline gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
              {{ t("publish.gridSize") }}
              <span class="text-[10px] font-normal text-slate-400 dark:text-slate-500">
                {{ t("publish.gridSizeHint") }}
              </span>
            </h3>
            <div class="grid grid-cols-6 gap-2">
              <button
                v-for="option in widthOptions"
                :key="option.value"
                type="button"
                class="h-8 rounded-lg text-xs font-medium tabular-nums transition"
                :class="[
                  outputWidth === option.value
                    ? 'border border-blue-500 bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200/80 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700',
                  option.value === 'card' || option.value === 0 ? 'col-span-3' : 'col-span-2',
                ]"
                :aria-pressed="outputWidth === option.value"
                @click="outputWidth = option.value"
              >
                {{ option.label }}
              </button>
            </div>
          </section>

          <div class="grid gap-4 sm:grid-cols-2">
            <section>
              <h3 class="mb-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
                {{ t("publish.gridGap") }}
              </h3>
              <div class="grid grid-cols-2 gap-2">
                <button
                  v-for="option in gapOptions"
                  :key="option.id"
                  type="button"
                  class="h-8 rounded-lg text-xs font-medium transition"
                  :class="gapStyle === option.id
                    ? 'border border-blue-500 bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200/80 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'"
                  :aria-pressed="gapStyle === option.id"
                  @click="gapStyle = option.id"
                >
                  {{ option.label }}
                </button>
              </div>
            </section>

            <section>
              <h3 class="mb-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
                {{ t("publish.gridFormat") }}
              </h3>
              <div class="grid grid-cols-2 gap-2">
                <button
                  v-for="option in formatOptions"
                  :key="option"
                  type="button"
                  class="h-8 rounded-lg text-xs font-medium transition"
                  :class="format === option
                    ? 'border border-blue-500 bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200/80 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'"
                  :aria-pressed="format === option"
                  @click="format = option"
                >
                  {{ option }}
                </button>
              </div>
            </section>
          </div>

          <section class="rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-3 dark:border-slate-700 dark:bg-slate-800/40">
            <dl class="space-y-1.5 text-[11px] text-slate-600 dark:text-slate-300">
              <div class="flex items-center justify-between gap-3">
                <dt>{{ t("publish.gridSheetCount") }}</dt>
                <dd class="font-semibold tabular-nums text-slate-800 dark:text-slate-100">
                  {{ t("publish.gridSheets", { files: sheetCount, pages: pagesLength }) }}
                </dd>
              </div>
              <div class="flex items-center justify-between gap-3">
                <dt>{{ t("publish.gridSheetSize") }}</dt>
                <dd class="font-semibold tabular-nums text-slate-800 dark:text-slate-100">
                  {{ metrics.width }} × {{ metrics.height }} px
                </dd>
              </div>
              <div v-if="metrics.gap" class="flex items-center justify-between gap-3">
                <dt>{{ t("publish.gridGap") }}</dt>
                <dd class="font-semibold tabular-nums text-slate-800 dark:text-slate-100">
                  {{ metrics.gap }} px
                </dd>
              </div>
              <div v-if="metrics.scaled" class="flex items-center justify-between gap-3">
                <dt>{{ t("publish.gridTileSize") }}</dt>
                <dd class="font-semibold tabular-nums text-slate-800 dark:text-slate-100">
                  {{ metrics.cardWidth }} × {{ metrics.cardHeight }} px
                </dd>
              </div>
            </dl>
            <p v-if="blankCells" class="mt-2 text-[11px] leading-4 text-amber-600 dark:text-amber-400">
              {{ t("publish.gridBlankCells", { count: blankCells }) }}
            </p>
          </section>

          <p
            v-if="exportMessage"
            class="flex items-center gap-1.5 truncate text-[11px] font-medium"
            :class="isGridExporting ? 'text-blue-600 dark:text-blue-400' : 'text-slate-500 dark:text-slate-400'"
          >
            <AppIcon :name="isGridExporting ? 'loader' : 'check-circle'" :size="12" :class="{ 'animate-spin': isGridExporting }" />
            <span class="truncate font-mono">{{ exportMessage }}</span>
          </p>
        </div>

        <footer
          class="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/80 px-5 py-3 dark:border-slate-700/70"
        >
          <button
            type="button"
            class="inline-flex min-w-0 max-w-[55%] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-600 transition hover:border-blue-300 hover:text-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
            :title="t('publish.chooseFolder')"
            @click="emit('choose-folder')"
          >
            <AppIcon name="folder-open" :size="13" class="shrink-0" />
            <span class="truncate font-mono">{{ exportPath || t("publish.pathPlaceholder") }}</span>
          </button>

          <div class="ml-auto flex items-center gap-2">
            <button
              type="button"
              class="inline-flex h-8 items-center rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-600 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700/70"
              @click="emit('close')"
            >
              {{ t("common.close") }}
            </button>
            <button
              type="button"
              class="inline-flex h-8 items-center gap-1.5 rounded-lg bg-blue-600 px-3 text-xs font-bold text-white shadow-sm transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-70"
              :disabled="!canExport"
              @click="handleExport"
            >
              <AppIcon :name="isGridExporting ? 'loader' : 'layout-grid'" :size="13" :class="{ 'animate-spin': isGridExporting }" />
              {{ isGridExporting ? t("publish.gridExporting") : t("publish.gridExport") }}
            </button>
          </div>
        </footer>
      </div>
    </div>
  </Teleport>
</template>
