// OpaBlock — YouTube bridge (runs in the extension's isolated world).
// Asks the background worker for the field names from the signed fixes feed
// and hands them to the page-world script (youtube/main.js).

(() => {
  if (globalThis.__opablockYtBridge) return;
  globalThis.__opablockYtBridge = true;

  const api = globalThis.browser ?? globalThis.chrome;
  let config = null;
  const send = () => {
    if (config) document.dispatchEvent(new CustomEvent('opablock:yt-config', { detail: config }));
  };

  // The page script may start before or after this one; cover both orders.
  document.addEventListener('opablock:yt-ready', send);
  api.runtime.sendMessage({ type: 'youtube:config' }).then((res) => {
    if (res && Array.isArray(res.prune)) {
      config = JSON.stringify({ prune: res.prune });
      send();
    }
  }).catch(() => {});
})();
