import {readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {minify} from 'vite';

// Keep PDF.js 6.5's legacy WebView support. Our reader renders static pages and
// does not navigate annotations or open documents by a remote filename.
function staticReader(source, origin) {
  const detection = 'var USE_NATIVE_URL = (url_constructor_detection_namespaceFn());';
  const autoLink = /    if \(options\.addDefaultProtocol && url\.startsWith\("www\."\)\) \{[\s\S]*?\n    \}/;
  if (!source.includes(detection) || !autoLink.test(source)) throw Error('Review PDF.js URL handling before packaging the new version.');
  // Only the URL.parse polyfill uses this probe. Retain the polyfill on systems
  // lacking URL.parse, without shipping the unrelated URLSearchParams test suite.
  return source.replace(detection, 'var USE_NATIVE_URL = typeof globalThis.URL?.parse === "function";')
    .replace(autoLink, '')
    .replaceAll('"http://example.com"', JSON.stringify(origin))
    .replaceAll('"https://foo.bar"', JSON.stringify(origin));
}

export async function packagedPdf(origin, workspace) {
  const base = new URL('../node_modules/pdfjs-dist/legacy/build/', import.meta.url);
  const workerName = 'pdf.worker.mjs';
  const source = await readFile(new URL(workerName, base), 'utf8');
  const worker = await minify(workerName, staticReader(source, origin), {module:true, compress:{toplevel:true}});
  if (worker.errors?.length) throw Error('Could not build the static PDF worker');
  const notice = '/*! PDF.js, Copyright 2024 Mozilla Foundation, Apache-2.0. Modified for the G2 static page reader. See pdfjs/LICENSE. */';
  const workerFile = join(workspace, workerName);
  await writeFile(workerFile, notice + '\n' + worker.code);
  return {
    alias: {find:'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url', replacement:workerFile + '?url'},
    plugin: {
      name:'g2-static-pdf-reader', enforce:'pre',
      transform(code, id) {
        if (id.endsWith('/pdfjs-dist/legacy/build/pdf.mjs')) return notice + '\n' + staticReader(code, origin);
      },
    },
  };
}
