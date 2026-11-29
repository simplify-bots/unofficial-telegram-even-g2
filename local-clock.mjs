import {AppError} from './telegram.mjs';

const formatters = new Map();

export function checkTime(time) {
  if (typeof time !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time))
    throw new AppError(400,'Проверь время и часовой пояс.');
}

export function localClock(zone, date = Date.now()) {
  if (typeof zone !== 'string' || !zone || zone.length > 80) throw new AppError(400,'Часовой пояс не распознан.');
  let formatter = formatters.get(zone);
  if (!formatter) {
    try {
      formatter = new Intl.DateTimeFormat('en-GB',{
        timeZone:zone, year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23',
      });
    } catch { throw new AppError(400,'Часовой пояс не распознан.'); }
    if (formatters.size >= 128) formatters.clear();
    formatters.set(zone,formatter);
  }
  const p = Object.fromEntries(formatter.formatToParts(date).map(part=>[part.type,part.value]));
  return {day:p.year+p.month+p.day,time:p.hour+':'+p.minute};
}
