// OpaBlock — signed fixes feed.
//
// The feed is a small public JSON file of *data* (never code): which fields
// to strip from YouTube's player data and which elements to hide. It is
// signed with the maintainer's private key (ECDSA P-256 / SHA-256); the
// extension only accepts a file whose signature verifies against the public
// key built into the extension, so a compromised host cannot inject anything.
//
// Shared by the extension (verification) and the Node tooling (tests).

import { FEED_PUBLIC_KEY } from './feed-key.js';
import { parseFilter, toASCIIHost } from './abp.js';

export const FEED_HOST = 'https://opablock.github.io';
export const FEED_URL = `${FEED_HOST}/opablock/feed/youtube.json`;
export const FEED_MAX_BYTES = 200_000;

const PATH_RE = /^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*){0,6}$/;
const RESERVED = new Set(['__proto__', 'prototype', 'constructor']);
const isSafePath = (p) => PATH_RE.test(p) && !p.split('.').some((seg) => RESERVED.has(seg));
const MAX_PRUNE = 100;
const MAX_HIDE = 500;

function base64ToBytes(b64) {
  const bin = atob(b64.trim());
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** True if `sigB64` is a valid signature of `text` by the feed key. */
export async function verifyFeed(text, sigB64, jwk = FEED_PUBLIC_KEY) {
  try {
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    return await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      base64ToBytes(sigB64),
      new TextEncoder().encode(text),
    );
  } catch {
    return false;
  }
}

/**
 * Parse and sanitise feed JSON. Anything unexpected is dropped, so even a
 * correctly signed file can only ever contain field paths and plain selectors.
 */
export function parseFeed(text) {
  if (typeof text !== 'string' || text.length > FEED_MAX_BYTES) throw new Error('feed too large');
  const raw = JSON.parse(text);
  if (raw?.schema !== 1 || !Number.isSafeInteger(raw.version) || raw.version < 1) throw new Error('bad feed header');
  const yt = raw.youtube ?? {};
  const aab = raw.antiAdblock ?? {};
  const strings = (v, max) => (Array.isArray(v) ? v.filter((s) => typeof s === 'string').slice(0, max) : []);
  // Wall fixes: only site-specific hiding rules ("example.com##.wall") are accepted.
  const siteHide = (line) => {
    const p = parseFilter(line);
    return p?.kind === 'cosmetic' && !p.exception && p.include.length > 0;
  };
  return {
    version: raw.version,
    youtube: {
      prune: strings(yt.prune, MAX_PRUNE).filter(isSafePath),
      hide: strings(yt.hide, MAX_HIDE).filter((s) => s.length < 500 && !/[{}]/.test(s) && !s.includes('/*')),
    },
    antiAdblock: {
      hide: strings(aab.hide, MAX_HIDE).filter(siteHide),
      always: strings(aab.always, MAX_HIDE).map(toASCIIHost).filter((h) => h && h.includes('.')),
    },
  };
}
