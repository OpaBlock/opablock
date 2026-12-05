// Builds the extension for every browser into dist/<target>/.
//
//   node scripts/build.mjs            build all targets
//   node scripts/build.mjs --zip      also write dist/opablock-<target>-<version>.zip
//
// Filter lists are read from filters/ (downloaded by `npm run fetch-lists`),
// compiled to declarativeNetRequest rulesets and cosmetic stores, and bundled.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileFilters } from '../src/lib/abp.js';
import { renderLogo, encodePNG } from './lib/icons.mjs';
import { validateRules } from './lib/validate.mjs';
import { zipDirectory } from './lib/zip.mjs';
import { FEED_HOST, parseFeed, verifyFeed } from '../src/lib/feed.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'src');
const DIST = path.join(ROOT, 'dist');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const lists = JSON.parse(fs.readFileSync(path.join(ROOT, 'filters', 'lists.json'), 'utf8'));

// Chrome guarantees every extension 30,000 enabled static rules; beyond that
// it draws from a pool shared with other extensions.
const CHROME_GUARANTEED_RULES = 30000;
const ICON_SIZES = [16, 32, 48, 96, 128];

const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self'",
  // The extension can reach nothing but its own files and the signed fixes feed.
  `connect-src 'self' ${FEED_HOST}`,
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

function manifest(target, rulesets) {
  const icons = Object.fromEntries(ICON_SIZES.map((s) => [s, `icons/icon-${s}.png`]));
  const m = {
    manifest_version: 3,
    name: 'OpaBlock',
    version: pkg.version,
    description: 'Fast, private ad and tracker blocker. No telemetry, no tracking, nothing about you leaves your browser.',
    icons,
    action: {
      default_title: 'OpaBlock',
      default_popup: 'popup/popup.html',
      default_icon: { 16: 'icons/icon-16.png', 32: 'icons/icon-32.png', 48: 'icons/icon-48.png' },
    },
    background: { service_worker: 'background.js', type: 'module' },
    permissions: ['declarativeNetRequest', 'storage', 'scripting', 'activeTab', 'alarms'],
    host_permissions: ['<all_urls>'],
    content_scripts: [{
      matches: ['http://*/*', 'https://*/*'],
      js: ['wall.js', 'content.js'],
      run_at: 'document_start',
      all_frames: true,
    }],
    declarative_net_request: {
      rule_resources: rulesets.map((r) => ({ id: r.id, enabled: r.defaultEnabled, path: `rulesets/${r.id}.json` })),
    },
    options_ui: { page: 'options/options.html', open_in_tab: true },
    content_security_policy: { extension_pages: CSP },
  };
  if (target === 'chrome') {
    m.minimum_chrome_version = '120';
  }
  if (target === 'firefox') {
    m.background = { scripts: ['background.js'], type: 'module' };
    // Firefox has no API to count blocked requests; observe aborted ones instead.
    m.permissions.push('webRequest');
    m.browser_specific_settings = {
      gecko: {
        id: pkg.opablock.geckoId,
        strict_min_version: '128.0',
        data_collection_permissions: { required: ['none'] },
      },
      gecko_android: { strict_min_version: '128.0' },
    };
  }
  return m;
}

function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    const a = path.join(from, e.name);
    const b = path.join(to, e.name);
    if (e.isDirectory()) copyDir(a, b);
    else fs.copyFileSync(a, b);
  }
}

function listVersion(text) {
  return text.match(/^!\s*Version:\s*(\S+)/m)?.[1] ?? null;
}

// ------------------------------------------------------------------ compile

const compiled = [];
let failed = false;
for (const list of lists) {
  const file = path.join(ROOT, 'filters', list.file);
  if (!fs.existsSync(file)) {
    console.error(`Missing ${path.relative(ROOT, file)}. Run "npm run fetch-lists" first.`);
    process.exit(1);
  }
  const text = fs.readFileSync(file, 'utf8');
  const { rules, cosmetic, stats } = compileFilters(text.split(/\r?\n/));
  const errors = validateRules(rules);
  if (errors.length) {
    failed = true;
    console.error(`${list.id}: ${errors.length} invalid rules\n  ${errors.slice(0, 10).join('\n  ')}`);
  }
  const cosmeticCount = cosmetic.always.length
    + Object.values(cosmetic.tokens).reduce((n, a) => n + a.length, 0)
    + Object.values(cosmetic.specific).reduce((n, a) => n + a.length, 0);
  compiled.push({ list, rules, cosmetic, stats, cosmeticCount, version: listVersion(text) });
}
if (failed) process.exit(1);

