import pg from 'pg';
import { createApp, webhookSecret } from './app.js';
import { createStore } from './store.js';
import { createTelegram } from './telegram.js';

const need = (name) => {
  if (!process.env[name]) { console.error(`Missing environment variable: ${name}`); process.exit(1); }
  return process.env[name];
};
const botToken = need('BOT_TOKEN');
const webUrl = need('WEB_URL');
const testMode = process.env.TEST_MODE === 'true';
if (testMode) console.warn('TEST_MODE is on: anyone can replay. Turn it off before launch.');
const ca = process.env.DATABASE_CA; // optional: Supabase's certificate, to verify the server too

const pool = new pg.Pool({
  connectionString: need('DATABASE_URL').replace(/[?&]sslmode=[^&]*/, ''),
  ssl: ca ? { ca } : { rejectUnauthorized: false },
  max: 10, connectionTimeoutMillis: 10_000,
});
pool.on('error', (e) => console.error('idle database connection:', e.message));

// Render sets RENDER_EXTERNAL_URL itself, so the bot connects on every deploy.
const publicUrl = process.env.RENDER_EXTERNAL_URL ?? process.env.PUBLIC_URL;

const tg = createTelegram(botToken);
const { username } = await tg('getMe');
const app = createApp({
  store: createStore(pool), tg,
  config: { botToken, botUsername: username, webUrl, adminId: Number(process.env.ADMIN_ID) || null, channel: process.env.CHANNEL, publicUrl, testMode },
});
const port = Number(process.env.PORT) || 3000;
app.listen(port, () => console.log(`@${username} listening on ${port}`));

if (publicUrl) {
  try {
    await tg('setWebhook', { url: `${publicUrl}/telegram`, secret_token: webhookSecret(botToken), allowed_updates: ['message'] });
    await tg('setChatMenuButton', { menu_button: { type: 'web_app', text: 'Dasturxon', web_app: { url: webUrl } } });
  } catch (e) { console.error('Could not connect the bot:', e.message); }
}

process.on('SIGTERM', () => app.close(() => pool.end().then(() => process.exit(0))));
