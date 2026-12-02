// Teleproto uses the numbered hosts when Telegram serves files from a media cluster.
export const telegramSocketOrigins=['pluto','venus','aurora','vesta','flora']
  .flatMap(name=>['wss://'+name+'.web.telegram.org','wss://'+name+'-1.web.telegram.org']);
