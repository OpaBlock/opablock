# OpaBlock

A fast, private, open-source ad and tracker blocker for **Chrome, Edge, Brave, Opera, Firefox and Safari**.

**Nothing you browse leaves your browser.** OpaBlock has no servers, no telemetry and no remote updates,
and the browser itself enforces that the extension cannot connect to the internet. See [PRIVACY.md](PRIVACY.md).

## Why you can trust it

| Promise | How it is enforced, and how to check it |
|---|---|
| No outgoing connections | `content_security_policy` in the manifest sets `connect-src 'self'`. Any `fetch`/XHR/WebSocket to the internet is refused by the browser. Try `fetch('https://example.com')` in the settings page's DevTools console and it fails. |
| OpaBlock can't see your browsing | Blocking uses `declarativeNetRequest`: the browser matches requests against rules internally. There is no `webRequest` permission and no history permission. |
| No hidden code | Zero runtime dependencies, no minification, no bundler. All of the extension's code is plain, readable JavaScript in [src/](src/) (about 1,000 lines plus filter data). |
| Settings stay local | Only `chrome.storage.local` is used, never `storage.sync`. |
| No web-accessible resources | Websites cannot detect or fingerprint the extension through exposed files. |
| Reproducible packages | `npm run package` writes zips with fixed timestamps and sorted entries, so anyone can rebuild a release and compare checksums. |
| Firefox data declaration | The manifest declares `data_collection_permissions: none`. |

## Features

- Blocks ads (EasyList) and trackers (EasyPrivacy). Cookie-notice hiding (EasyList Cookie List) is optional.
- Hides ad placeholders on pages (element hiding), including ads that appear after the page loads.
- One-click pause per site from the toolbar popup.
- Custom filters in Adblock Plus syntax.
- Settings backup and restore to a local file.
- Blocked-request count on the toolbar badge (Chromium browsers).

## Install (development)

```bash
npm run build        # outputs dist/chrome and dist/firefox
```

- **Chrome / Edge / Brave / Opera:** open `chrome://extensions` (or `edge://extensions`), turn on
  *Developer mode*, click *Load unpacked* and choose `dist/chrome`.
- **Firefox (128+):** open `about:debugging#/runtime/this-firefox`, click *Load Temporary Add-on* and pick
  `dist/firefox/manifest.json`.
- **Safari (macOS, Xcode required):**
  `xcrun safari-web-extension-converter dist/chrome --app-name OpaBlock`, then build and run the generated
  Xcode project and enable the extension in Safari's settings.

## Publish

```bash
npm run package      # dist/opablock-chrome-<version>.zip and dist/opablock-firefox-<version>.zip
```

Upload the Chrome zip to the Chrome Web Store, Microsoft Edge Add-ons and Opera Add-ons (Brave uses the
Chrome Web Store). Upload the Firefox zip to addons.mozilla.org. Safari extensions ship through the Mac App
Store via the Xcode project above. Use [PRIVACY.md](PRIVACY.md) as the privacy policy in store listings.

Before publishing to Firefox, set your own add-on ID in `package.json` → `opablock.geckoId`.

## Update the filter lists

Lists are vendored in [filters/](filters/) so builds are reproducible and users never download anything.
To refresh them for a new release:

```bash
npm run fetch-lists  # downloads lists, records SHA-256 hashes in filters/lists.lock.json
npm version patch    # bump the version
npm run package
```

The build validates every generated rule against browser constraints and fails if any rule is invalid.

## Tests

```bash
npm test
```

## How it works

```
filters/*.txt ──(scripts/build.mjs + src/lib/abp.js)──► rulesets/<list>.json            static DNR rules
                                                     └► rulesets/<list>.cosmetic.json   hiding selectors
```

- **Network blocking:** filter lists are compiled at build time into `declarativeNetRequest` rulesets.
  Simple `||domain^` filters are merged into grouped `requestDomains` rules. Around 13,000 rules are enabled
  by default, well within Chrome's guaranteed 30,000.
- **Element hiding:** [content.js](src/content.js) reports the class and id names present on the page.
  [background.js](src/background.js) injects only the matching hiding rules, using `scripting.insertCSS` with
  user origin so pages can't override them. Site-specific rules are injected when the page starts loading.
- **Paused sites:** a single dynamic `allowAllRequests` rule.

## Limitations

OpaBlock is built on Manifest V3's declarative blocking API, which is what makes the privacy guarantees
above possible. That API can't run everything uBlock Origin can. The build skips, and reports:

- **Scriptlet injection** (`##+js(...)`) and **procedural cosmetic filters** (`:has-text`, `:xpath`…). Some
  sites, notably YouTube, rely on these to remove ads, so expect some video ads to get through.
- `$popup`, `$csp`, `$redirect`, `$removeparam` and regular-expression filters.
- On Firefox, the blocked-request count isn't available (no browser API), but blocking works the same.

## License

GPL-3.0-or-later. Filter lists © EasyList authors, GPLv3 / CC BY-SA 3.0.
