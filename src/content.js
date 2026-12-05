// OpaBlock — content script.
//
// Collects the CSS class names and ids present in the page so the background
// worker can inject only the generic hiding rules that could match. Nothing
// is read except class/id attribute values, and nothing leaves the browser:
// the only destination is chrome.runtime.sendMessage (this extension).

(() => {
  if (globalThis.__opablockLoaded) return;
  globalThis.__opablockLoaded = true;

  const api = globalThis.browser ?? globalThis.chrome;
  const sent = new Set();
  let pending = [];
  let queue = []; // elements whose whole subtree is scanned
  let shallow = []; // elements whose class/id changed
  let timer = 0;

  const send = (msg) => api.runtime.sendMessage(msg).catch(() => null);

  function addToken(t) {
    if (t.length > 1 && t.length < 256 && !sent.has(t)) {
      sent.add(t);
      pending.push(t);
    }
  }

  function collect(el) {
    if (el.id) addToken(`#${el.id}`);
    const cl = el.classList;
    if (cl) for (let i = 0; i < cl.length; i++) addToken(`.${cl[i]}`);
  }

  function flush() {
    timer = 0;
    const nodes = queue;
    queue = [];
    for (const el of shallow) collect(el);
    shallow = [];
    for (const node of nodes) {
      if (node.nodeType !== 1) continue;
      collect(node);
      if (node.firstElementChild) for (const el of node.querySelectorAll('[id],[class]')) collect(el);
    }
    if (pending.length) {
      const tokens = pending;
      pending = [];
      send({ type: 'cosmetic:tokens', tokens });
    }
  }

  function schedule(node, deep = true) {
    (deep ? queue : shallow).push(node);
    if (!timer) timer = setTimeout(flush, 50);
  }

  function startGeneric() {
    if (document.documentElement) schedule(document.documentElement);
    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.type === 'attributes') schedule(m.target, false);
        else for (const n of m.addedNodes) if (n.nodeType === 1) schedule(n);
      }
    });
    observer.observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'id'] });
  }

  const isTop = window.top === window;
  const wall = globalThis.__opablockWall;

  send({ type: 'cosmetic:init' }).then((res) => {
    if (res && res.active && res.generic) startGeneric();
    if (isTop && wall && res && res.wall && res.wall !== 'off') wall.start(res.wall);
  });

  // "Remove wall" button in the popup.
  if (isTop && wall) {
    api.runtime.onMessage.addListener((msg, sender, sendResponse) => {
      if (sender.id !== api.runtime.id || msg?.type !== 'wall:zap') return false;
      sendResponse({ removed: wall.zap() });
      return false;
    });
  }
})();
