import {readdirSync, readFileSync} from 'node:fs';

// Keep the PDF decoder, font maps and fallback fonts available inside the G2 package.
const distribution = new URL('./node_modules/pdfjs-dist/', import.meta.url);
export default {
  plugins: [{
    name: 'direct-telegram-transport-only',
    enforce: 'pre',
    transform(_code,id) {
      if(!id.endsWith('/teleproto/network/transport/WebProxyTransport.js'))return;
      // The pinned client re-exports this optional transport. The app only connects directly.
      return "exports.WebProxyTransport = class WebProxyTransport { constructor() { throw Error('Telegram proxy transport is disabled.'); } };";
    },
  }, {
    name: 'bundled-pdf-resources',
    generateBundle() {
      for (const group of ['cmaps', 'standard_fonts', 'iccs', 'wasm']) {
        for (const name of readdirSync(new URL(group + '/', distribution))) {
          if (name.startsWith('quickjs-')) continue; // The reader only paints static pages.
          this.emitFile({type:'asset', fileName:'pdfjs/' + group + '/' + name,
            source:readFileSync(new URL(group + '/' + name, distribution))});
        }
      }
      this.emitFile({type:'asset',fileName:'pdfjs/LICENSE',source:readFileSync(new URL('LICENSE',distribution))});
    }
  }]
};
