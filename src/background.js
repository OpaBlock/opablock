// OpaBlock — background worker.
//
// Privacy notes for reviewers:
//  * The only remote connection this extension can make is to FEED_HOST
//    (opablock.github.io), enforced by the manifest CSP. It downloads one
//    public, signed data file of YouTube fixes at most once a day. The request
//    carries no cookies, identifiers, referrer or browsing data, and the
//    feature can be switched off in settings ("Fast YouTube fixes").
//  * Settings live in chrome.storage.local only (never storage.sync).
//  * Network blocking happens inside the browser via declarativeNetRequest.
//    On Chrome/Edge the browser also counts blocked requests. Firefox has no
//    such API, so there OpaBlock counts requests the browser reports as
//    stopped, as a number per tab held in memory only; addresses are never
//    stored or sent.

import { compileFilters } from './lib/abp.js';
import { CosmeticEngine, selectorsToCss } from './lib/cosmetic.js';
import { FEED_URL, FEED_MAX_BYTES, parseFeed, verifyFeed } from './lib/feed.js';

const ALLOWLIST_RULE_ID = 1;
const CUSTOM_RULE_FIRST_ID = 1000;
const MAX_CUSTOM_RULES = 5000;

const YT_HOSTS = ['youtube.com', 'youtube-nocookie.com'];
const YT_MATCHES = YT_HOSTS.map((h) => `*://*.${h}/*`);
const YT_SCRIPT_IDS = ['opablock-yt-main', 'opablock-yt-bridge'];
const FEED_ALARM = 'opablock-feed';
const FEED_PERIOD_MIN = 24 * 60;

// Keys whose change requires re-applying rules (status keys are excluded).
const SETTINGS_KEYS = ['lists', 'allowlist', 'customFilters', 'youtube', 'feed', 'feedState', 'wallSites'];

const ICON_ON = { 16: '/icons/icon-16.png', 32: '/icons/icon-32.png', 48: '/icons/icon-48.png' };
const ICON_OFF = { 16: '/icons/icon-off-16.png', 32: '/icons/icon-off-32.png', 48: '/icons/icon-off-48.png' };

const loadJSON = (path) => fetch(chrome.runtime.getURL(path)).then((r) => r.json());

let metaPromise;
const getMeta = () => (metaPromise ??= loadJSON('rulesets/meta.json'));

