import { readFile } from 'node:fs/promises';
import {clientAssetType} from '../client-assets.mjs';

const build = new URL('../dist/', import.meta.url);

// Give simulated accounts the same built UI, including images, as the local launcher.
export async function serveTestClient(response, pathname, beforeEndOfBody = '') {
  const entry = pathname === '/' || pathname === '/index.html';
  const type=clientAssetType(entry?'/index.html':pathname);
  if (!type) {
    return response.writeHead(404).end();
  }
  const file = entry ? 'index.html' : pathname.slice(1);
  let contents;
  try {
    contents = await readFile(new URL(file, build));
  } catch (error) {
    if (error.code === 'ENOENT') return response.writeHead(404).end();
    throw error;
  }
  if (entry && beforeEndOfBody) {
    contents = contents.toString('utf8').replace('</body>', () => beforeEndOfBody + '</body>');
  }
  response.writeHead(200, {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  }).end(contents);
}
