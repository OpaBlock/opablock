// OpaBlock — YouTube player ad removal (runs in the page's own JavaScript world).
//
// YouTube delivers its ad schedule inside the same JSON as the video itself.
// This script removes the ad entries (adPlacements, playerAds, adSlots, ...)
// before the player reads them, so the player has no ads to play.
//
// It only deletes fields from data YouTube already sent to the page. It does
// not read anything else, store anything, or communicate with anything except
// the OpaBlock bridge script in the same tab (to receive extra field names
// from the signed fixes feed). Built-in defaults are used until then.

(() => {
  'use strict';
  const FLAG = Symbol.for('opablock.youtube');
  if (window[FLAG]) return;
  Object.defineProperty(window, FLAG, { value: true });

  const prune = new Set([
    'adPlacements', 'adSlots', 'playerAds', 'adBreakHeartbeatParams',
    'playerResponse.adPlacements', 'playerResponse.adSlots', 'playerResponse.playerAds',
    'playerResponse.adBreakHeartbeatParams',
  ]);
  const PATH_RE = /^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*){0,6}$/;
  const RESERVED = new Set(['__proto__', 'prototype', 'constructor']);
  const isSafePath = (p) => PATH_RE.test(p) && !p.split('.').some((seg) => RESERVED.has(seg));
  const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const nativeParse = JSON.parse;

  function removePath(obj, path) {
    const parts = path.split('.');
    let o = obj;
    for (let i = 0; i < parts.length - 1; i++) {
      if (!hasOwn(o, parts[i])) return; // walk the data itself, never prototypes
      o = o[parts[i]];
      if (o === null || typeof o !== 'object') return;
    }
    const last = parts[parts.length - 1];
    if (hasOwn(o, last)) delete o[last];
  }

  function clean(value) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return value;
    for (const p of prune) {
      try { removePath(value, p); } catch { /* frozen or exotic object */ }
    }
    return value;
  }

  // 1. JSON parsed by the page (covers responses read as text, and XHR).
  JSON.parse = new Proxy(nativeParse, {
    apply(target, thisArg, args) {
      return clean(Reflect.apply(target, thisArg, args));
    },
  });

  // 2. fetch() responses read with response.json() (the player API on navigation).
  const nativeJson = Response.prototype.json;
  Response.prototype.json = new Proxy(nativeJson, {
    apply(target, thisArg, args) {
      return Reflect.apply(target, thisArg, args).then(clean);
    },
  });

  // 3. Data embedded in the first page load (window.ytInitialPlayerResponse = {...}).
  for (const name of ['ytInitialPlayerResponse']) {
    let stored = clean(window[name]);
    try {
      Object.defineProperty(window, name, {
        configurable: true,
        enumerable: true,
        get: () => stored,
        set: (v) => { stored = clean(v); },
      });
    } catch { /* already locked by the page */ }
  }

  // Extra field names from the signed feed, relayed by the bridge script.
  // Names can only be added, never removed, so the page cannot switch this off.
  document.addEventListener('opablock:yt-config', (e) => {
    try {
      const cfg = nativeParse(String(e.detail));
      if (Array.isArray(cfg.prune)) {
        for (const p of cfg.prune.slice(0, 100)) if (typeof p === 'string' && isSafePath(p)) prune.add(p);
      }
    } catch { /* ignore malformed */ }
  });
  document.dispatchEvent(new CustomEvent('opablock:yt-ready'));
})();
