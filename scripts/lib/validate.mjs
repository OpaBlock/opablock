// Checks generated DNR rules against the constraints browsers enforce, so a
// bad rule fails the build instead of silently failing to load in a browser.

import { DNR_TYPES } from '../../src/lib/abp.js';

const ACTIONS = new Set(['block', 'allow', 'allowAllRequests']);
const DOMAIN_TYPES = new Set(['firstParty', 'thirdParty']);
const METHODS = new Set(['connect', 'delete', 'get', 'head', 'options', 'patch', 'post', 'put', 'other']);
const HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/;
const CONDITION_KEYS = new Set([
  'urlFilter', 'isUrlFilterCaseSensitive', 'requestDomains', 'excludedRequestDomains', 'initiatorDomains',
  'excludedInitiatorDomains', 'resourceTypes', 'excludedResourceTypes', 'domainType', 'requestMethods',
  'excludedRequestMethods',
]);

export function validateRules(rules) {
  const errors = [];
  const ids = new Set();
  const fail = (r, msg) => errors.push(`rule ${r.id}: ${msg} ${JSON.stringify(r)}`);

  for (const r of rules) {
    if (!Number.isInteger(r.id) || r.id < 1) fail(r, 'bad id');
    if (ids.has(r.id)) fail(r, 'duplicate id');
    ids.add(r.id);
    if (!Number.isInteger(r.priority) || r.priority < 1) fail(r, 'bad priority');
    if (!ACTIONS.has(r.action?.type)) fail(r, 'bad action');
    const c = r.condition ?? {};
    for (const k of Object.keys(c)) if (!CONDITION_KEYS.has(k)) fail(r, `unknown condition key ${k}`);

    if ('urlFilter' in c) {
      const u = c.urlFilter;
      if (typeof u !== 'string' || !u) fail(r, 'empty urlFilter');
      else if (/[^\x20-\x7e]/.test(u)) fail(r, 'non-ASCII urlFilter');
      else if (u.startsWith('||*')) fail(r, 'urlFilter starts with ||*');
      else if (u.replace(/^\|\|?/, '').replace(/\|$/, '').includes('|')) fail(r, 'misplaced | in urlFilter');
    }
    for (const k of ['requestDomains', 'excludedRequestDomains', 'initiatorDomains', 'excludedInitiatorDomains']) {
      if (!(k in c)) continue;
      if (!Array.isArray(c[k]) || c[k].length === 0) fail(r, `empty ${k}`);
      else for (const d of c[k]) if (!HOST.test(d)) fail(r, `bad domain "${d}" in ${k}`);
    }
    for (const k of ['resourceTypes', 'excludedResourceTypes']) {
      if (!(k in c)) continue;
      if (!Array.isArray(c[k]) || c[k].length === 0) fail(r, `empty ${k}`);
      else for (const t of c[k]) if (!DNR_TYPES.includes(t)) fail(r, `bad resource type ${t}`);
    }
    if (c.resourceTypes && c.excludedResourceTypes) fail(r, 'both resourceTypes and excludedResourceTypes');
    if (c.domainType && !DOMAIN_TYPES.has(c.domainType)) fail(r, 'bad domainType');
    for (const k of ['requestMethods', 'excludedRequestMethods']) {
      if (k in c && (!c[k].length || c[k].some((m) => !METHODS.has(m)))) fail(r, `bad ${k}`);
    }
    if (r.action?.type === 'allowAllRequests'
      && (!c.resourceTypes || c.resourceTypes.some((t) => t !== 'main_frame' && t !== 'sub_frame'))) {
      fail(r, 'allowAllRequests must only target main_frame/sub_frame');
    }
    if (!c.urlFilter && !c.requestDomains && !c.initiatorDomains) fail(r, 'rule matches every request');
  }
  return errors;
}