const meta = {
  generated: pkg.version,
  lists: compiled.map(({ list, rules, cosmeticCount, version }) => ({
    id: list.id,
    name: list.name,
    description: list.description,
    defaultEnabled: list.defaultEnabled,
    homepage: list.homepage,
    license: list.license,
    version,
    networkRules: rules.length,
    cosmeticFilters: cosmeticCount,
    allowRuleIds: rules.filter((r) => r.action.type !== 'block').map((r) => r.id),
  })),
};

// ------------------------------------------------------------------ fixes feed

const feedFile = path.join(ROOT, 'docs', 'feed', 'youtube.json');
const feedText = fs.readFileSync(feedFile, 'utf8');
const feedSig = fs.existsSync(`${feedFile}.sig`) ? fs.readFileSync(`${feedFile}.sig`, 'utf8').trim() : '';
const feed = parseFeed(feedText);
if (!(await verifyFeed(feedText, feedSig))) {
  console.error('docs/feed/youtube.json is not signed by the key in src/lib/feed-key.js. Run "npm run feed:sign".');
  process.exit(1);
}

// ------------------------------------------------------------------ emit

fs.rmSync(DIST, { recursive: true, force: true });
const icons = ICON_SIZES.flatMap((s) => [
  [`icon-${s}.png`, encodePNG(s, renderLogo(s))],
  [`icon-off-${s}.png`, encodePNG(s, renderLogo(s, { muted: true }))],
]);

const zip = process.argv.includes('--zip');
for (const target of ['chrome', 'firefox']) {
  const out = path.join(DIST, target);
  copyDir(SRC, out);
  fs.mkdirSync(path.join(out, 'rulesets'), { recursive: true });
  for (const c of compiled) {
    fs.writeFileSync(path.join(out, 'rulesets', `${c.list.id}.json`), JSON.stringify(c.rules));
    fs.writeFileSync(path.join(out, 'rulesets', `${c.list.id}.cosmetic.json`), JSON.stringify(c.cosmetic));
  }
  fs.writeFileSync(path.join(out, 'rulesets', 'meta.json'), JSON.stringify(meta, null, 2));
  fs.writeFileSync(path.join(out, 'rulesets', 'youtube-feed.json'), feedText);
  for (const [name, png] of icons) fs.writeFileSync(path.join(out, 'icons', name), png);
  fs.copyFileSync(path.join(ROOT, 'LICENSE'), path.join(out, 'LICENSE'));
  fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest(target, lists), null, 2));
  if (zip) {
    const file = path.join(DIST, `opablock-${target}-${pkg.version}.zip`);
    zipDirectory(out, file);
    console.log(`packaged ${path.relative(ROOT, file)}`);
    if (target === 'firefox') {
      // Same file with an .xpi name, for "Install Add-on From File" in
      // Firefox Developer Edition / Nightly (unsigned, for local testing).
      const xpi = file.replace(/\.zip$/, '.xpi');
      fs.copyFileSync(file, xpi);
      console.log(`packaged ${path.relative(ROOT, xpi)}  (unsigned: Developer Edition testing only)`);
    }
  }
}

// ------------------------------------------------------------------ report

console.log(`\nOpaBlock ${pkg.version}`);
let defaultRules = 0;
for (const c of compiled) {
  const reasons = Object.entries(c.stats.reasons).sort((a, b) => b[1] - a[1]).slice(0, 3)
    .map(([r, n]) => `${r} (${n})`).join(', ');
  console.log(`  ${c.list.id.padEnd(9)} ${String(c.rules.length).padStart(6)} DNR rules, `
    + `${String(c.cosmeticCount).padStart(6)} hiding rules, ${c.stats.unsupported} skipped`
    + (reasons ? `  [${reasons}]` : ''));
  if (c.list.defaultEnabled) defaultRules += c.rules.length;
}
console.log(`  feed      v${feed.version}: youtube ${feed.youtube.prune.length} prune paths, ${feed.youtube.hide.length} hide selectors; walls ${feed.antiAdblock.hide.length} hide rules, ${feed.antiAdblock.always.length} always-remove sites`);
console.log(`  enabled by default: ${defaultRules} DNR rules`
  + (defaultRules > CHROME_GUARANTEED_RULES ? ` (WARNING: above Chrome's guaranteed ${CHROME_GUARANTEED_RULES})` : ''));
console.log(`  output: ${path.relative(ROOT, DIST)}/chrome, ${path.relative(ROOT, DIST)}/firefox`);
