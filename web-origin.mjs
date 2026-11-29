import { httpsOrigin } from './endpoint.mjs';

export function accessPolicy(port, publicURL, webviewURL) {
  if (!publicURL && webviewURL) throw Error('BOT_DIALOG_WEBVIEW_ORIGIN требует BOT_DIALOG_PUBLIC_ORIGIN.');
  const origin = publicURL ? httpsOrigin(publicURL) : '';
  const hosts = origin ? [new URL(origin).host] : ['127.0.0.1:' + port, 'localhost:' + port];
  const allowed = new Set([origin]);
  if (webviewURL) {
    const url = new URL(webviewURL);
    const loopback = url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
    if (url.origin !== webviewURL || (!loopback && httpsOrigin(webviewURL) !== webviewURL)) throw Error('Некорректный origin WebView.');
    allowed.add(webviewURL);
  }
  return {
    deviceMode: Boolean(origin),
    acceptsHost(host) { return hosts.includes(host); },
    allows(source, host) { return !!source && (origin ? allowed.has(source) : source === 'http://' + host); },
  };
}

const requestHeaders = ['authorization', 'content-type', 'x-even-username', 'x-even-speech-language'];

export function preflightAllowed(method, headers) {
  const selected = (headers || '').toLowerCase().split(',').map(value => value.trim()).filter(Boolean);
  return ['GET', 'POST'].includes(method) && selected.every(value => requestHeaders.includes(value));
}

export const allowedRequestHeaders = requestHeaders.join(', ');
