// OpaBlock — Adblock Plus filter syntax parser.
//
// Converts ABP/uBO-style filter lines into:
//   * declarativeNetRequest (DNR) rules for network blocking, and
//   * cosmetic (element hiding) entries.
//
// This module is shared by the Node build script (to compile bundled filter
// lists) and by the extension itself (to compile the user's custom filters).
// It has no dependencies and performs no I/O.

// ABP option name -> DNR resource type.
export const RESOURCE_TYPES = {
  script: 'script',
  image: 'image',
  stylesheet: 'stylesheet',
  css: 'stylesheet',
  object: 'object',
  'object-subrequest': 'object',
  xmlhttprequest: 'xmlhttprequest',
  xhr: 'xmlhttprequest',
  subdocument: 'sub_frame',
  frame: 'sub_frame',
  ping: 'ping',
  beacon: 'ping',
  media: 'media',
  font: 'font',
  websocket: 'websocket',
  other: 'other',
  document: 'main_frame',
  doc: 'main_frame',
};

// Resource types understood by every supported browser.
export const DNR_TYPES = [
  'main_frame', 'sub_frame', 'stylesheet', 'script', 'image', 'font', 'object',
  'xmlhttprequest', 'ping', 'csp_report', 'media', 'websocket', 'other',
];
const DEFAULT_TYPES = DNR_TYPES.filter((t) => t !== 'main_frame');
const HTTP_METHODS = new Set(['connect', 'delete', 'get', 'head', 'options', 'patch', 'post', 'put']);

