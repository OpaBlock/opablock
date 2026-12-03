# OpaBlock Privacy Policy

**OpaBlock collects no data. None.**

- **No telemetry, analytics, crash reporting or usage statistics.**
- **No servers.** OpaBlock has no backend. The extension never connects to the internet, and its
  Content Security Policy (`connect-src 'self'`) makes the browser refuse any attempt to do so.
- **No browsing history.** Ad and tracker blocking is done by the browser's built-in
  `declarativeNetRequest` engine. OpaBlock gives the browser a list of rules and never sees the requests
  they match.
- **Local settings only.** Your filter choices, paused sites and custom filters are stored in
  `chrome.storage.local` on your device. They are never synced to a browser account and never sent anywhere.
- **No remote code or remote filter updates.** Filter lists are bundled in each release. New lists arrive
  only when you install a new version of the extension.

## Why OpaBlock asks for these permissions

| Permission | Why |
|---|---|
| `declarativeNetRequest` | Hand blocking rules to the browser's built-in blocker. |
| Access to all websites (`<all_urls>`), `scripting` | Hide ad elements inside pages (element hiding). The content script reads only the `class` and `id` names of elements so it can apply matching hiding rules. It never reads page text, form fields or cookies. |
| `storage` | Save your settings on this device. |
| `activeTab` | Show the blocked-request count for the current tab when you open the popup, without needing a "read your browsing history" permission. |

## Data sharing

There is nothing to share. OpaBlock does not sell, transfer or disclose user data, because it has none.

## Contact

Questions or concerns: open an issue in the project repository.
