// OpaBlock — settings page. Everything here reads and writes
// chrome.storage.local; the background worker reacts to changes.

import { compileFilters, toASCIIHost } from '../lib/abp.js';

const $ = (id) => document.getElementById(id);
const store = chrome.storage.local;
let meta;

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

// ---------------------------------------------------------------- filter lists

async function renderLists() {
  const { lists = {} } = await store.get('lists');
  const enabled = (l) => lists[l.id] ?? l.defaultEnabled;
  $('list-rows').replaceChildren(...meta.lists.map((l) => {
    const input = el('input', { type: 'checkbox', checked: enabled(l) });
    input.setAttribute('role', 'switch');
    input.setAttribute('aria-label', l.name);
    input.addEventListener('change', async () => {
      const { lists: cur = {} } = await store.get('lists');
      await store.set({ lists: { ...cur, [l.id]: input.checked } });
    });
    const metaRow = [`${l.networkRules.toLocaleString()} block`, `${l.cosmeticFilters.toLocaleString()} hide`];
    if (l.version) metaRow.push(`v${l.version}`);
    return el('div', { className: 'row' },
      el('div', {},
        el('div', { className: 'title', textContent: l.name }),
        el('div', { className: 'desc', textContent: l.description }),
        el('div', { className: 'meta' }, ...metaRow.map((t) => el('span', { textContent: t })))),
      el('label', { className: 'toggle' }, input, el('span', { className: 'track' })));
  }));
  const on = meta.lists.filter(enabled);
  $('stat-rules').textContent = on.reduce((n, l) => n + l.networkRules, 0).toLocaleString();
  $('stat-hiding').textContent = on.reduce((n, l) => n + l.cosmeticFilters, 0).toLocaleString();
}

// ---------------------------------------------------------------- YouTube

