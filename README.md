# OpaBlock

A fast, private, open-source ad and tracker blocker for **Chrome, Edge, Brave, Opera, Firefox and Safari**.

**Nothing you browse leaves your browser.** OpaBlock has no telemetry, no account and no backend. Its only
connection is an optional daily download of signed, public YouTube fixes, and the browser itself enforces that
it can reach nothing else. See [PRIVACY.md](PRIVACY.md).

## Why you can trust it

| Promise | How it is enforced, and how to check it |
|---|---|
| One connection, download only | `content_security_policy` sets `connect-src 'self' https://opablock.github.io`. The browser refuses every other address. Try `fetch('https://example.com')` in the settings page's DevTools console and it fails. The one allowed request sends no cookies, IDs or referrer, and can be switched off. |
| Fixes can't be tampered with | The YouTube fixes file is signed (ECDSA P-256) and checked against the public key in [src/lib/feed-key.js](src/lib/feed-key.js). It holds data only, never code, and older versions are rejected. Every change is public in [docs/feed/](docs/feed/). |
| Your browsing stays private | Blocking uses `declarativeNetRequest`: the browser matches requests internally. On Firefox, which has no count API, OpaBlock counts stopped requests per tab in memory to show the badge; addresses are never stored or sent. |
| No hidden code | Zero runtime dependencies, no minification, no bundler. All of the extension's code is plain, readable JavaScript in [src/](src/) (about 1,000 lines plus filter data). |
| Settings stay local | Only `chrome.storage.local` is used, never `storage.sync`. |
| No web-accessible resources | Websites cannot detect or fingerprint the extension through exposed files. |
| Reproducible packages | `npm run package` writes zips with fixed timestamps and sorted entries, so anyone can rebuild a release and compare checksums. |
| Firefox data declaration | The manifest declares `data_collection_permissions: none`. |

## Features

- Blocks ads (EasyList) and trackers (EasyPrivacy). Cookie-notice hiding (EasyList Cookie List) is optional.
- Hides ad placeholders on pages (element hiding), including ads that appear after the page loads.
- **Ad-blocker walls:** removes "please disable your ad blocker" overlays and unfreezes scrolling, using the
  Adblock Warning Removal List plus automatic detection, with a one-click "Remove wall" in the popup.
- One-click pause per site from the toolbar popup.
- Custom filters in Adblock Plus syntax.
- Settings backup and restore to a local file.
- **YouTube ad removal:** strips ad entries from YouTube's player data so the player has no ads to play,
  and hides ad slots in feeds and search.
- **Fast YouTube fixes:** a daily, signed update of the YouTube rules (see below). Optional.
- Blocked-request count on the toolbar badge.
- Firefox for Android support.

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

## Publishing YouTube fixes

YouTube changes its ads often. Fixes reach users without a new release through a signed data file served by
GitHub Pages from [docs/](docs/):

```bash
# edit docs/feed/youtube.json (field paths to strip, selectors to hide), then:
npm run feed:sign    # bumps the version and writes docs/feed/youtube.json.sig
git add docs/feed && git commit -m "YouTube fixes" && git push
```

Installs pick it up within a day. Signing needs the private key in `keys/feed-signing-key.pem`, which is
git-ignored. Keep a backup: without it, existing installs won't accept new fixes. `npm run feed:keygen`
creates a key once; a new key only takes effect for users after an extension update ships its public key.

## Limitations

OpaBlock is built on Manifest V3's declarative blocking API, which is what makes the privacy guarantees
above possible. That API can't run everything uBlock Origin can. The build skips, and reports:

- **Generic scriptlet injection** (`##+js(...)`) and **procedural cosmetic filters** (`:has-text`, `:xpath`…).
  YouTube has a dedicated built-in module instead.
- **Server-side inserted video ads** (Twitch, and streaming services' ad tiers) are part of the video stream and
  can't be blocked by any extension reliably.
- `$popup`, `$csp`, `$redirect`, `$removeparam` and regular-expression filters.

## License

GPL-3.0-or-later. Filter lists © EasyList authors, GPLv3 / CC BY-SA 3.0.
