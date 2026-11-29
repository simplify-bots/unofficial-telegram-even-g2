import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { supportedLocale } from './src/i18n.js';
import { createSessionStore } from './session-store.mjs';

const port = Number(process.env.BOT_DIALOG_PORT) || 5173;
const url = new URL(`http://127.0.0.1:${port}/`);
url.searchParams.set('simulator','1');
const language = supportedLocale(process.env.BOT_DIALOG_LANG);
if (language) url.searchParams.set('lang', language);
const chat = process.env.BOT_DIALOG_CHAT?.trim().replace(/^@/, '');
if (chat && /^(me|[a-z][a-z0-9_]{3,31})$/i.test(chat)) url.searchParams.set('chat', chat);
try {
  const ticket = await createSessionStore(port).createLaunchTicket();
  if (ticket) url.hash = new URLSearchParams({ launch: ticket }).toString();
} catch {
  console.warn('Сохранённый вход недоступен. Симулятор откроется с обычной формой входа.');
}

const entry = fileURLToPath(new URL('./node_modules/@evenrealities/evenhub-simulator/bin/index.js', import.meta.url));
const simulator = spawn(process.execPath, [entry, url.href, ...process.argv.slice(2)], { stdio: 'inherit' });
simulator.on('error', () => {
  console.error('Не удалось открыть симулятор Even Hub.');
  process.exitCode = 1;
});
simulator.on('exit', (code, signal) => {
  process.exitCode = code ?? (signal === 'SIGINT' ? 130 : 1);
});
