// Teleproto connects to these Telegram data centers on its primary WebSocket transport.
export const telegramSocketOrigins=['pluto','venus','aurora','vesta','flora'].map(name=>'wss://'+name+'.web.telegram.org');
