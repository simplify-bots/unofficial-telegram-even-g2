export const telegramAppConfigPath='/api/device/telegram-config';

export function telegramAppCredentials(input) {
  const apiId = Number(input?.apiId);
  const apiHash = typeof input?.apiHash === 'string' ? input.apiHash.trim().toLowerCase() : '';
  if (!Number.isSafeInteger(apiId) || apiId < 1 || apiId > 2147483647 || !/^[a-f\d]{32}$/.test(apiHash)) return null;
  return {apiId, apiHash};
}

export function publicDeviceTelegramCredentials(env, readServerCredentials) {
  const app = telegramAppCredentials({apiId: env.BOT_DIALOG_DEVICE_TELEGRAM_API_ID, apiHash: env.BOT_DIALOG_DEVICE_TELEGRAM_API_HASH});
  if (!app) return null;
  const server = telegramAppCredentials(readServerCredentials());
  if (server && (server.apiId === app.apiId || server.apiHash === app.apiHash)) return null;
  return app;
}
