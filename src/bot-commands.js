export function commandText({command,username}) {
  return '/' + command + (username ? '@' + username : '');
}

// Telegram treats a command as the first token. Text after it belongs to the user.
export function commandPrefix(draft,cursor) {
  const token=draft.match(/^\/[a-z0-9_]*(?:@[a-z0-9_]*)?(?=\s|$)/i)?.[0];
  return token && token.length===cursor ? token.toLowerCase() : null;
}

export function matchingCommands(commands,prefix) {
  return prefix ? commands.filter(cmd=>commandText(cmd).toLowerCase().startsWith(prefix)) : [];
}