// uBO / ABP extended-CSS pseudo classes that browsers cannot evaluate natively.
const PROCEDURAL = /:(?:-abp-|has-text\(|contains\(|xpath\(|matches-css|matches-attr|matches-path|matches-prop|upward\(|remove\(|remove-attr|remove-class|style\(|min-text-length|watch-attr|others\(|if\(|if-not\(|nth-ancestor|shadow)/;

// Domain part may contain wildcards ("example.*"); those entries are dropped later.
const COSMETIC_RE = /^([^\s/|@"!$#]*?)#(@?)([?$%]{0,2})#(.+)$/;

export function isCosmeticLine(line) {
  return COSMETIC_RE.test(line);
}

// Normalise a hostname to lowercase ASCII (punycode). Returns null if invalid.
export function toASCIIHost(input) {
  let d = String(input).trim().toLowerCase().replace(/^\.+|\.+$/g, '');
  if (!d || d.includes('*') || d.includes('/')) return null;
  if (!/^[a-z0-9.-]+$/.test(d)) {
    try {
      d = new URL(`http://${d}/`).hostname;
    } catch {
      return null;
    }
  }
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/.test(d)) return null;
  return d;
}

// Parse "a.com|~b.com" (or comma-separated for cosmetic filters).
// `lossy` is true when an entry we could not represent was dropped.
export function parseDomains(str, sep) {
  const include = [];
  const exclude = [];
  let lossy = false;
  for (const part of str.split(sep)) {
    const raw = part.trim();
    if (!raw) continue;
    const neg = raw.startsWith('~');
    const host = toASCIIHost(neg ? raw.slice(1) : raw);
    if (!host) { lossy = true; continue; }
    (neg ? exclude : include).push(host);
  }
  return { include, exclude, lossy };
}

const unsupported = (reason) => ({ kind: 'unsupported', reason });

/**
 * Parse one filter line.
 * Returns null for blank lines/comments, otherwise one of:
 *   { kind: 'network', rule, groupHost? }        rule = DNR rule without id
 *   { kind: 'cosmetic', exception, selector, include, exclude }
 *   { kind: 'cosmetic-flag', flag: 'elemhide'|'generichide', hosts }
 *   { kind: 'unsupported', reason }
 */
export function parseFilter(rawLine) {
  const line = String(rawLine).trim();
  if (!line || line.startsWith('!') || (line.startsWith('[') && line.endsWith(']'))) return null;
  if (line.startsWith('#') && !line.startsWith('##') && !line.startsWith('#@#') && !line.startsWith('#?#')) {
    return null; // hosts-file style comment
  }
  const cm = line.match(COSMETIC_RE);
  if (cm) return parseCosmetic(cm);
  return parseNetwork(line);
}

function parseCosmetic([, domainStr, at, modifier, body]) {
  if (modifier) return unsupported('procedural or scriptlet cosmetic filter');
  const selector = body.trim();
  if (!selector) return unsupported('empty selector');
  if (selector.startsWith('+js(') || selector.startsWith('^') || selector.startsWith('%')) {
    return unsupported('scriptlet / HTML filter');
  }
  // Braces would let a selector break out of its rule and inject arbitrary CSS.
  if (/[{}]/.test(selector) || selector.includes('/*')) return unsupported('unsafe selector');
  if (PROCEDURAL.test(selector)) return unsupported('procedural selector');
  const { include, exclude, lossy } = parseDomains(domainStr, ',');
  if (lossy && include.length === 0 && domainStr.split(',').some((d) => d.trim() && !d.trim().startsWith('~'))) {
    return unsupported('unsupported domain syntax');
  }
  return { kind: 'cosmetic', exception: at === '@', selector, include, exclude };
}

function parseNetwork(input) {
  let line = input;
  let allow = false;
  if (line.startsWith('@@')) { allow = true; line = line.slice(2); }

  let pattern = line;
  let opts = [];
  const dollar = line.lastIndexOf('$');
  if (dollar >= 0 && !/^\/.*\/$/.test(line)) {
    pattern = line.slice(0, dollar);
    opts = line.slice(dollar + 1).split(',').map((o) => o.trim()).filter(Boolean);
  }
  if (pattern.length > 1 && pattern.startsWith('/') && pattern.endsWith('/')) {
    return unsupported('regular expression filter');
  }

  const condition = {};
  let types = null;
  const negTypes = [];
  let important = false;
  let caseSensitive = false;
  let docException = false;
  const flags = [];

  for (const opt of opts) {
    const eq = opt.indexOf('=');
    let name = (eq >= 0 ? opt.slice(0, eq) : opt).toLowerCase();
    const value = eq >= 0 ? opt.slice(eq + 1) : '';
    const neg = name.startsWith('~');
    if (neg) name = name.slice(1);

    if (name === 'document' || name === 'doc') {
      if (allow && !neg) { docException = true; continue; }
    }
    if (Object.hasOwn(RESOURCE_TYPES, name)) {
      const t = RESOURCE_TYPES[name];
      if (neg) negTypes.push(t);
      else (types ??= new Set()).add(t);
      continue;
    }
    switch (name) {
      case 'all':
        types = new Set(DNR_TYPES);
        break;
      case 'third-party':
      case '3p':
        condition.domainType = neg ? 'firstParty' : 'thirdParty';
        break;
      case 'first-party':
      case '1p':
        condition.domainType = neg ? 'thirdParty' : 'firstParty';
        break;
      case 'domain':
      case 'from': {
        const d = parseDomains(value, '|');
        if (d.lossy && d.include.length === 0) return unsupported('unsupported domain= syntax');
        if (d.include.length) condition.initiatorDomains = d.include;
        if (d.exclude.length) condition.excludedInitiatorDomains = d.exclude;
        break;
      }
      case 'to': {
        const d = parseDomains(value, '|');
        if (d.lossy && d.include.length === 0) return unsupported('unsupported to= syntax');
        if (d.include.length) condition.requestDomains = d.include;
        if (d.exclude.length) condition.excludedRequestDomains = d.exclude;
        break;
      }
      case 'denyallow': {
        const d = parseDomains(value, '|');
        if (d.lossy || d.exclude.length) return unsupported('unsupported denyallow= syntax');
        condition.excludedRequestDomains = d.include;
        break;
      }
      case 'method': {
        const inc = [];
        const exc = [];
        for (const m of value.toLowerCase().split('|')) {
          const n = m.startsWith('~');
          const v = n ? m.slice(1) : m;
          if (!HTTP_METHODS.has(v)) return unsupported(`unknown method ${v}`);
          (n ? exc : inc).push(v);
        }
        if (inc.length) condition.requestMethods = inc;
        if (exc.length) condition.excludedRequestMethods = exc;
        break;
      }
      case 'match-case':
        caseSensitive = true;
        break;
      case 'important':
        important = true;
        break;
      case 'elemhide':
      case 'ehide':
      case 'generichide':
      case 'ghide':
        if (!allow) return unsupported(`$${name} on a blocking filter`);
        flags.push(name.startsWith('e') ? 'elemhide' : 'generichide');
        break;
      default:
        return unsupported(`unsupported option $${name}`);
    }
  }

  // $elemhide / $generichide exceptions disable cosmetic filtering on a site.
  if (flags.length) {
    const hosts = [...(condition.initiatorDomains ?? [])];
    const m = pattern.match(/^\|\|([^/^*|]+)\^?$/);
    if (m) { const h = toASCIIHost(m[1]); if (h) hosts.push(h); }
    if (!hosts.length) return unsupported('cosmetic exception without a site');
    return { kind: 'cosmetic-flag', flag: flags.includes('elemhide') ? 'elemhide' : 'generichide', hosts };
  }

  // Pattern -> urlFilter.
  let p = pattern;
  if (p.startsWith('||*')) p = p.slice(2);
  if (p.startsWith('|*')) p = p.slice(1);
  p = p.replace(/^\*+/, '').replace(/\*+$/, '');
  if (p === '|' || p === '||') p = '';
  if (/[^\x20-\x7e]/.test(p)) return unsupported('non-ASCII pattern');
  if (/\s/.test(p)) return unsupported('whitespace in pattern');
  const inner = p.replace(/^\|\|?/, '').replace(/\|$/, '');
  if (inner.includes('|')) return unsupported('anchor in middle of pattern');
  if (!caseSensitive) p = p.toLowerCase();

  // Simple "||host^" filters become requestDomains so they can be grouped.
  let groupHost = null;
  const hm = p.match(/^\|\|([a-z0-9.-]+)\^$/);
  if (hm && !caseSensitive) {
    const h = toASCIIHost(hm[1]);
    if (h && h.includes('.') && !condition.requestDomains) groupHost = h;
  }

  if (groupHost) condition.requestDomains = [groupHost];
  else if (p) condition.urlFilter = p;

  if (caseSensitive && condition.urlFilter) condition.isUrlFilterCaseSensitive = true;

  let action;
  if (docException) {
    action = { type: 'allowAllRequests' };
    condition.resourceTypes = ['main_frame', 'sub_frame'];
  } else {
    action = { type: allow ? 'allow' : 'block' };
    if (types) {
      const list = [...types].filter((t) => !negTypes.includes(t));
      if (!list.length) return unsupported('no resource types left');
      condition.resourceTypes = list;
    } else if (negTypes.length) {
      // Use an explicit include list; excludedResourceTypes alone would also match main_frame.
      condition.resourceTypes = DEFAULT_TYPES.filter((t) => !negTypes.includes(t));
    }
  }

  const constrained = condition.urlFilter || condition.requestDomains || condition.initiatorDomains;
  if (!constrained) return unsupported('filter would match every request');

  const rule = { priority: important ? 2 : 1, action, condition };
  return { kind: 'network', rule, groupHost };
}

// Returns a CSS-class/id token that must be present in the DOM for the
// selector to match (used for lazy generic cosmetic filtering), or null.
export function selectorToken(selector) {
  if (selector.includes(',')) return null;
  const m = selector.match(/^([.#])(-?[_a-zA-Z][\w-]*)(.*)$/s);
  if (!m || m[3].startsWith('\\')) return null;
  return m[1] + m[2];
}

/**
 * Compile a list of filter lines.
 * Returns { rules, cosmetic, stats } where rules are DNR rules with ids and
 * cosmetic is a store consumed by src/lib/cosmetic.js.
 */
export function compileFilters(lines, { firstRuleId = 1, maxDomainsPerRule = 1000 } = {}) {
  const stats = { lines: 0, network: 0, cosmetic: 0, unsupported: 0, reasons: {} };
  const grouped = new Map(); // key -> { rule, hosts:Set }
  const others = [];
  const seen = new Set();
  const cosmeticEntries = [];
  const unsupportedLines = [];

  for (const raw of lines) {
    const parsed = parseFilter(raw);
    if (!parsed) continue;
    stats.lines++;
    if (parsed.kind === 'unsupported') {
      stats.unsupported++;
      stats.reasons[parsed.reason] = (stats.reasons[parsed.reason] ?? 0) + 1;
      unsupportedLines.push({ line: String(raw).trim(), reason: parsed.reason });
      continue;
    }
    if (parsed.kind === 'network') {
      stats.network++;
      if (parsed.groupHost) {
        const { requestDomains, ...rest } = parsed.rule.condition;
        const key = JSON.stringify([parsed.rule.priority, parsed.rule.action, rest]);
        let g = grouped.get(key);
        if (!g) grouped.set(key, (g = { rule: parsed.rule, rest, hosts: new Set() }));
        g.hosts.add(parsed.groupHost);
      } else {
        const key = JSON.stringify(parsed.rule);
        if (!seen.has(key)) { seen.add(key); others.push(parsed.rule); }
      }
      continue;
    }
    stats.cosmetic++;
    cosmeticEntries.push(parsed);
  }

  // Hosts that are blocked outright, for any resource, from any site.
  const blockedHosts = new Set();
  for (const g of grouped.values()) {
    if (g.rule.action.type === 'block' && Object.keys(g.rest).length === 0) {
      for (const h of g.hosts) blockedHosts.add(h);
    }
  }
  const coveredByBlockedHost = (host) => {
    for (let h = host; h; h = h.includes('.') ? h.slice(h.indexOf('.') + 1) : '') {
      if (blockedHosts.has(h)) return true;
    }
    return false;
  };

  const rules = [];
  let id = firstRuleId;
  for (const g of grouped.values()) {
    let hosts = [...g.hosts];
    if (g.rule.action.type === 'block') {
      // Drop hosts already covered by an unconditional block on a parent domain.
      hosts = hosts.filter((h) => {
        if (Object.keys(g.rest).length === 0) {
          const parent = h.includes('.') ? h.slice(h.indexOf('.') + 1) : '';
          return !parent || !coveredByBlockedHost(parent);
        }
        return !coveredByBlockedHost(h);
      });
    }
    hosts.sort();
    for (let i = 0; i < hosts.length; i += maxDomainsPerRule) {
      rules.push({
        id: id++,
        priority: g.rule.priority,
        action: g.rule.action,
        condition: { ...g.rest, requestDomains: hosts.slice(i, i + maxDomainsPerRule) },
      });
    }
  }
  for (const r of others) {
    // Path rules on a domain that is already fully blocked are redundant.
    if (r.action.type === 'block' && r.condition.urlFilter?.startsWith('||')) {
      const host = r.condition.urlFilter.slice(2).match(/^[a-z0-9.-]+/)?.[0];
      const rest = r.condition.urlFilter.slice(2 + (host?.length ?? 0));
      if (host && /^[/^:]/.test(rest) && coveredByBlockedHost(host)) continue;
    }
    rules.push({ id: id++, ...r });
  }

  return { rules, cosmetic: buildCosmeticStore(cosmeticEntries), stats, unsupportedLines };
}

/** Build the cosmetic store from parsed cosmetic entries and flags. */
export function buildCosmeticStore(entries) {
  const tokens = new Map();
  const always = new Set();
  const specific = new Map();
  const exceptions = new Map();
  const globalExceptions = new Set();
  const genericHide = new Set();
  const elemHide = new Set();
  const add = (map, key, value) => {
    let s = map.get(key);
    if (!s) map.set(key, (s = new Set()));
    s.add(value);
  };

  for (const e of entries) {
    if (e.kind === 'cosmetic-flag') {
      for (const h of e.hosts) (e.flag === 'elemhide' ? elemHide : genericHide).add(h);
      continue;
    }
    if (e.exception) {
      if (!e.include.length) globalExceptions.add(e.selector);
      for (const h of e.include) add(exceptions, h, e.selector);
      continue;
    }
    for (const h of e.exclude) add(exceptions, h, e.selector);
    if (e.include.length) {
      for (const h of e.include) add(specific, h, e.selector);
    } else {
      const t = selectorToken(e.selector);
      if (t) add(tokens, t, e.selector);
      else always.add(e.selector);
    }
  }

  for (const sel of globalExceptions) {
    always.delete(sel);
    const t = selectorToken(sel);
    if (t) tokens.get(t)?.delete(sel);
  }

  const toObj = (map) => {
    const o = {};
    for (const [k, v] of [...map].sort(([a], [b]) => (a < b ? -1 : 1))) if (v.size) o[k] = [...v];
    return o;
  };
  return {
    tokens: toObj(tokens),
    always: [...always],
    specific: toObj(specific),
    exceptions: toObj(exceptions),
    genericHide: [...genericHide].sort(),
    elemHide: [...elemHide].sort(),
  };
}
