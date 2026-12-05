import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import vm from 'node:vm';
import { parseFeed, verifyFeed } from '../src/lib/feed.js';

const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
const jwk = publicKey.export({ format: 'jwk' });
const sign = (text, key = privateKey) => crypto.sign('sha256', Buffer.from(text), { key, dsaEncoding: 'ieee-p1363' }).toString('base64');
const FEED = JSON.stringify({ schema: 1, version: 5, youtube: { prune: ['playerAds'], hide: ['#ad'] } });

test('valid signature verifies', async () => {
  assert.equal(await verifyFeed(FEED, sign(FEED), jwk), true);
});

test('tampered feed, wrong key and garbage are rejected', async () => {
  const sig = sign(FEED);
  assert.equal(await verifyFeed(FEED.replace('playerAds', 'videoDetails'), sig, jwk), false);
  const other = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey;
  assert.equal(await verifyFeed(FEED, sign(FEED, other), jwk), false);
  assert.equal(await verifyFeed(FEED, 'not base64 !!', jwk), false);
  assert.equal(await verifyFeed(FEED, '', jwk), false);
});

test('published feed is signed by the built-in key', async () => {
  const text = fs.readFileSync(new URL('../docs/feed/youtube.json', import.meta.url), 'utf8');
  const sig = fs.readFileSync(new URL('../docs/feed/youtube.json.sig', import.meta.url), 'utf8');
  assert.equal(await verifyFeed(text, sig.trim()), true);
});

test('parseFeed keeps only safe data', () => {
  const f = parseFeed(JSON.stringify({
    schema: 1,
    version: 7,
    youtube: {
      prune: ['playerAds', 'a.b.c', 'x;alert(1)', '__proto__.polluted', 42, 'constructor().x'],
      hide: ['#ok', '.bad{color:red}', 'div /* x */', { evil: 1 }],
    },
    code: 'alert(1)',
  }));
  assert.deepEqual(f, {
    version: 7,
    youtube: { prune: ['playerAds', 'a.b.c'], hide: ['#ok'] },
    antiAdblock: { hide: [], always: [] },
  });
  assert.throws(() => parseFeed('{"schema":2,"version":1}'));
  assert.throws(() => parseFeed('{"schema":1,"version":-1}'));
});

test('wall fixes: only site-specific hiding rules and valid hosts', () => {
  const f = parseFeed(JSON.stringify({
    schema: 1,
    version: 8,
    antiAdblock: {
      hide: ['news.example##.adblock-wall', '##.global-rule', 'x.com#@#.exception', '||ads.com^', 'a.com##.x{color:red}', 'a.com##+js(nobab)'],
      always: ['Wall.Example', 'not a host', 'localhost'],
    },
  }));
  assert.deepEqual(f.antiAdblock, { hide: ['news.example##.adblock-wall'], always: ['wall.example'] });
});

// Run youtube/main.js against fake page globals.
function loadYouTubeScript() {
  class FakeResponse { constructor(data) { this.data = data; } json() { return Promise.resolve(structuredClone(this.data)); } }
  const listeners = {};
  const document = {
    addEventListener: (t, fn) => { (listeners[t] ??= []).push(fn); },
    dispatchEvent: (e) => { for (const fn of listeners[e.type] ?? []) fn(e); },
  };
  class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } }
  const window = { JSON: { parse: JSON.parse, stringify: JSON.stringify }, Response: FakeResponse, document, CustomEvent };
  window.window = window;
  const ctx = vm.createContext(window);
  vm.runInContext(fs.readFileSync(new URL('../src/youtube/main.js', import.meta.url), 'utf8'), ctx);
  return { ctx, window, document, CustomEvent, FakeResponse: ctx.Response };
}

const PLAYER = { videoDetails: { title: 'v' }, adPlacements: [1], playerAds: [2], adSlots: [3], streamingData: {} };

test('YouTube: strips ads from JSON.parse, fetch json and ytInitialPlayerResponse', async () => {
  const { ctx, FakeResponse } = loadYouTubeScript();
  const parsed = vm.runInContext(`JSON.parse(${JSON.stringify(JSON.stringify({ playerResponse: PLAYER, other: 1 }))})`, ctx);
  assert.deepEqual(Object.keys(parsed.playerResponse).sort(), ['streamingData', 'videoDetails']);
  assert.equal(parsed.other, 1);

  const fromFetch = await new FakeResponse(PLAYER).json();
  assert.deepEqual(Object.keys(fromFetch).sort(), ['streamingData', 'videoDetails']);

  vm.runInContext(`var ytInitialPlayerResponse = ${JSON.stringify(PLAYER)};`, ctx);
  assert.deepEqual(Object.keys(vm.runInContext('ytInitialPlayerResponse', ctx)).sort(), ['streamingData', 'videoDetails']);

  // Non-player data passes through untouched.
  assert.deepEqual(vm.runInContext('JSON.parse("[1,2,{\\"a\\":1}]")', ctx), [1, 2, { a: 1 }]);
  assert.equal(vm.runInContext('JSON.parse("null")', ctx), null);
});

test('YouTube: feed config adds paths; the page cannot remove defaults', () => {
  const { ctx, document, CustomEvent } = loadYouTubeScript();
  document.dispatchEvent(new CustomEvent('opablock:yt-config', { detail: JSON.stringify({ prune: ['newAds', 'bad path!', '__proto__.toString'] }) }));
  document.dispatchEvent(new CustomEvent('opablock:yt-config', { detail: JSON.stringify({ prune: [] }) }));
  const out = vm.runInContext('JSON.parse(\'{"newAds":1,"playerAds":2,"keep":3}\')', ctx);
  assert.deepEqual(JSON.parse(JSON.stringify(out)), { keep: 3 });
});
