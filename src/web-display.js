import {photoDisplayTone} from './photo-tones.js';

export const miniButtonRowHeight = 34;

export function miniButtonRows({main, secondary}) {
  if (!main) return secondary ? [['secondary']] : [];
  if (!secondary) return [['main']];
  switch (secondary.position) {
    case 'top': return [['secondary'], ['main']];
    case 'bottom': return [['main'], ['secondary']];
    case 'right': return [['main', 'secondary']];
    default: return [['secondary', 'main']];
  }
}

// The page has already requested dark forced colors. Some sites paint their own backgrounds.
export function toneWebFrame(image, mediaRects, wasInverted = false, adaptPhotos = false) {
  const { width, height, data } = image;
  const media = new Uint8Array(width * height);
  for (const rect of mediaRects) {
    const left = Math.max(0, Math.floor(rect.x)), right = Math.min(width, Math.ceil(rect.x + rect.w));
    const bottom = Math.min(height, Math.ceil(rect.y + rect.h));
    if (left >= right) continue;
    for (let y = Math.max(0, Math.floor(rect.y)); y < bottom; y++) media.fill(1, y * width + left, y * width + right);
  }
  const luminance = i => Math.round(data[i] * .2126 + data[i + 1] * .7152 + data[i + 2] * .0722);
  let bright = 0, samples = 0;
  for (let p = 0; p < media.length; p += 7) {
    if (media[p]) continue;
    if (luminance(p * 4) > 158) bright++;
    samples++;
  }
  const inverted = samples > 0 && bright / samples > (wasInverted ? .50 : .75);
  for (let p = 0; p < media.length; p++) {
    if (media[p] && !adaptPhotos) continue;
    const i = p * 4, original = luminance(i);
    if (media[p]) {
      const value = photoDisplayTone(original,p%width,Math.floor(p/width));
      data[i] = data[i + 1] = data[i + 2] = value;
      continue;
    }
    const luma = inverted ? 255 - original : original;
    // The simulator clips the top six grayscale levels. Preserve separation between text and focus.
    const value = luma < 30 ? 0 : Math.round(134 * (luma - 30) / 225);
    data[i] = data[i + 1] = data[i + 2] = value;
  }
  return inverted;
}

export const miniTheme = { bg_color:'#000000', text_color:'#ffffff', hint_color:'#aaaaaa', link_color:'#d4d4d4',
  button_color:'#c2c2c2', button_text_color:'#000000', secondary_bg_color:'#181818', header_bg_color:'#000000',
  section_bg_color:'#141414', section_header_text_color:'#ffffff', accent_text_color:'#eeeeee', subtitle_text_color:'#aaaaaa' };
