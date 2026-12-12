<script setup>
import { computed, nextTick, ref } from "vue";
import { useI18n } from "vue-i18n";
import AppIcon from "../AppIcon.vue";
import AssetFolderRows from "./AssetFolderRows.vue";

const props = defineProps({
  library: {
    type: Object,
    required: true,
  },
});

const emit = defineEmits(["detach-request"]);

const { t } = useI18n();
const collapsedFolders = ref({});
const navRef = ref(null);

const library = props.library;
const scanProgress = computed(() => library.scanProgress.value);

function collectFolderRows(node, depth, rows) {
  for (const child of node.children) {
    rows.push({
      key: child.key,
      label: child.label,
      count: child.count,
      depth,
      hasChildren: child.children.length > 0,
    });
    if (!collapsedFolders.value[child.key]) collectFolderRows(child, depth + 1, rows);
  }
  return rows;
}

const folderNav = computed(() =>
  library.folderTree.value.map(({ root, node }) => ({
    root,
    key: node.key,
    hasChildren: node.children.length > 0,
    collapsed: Boolean(collapsedFolders.value[node.key]),
    rows: collapsedFolders.value[node.key] ? [] : collectFolderRows(node, 1, []),
  })),
);

const smartCounts = computed(() => {
  let unfiled = 0;
  let missing = 0;
  for (const asset of library.assets.value) {
    if (asset.deletedAt) continue;
    const folders = Array.isArray(asset.folders) ? asset.folders : [];
    const hasSource = Boolean(asset.source?.sourcePath);
    if (!folders.length && !hasSource) {
      unfiled += 1;
      continue;
    }
    if (folders.length && folders.every((entry) => entry.missingSince)) missing += 1;
  }
  return { unfiled, missing };
});

const sourceTree = computed(() => library.sourceTree.value);
const sourceRows = computed(() =>
  collapsedFolders.value[sourceTree.value.key] ? [] : collectFolderRows(sourceTree.value, 1, []),
);
const sourceDirLabel = computed(() =>
  sourceTree.value.key === "source::" ? "" : sourceTree.value.key.replace("source::", ""),
);

function toggleFolder(key) {
  collapsedFolders.value = { ...collapsedFolders.value, [key]: !collapsedFolders.value[key] };
}

function selectFolder(key) {
  library.setFilter("folder", key);
}

async function handleRescan(rootId) {
  await library.rescanRoot(rootId);
}

async function handleRelocate(rootId) {
  await library.relocateRoot(rootId);
}

function handleDetachRoot(root) {
  emit("detach-request", { root, ...library.assetsUnderRoot(root.rootId) });
}

// Scanned folders the user detached stay here so re-importing is one click
// instead of another trip through the native folder picker.
const unmountedRoots = computed(() => {
  const mounted = new Set(library.roots.value.map((root) => root.rootId));
  const mountedPaths = new Set(library.roots.value.map((root) => root.path));
  return library.recentRoots.value.filter(
    (root) => root.path && !mounted.has(root.rootId) && !mountedPaths.has(root.path),
  );
});

async function handleRemount(rootId) {
  await library.remountRoot(rootId);
}

function handleForget(rootId) {
  library.forgetRoot(rootId);
}

// Every node that can be folded, so one button can close or reopen the whole
// rail instead of clicking chevrons down a deep tree.
function collectBranchKeys(node, keys) {
  if (!node) return keys;
  if (node.children?.length) keys.push(node.key);
  for (const child of node.children || []) collectBranchKeys(child, keys);
  return keys;
}

const branchKeys = computed(() => {
  const keys = [];
  for (const { node } of library.folderTree.value) collectBranchKeys(node, keys);
  return collectBranchKeys(library.sourceTree.value, keys);
});

const allCollapsed = computed(
  () => branchKeys.value.length > 0 && branchKeys.value.every((key) => collapsedFolders.value[key]),
);

function toggleCollapseAll() {
  if (allCollapsed.value) {
    collapsedFolders.value = {};
    return;
  }
  const next = {};
  for (const key of branchKeys.value) next[key] = true;
  collapsedFolders.value = next;
}

// Ancestors of a folder key, so locating a deep folder can open the branches
// that hide it. Returns null when the key is not in the tree any more.
function findAncestors(targetKey) {
  const walk = (node, trail) => {
    for (const child of node.children) {
      if (child.key === targetKey) return trail;
      const found = walk(child, [...trail, child.key]);
      if (found) return found;
    }
    return null;
  };

  for (const { node } of library.folderTree.value) {
    if (node.key === targetKey) return [];
    const found = walk(node, [node.key]);
    if (found) return found;
  }

  const source = library.sourceTree.value;
  if (source?.key === targetKey) return [];
  return source ? walk(source, [source.key]) : null;
}

