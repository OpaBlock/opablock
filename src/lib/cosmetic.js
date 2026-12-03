// OpaBlock — cosmetic (element hiding) engine.
//
// Stores produced by compileFilters() are merged here. For each frame we
// inject site-specific selectors plus generic selectors that cannot be
// indexed; indexed generic selectors are injected lazily, only once the
// page actually contains the class or id they depend on.

export class CosmeticEngine {
  constructor(stores) {
    this.tokens = new Map();
    this.always = new Set();
    this.specific = new Map();
    this.exceptions = new Map();
    this.genericHide = new Set();
    this.elemHide = new Set();
    for (const s of stores) this.merge(s);
  }

  merge(store) {
    const addAll = (map, obj) => {
      for (const [k, list] of Object.entries(obj ?? {})) {
        let set = map.get(k);
        if (!set) map.set(k, (set = new Set()));
        for (const v of list) set.add(v);
      }
    };
    addAll(this.tokens, store.tokens);
    addAll(this.specific, store.specific);
    addAll(this.exceptions, store.exceptions);
    for (const s of store.always ?? []) this.always.add(s);
    for (const h of store.genericHide ?? []) this.genericHide.add(h);
    for (const h of store.elemHide ?? []) this.elemHide.add(h);
  }

  // "a.b.example.com" -> ["a.b.example.com", "b.example.com", "example.com", "com"]
  static hostChain(host) {
    const out = [];
    let h = host;
    while (h) {
      out.push(h);
      const i = h.indexOf('.');
      h = i < 0 ? '' : h.slice(i + 1);
    }
    return out;
  }

  /** Decide what to inject when a frame first loads. */
  forHost(host) {
    const chain = CosmeticEngine.hostChain(host);
    if (chain.some((h) => this.elemHide.has(h))) return { active: false, generic: false, selectors: [] };
    const generic = !chain.some((h) => this.genericHide.has(h));
    const excluded = this.#exceptionsFor(chain);
    const out = new Set();
    for (const h of chain) for (const s of this.specific.get(h) ?? []) if (!excluded.has(s)) out.add(s);
    if (generic) for (const s of this.always) if (!excluded.has(s)) out.add(s);
    return { active: true, generic, selectors: [...out] };
  }

  /** Generic selectors that depend on the given class/id tokens. */
  forTokens(host, tokens) {
    const chain = CosmeticEngine.hostChain(host);
    if (chain.some((h) => this.elemHide.has(h) || this.genericHide.has(h))) return [];
    const excluded = this.#exceptionsFor(chain);
    const out = [];
    for (const t of tokens) {
      for (const s of this.tokens.get(t) ?? []) if (!excluded.has(s)) out.push(s);
    }
    return out;
  }

  #exceptionsFor(chain) {
    const set = new Set();
    for (const h of chain) for (const s of this.exceptions.get(h) ?? []) set.add(s);
    return set;
  }
}

// One rule per selector: an invalid selector then only drops its own rule
// instead of invalidating a whole group.
export function selectorsToCss(selectors) {
  return selectors.map((s) => `${s}{display:none!important}`).join('\n');
}
