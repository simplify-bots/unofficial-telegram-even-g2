import {readdir, readFile} from 'node:fs/promises';
import {join, relative} from 'node:path';

// Even Hub reviews literal URL origins, including XML identifiers and legal notices.
// This list is reviewed manually. Scanning must never grant a new permission.
export const setupOrigins = [
  'https://t.me', 'https://my.telegram.org', 'https://console.deepgram.com',
  'https://developers.deepgram.com', 'https://openrouter.ai',
];
export const referenceOrigins = [
  // PDF/XML and SVG namespace identifiers.
  'http://www.xfa.org', 'http://ns.adobe.com', 'http://www.w3.org',
  // Copyright, attribution and license notices in the bundled libraries, fonts and dictionaries.
  'http://www.apache.org', 'https://www.apache.org', 'http://creativecommons.org',
  'https://creativecommons.org', 'http://scripts.sil.org', 'https://scripts.sil.org',
  // Telegram RPC error messages contain help links and no calls to these hosts.
  'https://core.telegram.org', 'https://fragment.com', 'https://docs.teleproto.dev',
  'https://github.com', 'https://aclanthology.org', 'http://www.ascendercorp.com',
  'https://fedoraproject.org',
];

export async function verifyPackageOrigins(directory, whitelist) {
  const allowed = new Set(whitelist);
  const observed = new Set();
  const unexpected = new Set();
  for (const entry of await readdir(directory, {recursive:true, withFileTypes:true})) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    const content = (await readFile(path)).toString('latin1');
    // Include binary metadata as well as JS, styles, HTML and license files.
    for (const [match] of content.matchAll(/(?:https?|wss?):\/\/[^/\s"'<>`?#\x00-\x1f]+/gi)) {
      const url=match.replace(/\.$/,'');
      let origin;
      try {
        const parsed = new URL(url);
        if (/^[\w.-]+(?::\d+)?$/.test(url.slice(url.indexOf('//') + 2))) origin = parsed.origin;
      } catch { /* Report malformed or computed authorities just like unknown origins. */ }
      if (origin && allowed.has(origin)) observed.add(origin);
      else unexpected.add(`${relative(directory, path)}: ${url}`);
    }
  }
  if (unexpected.size) throw Error(`Unlisted or dynamic URL origins in package:\n${[...unexpected].join('\n')}`);
  return observed;
}
