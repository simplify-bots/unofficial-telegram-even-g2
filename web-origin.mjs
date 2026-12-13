import { httpsOrigin } from './endpoint.mjs';
import {telegramAppConfigPath} from './device-telegram-config.mjs';
import {deviceBrowserPath} from './src/device-browser-path.js';

// Local package origins have no stable port. These routes never use account cookies.
// The guest API issues its own isolated bearer. Keep real accounts on accessPolicy.
export function packagedOrigin(path, method, source) {
  if (method === 'GET' && path === telegramAppConfigPath) return '*';
  if (!['GET','POST'].includes(method) ||
      !(path.startsWith('/api/guest/') || (path === deviceBrowserPath && method === 'POST'))) return null;
  if (source === 'null') return source;
  if (!source) return null;
  try {
    const url = new URL(source);
    if (url.origin === source && ['http:','https:'].includes(url.protocol) &&
        ['127.0.0.1','localhost','[::1]'].includes(url.hostname)) return source;
  } catch { /* Invalid origins are not trusted. */ }
  return null;
}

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

const requestHeaders = ['authorization', 'content-type', 'x-even-username', 'x-even-speech-language',
  'accept', 'accept-language', 'range', 'cache-control', 'pragma'];

export function preflightAllowed(method, headers) {
  const selected = (headers || '').toLowerCase().split(',').map(value => value.trim()).filter(Boolean);
  return ['GET', 'POST'].includes(method) && selected.every(value => requestHeaders.includes(value));
}

export const allowedRequestHeaders = requestHeaders.join(', ');