function timeAgo(ms) {
  const min = Math.round((Date.now() - ms) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
}

async function renderYouTube() {
  const { youtube = true, feed = true } = await store.get(['youtube', 'feed']);
  $('yt-toggle').checked = youtube;
  $('feed-toggle').checked = feed;
  $('feed-toggle').disabled = !youtube;
  $('feed-check').disabled = !youtube || !feed;
  const live = youtube && feed;
  $('stat-servers').textContent = live ? '1' : '0';
  $('stat-servers-label').textContent = live ? 'Servers · download only' : 'Servers contacted';
  $('spec-network').replaceChildren(...(live
    ? ['One read-only daily download from ', el('code', { textContent: 'opablock.github.io' }),
      ', sending nothing about you. Everything else is blocked by the security policy']
    : ['None. The security policy blocks every connection; fast YouTube fixes are off']));

  const info = await chrome.runtime.sendMessage({ type: 'feed:info' }).catch(() => null);
  if (!info || info.error) { $('feed-info').textContent = ''; return; }
  const parts = [`Fixes v${info.version} (${info.source === 'download' ? 'downloaded' : 'built in'})`];
  if (info.status?.checkedAt) parts.push(`checked ${timeAgo(info.status.checkedAt)}`);
  if (info.status?.error) parts.push(`last check failed: ${info.status.error}`);
  $('feed-info').textContent = parts.join(' · ');
}

$('yt-toggle').addEventListener('change', (e) => store.set({ youtube: e.target.checked }));
$('feed-toggle').addEventListener('change', (e) => store.set({ feed: e.target.checked }));
$('feed-check').addEventListener('click', async () => {
  $('feed-check').disabled = true;
  $('feed-info').textContent = 'Checking…';
  await chrome.runtime.sendMessage({ type: 'feed:check' }).catch(() => null);
  await renderYouTube();
});

// ---------------------------------------------------------------- wall sites

async function renderWallSites() {
  const { wallSites = [] } = await store.get('wallSites');
  $('wallsites').replaceChildren(...wallSites.map((host) => {
    const rm = el('button', { type: 'button', textContent: '×', title: `Stop always removing walls on ${host}` });
    rm.setAttribute('aria-label', `Remove ${host}`);
    rm.addEventListener('click', async () => {
      const { wallSites: cur = [] } = await store.get('wallSites');
      await store.set({ wallSites: cur.filter((h) => h !== host) });
    });
    return el('li', {}, el('span', { textContent: host }), rm);
  }));
  $('wall-empty').hidden = wallSites.length > 0;
}

// ---------------------------------------------------------------- allowlist

async function renderAllowlist() {
  const { allowlist = [] } = await store.get('allowlist');
  const ul = $('allowlist');
  ul.replaceChildren(...allowlist.map((host) => {
    const rm = el('button', { type: 'button', textContent: '×', title: `Turn blocking back on for ${host}` });
    rm.setAttribute('aria-label', `Resume blocking on ${host}`);
    rm.addEventListener('click', async () => {
      const { allowlist: cur = [] } = await store.get('allowlist');
      await store.set({ allowlist: cur.filter((h) => h !== host) });
    });
    return el('li', {}, el('span', { textContent: host }), rm);
  }));
  $('allow-empty').hidden = allowlist.length > 0;
  $('stat-paused').textContent = allowlist.length;
}

function parseSiteInput(value) {
  let v = value.trim();
  if (!v) return null;
  try { if (/^[a-z]+:\/\//i.test(v)) v = new URL(v).hostname; } catch { return null; }
  v = v.replace(/\/.*$/, '').replace(/^www\./i, '');
  return toASCIIHost(v);
}

$('allow-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const host = parseSiteInput($('allow-input').value);
  if (!host || !host.includes('.')) {
    $('allow-error').textContent = 'Enter a site such as example.com';
    return;
  }
  $('allow-error').textContent = '';
  const { allowlist = [] } = await store.get('allowlist');
  await store.set({ allowlist: [...new Set([...allowlist, host])].sort() });
  $('allow-input').value = '';
});

// ---------------------------------------------------------------- custom filters

function describe(text) {
  const { rules, cosmetic, unsupportedLines } = compileFilters(text.split('\n'), { firstRuleId: 1000 });
  const hiding = cosmetic.always.length
    + Object.values(cosmetic.tokens).flat().length
    + Object.values(cosmetic.specific).flat().length;
  return { network: rules.length, hiding, unsupportedLines };
}

async function loadCustom() {
  const { customFilters = '' } = await store.get('customFilters');
  $('custom-text').value = customFilters;
}

$('custom-save').addEventListener('click', async () => {
  const text = $('custom-text').value.replace(/\r/g, '');
  const { network, hiding, unsupportedLines } = describe(text);
  if (network > 5000) {
    $('custom-status').textContent = `Too many blocking rules (${network}); the limit is 5,000.`;
    return;
  }
  await store.set({ customFilters: text });
  $('custom-status').textContent = `Applied: ${network} blocking, ${hiding} hiding rules.`
    + (unsupportedLines.length ? ` ${unsupportedLines.length} line(s) skipped:` : '');
  $('custom-problems').replaceChildren(...unsupportedLines.slice(0, 50).map(({ line, reason }) => (
    el('li', {}, el('code', { textContent: line }), ` ${reason}`))));
});

// ---------------------------------------------------------------- backup

$('export').addEventListener('click', async () => {
  const data = await store.get(['lists', 'allowlist', 'customFilters', 'youtube', 'feed', 'wallSites']);
  const blob = new Blob([JSON.stringify({ opablock: 1, ...data }, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  el('a', { href: url, download: 'opablock-settings.json' }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

$('import').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (data.opablock !== 1) throw new Error('not an OpaBlock settings file');
    const next = {};
    if (data.lists && typeof data.lists === 'object') {
      next.lists = Object.fromEntries(Object.entries(data.lists).filter(([, v]) => typeof v === 'boolean'));
    }
    if (Array.isArray(data.allowlist)) next.allowlist = data.allowlist.map(toASCIIHost).filter(Boolean);
    if (Array.isArray(data.wallSites)) next.wallSites = data.wallSites.map(toASCIIHost).filter(Boolean);
    if (typeof data.customFilters === 'string') next.customFilters = data.customFilters;
    if (typeof data.youtube === 'boolean') next.youtube = data.youtube;
    if (typeof data.feed === 'boolean') next.feed = data.feed;
    await store.set(next);
    await loadCustom();
    $('backup-status').textContent = 'Settings restored.';
  } catch (err) {
    $('backup-status').textContent = `Could not import: ${err.message}`;
  }
});

// ---------------------------------------------------------------- init

async function main() {
  $('version').textContent = `Active · v${chrome.runtime.getManifest().version}`;
  meta = await fetch('/rulesets/meta.json').then((r) => r.json());

  const perm = { origins: ['<all_urls>'] };
  if (!(await chrome.permissions.contains(perm))) {
    $('perm').hidden = false;
    $('grant').addEventListener('click', async () => {
      if (await chrome.permissions.request(perm)) $('perm').hidden = true;
    });
  }

  await Promise.all([renderLists(), renderAllowlist(), loadCustom(), renderYouTube(), renderWallSites()]);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.allowlist) renderAllowlist();
    if (changes.wallSites) renderWallSites();
    if (changes.lists) renderLists();
    if (changes.youtube || changes.feed || changes.feedState || changes.feedStatus) renderYouTube();
  });
}

main();
