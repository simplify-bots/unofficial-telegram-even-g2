const mime = {html:'text/html', js:'text/javascript', mjs:'text/javascript', css:'text/css', png:'image/png',
  ttf:'font/ttf', woff2:'font/woff2', wasm:'application/wasm'};

export function clientAssetType(path) {
  if (path === '/index.html') return mime.html;
  if (path === '/keyboard-words-LICENSE.txt') return 'text/plain';
  if (/^\/assets\/[\w-]+(?:\.[\w-]+)*\.(?:js|mjs|css|png|ttf|woff2)$/.test(path) ||
      /^\/pdfjs\/(?:cmaps|standard_fonts|iccs|wasm)\/[\w-]+\.(?:bcmap|ttf|pfb|icc|wasm|js)$/.test(path))
    return mime[path.split('.').at(-1)] || 'application/octet-stream';
  if (/^\/pdfjs\/(?:[a-z_]+\/)?LICENSE(?:_[A-Z0-9_]+)?$/.test(path)) return 'text/plain';
  return null;
}
