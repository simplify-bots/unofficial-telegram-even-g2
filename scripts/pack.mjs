import { execFileSync } from 'node:child_process';
import { copyFile, mkdtemp, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { httpsOrigin } from '../endpoint.mjs';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const origin = httpsOrigin(process.argv[2] || process.env.BOT_DIALOG_PUBLIC_ORIGIN);
const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const sdk = pkg.dependencies['@evenrealities/even_hub_sdk'];
const releases = join(root, 'release');
await mkdir(releases, { recursive: true });
const workspace = await mkdtemp(join(releases, '.pack-'));
try {
  const dist = join(workspace, 'dist');
  const manifest = {
    package_id: 'com.simplify.evenmessenger', edition: '202601', name: 'Unofficial Telegram',
    version: pkg.version, min_sdk_version: sdk, entrypoint: 'index.html',
    supported_languages: ['en', 'fr'],
    permissions: [
      { name: 'network', desc: 'Connect to your Telegram account through the Unofficial Telegram Messenger backend.', whitelist: [origin] },
      { name: 'g2-microphone', desc: 'Record a voice message or dictate a draft when you choose Record.' },
    ],
  };
  await build({ root, base: './', publicDir: false, define: { 'import.meta.env.VITE_BOT_DIALOG_API': JSON.stringify(origin) }, build: { outDir: dist } });
  for (const license of ['noto-emoji-OFL.txt', 'mulish-OFL.txt', 'keyboard-words-LICENSE.txt']) {
    await copyFile(join(root, 'public', license), join(dist, license));
  }
  const manifestFile = join(workspace, 'app.json');
  await writeFile(manifestFile, JSON.stringify(manifest, null, 2));
  const output = 'even-messenger-' + pkg.version + '.ehpk';
  const tempPackage = join(workspace, output);
  execFileSync(process.execPath, [join(root, 'node_modules/@evenrealities/evenhub-cli/main.js'), 'pack', manifestFile, dist, '--sdk-ver', sdk, '-o', tempPackage], { stdio: 'inherit' });
  await rename(tempPackage, join(releases, output));
  console.log(output + ' → ' + origin);
} finally {
  await rm(workspace, { recursive: true, force: true });
}
