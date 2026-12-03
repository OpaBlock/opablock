// Downloads the filter lists named in filters/lists.json into filters/.
// Run by maintainers before a release, never by the extension: users only
// get new lists when they install a new version of OpaBlock.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(ROOT, 'filters');
const lists = JSON.parse(fs.readFileSync(path.join(dir, 'lists.json'), 'utf8'));
const lock = {};

for (const list of lists) {
  process.stdout.write(`fetching ${list.url} ... `);
  const res = await fetch(list.url, { headers: { 'user-agent': 'OpaBlock-build' } });
  if (!res.ok) throw new Error(`${list.url}: HTTP ${res.status}`);
  const text = await res.text();
  if (!/^\[Adblock/i.test(text) && !text.startsWith('!')) throw new Error(`${list.url}: not a filter list`);
  fs.writeFileSync(path.join(dir, list.file), text);
  lock[list.id] = {
    url: list.url,
    fetched: new Date().toISOString(),
    version: text.match(/^!\s*Version:\s*(\S+)/m)?.[1] ?? null,
    sha256: crypto.createHash('sha256').update(text).digest('hex'),
    bytes: Buffer.byteLength(text),
  };
  console.log(`${lock[list.id].bytes} bytes`);
}
fs.writeFileSync(path.join(dir, 'lists.lock.json'), `${JSON.stringify(lock, null, 2)}\n`);
