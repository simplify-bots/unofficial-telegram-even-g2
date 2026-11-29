export function assistantUsername(value) {
  const username = typeof value === 'string' ? value.trim().replace(/^@/, '') : '';
  return /^[a-z][a-z0-9_]{4,31}$/i.test(username) && /bot$/i.test(username) ? username : '';
}

export function assistantIdentity(profile) {
  const name = typeof profile?.name === 'string' ? profile.name.trim() : '';
  const username = assistantUsername(profile?.username);
  if (!name || [...name].length > 64 || /[\x00-\x1f\x7f]/u.test(name)) {
    return { error: 'Введи имя длиной от 1 до 64 символов.' };
  }
  if (!username) {
    return { error: 'Используй 5–32 латинские буквы, цифры или подчёркивания. Начни с буквы и закончи на bot.' };
  }
  return { name, username };
}
