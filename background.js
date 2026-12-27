const DEFAULT_SETTINGS = {
  enabled: true,
  maxTabs: 1,
  matchMode: "ignoreHash",
  scope: "all",
  switchTarget: "recent",
  excludePatterns: ""
};

const closingTabIds = new Set();

async function getSettings() {
  const stored = await chrome.storage.local.get(DEFAULT_SETTINGS);
  const maxTabs = Number.parseInt(stored.maxTabs, 10);
  return {
    ...DEFAULT_SETTINGS,
    ...stored,
    maxTabs: Number.isFinite(maxTabs) && maxTabs >= 1 ? Math.min(maxTabs, 50) : DEFAULT_SETTINGS.maxTabs
  };
}

function isTargetScheme(rawUrl) {
  return typeof rawUrl === "string" && (rawUrl.startsWith("http://") || rawUrl.startsWith("https://"));
}

function normalizeUrl(rawUrl, matchMode) {
  try {
    const url = new URL(rawUrl);
    if (matchMode === "exact") {
      return url.href;
    }
    if (matchMode === "ignoreHash") {
      url.hash = "";
      return url.href;
    }
    if (matchMode === "ignoreQuery") {
      url.search = "";
      url.hash = "";
      return url.href;
    }
    return url.href;
  } catch {
    return rawUrl;
  }
}

function isExcluded(rawUrl, excludePatterns) {
  if (!excludePatterns) return false;
  const lines = excludePatterns
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"));

  return lines.some((pattern) => rawUrl.includes(pattern));
}

function pickExistingTab(existingTabs, switchTarget) {
  if (existingTabs.length === 0) return null;
  const sorted = [...existingTabs];
  if (switchTarget === "oldest") {
    sorted.sort((a, b) => (a.id ?? 0) - (b.id ?? 0));
  } else {
    sorted.sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0));
  }
  return sorted[0];
}

async function enforceLimitForTab(tabId, candidateUrl) {
  if (!tabId || closingTabIds.has(tabId)) return;
  if (!isTargetScheme(candidateUrl)) return;

  const settings = await getSettings();
  if (!settings.enabled) return;
  if (isExcluded(candidateUrl, settings.excludePatterns)) return;

  let currentTab;
  try {
    currentTab = await chrome.tabs.get(tabId);
  } catch {
    return;
  }

  const currentUrl = currentTab.url || currentTab.pendingUrl || candidateUrl;
  if (!isTargetScheme(currentUrl)) return;
  if (isExcluded(currentUrl, settings.excludePatterns)) return;

  const targetKey = normalizeUrl(currentUrl, settings.matchMode);
  const queryInfo = settings.scope === "window" ? { windowId: currentTab.windowId } : {};
  const allTabs = await chrome.tabs.query(queryInfo);

  const matchingTabs = allTabs.filter((tab) => {
    if (closingTabIds.has(tab.id)) return false;
    const url = tab.url || tab.pendingUrl || "";
    if (!isTargetScheme(url)) return false;
    return normalizeUrl(url, settings.matchMode) === targetKey;
  });

  if (matchingTabs.length <= settings.maxTabs) return;

  const existingTabs = matchingTabs.filter((tab) => tab.id !== tabId);
  const destination = pickExistingTab(existingTabs, settings.switchTarget);
  if (!destination) return;

  closingTabIds.add(tabId);
  try {
    await chrome.tabs.update(destination.id, { active: true });
    if (destination.windowId !== undefined && destination.windowId !== currentTab.windowId) {
      await chrome.windows.update(destination.windowId, { focused: true });
    }
    await chrome.tabs.remove(tabId);
  } catch {
    // タブが既に閉じられている等の競合は無視する
  } finally {
    setTimeout(() => closingTabIds.delete(tabId), 1000);
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  const existing = await chrome.storage.local.get(null);
  const merged = { ...DEFAULT_SETTINGS, ...existing };
  await chrome.storage.local.set(merged);
});

// 新しく開かれ、まだ最初のページを読み込み終えていないタブのID。
// Service Worker が停止しても失われないよう storage.session にも保存する。
const newTabIds = new Set();
const newTabsReady = chrome.storage.session.get({ newTabIds: [] }).then((stored) => {
  stored.newTabIds.forEach((id) => newTabIds.add(id));
});

function saveNewTabIds() {
  return chrome.storage.session.set({ newTabIds: [...newTabIds] });
}

async function forgetNewTab(tabId) {
  await newTabsReady;
  if (newTabIds.delete(tabId)) await saveNewTabIds();
}

chrome.tabs.onCreated.addListener(async (tab) => {
  if (!tab.id) return;
  await newTabsReady;
  newTabIds.add(tab.id);
  saveNewTabIds();
  const url = tab.pendingUrl || tab.url;
  if (url) enforceLimitForTab(tab.id, url);
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  await newTabsReady;
  // 既存タブでのページ移動や再読み込みは対象外
  if (!newTabIds.has(tabId)) return;

  const url = changeInfo.url || tab.url || tab.pendingUrl;
  if (changeInfo.url || changeInfo.status === "loading") {
    await enforceLimitForTab(tabId, url);
  }
  // 最初のWebページを読み込み終えたら、以後は既存タブとして扱う
  if (changeInfo.status === "complete" && isTargetScheme(tab.url)) {
    await forgetNewTab(tabId);
  }
});

chrome.tabs.onRemoved.addListener(forgetNewTab);
