// Runs the whole thing on your machine: real server code, an in-memory Postgres,
// and a pretend Telegram. Open http://localhost:3000/?as=1 (as=2, 3... are other people).
import { createServer, request } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { createApp } from '../src/app.js';
import { signInitData } from '../src/auth.js';
import { createStore, DISHES } from '../src/store.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const port = Number(process.env.PORT) || 3000;
const token = 'dev:token';
const names = ['Dilnoza', 'Jasur', 'Malika', 'Bekzod', 'Aziza', 'Sardor', 'Nilufar', 'Timur', 'Kamola', 'Otabek'];

const db = new PGlite();
await db.exec(await readFile(join(root, 'backend/database/schema.sql'), 'utf8'));
const store = createStore(db);
const tg = async (method, params) => { console.log('[telegram]', method, params.text ?? ''); return { id: 'dev' }; };
const api = createApp({ store, tg, config: { botToken: token, botUsername: 'dasturxon_dev_bot', channel: '@dasturxon_news', webUrl: `http://localhost:${port}`, publicUrl: `http://localhost:${port}`, testMode: process.env.TEST_MODE !== 'false' } });
await new Promise((r) => api.listen(0, '127.0.0.1', r));
const apiPort = api.address().port;

// Person 1 already has a table with a few guests.
for (let i = 1; i <= 8; i++) await store.upsertUser({ id: i, name: names[i - 1], canWrite: true });
const pairs = [['osh', 'manti'], ['kokchoy', 'qorachoy'], ['somsa', 'shashlik'], ['qovun', 'tarvuz'], ['lagmon', 'norin'],
  ['muzqaymoq', 'shokolad'], ['pizza', 'burger'], ['gilos', 'qulupnay'], ['anor', 'uzum']];
await store.host(1, 'atlas', [
  ...pairs.map(([a, b], i) => ({ a, b, pick: i % 2 })),
  { custom: true, q: 'Dilnoza oshni nima bilan yeydi?', a: '🍅 Achichuk', b: '🥛 Qatiq', pick: 0 },
]);
for (const [id, score] of [[3, 7], [4, 9], [5, 8], [6, 5], [7, 6], [8, 3]]) {
  await store.startPlay(1, id);
  for (let step = 0; step < 10; step++) await store.answer(1, id, step, step < score);
  await store.sit(1, id, DISHES[(id * 5) % 12], id % 2 ? 'Har doim birga bo‘laylik!' : '');
}
await db.exec("update guests set started_at = finished_at - (20 + guest_id * 7) * interval '1 second'");
// Other tables, for the rankings.
await db.exec(`
  insert into users (id, code, name) select 400 + i, 'visitor' || lpad(i::text, 2, '0'), 'Mehmon ' || i from generate_series(1, 48) i;
  insert into users (id, code, name, quiz, hosted_at, ranked)
    select 300 + i, 'table00' || lpad(i::text, 2, '0'), (array['Shahzoda','Javohir','Madina','Abdulloh','Zarina','Diyor','Sevinch','Islom','Laylo','Umid','Muxlisa Abdurahmonova'])[1 + (i - 1) % 11],
      (select quiz from users where id = 1), now(), true from generate_series(1, 34) i;
  insert into guests (host_id, guest_id, dish, step, score, started_at, finished_at)
    select 300 + h, 400 + g, 'osh', 10, 10 - (g * h) % (2 + h % 5), now() - h * interval '1 minute' - (25 + (g * h) % 50) * interval '1 second', now() - h * interval '1 minute'
    from generate_series(1, 34) h, generate_series(1, 48) g where g <= greatest(5, 50 - h * 4);`);
const demoCode = (await store.userById(1)).code;

const shim = `
  const q = new URLSearchParams(location.search);
  const noop = () => {};
  // Telegram's share window does not exist in a browser, so show who would get the link instead.
  function shareWindow(link) {
    const shared = new URL(link).searchParams;
    const code = new URL(shared.get('url')).searchParams.get('startapp');
    const box = document.createElement('dialog');
    box.innerHTML = '<div class="sheet"><h2>Test: Telegram share window</h2><p class="meta">Only on your computer. In Telegram this is a list of your chats, groups and channels. They would get:</p><p class="note"></p><a class="btn" target="_blank" style="display:grid;place-items:center;text-decoration:none">Open it as a new friend</a><button class="btn quiet">Close</button></div>';
    box.querySelector('.note').textContent = shared.get('text') + ' ' + shared.get('url');
    const a = box.querySelector('a');
    a.href = '/?as=' + (100 + Math.floor(Math.random() * 9000)) + '&code=' + encodeURIComponent(code);
    a.onclick = box.querySelector('button').onclick = () => box.close();
    box.onclose = () => box.remove();
    document.body.append(box);
    box.showModal();
  }
  window.Telegram = { WebApp: {
    initData: q.get('init'), initDataUnsafe: { start_param: q.get('code') || undefined, user: {} },
    ready: noop, expand: noop, setHeaderColor: noop, setBackgroundColor: noop, setBottomBarColor: noop,
    isVersionAtLeast: (v) => v === '6.9', requestWriteAccess: (cb) => cb(confirm('Telegram: botga xabar yuborishga ruxsat berasizmi?')), BackButton: { show: noop, hide: noop, onClick: noop },
    HapticFeedback: { impactOccurred: noop, notificationOccurred: noop, selectionChanged: noop },
    openLink: (link) => open(link), openTelegramLink: (link) => (link.includes('/share/') ? shareWindow(link) : alert('Telegram: ' + link)),
    showConfirm: (m, cb) => cb(confirm(m)),
  } };`;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };

createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${port}`);
  if (/^\/(api|card)\//.test(url.pathname)) {
    req.pipe(request({ port: apiPort, path: req.url, method: req.method, headers: req.headers },
      (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); }));
    return;
  }
  if (url.pathname === '/' && !url.searchParams.has('init')) {
    const id = Number(url.searchParams.get('as')) || 1;
    url.searchParams.set('init', signInitData({ id, first_name: names[id - 1] ?? `Mehmon ${id}` }, token));
    if (url.searchParams.get('code') === 'demo') url.searchParams.set('code', demoCode);
    res.writeHead(302, { location: url.pathname + url.search }).end();
    return;
  }
  const send = (type, body) => res.writeHead(200, { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store' }).end(body);
  if (url.pathname === '/dev-telegram.js') return send('text/javascript', shim);
  if (url.pathname === '/config.js') return send('text/javascript', "export const API_URL = '';");
  const file = normalize(url.pathname === '/' ? '/index.html' : url.pathname);
  try {
    let body = await readFile(join(root, 'frontend', file));
    if (file === '/index.html') body = body.toString().replace('https://telegram.org/js/telegram-web-app.js', '/dev-telegram.js');
    send(types[extname(file)] ?? 'application/octet-stream', body);
  } catch { res.writeHead(404).end(); }
}).listen(port, '127.0.0.1', () => {
  console.log(`Your table:       http://localhost:${port}/?as=1`);
  console.log(`As an invitee:    http://localhost:${port}/?as=2&code=demo`);
  console.log(`As a new person:  http://localhost:${port}/?as=9`);
});
