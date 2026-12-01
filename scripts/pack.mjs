import { execFileSync } from 'node:child_process';
import { copyFile, mkdtemp, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { httpsOrigin } from '../endpoint.mjs';
import { deepgramOrigin } from '../src/deepgram.js';
import { telegramSocketOrigins } from '../src/telegram-connection-origins.js';
import { setupOrigins, referenceOrigins, verifyPackageOrigins } from './package-network.mjs';
import { packagedPdf } from './package-pdf.mjs';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const origin = httpsOrigin(process.argv[2] || process.env.BOT_DIALOG_PUBLIC_ORIGIN);
const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const sdk = pkg.dependencies['@evenrealities/even_hub_sdk'];
const releases = join(root, 'release');
const openRouterOrigin='https://openrouter.ai';
await mkdir(releases, { recursive: true });
const workspace = await mkdtemp(join(releases, '.pack-'));
try {
  const dist = join(workspace, 'dist');
  const pdf = await packagedPdf(origin, workspace);
  const whitelist = [origin, deepgramOrigin, ...telegramSocketOrigins, ...setupOrigins, ...referenceOrigins];
  const manifest = {
    package_id: 'com.simplify.evenmessenger', edition: '202601', name: 'Unofficial Telegram',
    version: pkg.version, min_sdk_version: sdk, entrypoint: 'index.html',
    supported_languages: ['en', 'fr'],
    permissions: [
      {
        name: 'network',
        desc: 'Sign in and read Telegram chats directly. Send confirmed summaries to OpenRouter and dictation to Deepgram or the app server, according to settings. Other origins are setup links and bundled asset references.',
        whitelist,
      },
      { name: 'g2-microphone', desc: 'Record a voice message or dictate a draft when you choose Record.' },
    ],
  };
  await build({
    root, base: './', publicDir: false,
    resolve: {alias: [pdf.alias]},
    define: { 'import.meta.env.VITE_BOT_DIALOG_API': JSON.stringify(origin), 'import.meta.env.VITE_DEVICE_TELEGRAM_PACKAGE': JSON.stringify('1') },
    plugins: [pdf.plugin, {
      name: 'packaged-network-policy',
      transformIndexHtml() {
        // Restrict connections to the app server and the providers required by the device client.
        return [{tag:'meta', injectTo:'head-prepend', attrs:{
          'http-equiv':'Content-Security-Policy',
          content:`default-src 'self' blob: data:; script-src 'self' blob: 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'self'; form-action 'self'; connect-src 'self' blob: data: ${origin} ${deepgramOrigin} ${openRouterOrigin} ${telegramSocketOrigins.join(' ')}`,
        }}];
      },
    }],
    build: { outDir: dist },
  });
  for (const license of ['noto-emoji-OFL.txt', 'mulish-OFL.txt', 'keyboard-words-LICENSE.txt']) {
    await copyFile(join(root, 'public', license), join(dist, license));
  }
  const manifestFile = join(workspace, 'app.json');
  const observed = await verifyPackageOrigins(dist, whitelist);
  console.log(`Verified ${observed.size} declared URL origins across the packaged assets.`);
  await writeFile(manifestFile, JSON.stringify(manifest, null, 2));
  const output = 'even-messenger-' + pkg.version + '.ehpk';
  const tempPackage = join(workspace, output);
  execFileSync(process.execPath, [join(root, 'node_modules/@evenrealities/evenhub-cli/main.js'), 'pack', manifestFile, dist, '--sdk-ver', sdk, '-o', tempPackage], { stdio: 'inherit' });
  await rename(tempPackage, join(releases, output));
  console.log(output + ' → ' + origin);
} finally {
  await rm(workspace, { recursive: true, force: true });
}
