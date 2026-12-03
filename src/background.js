// OpaBlock — background service worker.
//
// Privacy notes for reviewers:
//  * This file never calls fetch()/XMLHttpRequest/WebSocket to any remote host.
//    The only fetch() below loads files bundled inside the extension, and the
//    manifest CSP (connect-src 'self') makes any other connection impossible.
//  * Settings live in chrome.storage.local only (never storage.sync).
//  * Network blocking happens inside the browser via declarativeNetRequest;
//    OpaBlock never sees the URLs you visit or the requests it blocks.

import { compileFilters } from './lib/abp.js';
import { CosmeticEngine, selectorsToCss } from './lib/cosmetic.js';

const ALLOWLIST_RULE_ID = 1;
const CUSTOM_RULE_FIRST_ID = 1000;
const MAX_CUSTOM_RULES = 5000;

const ICON_ON = { 16: '/icons/icon-16.png', 32: '/icons/icon-32.png', 48: '/icons/icon-48.png' };
const ICON_OFF = { 16: '/icons/icon-off-16.png', 32: '/icons/icon-off-32.png', 48: '/icons/icon-off-48.png' };

const loadJSON = (path) => fetch(chrome.runtime.getURL(path)).then((r) => r.json());

let metaPromise;
const getMeta = () => (metaPromise ??= loadJSON('rulesets/meta.json'));

export async function getSettings() {
  const meta = await getMeta();
  const s = await chrome.storage.local.get(['lists', 'allowlist', 'customFilters']);
  const lists = {};
  for (const l of meta.lists) lists[l.id] = s.lists?.[l.id] ?? l.defaultEnabled;
  return { lists, allowlist: s.allowlist ?? [], customFilters: s.customFilters ?? '' };
}

// ---------------------------------------------------------------- allowlist

export function normalizeHost(host) {
  return String(host || '').toLowerCase().replace(/^www\./, '');
}

function isAllowlisted(allowlist, url) {
  let host;
  try { host = new URL(url).hostname.toLowerCase(); } catch { return false; }
  return allowlist.some((a) => host === a || host.endsWith(`.${a}`));
}

// ---------------------------------------------------------------- cosmetic engine

let enginePromise;
function getEngine() {
  return (enginePromise ??= (async () => {
    const [meta, settings] = await Promise.all([getMeta(), getSettings()]);
    const stores = await Promise.all(
      meta.lists.filter((l) => settings.lists[l.id]).map((l) => loadJSON(`rulesets/${l.id}.cosmetic.json`)),
    );
    if (settings.customFilters) stores.push(compileFilters(settings.customFilters.split('\n')).cosmetic);
    return { engine: new CosmeticEngine(stores), allowlist: settings.allowlist };
  })());
}

// ---------------------------------------------------------------- apply settings

async function applySettings() {
  const meta = await getMeta();
  const settings = await getSettings();

  // 1. Static rulesets (filter lists).
  const enabledNow = new Set(await chrome.declarativeNetRequest.getEnabledRulesets());
  const enable = [];
  const disable = [];
  for (const l of meta.lists) {
    if (settings.lists[l.id] && !enabledNow.has(l.id)) enable.push(l.id);
    if (!settings.lists[l.id] && enabledNow.has(l.id)) disable.push(l.id);
  }
  if (enable.length || disable.length) {
    await chrome.declarativeNetRequest.updateEnabledRulesets({ enableRulesetIds: enable, disableRulesetIds: disable });
  }

  // 2. Dynamic rules: site allowlist + custom filters.
  const existing = await chrome.declarativeNetRequest.getDynamicRules();
  const addRules = [];
  if (settings.allowlist.length) {
    addRules.push({
      id: ALLOWLIST_RULE_ID,
      priority: 100000,
      action: { type: 'allowAllRequests' },
      condition: { requestDomains: settings.allowlist, resourceTypes: ['main_frame', 'sub_frame'] },
    });
  }
  const custom = compileFilters(settings.customFilters.split('\n'), { firstRuleId: CUSTOM_RULE_FIRST_ID });
  addRules.push(...custom.rules.slice(0, MAX_CUSTOM_RULES));
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: existing.map((r) => r.id),
    addRules,
  });

  enginePromise = undefined;
  await refreshAllIcons(settings.allowlist);
}

// ---------------------------------------------------------------- toolbar icon

async function setTabIcon(tabId, url, allowlist) {
  if (!/^https?:/.test(url || '')) return;
  try {
    await chrome.action.setIcon({ tabId, path: isAllowlisted(allowlist, url) ? ICON_OFF : ICON_ON });
  } catch { /* tab closed */ }
}

async function refreshAllIcons(allowlist) {
  const tabs = await chrome.tabs.query({});
  await Promise.all(tabs.map((t) => setTabIcon(t.id, t.url, allowlist)));
}

chrome.tabs.onUpdated.addListener(async (tabId, info, tab) => {
  if (!info.url && info.status !== 'loading') return;
  const { allowlist } = await getSettings();
  setTabIcon(tabId, tab.url, allowlist);
});

// ---------------------------------------------------------------- messages

async function inject(tabId, frameId, selectors) {
  if (!selectors.length) return;
  await chrome.scripting.insertCSS({
    target: { tabId, frameIds: [frameId] },
    css: selectorsToCss(selectors),
    origin: 'USER', // user-origin styles cannot be overridden by the page
  });
}

async function handleContentMessage(msg, sender) {
  const tabId = sender.tab?.id;
  if (tabId == null || !/^https?:/.test(sender.url || '')) return { active: false };
  const { engine, allowlist } = await getEngine();
  if (isAllowlisted(allowlist, sender.tab.url || sender.url)) return { active: false };
  const host = new URL(sender.url).hostname.toLowerCase();
  const frameId = sender.frameId ?? 0;

  if (msg.type === 'cosmetic:init') {
    const res = engine.forHost(host);
    await inject(tabId, frameId, res.selectors);
    return { active: res.active, generic: res.generic };
  }
  if (msg.type === 'cosmetic:tokens' && Array.isArray(msg.tokens)) {
    const tokens = msg.tokens.filter((t) => typeof t === 'string' && t.length < 256).slice(0, 5000);
    await inject(tabId, frameId, engine.forTokens(host, tokens));
    return { ok: true };
  }
  return { error: 'unknown message' };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || !msg || typeof msg.type !== 'string') return false;
  if (msg.type.startsWith('cosmetic:')) {
    handleContentMessage(msg, sender).then(sendResponse, (e) => sendResponse({ error: String(e) }));
    return true;
  }
  return false;
});

// ---------------------------------------------------------------- lifecycle

// Settings are written by the popup/options pages; react to every change.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local') applySettings().catch(console.error);
});

async function init() {
  try {
    await chrome.declarativeNetRequest.setExtensionActionOptions?.({ displayActionCountAsBadgeText: true });
  } catch { /* not supported in this browser */ }
  try { await chrome.action.setBadgeBackgroundColor({ color: '#7C5CFF' }); } catch { /* ignore */ }
  await applySettings();
}

chrome.runtime.onInstalled.addListener((details) => {
  init().catch(console.error);
  if (details.reason === 'install') chrome.runtime.openOptionsPage?.();
});
chrome.runtime.onStartup.addListener(() => init().catch(console.error));