// The rail scrolls, so the folder you are looking at in the grid can be far
// above or below the fold: one click re-opens its branches and centres it.
async function locateCurrentFolder() {
  const key = library.filters.folder || "";
  const ancestors = findAncestors(key);
  if (ancestors?.length) {
    const next = { ...collapsedFolders.value };
    for (const ancestor of ancestors) next[ancestor] = false;
    collapsedFolders.value = next;
  }

  await nextTick();
  const selector = `[data-folder-key="${String(key).replace(/["\\]/g, "\\$&")}"]`;
  const element = navRef.value?.querySelector(selector);
  if (!element) return;
  element.scrollIntoView({ block: "center", behavior: "smooth" });
  element.style.outline = "2px solid rgba(59, 130, 246, 0.85)";
  element.style.outlineOffset = "-2px";
  element.style.borderRadius = "6px";
  window.setTimeout(() => {
    element.style.outline = "";
    element.style.outlineOffset = "";
    element.style.borderRadius = "";
  }, 1400);
}
</script>

<template>
  <nav ref="navRef" class="flex flex-col overflow-y-auto pb-2" :aria-label="t('assets.folderNav')">
    <div class="mb-1 flex items-center gap-1 px-2">
      <p class="text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
        {{ t("assets.folderNav") }}
      </p>
      <button
        type="button"
        class="ml-auto grid h-6 w-6 shrink-0 place-items-center rounded-md text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 dark:text-slate-500 dark:hover:bg-slate-800 dark:hover:text-slate-200"
        :aria-label="allCollapsed ? t('assets.expandAll') : t('assets.collapseAll')"
        :title="allCollapsed ? t('assets.expandAll') : t('assets.collapseAll')"
        @click="toggleCollapseAll"
      >
        <AppIcon :name="allCollapsed ? 'unfold-vertical' : 'fold-vertical'" :size="13" />
      </button>
      <button
        type="button"
        class="grid h-6 w-6 shrink-0 place-items-center rounded-md text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 dark:text-slate-500 dark:hover:bg-slate-800 dark:hover:text-slate-200"
        :aria-label="t('assets.locateFolder')"
        :title="t('assets.locateFolder')"
        @click="locateCurrentFolder"
      >
        <AppIcon name="crosshair" :size="13" />
      </button>
    </div>

    <p
      v-if="scanProgress.active"
      class="mt-2 rounded-lg bg-blue-50 px-2 py-2 text-[11px] font-semibold text-blue-700 dark:bg-blue-950/40 dark:text-blue-300"
    >
      {{ t("assets.scanning", { label: scanProgress.label }) }}
      <span class="mt-1 block h-1 overflow-hidden rounded-full bg-blue-200/70 dark:bg-blue-900/60">
        <span
          class="block h-full rounded-full bg-blue-600 transition-all"
          :style="{ width: `${scanProgress.total ? (scanProgress.current / scanProgress.total) * 100 : 0}%` }"
        ></span>
      </span>
      <span class="mt-0.5 block tabular-nums">{{ scanProgress.current }}/{{ scanProgress.total }}</span>
    </p>

    <div class="flex flex-col gap-px">
      <button
        v-for="node in [
          { key: '', icon: 'layers', labelKey: 'assets.folderAll', count: library.stats.value.total, tone: 'text-slate-400' },
          { key: 'smart:unfiled', icon: 'archive', labelKey: 'assets.folderUnfiled', count: smartCounts.unfiled, tone: 'text-slate-400' },
          { key: 'smart:missing', icon: 'alert-circle', labelKey: 'assets.folderMissing', count: smartCounts.missing, tone: 'text-amber-500 dark:text-amber-400' },
        ]"
        :key="node.key"
        :data-folder-key="node.key"
        type="button"
        class="flex min-h-7 items-center gap-2 rounded-md px-2 text-xs transition-colors"
        :class="library.filters.folder === node.key
          ? 'bg-blue-50 font-semibold text-blue-700 dark:bg-blue-950/40 dark:text-blue-300'
          : 'font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'"
        :aria-current="library.filters.folder === node.key ? 'true' : undefined"
        @click="selectFolder(node.key)"
      >
        <AppIcon :name="node.icon" :size="13" class="shrink-0" :class="node.tone" />
        <span class="truncate">{{ t(node.labelKey) }}</span>
        <span
          v-if="node.count || !node.key"
          class="ml-auto shrink-0 text-[10px] font-semibold tabular-nums"
          :class="library.filters.folder === node.key ? 'text-blue-600/80 dark:text-blue-300/80' : 'text-slate-400 dark:text-slate-500'"
        >{{ node.count }}</span>
      </button>
    </div>

    <section
      v-for="entry in folderNav"
      :key="entry.root.rootId"
      class="mt-2 border-t border-slate-200/70 pt-2 dark:border-slate-800"
    >
      <div class="flex items-center gap-0.5" :data-folder-key="entry.key">
        <button
          v-if="entry.hasChildren"
          type="button"
          class="grid h-7 w-6 shrink-0 place-items-center rounded-md text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          :aria-label="t('assets.toggleFolder')"
          :aria-expanded="!entry.collapsed"
          @click="toggleFolder(entry.key)"
        >
          <AppIcon :name="entry.collapsed ? 'chevron-right' : 'chevron-down'" :size="12" />
        </button>
        <span v-else class="w-6 shrink-0"></span>
        <button
          type="button"
          class="flex min-h-7 min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 text-xs transition-colors"
          :class="library.filters.folder === entry.key
            ? 'bg-blue-50 font-semibold text-blue-700 dark:bg-blue-950/40 dark:text-blue-300'
            : 'font-bold text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800'"
          :title="entry.root.path"
          :aria-current="library.filters.folder === entry.key ? 'true' : undefined"
          @click="selectFolder(entry.key)"
        >
          <AppIcon
            name="folder-open"
            :size="13"
            class="shrink-0"
            :class="library.filters.folder === entry.key ? 'text-blue-500 dark:text-blue-300' : 'text-slate-400'"
          />
          <span class="truncate">{{ entry.root.label }}</span>
          <span
            class="ml-auto shrink-0 pl-1 text-[10px] font-semibold tabular-nums"
            :class="library.filters.folder === entry.key ? 'text-blue-600/80 dark:text-blue-300/80' : 'text-slate-400 dark:text-slate-500'"
          >{{ entry.root.imageCount }}</span>
        </button>
        <button
          type="button"
          class="grid h-7 w-6 shrink-0 place-items-center rounded-md text-slate-400/80 transition-colors hover:bg-slate-100 hover:text-slate-600 disabled:cursor-not-allowed disabled:opacity-40 dark:text-slate-500 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          :disabled="library.isImporting.value"
          :aria-label="t('assets.rescan')"
          :title="entry.root.lastScanAt ? t('assets.lastScan', { time: new Date(entry.root.lastScanAt).toLocaleString() }) : t('assets.rescan')"
          @click="handleRescan(entry.root.rootId)"
        >
          <AppIcon :name="library.isImporting.value ? 'loader' : 'refresh-cw'" :size="12" :class="{ 'animate-spin': library.isImporting.value }" />
        </button>
        <button
          type="button"
          class="grid h-7 w-6 shrink-0 place-items-center rounded-md text-slate-400/80 transition-colors hover:bg-rose-50 hover:text-rose-600 dark:text-slate-500 dark:hover:bg-rose-950/40 dark:hover:text-rose-300"
          :aria-label="t('assets.detach')"
          :title="t('assets.detachHint')"
          @click="handleDetachRoot(entry.root)"
        >
          <AppIcon name="trash-2" :size="12" />
        </button>
      </div>

      <div
        v-if="entry.root.missingCount || entry.root.truncated || entry.root.skipped"
        class="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 pl-8 pr-1"
      >
        <span
          v-if="entry.root.missingCount"
          class="flex items-center gap-1 text-[10px] font-semibold text-amber-700 dark:text-amber-300"
        >
          <AppIcon name="alert-circle" :size="11" class="shrink-0" />
          {{ t("assets.missingSources", { count: entry.root.missingCount }) }}
        </span>
        <button
          v-if="entry.root.missingCount"
          type="button"
          class="rounded px-1 text-[10px] font-bold text-blue-600 transition-colors hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-40 dark:text-blue-300 dark:hover:bg-blue-950/40"
          :disabled="library.isImporting.value"
          :title="t('assets.relocateHint')"
          @click="handleRelocate(entry.root.rootId)"
        >
          {{ t("assets.relocate") }}
        </button>
        <span v-if="entry.root.truncated" class="text-[10px] font-semibold text-amber-700 dark:text-amber-300">
          {{ t("assets.scanTruncated") }}
        </span>
        <span
          v-if="entry.root.skipped"
          class="text-[10px] font-semibold text-slate-500 dark:text-slate-400"
          :title="t('assets.scanSkippedHint')"
        >
          {{ t("assets.scanSkipped", { count: entry.root.skipped }) }}
        </span>
      </div>

      <AssetFolderRows
        :rows="entry.rows"
        :active-key="library.filters.folder"
        :collapsed="collapsedFolders"
        @select="selectFolder"
        @toggle="toggleFolder"
      />
    </section>

    <section
      v-if="unmountedRoots.length"
      class="mt-2 border-t border-slate-200/70 pt-2 dark:border-slate-800"
    >
      <p class="px-2 text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
        {{ t("assets.recentFolders") }}
      </p>
      <div v-for="root in unmountedRoots" :key="root.rootId" class="mt-0.5 flex items-center gap-0.5">
        <span class="w-6 shrink-0"></span>
        <button
          type="button"
          class="flex min-h-7 min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
          :title="root.path"
          @click="handleRemount(root.rootId)"
        >
          <AppIcon name="folder" :size="13" class="shrink-0 text-slate-400" />
          <span class="truncate">{{ root.label }}</span>
          <span class="ml-auto shrink-0 pl-1 text-[10px] font-semibold tabular-nums text-slate-400 dark:text-slate-500">
            {{ root.imageCount }}
          </span>
        </button>
        <button
          type="button"
          class="grid h-7 w-6 shrink-0 place-items-center rounded-md text-slate-400/80 transition-colors hover:bg-slate-100 hover:text-slate-600 disabled:cursor-not-allowed disabled:opacity-40 dark:text-slate-500 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          :disabled="library.isImporting.value"
          :aria-label="t('assets.remount')"
          :title="t('assets.remountHint')"
          @click="handleRemount(root.rootId)"
        >
          <AppIcon :name="library.isImporting.value ? 'loader' : 'refresh-cw'" :size="12" :class="{ 'animate-spin': library.isImporting.value }" />
        </button>
        <button
          type="button"
          class="grid h-7 w-6 shrink-0 place-items-center rounded-md text-slate-400/80 transition-colors hover:bg-rose-50 hover:text-rose-600 dark:text-slate-500 dark:hover:bg-rose-950/40 dark:hover:text-rose-300"
          :aria-label="t('assets.forgetRoot')"
          :title="t('assets.forgetRootHint')"
          @click="handleForget(root.rootId)"
        >
          <AppIcon name="x" :size="12" />
        </button>
      </div>
    </section>

    <section
      v-if="sourceTree.count"
      class="mt-2 border-t border-slate-200/70 pt-2 dark:border-slate-800"
    >
      <div class="flex items-center gap-0.5" :data-folder-key="sourceTree.key">
        <button
          v-if="sourceTree.children.length"
          type="button"
          class="grid h-7 w-6 shrink-0 place-items-center rounded-md text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          :aria-label="t('assets.toggleFolder')"
          :aria-expanded="!collapsedFolders[sourceTree.key]"
          @click="toggleFolder(sourceTree.key)"
        >
          <AppIcon :name="collapsedFolders[sourceTree.key] ? 'chevron-right' : 'chevron-down'" :size="12" />
        </button>
        <span v-else class="w-6 shrink-0"></span>
        <button
          type="button"
          class="flex min-h-7 min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 text-xs transition-colors"
          :class="library.filters.folder === sourceTree.key
            ? 'bg-blue-50 font-semibold text-blue-700 dark:bg-blue-950/40 dark:text-blue-300'
            : 'font-bold text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800'"
          :title="t('assets.sourceTreeHint')"
          :aria-current="library.filters.folder === sourceTree.key ? 'true' : undefined"
          @click="selectFolder(sourceTree.key)"
        >
          <AppIcon
            name="image"
            :size="13"
            class="shrink-0"
            :class="library.filters.folder === sourceTree.key ? 'text-blue-500 dark:text-blue-300' : 'text-slate-400'"
          />
          <span class="truncate">{{ t("assets.sourceTree") }}</span>
          <span
            class="ml-auto shrink-0 pl-1 text-[10px] font-semibold tabular-nums"
            :class="library.filters.folder === sourceTree.key ? 'text-blue-600/80 dark:text-blue-300/80' : 'text-slate-400 dark:text-slate-500'"
          >{{ sourceTree.count }}</span>
        </button>
      </div>

      <p
        v-if="sourceDirLabel"
        class="truncate px-2 pb-0.5 pl-8 text-[10px] leading-4 text-slate-400 dark:text-slate-500"
        :title="sourceDirLabel"
      >
        {{ sourceDirLabel }}
      </p>

      <AssetFolderRows
        :rows="sourceRows"
        :active-key="library.filters.folder"
        :collapsed="collapsedFolders"
        @select="selectFolder"
        @toggle="toggleFolder"
      />
    </section>

    <p
      v-if="!folderNav.length && !unmountedRoots.length && !sourceTree.count"
      class="mt-3 px-2 text-[11px] leading-5 text-slate-500 dark:text-slate-400"
    >
      {{ t("assets.emptyTree") }}
    </p>
  </nav>
</template>