export async function getSettings() {
  const meta = await getMeta();
  const s = await chrome.storage.local.get(['lists', 'allowlist', 'customFilters', 'youtube', 'feed', 'wallSites']);
  const lists = {};
  for (const l of meta.lists) lists[l.id] = s.lists?.[l.id] ?? l.defaultEnabled;
  return {
    lists,
    allowlist: s.allowlist ?? [],
    customFilters: s.customFilters ?? '',
    youtube: s.youtube ?? true,
    feed: s.feed ?? true,
    wallSites: s.wallSites ?? [],
  };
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

// ---------------------------------------------------------------- YouTube fixes feed

let bundledFeedPromise;

/** The newest valid fixes: the copy shipped in the extension or a verified download. */
async function getActiveFeed() {
  const bundled = await (bundledFeedPromise ??= fetch(chrome.runtime.getURL('rulesets/youtube-feed.json'))
    .then((r) => r.text()).then(parseFeed));
  const { feedState } = await chrome.storage.local.get('feedState');
  if (feedState?.text && feedState?.sig && (await verifyFeed(feedState.text, feedState.sig))) {
    try {
      const downloaded = parseFeed(feedState.text);
      if (downloaded.version > bundled.version) return { ...downloaded, source: 'download' };
    } catch { /* fall back to bundled */ }
  }
  return { ...bundled, source: 'bundled' };
}

async function fetchText(url) {
  const res = await fetch(url, { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const text = await res.text();
  if (text.length > FEED_MAX_BYTES) throw new Error('response too large');
  return text;
}

/** Download, verify and store the fixes feed. Sends nothing but the request itself. */
async function updateFeed() {
  const settings = await getSettings();
  if (!settings.feed || (!settings.youtube && !settings.lists.antiadblock)) return { status: 'off' };
  const status = { checkedAt: Date.now() };
  try {
    const [text, sig] = await Promise.all([fetchText(FEED_URL), fetchText(`${FEED_URL}.sig`)]);
    if (!(await verifyFeed(text, sig.trim()))) throw new Error('signature check failed');
    const feed = parseFeed(text);
    const active = await getActiveFeed();
    if (feed.version > active.version) {
      await chrome.storage.local.set({ feedState: { text, sig: sig.trim() } });
    }
    status.version = Math.max(feed.version, active.version);
  } catch (e) {
    status.error = String(e?.message ?? e);
  }
  await chrome.storage.local.set({ feedStatus: status });
  return status;
}

async function scheduleFeed(settings) {
  if (!chrome.alarms) return;
  if (!settings.feed || (!settings.youtube && !settings.lists.antiadblock)) {
    await chrome.alarms.clear(FEED_ALARM);
    return;
  }
  if (!(await chrome.alarms.get(FEED_ALARM))) {
    // Random first delay so installs don't all check at the same moment.
    chrome.alarms.create(FEED_ALARM, { delayInMinutes: 1 + Math.random() * 30, periodInMinutes: FEED_PERIOD_MIN });
  }
}

chrome.alarms?.onAlarm.addListener((alarm) => {
  if (alarm.name === FEED_ALARM) updateFeed().catch(console.error);
});

// ---------------------------------------------------------------- YouTube page scripts

async function syncYouTubeScripts(settings) {
  const registered = await chrome.scripting.getRegisteredContentScripts({ ids: YT_SCRIPT_IDS }).catch(() => []);
  if (registered.length) await chrome.scripting.unregisterContentScripts({ ids: registered.map((s) => s.id) });
  if (!settings.youtube) return;

  const paused = settings.allowlist.filter((a) => YT_HOSTS.some((h) => a === h || a.endsWith(`.${h}`)));
  const excludeMatches = paused.map((a) => `*://*.${a}/*`);
  const common = { matches: YT_MATCHES, runAt: 'document_start', allFrames: true, persistAcrossSessions: true };
  if (excludeMatches.length) common.excludeMatches = excludeMatches;
  await chrome.scripting.registerContentScripts([
    { ...common, id: 'opablock-yt-main', js: ['youtube/main.js'], world: 'MAIN' },
    { ...common, id: 'opablock-yt-bridge', js: ['youtube/bridge.js'] },
  ]);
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
    const feed = await getActiveFeed();
    if (settings.youtube) {
      stores.push({ specific: Object.fromEntries(YT_HOSTS.map((h) => [h, feed.youtube.hide])) });
    }
    const wallEnabled = !!settings.lists.antiadblock;
    if (wallEnabled) stores.push(compileFilters(feed.antiAdblock.hide).cosmetic);
    return {
      engine: new CosmeticEngine(stores),
      allowlist: settings.allowlist,
      wallEnabled,
      wallAlways: [...settings.wallSites, ...feed.antiAdblock.always],
    };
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

  // 3. YouTube module and fixes feed.
  await syncYouTubeScripts(settings).catch(console.error);
  await scheduleFeed(settings).catch(console.error);

  enginePromise = undefined;
  allowlistCache = settings.allowlist;
  await refreshAllIcons(settings.allowlist);
}

// ---------------------------------------------------------------- toolbar icon

async function setTabIcon(tabId, url, allowlist) {
  if (!/^https?:/.test(url || '')) return;
  try {
    await chrome.action.setIcon({ tabId, path: isAllowlisted(allowlist, url) ? ICON_OFF : ICON_ON });
  } catch { /* tab closed, or no toolbar (Android) */ }
}

async function refreshAllIcons(allowlist) {
  const tabs = await chrome.tabs.query({});
  await Promise.all(tabs.map((t) => setTabIcon(t.id, t.url, allowlist)));
}

chrome.tabs.onUpdated.addListener(async (tabId, info, tab) => {
  if (!info.url && info.status !== 'loading') return;
  if (info.status === 'loading') resetCount(tabId);
  const { allowlist } = await getSettings();
  setTabIcon(tabId, tab.url, allowlist);
});

// ---------------------------------------------------------------- blocked count (Firefox)

// Chrome/Edge count blocked requests natively (setExtensionActionOptions).
// Firefox lacks that API, so count requests it reports as aborted. Only a
// number per tab is kept, in memory; the request address is never stored.
const NATIVE_COUNT = typeof chrome.declarativeNetRequest.setExtensionActionOptions === 'function';
const counts = new Map();
const countQueue = new Map();
let allowlistCache = [];

function setBadge(tabId, n) {
  return chrome.action.setBadgeText({ tabId, text: n > 0 ? (n > 999 ? '999+' : String(n)) : '' }).catch(() => {});
}

function resetCount(tabId) {
  if (NATIVE_COUNT) return;
  counts.set(tabId, 0);
  setBadge(tabId, 0);
}

function bumpCount(tabId) {
  const prev = countQueue.get(tabId) ?? Promise.resolve();
  const next = prev.then(async () => {
    let n = counts.get(tabId);
    if (n === undefined) {
      // Worker was suspended: continue from the number already on the badge.
      n = parseInt(await chrome.action.getBadgeText({ tabId }).catch(() => ''), 10) || 0;
    }
    counts.set(tabId, n + 1);
    await setBadge(tabId, n + 1);
  });
  countQueue.set(tabId, next);
}

if (!NATIVE_COUNT && chrome.webRequest?.onErrorOccurred) {
  chrome.webRequest.onErrorOccurred.addListener((d) => {
    if (d.tabId < 0 || d.type === 'main_frame' || d.error !== 'NS_ERROR_ABORT') return;
    if (allowlistCache.length && isAllowlisted(allowlistCache, d.documentUrl || d.originUrl || '')) return;
    bumpCount(d.tabId);
  }, { urls: ['http://*/*', 'https://*/*'] });
  chrome.tabs.onRemoved.addListener((tabId) => { counts.delete(tabId); countQueue.delete(tabId); });
}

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
  const { engine, allowlist, wallEnabled, wallAlways } = await getEngine();
  if (isAllowlisted(allowlist, sender.tab.url || sender.url)) return { active: false };
  const host = new URL(sender.url).hostname.toLowerCase();
  const frameId = sender.frameId ?? 0;

  if (msg.type === 'cosmetic:init') {
    const res = engine.forHost(host);
    await inject(tabId, frameId, res.selectors);
    let wall = 'off';
    if (wallEnabled) wall = isAllowlisted(wallAlways, sender.url) ? 'always' : 'auto';
    return { active: res.active, generic: res.generic, wall };
  }
  if (msg.type === 'cosmetic:tokens' && Array.isArray(msg.tokens)) {
    const tokens = msg.tokens.filter((t) => typeof t === 'string' && t.length < 256).slice(0, 5000);
    await inject(tabId, frameId, engine.forTokens(host, tokens));
    return { ok: true };
  }
  if (msg.type === 'youtube:config') {
    const { youtube } = await getActiveFeed();
    return { prune: youtube.prune };
  }
  return { error: 'unknown message' };
}

const isExtensionPage = (sender) => (sender.url || '').startsWith(chrome.runtime.getURL(''));

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || !msg || typeof msg.type !== 'string') return false;
  if (msg.type.startsWith('cosmetic:') || msg.type === 'youtube:config') {
    handleContentMessage(msg, sender).then(sendResponse, (e) => sendResponse({ error: String(e) }));
    return true;
  }
  if (msg.type === 'feed:check' && isExtensionPage(sender)) {
    updateFeed().then(sendResponse, (e) => sendResponse({ error: String(e) }));
    return true;
  }
  if (msg.type === 'feed:info' && isExtensionPage(sender)) {
    Promise.all([getActiveFeed(), chrome.storage.local.get('feedStatus')])
      .then(([feed, { feedStatus }]) => sendResponse({ version: feed.version, source: feed.source, status: feedStatus ?? null }),
        (e) => sendResponse({ error: String(e) }));
    return true;
  }
  return false;
});

// ---------------------------------------------------------------- lifecycle

// Settings are written by the popup/options pages; react to relevant changes.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !SETTINGS_KEYS.some((k) => k in changes)) return;
  applySettings().catch(console.error);
  if (('feed' in changes && changes.feed.newValue !== false) || ('youtube' in changes && changes.youtube.newValue !== false)) {
    updateFeed().catch(console.error);
  }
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
