export const guestAttestation = 'studio-demo-share-once-v1';
export const catchUpPresets = [15, 30, 60, 120, 180, 360, 720, 1440, 4320, 10080, 20160, 43200];
export const maxCatchUpMinutes = 30 * 24 * 60;
export const catchUpMessageLimit = 1000;
export const defaultSummaryDetail = 'brief';
export const summaryDetails = [defaultSummaryDetail, 'detailed'];
export const digestAttestation = 'individual-consent-openrouter-digest-once-v1';
export const catchUpAttestation = 'individual-consent-openrouter-once-v1';
export const channelCatchUpAttestation = 'channel-author-consent-openrouter-once-v1';

export function validCatchUpMinutes(minutes) {
  return Number.isSafeInteger(minutes) && minutes >= 1 && minutes <= maxCatchUpMinutes;
}

export function adjustCatchUpMinutes(minutes, step) {
  const next = minutes + step;
  // Let the user clear the hour before setting just a few minutes.
  return next === 0 || validCatchUpMinutes(next) ? next : minutes;
}

export function catchUpDuration(minutes, locale, unitDisplay='long') {
  const units = [['day', Math.floor(minutes / 1440)], ['hour', Math.floor(minutes % 1440 / 60)], ['minute', minutes % 60]];
  return units.filter(([unit, value]) => value || (minutes === 0 && unit === 'minute')).map(([unit, value]) =>
    new Intl.NumberFormat(locale, {style:'unit', unit, unitDisplay}).format(value)).join(' ');
}
