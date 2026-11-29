export function httpsOrigin(value) {
  let url;
  try { url = new URL(value); } catch { /* Report the same configuration error below. */ }
  if (!url || url.protocol !== 'https:' || url.origin !== value || url.username || url.password || url.hostname.includes('*')) {
    throw new Error('Укажите точный HTTPS origin сервера без пути, пароля, параметров и звёздочек.');
  }
  return url.origin;
}

// A packaged client sends its Telegram bearer only to its own API.
export function apiURL(path, origin = '') {
  if (typeof path !== 'string' || !path.startsWith('/api/') || /[\\#\u0000-\u001f]/.test(path)) throw new Error('Некорректный путь API.');
  const url = new URL(path, origin || 'https://local.invalid');
  if (!url.pathname.startsWith('/api/')) throw new Error('Некорректный путь API.');
  return origin ? url.href : url.pathname + url.search;
}
