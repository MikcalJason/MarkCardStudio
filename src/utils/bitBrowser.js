import { invoke } from "@tauri-apps/api/core";

// Local-tool config, not a platform secret: the key only unlocks this
// machine's own BitBrowser API, so localStorage matches how other local
// app preferences are kept. Platform credentials stay in the OS Keychain.
const STORAGE_KEY = "markcard_bitbrowser_v1";
export const BITBROWSER_DEFAULT_PORT = 54345;

const DEFAULT_CONFIG = {
  enabled: false,
  port: BITBROWSER_DEFAULT_PORT,
  apiKey: "",
  windowId: "",
  windowName: "",
};

function isTauriRuntime() {
  return typeof window !== "undefined" && Boolean(window.__TAURI_INTERNALS__);
}

function clampPort(value) {
  const port = Number.parseInt(value, 10);
  if (!Number.isFinite(port) || port < 1 || port > 65535) return BITBROWSER_DEFAULT_PORT;
  return port;
}

export function loadBitBrowserConfig() {
  const config = { ...DEFAULT_CONFIG };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const stored = JSON.parse(raw);
      if (typeof stored.enabled === "boolean") config.enabled = stored.enabled;
      if (stored.port) config.port = clampPort(stored.port);
      if (typeof stored.apiKey === "string") config.apiKey = stored.apiKey;
      if (typeof stored.windowId === "string") config.windowId = stored.windowId;
      if (typeof stored.windowName === "string") config.windowName = stored.windowName;
    }
  } catch {
    // A corrupted record falls back to defaults.
  }
  return config;
}

export function saveBitBrowserConfig(patch) {
  const config = { ...loadBitBrowserConfig(), ...patch };
  if (patch.port != null) config.port = clampPort(patch.port);
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Persistence is best effort; the in-memory config still drives this run.
  }
  return config;
}

/**
 * Lists the BitBrowser windows through the Rust command, so the loopback API
 * is never contacted from the WebView directly.
 */
export async function listBitBrowserWindows(port, apiKey) {
  if (!isTauriRuntime()) return [];
  const windows = await invoke("bitbrowser_list_windows", {
    port: clampPort(port),
    apiKey: apiKey || null,
  });
  return (windows || []).map((window) => ({
    id: window.id,
    seq: window.seq,
    name: window.name || window.id,
  }));
}

/**
 * Asks one BitBrowser window to open the creator URL (bridge fragment
 * included). The window must have the publish helper extension installed;
 * each window manages its own extension and granted folder.
 */
export async function openInBitBrowserWindow(config, url) {
  return invoke("bitbrowser_open_creator_page", {
    port: clampPort(config.port),
    apiKey: config.apiKey || null,
    windowId: config.windowId,
    url,
  });
}
