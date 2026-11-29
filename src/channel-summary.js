function clean(part) {
  return part.trim().replace(/^\*\*([^*\n]{1,42})\*\*[ \t]*\n\s*(?=\p{L}|\p{N})/u,'$1 — ')
    .replace(/^#{1,6}[ \t]+/u, '').replace(/\*\*([^*]+?)\*\*/gu, '$1')
    .replace(/\s+/gu, ' ').trim();
}

function sentences(text, locale) {
  const segmenter = new Intl.Segmenter(locale, {granularity:'sentence'});
  return Array.from(segmenter.segment(text), part => part.segment.trim()).filter(Boolean);
}

// A short topic followed by a dash or colon is displayed in bold. Times and URLs stay plain.
export function summaryLeader(text) {
  const label = text.match(/^([^:：\n]{1,42}?)(?:\s*[:：]\s+|\s+[—–]\s+)\S/u)?.[1].trimEnd();
  if (!label || label.split(/\s+/u).length > 5 || !/\p{L}/u.test(label) || /[!?]|\.\s/u.test(label)) return '';
  return label;
}

// Each explicit break marks a paragraph. Older responses can be one long run of sentences.
export function summaryParagraphs(text, locale) {
  const paragraphs = text.split(/\r\n|[\r\n]/u).map(clean).filter(Boolean);
  if (paragraphs.length !== 1 || paragraphs[0].length < 260) return paragraphs;
  const parts = sentences(paragraphs[0], locale);
  const grouped = [];
  for (const sentence of parts) {
    const previous = grouped.at(-1);
    if (previous && previous.length + 1 + sentence.length <= 185) grouped[grouped.length-1] += ' ' + sentence;
    else grouped.push(sentence);
  }
  return grouped;
}

// Free models can use bullets, numbering or plain sentences for the same list.
export function channelSummaryPoints(text, locale) {
  const normalized = text.replace(/\r\n?/gu, '\n').replace(/[ \t]+(?=•)/gu, '\n');
  const parts = normalized.split(/^[ \t]*(?:•[ \t]*|(?:[-*–—]|\d+[.)])[ \t]+)/mu);
  if (parts.length > 1) return parts.map(clean).filter(Boolean);
  const lines = normalized.split('\n').map(clean).filter(Boolean);
  if (lines.length !== 1 || (lines[0].length<=165 && summaryLeader(lines[0]))) return lines;
  return sentences(lines[0], locale);
}
