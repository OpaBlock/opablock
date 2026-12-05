// OpaBlock — ad-blocker wall remover (content script, isolated world).
//
// Detects "please disable your ad blocker" walls: a large box fixed over the
// page whose text talks about ad blockers AND asks the user to disable,
// pause or allowlist one. It hides the wall and its backdrop and unfreezes
// scrolling. Everything happens locally; the only text read is that of
// large overlays, and nothing is stored or sent.
//
// Modes: 'auto'   - remove only boxes that match the ad-blocker wording.
//        'always' - (user-chosen sites, or the popup's "Remove wall" button)
//                   remove any large overlay covering the page.

(() => {
  if (globalThis.__opablockWall) return;

  const ADBLOCK = /ad[\s-]?block|adblock|ad[\s-]?blocker|blocking ads|blocks ads|ad[\s-]?blocking|content blocker|werbe[\s-]?blocker|bloqueur de pub|bloqueador de anuncios|blocco (?:degli )?annunci|bloqueador de an[uú]ncios|blokada reklam|reklamblok/i;
  const ACTION = /disable|pause|turn off|switch off|whitelist|allow ?list|allow ads|deactivate|unblock|support (?:us|our)|desactiv|deaktivier|disattiv|desativ|wy[lł]ącz|uitschakel/i;
  const MAX_REMOVALS = 30;

  let mode = 'off';
  let removals = 0;
  let timer = 0;
  let observer = null;
  const hidden = new WeakSet();

  const viewportArea = () => Math.max(1, innerWidth * innerHeight);

  function coverage(el) {
    const r = el.getBoundingClientRect();
    const w = Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0));
    const h = Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0));
    return (w * h) / viewportArea();
  }

  // Outermost fixed/sticky ancestor (or the element itself), i.e. the overlay root.
  function overlayRoot(el) {
    let root = null;
    for (let e = el; e && e !== document.body && e !== document.documentElement; e = e.parentElement) {
      const pos = getComputedStyle(e).position;
      if (pos === 'fixed' || pos === 'sticky') root = e;
    }
    return root;
  }

  function candidates() {
    const found = new Set();
    const points = [[0.5, 0.5], [0.3, 0.3], [0.7, 0.3], [0.3, 0.7], [0.7, 0.7], [0.5, 0.15]];
    for (const [x, y] of points) {
      for (const el of document.elementsFromPoint(innerWidth * x, innerHeight * y)) {
        if (el === document.body || el === document.documentElement) break;
        const root = overlayRoot(el);
        if (root && !hidden.has(root)) found.add(root);
      }
    }
    for (const d of document.querySelectorAll('dialog[open]')) if (!hidden.has(d)) found.add(d);
    return [...found];
  }

  const textOf = (el) => (el.innerText || el.textContent || '').slice(0, 3000);
  const isWallText = (t) => ADBLOCK.test(t) && ACTION.test(t);
  // A dimming layer: covers (almost) the whole screen and carries little or no text.
  const isBackdrop = (el) => coverage(el) > 0.85 && textOf(el).trim().length < 40;

  function hide(el) {
    if (hidden.has(el) || removals >= MAX_REMOVALS) return false;
    hidden.add(el);
    removals++;
    // A modal <dialog> makes the rest of the page unclickable until it is closed.
    if (el.tagName === 'DIALOG' && el.open) {
      try { el.close(); } catch { /* ignore */ }
    }
    el.style.setProperty('display', 'none', 'important');
    return true;
  }

  // Undo the usual tricks walls use to freeze or obscure the page.
  function unlockPage() {
    for (const el of [document.documentElement, document.body]) {
      if (!el) continue;
      const cs = getComputedStyle(el);
      if (cs.overflow.includes('hidden') || cs.overflowY === 'hidden' || cs.overflow.includes('clip')) {
        el.style.setProperty('overflow', 'auto', 'important');
        el.style.setProperty('overflow-y', 'auto', 'important');
      }
      if (cs.position === 'fixed' && el === document.body) el.style.setProperty('position', 'static', 'important');
      if (cs.pointerEvents === 'none') el.style.setProperty('pointer-events', 'auto', 'important');
      if (cs.filter && cs.filter.includes('blur')) el.style.setProperty('filter', 'none', 'important');
    }
    // Blurred or faded page content (common "frosted" walls).
    for (const el of document.body ? document.body.children : []) {
      const cs = getComputedStyle(el);
      if (cs.filter.includes('blur')) el.style.setProperty('filter', 'none', 'important');
      if (cs.position !== 'fixed' && parseFloat(cs.opacity) < 0.5 && coverage(el) > 0.5) el.style.setProperty('opacity', '1', 'important');
    }
  }

  function scan(force) {
    timer = 0;
    if (!document.body || (mode === 'off' && !force)) return 0;
    const aggressive = force || mode === 'always';
    const list = candidates();
    let removed = 0;
    let wallFound = false;
    for (const el of list) {
      const cov = coverage(el);
      const wall = aggressive ? cov > 0.3 : cov > 0.15 && isWallText(textOf(el));
      if (wall && hide(el)) { removed++; wallFound = true; }
    }
    if (wallFound || aggressive) {
      // Remove leftover dimming layers once a wall was found.
      for (const el of candidates()) if (isBackdrop(el) && hide(el)) removed++;
    }
    if (removed) unlockPage();
    return removed;
  }

  function schedule() {
    if (!timer) timer = setTimeout(() => scan(false), 250);
  }

  function start(newMode) {
    mode = newMode;
    if (mode === 'off' || observer) return;
    const run = () => {
      scan(false);
      observer = new MutationObserver(schedule);
      observer.observe(document.documentElement, {
        childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style', 'open'],
      });
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run, { once: true });
    else run();
    addEventListener('load', schedule, { once: true });
  }

  globalThis.__opablockWall = {
    start,
    zap: () => scan(true),
  };
})();
