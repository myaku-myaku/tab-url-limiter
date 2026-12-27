const DEFAULT_SETTINGS = {
  enabled: true,
  maxTabs: 1,
  matchMode: "ignoreHash",
  scope: "all",
  switchTarget: "recent",
  excludePatterns: ""
};

const elements = {
  enabled: document.getElementById("enabled"),
  maxTabs: document.getElementById("maxTabs"),
  matchMode: document.getElementById("matchMode"),
  scope: document.getElementById("scope"),
  switchTarget: document.getElementById("switchTarget"),
  excludePatterns: document.getElementById("excludePatterns"),
  status: document.getElementById("status")
};

let statusTimer = null;

function showStatus(message) {
  elements.status.textContent = message;
  if (statusTimer) clearTimeout(statusTimer);
  statusTimer = setTimeout(() => {
    elements.status.textContent = "";
  }, 1500);
}

function sanitizeMaxTabs(value) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < 1) return 1;
  return Math.min(parsed, 50);
}

async function loadSettings() {
  const settings = await chrome.storage.local.get(DEFAULT_SETTINGS);
  elements.enabled.checked = Boolean(settings.enabled);
  elements.maxTabs.value = sanitizeMaxTabs(settings.maxTabs);
  elements.matchMode.value = settings.matchMode;
  elements.scope.value = settings.scope;
  elements.switchTarget.value = settings.switchTarget;
  elements.excludePatterns.value = settings.excludePatterns || "";
}

async function saveSettings() {
  const maxTabs = sanitizeMaxTabs(elements.maxTabs.value);
  elements.maxTabs.value = maxTabs;

  await chrome.storage.local.set({
    enabled: elements.enabled.checked,
    maxTabs,
    matchMode: elements.matchMode.value,
    scope: elements.scope.value,
    switchTarget: elements.switchTarget.value,
    excludePatterns: elements.excludePatterns.value
  });

  showStatus("保存しました");
}

Object.values(elements).forEach((el) => {
  if (!el || el === elements.status) return;
  const eventName = el.tagName === "TEXTAREA" || el.type === "number" ? "input" : "change";
  el.addEventListener(eventName, saveSettings);
});

loadSettings();
