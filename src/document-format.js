export const documentLimits = { pdf: 32 * 1024 * 1024, text: 2 * 1024 * 1024 };
export const documentSizeError = kind => kind === 'pdf' ? 'PDF больше 32 МБ.' : 'Текстовый файл больше 2 МБ.';

export function textCharset(mimeType='') {
  const label=/;\s*charset\s*=\s*"?([\w-]+)(?=[";\s]|$)/i.exec(mimeType)?.[1];
  if(!label)return '';
  try {return new TextDecoder(label).encoding;} catch {return '';}
}

export function documentKind(mimeType, name = '') {
  const mime = (mimeType || '').split(';', 1)[0].trim().toLowerCase();
  if (mime === 'application/pdf') return 'pdf';
  if (['text/plain', 'text/markdown', 'text/csv', 'text/tab-separated-values'].includes(mime)) return 'text';
  if (mime && mime !== 'application/octet-stream') return null;
  if (/\.pdf$/i.test(name)) return 'pdf';
  return /\.(txt|text|md|log|csv|tsv)$/i.test(name) ? 'text' : null;
}
