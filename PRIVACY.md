# OpaBlock Privacy Policy

**OpaBlock collects no data. None.**

- **No telemetry, analytics, crash reporting or usage statistics.**
- **No account, no backend, nothing uploaded.** OpaBlock never sends information about you or your
  browsing anywhere.
- **One download, and only one.** With *Fast YouTube fixes* on (the default), OpaBlock downloads one small
  public file of YouTube fixes from `opablock.github.io` about once a day. Every user downloads the same file.
  The request carries no cookies, identifiers, referrer or browsing data. Like any web download, GitHub (the
  host) can see the IP address that fetched it; see GitHub's privacy statement. The file contains data, never
  code, and is used only if its signature matches the OpaBlock maintainer's key. Turn it off in
  *Settings → YouTube → Fast YouTube fixes*, and OpaBlock makes no connections at all.
- **Enforced by the browser.** The extension's Content Security Policy
  (`connect-src 'self' https://opablock.github.io`) makes the browser refuse any connection to any other
  address.
- **Your browsing stays private.** Ad and tracker blocking is done by the browser's built-in
  `declarativeNetRequest` engine. On Chrome and Edge the browser also counts blocked requests. Firefox has
  no API for that, so OpaBlock counts requests the browser reports as stopped. It keeps only a number per tab,
  in memory, and never stores or sends the addresses.
- **Local settings only.** Your filter choices, paused sites and custom filters are stored in
  `chrome.storage.local` on your device. They are never synced to a browser account and never sent anywhere.
- **No remote code.** All program code ships inside each release. Filter lists also ship with releases; only
  the signed YouTube fixes (data) update in between.

## Why OpaBlock asks for these permissions

| Permission | Why |
|---|---|
| `declarativeNetRequest` | Hand blocking rules to the browser's built-in blocker. |
| Access to all websites (`<all_urls>`), `scripting` | Hide ad elements inside pages, and remove ad data on YouTube. The content script reads the `class` and `id` names of page elements to apply matching hiding rules. To recognise "please disable your ad blocker" walls, it also reads the text of large boxes covering the page, on the device only. It never reads form fields or cookies, and never stores or sends anything it reads. On YouTube, a script deletes ad entries from the video player's data; it reads and sends nothing. |
| `storage` | Save your settings on this device. |
| `activeTab` | Show the blocked-request count for the current tab when you open the popup (Chrome, Edge), without a "read your browsing history" permission. |
| `alarms` | Check for YouTube fixes about once a day. |
| `webRequest` (Firefox only) | Count blocked requests for the toolbar badge, as described above. |

## Data sharing

There is nothing to share. OpaBlock does not sell, transfer or disclose user data, because it has none.

## Contact

Questions or concerns: open an issue at https://github.com/OpaBlock/opablock/issues.
