import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFilter, compileFilters, selectorToken, toASCIIHost } from '../src/lib/abp.js';
import { CosmeticEngine, selectorsToCss } from '../src/lib/cosmetic.js';
import { validateRules } from '../scripts/lib/validate.mjs';

const net = (line) => {
  const p = parseFilter(line);
  assert.equal(p?.kind, 'network', `${line} -> ${JSON.stringify(p)}`);
  return p.rule;
};

test('comments and blanks are ignored', () => {
  for (const l of ['', '   ', '! comment', '[Adblock Plus 2.0]', '# hosts comment']) assert.equal(parseFilter(l), null);
});

test('plain domain filter becomes requestDomains', () => {
  const r = net('||ads.example.com^');
  assert.deepEqual(r.action, { type: 'block' });
  assert.deepEqual(r.condition, { requestDomains: ['ads.example.com'] });
});

test('path filter keeps urlFilter, lowercased', () => {
  assert.equal(net('||example.com/Ads/*.js').condition.urlFilter, '||example.com/ads/*.js');
  assert.equal(net('/banner/*/img^').condition.urlFilter, '/banner/*/img^');
});

test('match-case keeps case and flags it', () => {
  const r = net('||x.com/AdServer/$match-case');
  assert.equal(r.condition.urlFilter, '||x.com/AdServer/');
  assert.equal(r.condition.isUrlFilterCaseSensitive, true);
});

test('options map to DNR conditions', () => {
  const r = net('||cdn.example.com^$script,image,third-party,domain=a.com|~b.a.com');
  assert.deepEqual(r.condition, {
    requestDomains: ['cdn.example.com'],
    resourceTypes: ['script', 'image'],
    domainType: 'thirdParty',
    initiatorDomains: ['a.com'],
    excludedInitiatorDomains: ['b.a.com'],
  });
});

test('negated types never include main_frame', () => {
  const r = net('||x.com/a$~script');
  assert.ok(!r.condition.resourceTypes.includes('main_frame'));
  assert.ok(!r.condition.resourceTypes.includes('script'));
  assert.ok(r.condition.resourceTypes.includes('image'));
});

test('exceptions and $important', () => {
  assert.equal(net('@@||example.com/ads.js').action.type, 'allow');
  const doc = net('@@||example.com^$document');
  assert.equal(doc.action.type, 'allowAllRequests');
  assert.deepEqual(doc.condition.resourceTypes, ['main_frame', 'sub_frame']);
  assert.equal(net('||x.com^$important').priority, 2);
});

test('unsupported filters are reported, not mistranslated', () => {
  for (const l of ['/ads[0-9]+/', '||x.com^$popup', '||x.com^$csp=script-src', '||x.com^$redirect=noop.js',
    '$script', 'ads^$domain=example.*', '||x.com^$generichide', '||пример.рф/ä']) {
    assert.equal(parseFilter(l)?.kind, 'unsupported', l);
  }
});

test('IDN domains are converted to punycode', () => {
  assert.equal(toASCIIHost('Bücher.de'), 'xn--bcher-kva.de');
  assert.equal(toASCIIHost('bad host'), null);
});

test('$elemhide / $generichide exceptions become cosmetic flags', () => {
  assert.deepEqual(parseFilter('@@||example.com^$elemhide'), { kind: 'cosmetic-flag', flag: 'elemhide', hosts: ['example.com'] });
  assert.equal(parseFilter('@@||news.com^$generichide').flag, 'generichide');
});

test('cosmetic filters', () => {
  assert.deepEqual(parseFilter('##.ad-banner'), { kind: 'cosmetic', exception: false, selector: '.ad-banner', include: [], exclude: [] });
  const c = parseFilter('example.com,~shop.example.com,example.*##div.sponsored');
  assert.deepEqual([c.include, c.exclude], [['example.com'], ['shop.example.com']]);
  assert.equal(parseFilter('example.com#@#.ad').exception, true);
  for (const l of ['example.*##.ad', '##.x:has-text(Ad)', 'a.com#?#.x', 'a.com##+js(noeval)', '##.a{color:red}', '##.x:-abp-has(.y)']) {
    assert.equal(parseFilter(l)?.kind, 'unsupported', l);
  }
});

test('selector tokens', () => {
  assert.equal(selectorToken('.ad-banner > img'), '.ad-banner');
  assert.equal(selectorToken('#adbox'), '#adbox');
  assert.equal(selectorToken('div.ad'), null);
  assert.equal(selectorToken('.a, .b'), null);
  assert.equal(selectorToken('#\\31 23'), null);
});

test('compile groups domains, drops redundant rules, validates', () => {
  const { rules, stats } = compileFilters([
    '||a.com^', '||b.com^', '||sub.a.com^', '||a.com/path.js', '||c.com^$third-party', '||d.com^$third-party',
    '@@||ok.com^$document', '/ads/banner.', '||x.com^$popup',
  ]);
  assert.equal(stats.unsupported, 1);
  const grouped = rules.find((r) => r.condition.requestDomains?.includes('a.com') && !r.condition.domainType);
  assert.deepEqual(grouped.condition.requestDomains, ['a.com', 'b.com']); // sub.a.com is redundant
  assert.ok(!rules.some((r) => r.condition.urlFilter === '||a.com/path.js'));
  assert.deepEqual(rules.find((r) => r.condition.domainType).condition.requestDomains, ['c.com', 'd.com']);
  assert.deepEqual(validateRules(rules), []);
  assert.deepEqual(rules.map((r) => r.id), rules.map((_, i) => i + 1));
});

test('cosmetic engine: specific, generic, exceptions and flags', () => {
  const { cosmetic } = compileFilters([
    '##.ad', '##div[id^="ad-"]', 'news.com##.promo', 'news.com#@#.ad', '~shop.com##.banner',
    '@@||quiet.com^$elemhide', '@@||lite.com^$generichide',
  ]);
  const e = new CosmeticEngine([cosmetic]);
  assert.deepEqual(e.forHost('www.news.com').selectors.sort(), ['.promo', 'div[id^="ad-"]']);
  assert.deepEqual(e.forTokens('www.news.com', ['.ad', '.banner']), ['.banner']);
  assert.deepEqual(e.forTokens('other.org', ['.ad']), ['.ad']);
  assert.deepEqual(e.forTokens('m.shop.com', ['.banner']), []);
  assert.equal(e.forHost('quiet.com').active, false);
  assert.equal(e.forHost('lite.com').generic, false);
  assert.deepEqual(e.forTokens('lite.com', ['.ad']), []);
  assert.equal(selectorsToCss(['.a', '#b']), '.a{display:none!important}\n#b{display:none!important}');
});
