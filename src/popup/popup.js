// OpaBlock — toolbar popup.
// Reads the active tab's hostname to show the per-site power switch. The switch
// only writes to chrome.storage.local; the background worker applies it.

const $ = (id) => document.getElementById(id);
const normalizeHost = (h) => String(h || '').toLowerCase().replace(/^www\./, '');
const covers = (a, host) => host === a || host.endsWith(`.${a}`);

function render(on) {
  $('power').setAttribute('aria-pressed', String(on));
  $('power').setAttribute('aria-label', on ? 'Turn off blocking on this site' : 'Turn on blocking on this site');
  $('power-state').textContent = on ? 'Protected' : 'Paused on this site';
  $('status-text').textContent = on ? 'Shields active' : 'Shields down';
  document.body.classList.toggle('off', !on);
}

async function showBlockedCount(tabId) {
  // Uses the activeTab grant, so OpaBlock needs no "read browsing history" permission.
  try {
    const { rulesMatchedInfo } = await chrome.declarativeNetRequest.getMatchedRules({ tabId });
    const meta = await fetch('/rulesets/meta.json').then((r) => r.json());
    const allowIds = new Map(meta.lists.map((l) => [l.id, new Set(l.allowRuleIds)]));
    const blocked = rulesMatchedInfo.filter(({ rule }) => (rule.rulesetId === '_dynamic'
      ? rule.ruleId >= 1000 // custom filters (id 1 is the site allowlist)
      : !allowIds.get(rule.rulesetId)?.has(rule.ruleId)));
    $('count').textContent = blocked.length.toLocaleString();
    $('readout').hidden = false;
  } catch {
    // Firefox: no getMatchedRules. The background keeps the count on the badge.
    try {
      const text = await chrome.action.getBadgeText({ tabId });
      $('count').textContent = (parseInt(text, 10) || 0).toLocaleString();
      $('readout').hidden = false;
    } catch { /* no count available */ }
  }
}

// The tab the user is looking at. On desktop this is the active tab of the
// popup's window; on Firefox for Android the popup may be its own view, so
// fall back to any active web tab.
async function findActiveTab() {
  const isWeb = (t) => /^https?:/.test(t?.url || '');
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || isWeb(tab) || !tab.url?.startsWith(location.origin)) return tab;
  const active = await chrome.tabs.query({ active: true });
  return active.find(isWeb) ?? tab;
}

// "Please disable your ad blocker" walls: manual removal and per-site always-on.
async function setupWallTools(tab, host) {
  const { lists = {}, wallSites = [] } = await chrome.storage.local.get(['lists', 'wallSites']);
  if (lists.antiadblock === false) return; // "Ad-blocker warnings" turned off in settings
  $('wall-tools').hidden = false;

  const always = $('wall-always');
  always.checked = wallSites.some((a) => covers(a, host));

  const zap = async () => {
    $('zap-result').textContent = '';
    try {
      const res = await chrome.tabs.sendMessage(tab.id, { type: 'wall:zap' }, { frameId: 0 });
      $('zap-result').textContent = res?.removed
        ? `Removed ${res.removed} overlay${res.removed > 1 ? 's' : ''}.`
        : 'No wall found on this page.';
    } catch {
      $('zap-result').textContent = 'Reload the page, then try again.';
    }
  };
  $('zap').addEventListener('click', zap);

  always.addEventListener('change', async () => {
    const { wallSites: cur = [] } = await chrome.storage.local.get('wallSites');
    const next = always.checked
      ? [...new Set([...cur, host])].sort()
      : cur.filter((a) => !covers(a, host));
    await chrome.storage.local.set({ wallSites: next });
    if (always.checked) zap();
  });
}

async function main() {
  $('settings').addEventListener('click', () => { chrome.runtime.openOptionsPage(); window.close(); });

  // Firefox lets users withhold site access; element hiding needs it.
  const perm = { origins: ['<all_urls>'] };
  if (!(await chrome.permissions.contains(perm))) {
    $('perm').hidden = false;
    $('grant').addEventListener('click', async () => {
      if (await chrome.permissions.request(perm)) $('perm').hidden = true;
    });
  }

  const tab = await findActiveTab();
  let url;
  try { url = new URL(tab?.url ?? ''); } catch { /* no url */ }

  if (!url || !/^https?:$/.test(url.protocol)) {
    $('host').textContent = 'System page';
    $('power').disabled = true;
    $('power').setAttribute('aria-pressed', 'false');
    $('power-state').textContent = 'Standby';
    $('status-text').textContent = 'Standby';
    document.body.classList.add('off');
    $('hint').textContent = 'OpaBlock does not run on browser pages.';
    return;
  }

  const host = normalizeHost(url.hostname);
  $('host').textContent = host;

  const { allowlist = [] } = await chrome.storage.local.get('allowlist');
  const covering = allowlist.find((a) => covers(a, host));
  let on = !covering;
  render(on);
  if (covering && covering !== host) $('hint').textContent = `Paused for all of ${covering}`;
  if (on) {
    showBlockedCount(tab.id);
    setupWallTools(tab, host);
  }

  $('power').addEventListener('click', async () => {
    on = !on;
    render(on);
    $('readout').hidden = true;
    const { allowlist: current = [] } = await chrome.storage.local.get('allowlist');
    const next = on ? current.filter((a) => !covers(a, host)) : [...new Set([...current, host])].sort();
    await chrome.storage.local.set({ allowlist: next });
    $('hint').textContent = 'Reloading page…';
    // Give the background worker a moment to update the blocking rules.
    setTimeout(() => { chrome.tabs.reload(tab.id); window.close(); }, 450);
  });
}

main();
