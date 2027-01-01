// Runs the app from this computer in real Telegram, through a tunnel. For testing only.
//   1. cloudflared tunnel --url http://localhost:3001
//   2. WEB_URL=https://<the address it prints> npm run phone
// The bot token is read from backend/.env. Data stays in backend/dev/data.
import { createServer, request } from 'node:http';
import { mkdir, readdir, readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { createApp, webhookSecret } from '../src/app.js';
import { createStore } from '../src/store.js';
import { createTelegram } from '../src/telegram.js';

const { BOT_TOKEN: botToken, WEB_URL: webUrl } = process.env;
if (!botToken) { console.error('Put the bot token in backend/.env, after BOT_TOKEN='); process.exit(1); }
if (!/^https:\/\/[^/]+$/.test(webUrl ?? '')) { console.error('Set WEB_URL to the tunnel address, without a slash at the end'); process.exit(1); }
const port = 3001;
const testMode = process.env.TEST_MODE !== 'false';

const data = fileURLToPath(new URL('./data', import.meta.url));
await mkdir(data, { recursive: true });
const db = new PGlite(data);
await db.exec(await readFile(new URL('../database/schema.sql', import.meta.url), 'utf8'));

const tg = createTelegram(botToken);
const { username } = await tg('getMe');
const api = createApp({
  store: createStore(db), tg,
  config: { botToken, botUsername: username, webUrl, publicUrl: webUrl, adminId: Number(process.env.ADMIN_ID) || null, testMode },
});
await new Promise((r) => api.listen(0, '127.0.0.1', r));

const frontend = fileURLToPath(new URL('../../frontend', import.meta.url));
const files = new Set(await readdir(frontend)); // nothing else on this computer can be asked for
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
createServer(async (req, res) => {
  const path = req.url.split('?')[0];
  if (/^\/(api\/|card\/|telegram$|health$)/.test(path)) {
    const onward = request({ host: '127.0.0.1', port: api.address().port, path: req.url, method: req.method, headers: req.headers },
      (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    onward.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
    req.pipe(onward);
    return;
  }
  const file = path === '/' ? 'index.html' : path.slice(1);
  if (!files.has(file) || !types[extname(file)]) { res.writeHead(404).end(); return; }
  const body = file === 'config.js' ? "export const API_URL = '';" : await readFile(join(frontend, file));
  res.writeHead(200, { 'content-type': `${types[extname(file)]}; charset=utf-8`, 'cache-control': 'no-store' }).end(body);
}).listen(port, '127.0.0.1', async () => {
  await tg('setWebhook', { url: `${webUrl}/telegram`, secret_token: webhookSecret(botToken), allowed_updates: ['message'] });
  await tg('setChatMenuButton', { menu_button: { type: 'web_app', text: 'Dasturxon', web_app: { url: webUrl } } });
  console.log(`@${username} is connected to ${webUrl} (test mode ${testMode ? 'on' : 'off'})`);
});

const stop = () => db.close().finally(() => process.exit(0));
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
