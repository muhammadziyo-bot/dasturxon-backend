import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { verifyInitData } from './auth.js';
import { CLOTHS, DISHES, QUIZ_LENGTH } from './store.js';
import { t } from './messages.js';
import { drawCard } from './card.js';
import { MIN_GUESTS, rank } from './ranking.js';

class Refuse extends Error {
  constructor(code, status = 400) { super(code); this.status = status; }
}

const MAX_BODY = 64 * 1024;
const CARDS_KEPT = 200;
const REPLIES_A_DAY = 5; // from one host to one guest
const RANKING_MS = 30_000; // how long the rankings are reused, so they stay cheap
const RATE = { max: 90, windowMs: 60_000 };

/**
 * A question is either a ready-made pair of option ids ({ a: 'osh', b: 'manti' }), which the app
 * translates and draws, or the host's own words ({ custom: true, q, a, b }). `pick` is the answer.
 */
export function cleanQuiz(raw) {
  if (!Array.isArray(raw) || raw.length !== QUIZ_LENGTH) throw new Refuse('bad_input');
  const text = (v, max) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
  return raw.map((item) => {
    const { a, b, pick, custom } = item ?? {};
    if (pick !== 0 && pick !== 1) throw new Refuse('bad_input');
    if (custom) {
      const own = { custom: true, q: text(item.q, 90), a: text(a, 28), b: text(b, 28), pick };
      if (!own.a || !own.b) throw new Refuse('bad_input');
      return own;
    }
    if (![a, b].every((id) => typeof id === 'string' && /^[a-z]{2,16}$/.test(id))) throw new Refuse('bad_input');
    return { a, b, pick };
  });
}
/** What a player may see: everything except the answer. */
const hideAnswer = ({ pick, ...question }) => question;

export const webhookSecret = (token) => createHash('sha256').update(`webhook:${token}`).digest('hex');

async function readJson(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    if ((size += chunk.length) > MAX_BODY) throw new Refuse('too_big', 413);
    chunks.push(chunk);
  }
  let body;
  try { body = JSON.parse(Buffer.concat(chunks).toString() || '{}'); } catch { throw new Refuse('bad_json'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Refuse('bad_json');
  return body;
}

export function createApp({ store, tg, config, log = console }) {
  // testMode lifts the fair-play limits: replays, editing a started quiz, and the rate limit.
  const { botToken, botUsername, webUrl, adminId, channel, publicUrl, testMode = false } = config;
  const webOrigin = new URL(webUrl).origin;
  const channelUrl = channel ? `https://t.me/${channel.replace('@', '')}` : null;
  const channelRow = channelUrl ? [[{ text: t.news, url: channelUrl }]] : [];
  const link = (code) => `https://t.me/${botUsername}?startapp=${code}`;

  // Pictures of tables, by an address nobody can guess. Telegram copies one when it is sent, so
  // memory is enough: after a restart they are simply drawn again.
  const cards = new Map();
  async function cardUrl(host, me, play, tall = false) {
    const { guests } = await store.seats(host.id, me.id);
    const facts = {
      bot: botUsername, host: host.name, sharer: me.name, cloth: host.cloth, score: play?.score, time: play?.time, tall,
      guests: guests.map(({ seat, dish, mine }) => ({ seat, dish, mine })),
    };
    const id = createHash('sha256').update(`card:${botToken}:${host.code}:${JSON.stringify(facts)}`).digest('hex').slice(0, 40);
    const jpeg = cards.get(id) ?? await drawCard(facts);
    cards.delete(id);
    cards.set(id, jpeg); // newest last
    if (cards.size > CARDS_KEPT) cards.delete(cards.keys().next().value);
    return `${publicUrl}/card/${id}.jpg`;
  }

  const hits = new Map();
  setInterval(() => hits.clear(), RATE.windowMs).unref();
  const limit = (id) => {
    const n = (hits.get(id) ?? 0) + 1;
    hits.set(id, n);
    if (n > RATE.max) throw new Refuse('slow_down', 429);
  };

  // Never awaited by a request: a slow or failed message must not break the app.
  async function notify(user, text, code) {
    if (!user?.can_write) return;
    try {
      await tg('sendMessage', {
        chat_id: user.id, text,
        reply_markup: { inline_keyboard: [[{ text: t.see, url: link(code) }]] },
      });
    } catch (e) {
      if (e.code === 403) await store.setCanWrite(user.id, false).catch(() => {});
      else log.error('notify failed:', e.message);
    }
  }

  async function view(host, me) {
    const own = host.id === me.id;
    const [seats, play, locked] = await Promise.all([
      store.seats(host.id, me.id), own ? null : store.playOf(host.id, me.id), own && !testMode ? store.isLocked(host.id) : false,
    ]);
    return {
      code: host.code, name: host.name, photo: host.photo_url, cloth: host.cloth, own, ...seats,
      play: play && !(testMode && play.removed) && { step: play.step, score: play.score, done: !!play.finished_at, closed: play.removed },
      ...(own && { locked, quiz: host.quiz, ranked: host.ranked ?? null }),
      ...(testMode && { canReplay: true }),
    };
  }
  const meView = (u) => ({ code: u.code, name: u.name, hosting: !!u.hosted_at, canWrite: u.can_write });
  async function hostFor(code) {
    const host = typeof code === 'string' ? await store.hostByCode(code) : null;
    if (!host) throw new Refuse('no_table', 404);
    return host;
  }

  let ranked = { at: 0, tables: null };
  const rankedTables = () => {
    if (Date.now() - ranked.at > RANKING_MS) {
      const tables = store.tables();
      ranked = { at: Date.now(), tables };
      tables.catch(() => { ranked = { at: 0, tables: null }; });
    }
    return ranked.tables;
  };

  /** Only the host, or someone who finished the quiz and was not removed, may share a table. */
  async function sharing(me, code) {
    const host = await hostFor(code);
    const play = host.id === me.id ? null : await store.playOf(host.id, me.id);
    if (host.id !== me.id && (!play?.finished_at || play.removed)) throw new Refuse('bad_input');
    return { host, play };
  }

  const api = {
    async open(me, { code }) {
      store.recordVisit(me.id).catch((e) => log.error('visit not recorded:', e.message)); // never worth failing for
      if (isNewTable(code)) code = ''; // the "lay my own table" button
      let host = typeof code === 'string' && code ? await store.hostByCode(code) : null;
      const missing = !!code && !host;
      if (!host && me.hosted_at) host = me;
      return { bot: botUsername, channel: channelUrl, me: meView(me), missing, table: host && await view(host, me) };
    },
    async host(me, { cloth, quiz }) {
      if (!CLOTHS.includes(cloth)) throw new Refuse('bad_input');
      const host = await store.host(me.id, cloth, cleanQuiz(quiz), testMode);
      if (!host) throw new Refuse('locked', 409);
      return { me: meView(host), table: await view(host, host) };
    },
    async play(me, { code, again }) {
      const host = await hostFor(code);
      if (host.id === me.id) throw new Refuse('own_table');
      let play = await store.startPlay(host.id, me.id);
      if (testMode && (again === true || play.removed)) {
        await store.forgetPlay(host.id, me.id);
        play = await store.startPlay(host.id, me.id);
      }
      if (play.removed) throw new Refuse('closed', 403);
      return {
        step: play.step, score: play.score, time: play.time, done: !!play.finished_at,
        question: play.finished_at ? null : hideAnswer(host.quiz[play.step]),
      };
    },
    async answer(me, { code, step, choice }) {
      if (!Number.isInteger(step) || !(step >= 0 && step < QUIZ_LENGTH) || (choice !== 0 && choice !== 1)) throw new Refuse('bad_input');
      const host = await hostFor(code);
      const { pick } = host.quiz[step];
      const play = await store.answer(host.id, me.id, step, choice === pick);
      if (!play) throw new Refuse('stale', 409);
      const result = { right: choice === pick, pick, step: play.step, score: play.score, done: !!play.finished_at };
      if (!result.done) return { ...result, question: hideAnswer(host.quiz[play.step]) };

      const table = await view(host, me);
      const { total } = table;
      // Every one of the first five, then every fifth, so popular hosts aren't flooded.
      if (total <= 5 || total % 5 === 0) notify(host, t.played(me.name, play.score, total), host.code);
      // Scores never change, so each person can lose a given To‘r, and hear about it, only once.
      if (total > 1 && table.guests[0].mine) {
        const beaten = await store.guestAtSeat(host.id, 2);
        notify(beaten, t.beaten(me.name, host.name), host.code);
      }
      return { ...result, table };
    },
    async sit(me, { code, dish, note = '' }) {
      if (!DISHES.includes(dish) || typeof note !== 'string') throw new Refuse('bad_input');
      const host = await hostFor(code);
      if (!await store.sit(host.id, me.id, dish, note.trim().slice(0, 140))) throw new Refuse('closed', 403);
      return { table: await view(host, me) };
    },
    async ranking(me) {
      const [tables, [own]] = await Promise.all([rankedTables(), me.hosted_at ? store.tables(me.id) : []]);
      return {
        ...rank(tables, own, me.id),
        own: me.hosted_at ? { joined: me.ranked === true, guests: own?.guests ?? 0, average: own?.average ?? null, need: Math.max(0, MIN_GUESTS - (own?.guests ?? 0)) } : null,
      };
    },
    /** A host lets everyone find their table, or hides it again. */
    async rank(me, { join }) {
      if (typeof join !== 'boolean' || !me.hosted_at) throw new Refuse('bad_input');
      await store.setRanked(me.id, join);
      ranked = { at: 0, tables: null };
      return this.ranking({ ...me, ranked: join });
    },
    /** The app calls this after the person allowed messages in Telegram's own window. */
    async writable(me) {
      await store.setCanWrite(me.id, true);
      return {};
    },
    async remove(me, { guest: guestCode }) {
      const guest = typeof guestCode === 'string' ? await store.guestByCode(me.id, guestCode) : null;
      if (!guest) throw new Refuse('no_guest', 404);
      await store.removeGuest(me.id, guest.id);
      return { table: await view(me, me) };
    },
    /** The picture that will be sent, for the preview and for Stories. Null if it cannot be made.
     *  `tall` is the shape of an Instagram story, with a marked place for the link. */
    async card(me, { code, tall }) {
      const { host, play } = await sharing(me, code);
      return { url: publicUrl ? await cardUrl(host, me, play, tall === true) : null };
    },
    /** A message inviting people to a table: the sender's own, or one whose quiz they just finished. */
    async share(me, { code }) {
      const { host, play } = await sharing(me, code);
      const text = play ? t.brag(play.score, host.name) : t.invite(me.name);
      const prepare = async (result) => {
        const { id } = await tg('savePreparedInlineMessage', {
          user_id: me.id, result: { id: host.code, title: t.title, ...result },
          allow_user_chats: true, allow_group_chats: true, allow_channel_chats: true,
        });
        return { id };
      };
      if (publicUrl) {
        try {
          const url = await cardUrl(host, me, play);
          return await prepare({
            type: 'photo', photo_url: url, thumbnail_url: url, photo_width: 1080, photo_height: 1350, caption: text,
            reply_markup: { inline_keyboard: [
              [{ text: t.sitDown, url: link(host.code), style: 'success' }],
              [{ text: t.layOwn, url: link(`new_${host.code}`), style: 'primary' }],
            ] },
          });
        } catch (e) { log.error('picture not shared, sending text:', e.message); }
      }
      // The visible link makes Telegram add its own card with the bot's picture and a Launch button.
      return prepare({ type: 'article', input_message_content: { message_text: `${text}\n${link(host.code)}` } });
    },
  };

  // Hosts answer a guest's note through the bot. The bot's question carries the guest's code in a link, so
  // an answer to it is enough; `answering` is for people who just type. Replies are passed on, never stored.
  const answering = new Map(); // host id -> guest code
  const replies = new Map(); // "host:guest" -> how many today
  setInterval(() => { answering.clear(); replies.clear(); }, 24 * 3600_000).unref();

  const tell = (id, text, reply_markup) => tg('sendMessage', { chat_id: id, text, reply_markup });
  const askToStart = (host, guest) => tell(host.id, t.reply.notStarted(guest.name), { inline_keyboard: [[{
    text: t.reply.tell,
    url: `https://t.me/share/url?url=${encodeURIComponent(`https://t.me/${botUsername}?start=xabar_${host.code}`)}&text=${encodeURIComponent(t.reply.tellText)}`,
  }]] });

  async function askForReply(host, code) {
    answering.delete(host.id);
    const guest = await store.guestByCode(host.id, code);
    if (!guest?.note) return tell(host.id, t.reply.gone);
    if (!guest.can_write) return askToStart(host, guest);
    answering.set(host.id, code);
    return tg('sendMessage', {
      chat_id: host.id, text: t.reply.before + guest.name + t.reply.ask(guest.note),
      entities: [{ type: 'text_link', offset: t.reply.before.length, length: guest.name.length, url: `https://t.me/${botUsername}?start=javob_${code}` }],
      link_preview_options: { is_disabled: true },
      reply_markup: { force_reply: true, input_field_placeholder: t.reply.hint },
    });
  }

  async function sendReply(host, code, text) {
    if (!text) return tell(host.id, t.reply.textOnly);
    answering.delete(host.id);
    const guest = await store.guestByCode(host.id, code); // also proves it is this host's guest
    if (!guest?.note) return tell(host.id, t.reply.gone);
    if (!guest.can_write) return askToStart(host, guest);
    const pair = `${host.id}:${guest.id}`;
    const count = replies.get(pair) ?? 0;
    if (count >= REPLIES_A_DAY) return tell(host.id, t.reply.tooMany);
    try {
      await tell(guest.id, t.reply.got(host.name, text.slice(0, 2000)), { inline_keyboard: [[{ text: t.back, url: link(host.code) }]] });
    } catch (e) {
      if (e.code !== 403) { log.error('reply failed:', e.message); return tell(host.id, t.reply.failed); }
      await store.setCanWrite(guest.id, false); // blocked the bot, or never started it
      return askToStart(host, guest);
    }
    replies.set(pair, count + 1);
    return tell(host.id, t.reply.sent(guest.name));
  }

  /** The guest whose note this message answers, if any. */
  function answeredGuest(m) {
    if (m.text?.startsWith('/')) return null;
    const asked = m.reply_to_message;
    if (asked?.from?.username === botUsername) {
      const url = asked.entities?.find((e) => e.type === 'text_link')?.url;
      const code = /[?&]start=javob_([a-z0-9]{9})$/.exec(url ?? '')?.[1];
      if (code) return code;
    }
    return answering.get(m.from.id) ?? null;
  }

  // The admin's messages: /elon goes to everyone, /kanal to the channel. Each is first shown to the admin
  // alone, and only /yubor sends it.
  let draft = null; // { text, entities, toChannel }
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));
  const announcement = (chatId, { text, entities, toChannel }) => tg('sendMessage', {
    chat_id: chatId, text, entities, link_preview_options: { is_disabled: true },
    reply_markup: { inline_keyboard: [
      [{ text: t.announce.ranking, url: link('reyting'), style: 'success' }],
      [toChannel // channels cannot have buttons that open the app by themselves, only links to it
        ? { text: t.announce.make, url: `https://t.me/${botUsername}?startapp`, style: 'primary' }
        : { text: t.announce.table, web_app: { url: webUrl }, style: 'primary' }],
    ] },
  });

  /** The text after a command, with its bold, links and so on. Null if there is none. */
  function afterCommand(m, command) {
    const rest = m.text.slice(command.length);
    const from = m.text.length - rest.trimStart().length;
    const text = rest.trim();
    const entities = (m.entities ?? []).filter((e) => e.offset >= from && e.offset < from + text.length)
      .map((e) => ({ ...e, offset: e.offset - from, length: Math.min(e.length, from + text.length - e.offset) }));
    return text ? { text, entities } : null;
  }

  async function announce(message) {
    let sent = 0;
    const ids = await store.reachableIds();
    for (const id of ids) {
      for (let attempt = 0; attempt < 3; attempt++) {
        try { await announcement(id, message); sent++; break; } catch (e) {
          if (e.code === 403) await store.setCanWrite(id, false);
          if (e.code !== 429) break; // trying again could deliver it twice
          await pause((e.retryAfter ?? 5) * 1000);
        }
      }
      await pause(50); // Telegram allows about 30 messages a second
    }
    await tell(adminId, t.announce.done(sent, ids.length - sent));
  }

  /** Returns true if the message was one of the admin's own commands. */
  async function onAdmin(m) {
    const [command] = (m.text ?? '').split(/\s/, 1);
    if (command === '/elon' || command === '/kanal') {
      const toChannel = command === '/kanal';
      draft = null;
      if (toChannel && !channel) return tell(adminId, t.announce.noChannel);
      const message = afterCommand(m, command);
      if (!message) return tell(adminId, toChannel ? t.announce.howChannel : t.announce.how);
      const ready = { ...message, toChannel };
      await announcement(adminId, ready);
      draft = ready; // only once the admin has seen it
      return tell(adminId, toChannel ? t.announce.confirmChannel(channel) : t.announce.confirm((await store.reachableIds()).length));
    }
    if (command === '/bekor') { draft = null; return tell(adminId, t.announce.cancelled); }
    if (command === '/yubor') {
      const ready = draft;
      draft = null; // first, so the same text can never go out twice
      if (!ready) return tell(adminId, t.announce.none);
      if (ready.toChannel) {
        try { await announcement(channel, ready); } catch (e) { return tell(adminId, t.announce.notPosted(e.message)); }
        return tell(adminId, t.announce.posted);
      }
      await tell(adminId, t.announce.started);
      announce(ready).catch((e) => log.error('announcement failed:', e.message)); // not awaited: Telegram would resend the command
      return true;
    }
    return false;
  }

  async function onUpdate(update) {
    const m = update.message;
    if (!m?.from || m.chat?.type !== 'private') return;
    const me = await store.upsertUser({ id: m.from.id, name: fullName(m.from), canWrite: true });
    if (adminId && me.id === adminId && await onAdmin(m)) return;
    const noteBy = /^\/start javob_([a-z0-9]{9})$/.exec(m.text ?? '')?.[1];
    if (noteBy) { await askForReply(me, noteBy); return; }
    const guestCode = answeredGuest(m);
    if (guestCode) { await sendReply(me, guestCode, m.text?.trim()); return; }
    answering.delete(me.id); // any other command ends it
    if (m.text === '/stats' && adminId && m.from.id === adminId) {
      await tg('sendMessage', { chat_id: m.chat.id, text: t.stats(await store.stats()) });
      return;
    }
    // The app's 🔔 button leads here, and the reply leads back to the same table.
    const table = /^\/start xabar_([a-z0-9]{9})$/.exec(m.text ?? '')?.[1];
    if (table) {
      await tg('sendMessage', {
        chat_id: m.chat.id, text: t.bellOn,
        reply_markup: { inline_keyboard: [[{ text: t.back, url: link(table) }], ...channelRow] },
      });
      return;
    }
    await tg('sendMessage', {
      chat_id: m.chat.id, text: t.start,
      reply_markup: { inline_keyboard: [[{ text: t.open, web_app: { url: webUrl }, style: 'success' }], ...channelRow] },
    });
  }

  async function handle(req, res, path) {
    if (path === '/health') return { version: process.env.RENDER_GIT_COMMIT?.slice(0, 7) }; // set by Render
    if (req.method !== 'POST') throw new Refuse('not_found', 404);

    if (path === '/telegram') {
      if (req.headers['x-telegram-bot-api-secret-token'] !== webhookSecret(botToken)) throw new Refuse('forbidden', 403);
      const update = await readJson(req);
      // Always acknowledge, or Telegram keeps redelivering the same failing update.
      await onUpdate(update).catch((e) => log.error('update failed:', e.message));
      return {};
    }

    const name = /^\/api\/([a-z]+)$/.exec(path)?.[1];
    if (!name || !Object.hasOwn(api, name)) throw new Refuse('not_found', 404);
    const [scheme, initData] = (req.headers.authorization ?? '').split(/ (.*)/s);
    const user = scheme === 'tma' ? verifyInitData(initData ?? '', botToken) : null;
    if (!user) throw new Refuse('unauthorized', 401);
    if (!testMode) limit(user.id);
    const body = await readJson(req);

    // Credit whoever's link brought a first-time user. Ignored for existing users.
    const inviter = name === 'open' && typeof body.code === 'string' ? await store.hostByCode(body.code.replace(/^new_/, '')) : null;
    const me = await store.upsertUser({
      id: user.id, name: fullName(user), photo: user.photo_url,
      canWrite: user.allows_write_to_pm === true,
      invitedBy: inviter && inviter.id !== user.id ? inviter.id : null,
    });
    return api[name](me, body);
  }

  return createServer(async (req, res) => {
    const headers = {
      'content-type': 'application/json', 'cache-control': 'no-store',
      'access-control-allow-origin': webOrigin, vary: 'Origin',
    };
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        ...headers, 'access-control-allow-methods': 'POST',
        'access-control-allow-headers': 'authorization, content-type', 'access-control-max-age': '86400',
      }).end();
      return;
    }
    const card = req.method === 'GET' && cards.get(/^\/card\/([a-f0-9]{40})\.jpg(\?save)?$/.exec(req.url)?.[1]);
    if (card) {
      res.writeHead(200, {
        'content-type': 'image/jpeg', 'content-length': card.length, 'cache-control': 'public, max-age=86400',
        'access-control-allow-origin': '*', // the app and Telegram's web version save it
        ...(req.url.endsWith('?save') && { 'content-disposition': 'attachment; filename="dasturxon.jpg"' }),
      }).end(card);
      return;
    }
    let status = 200;
    let body;
    try {
      body = await handle(req, res, req.url.split('?')[0]);
    } catch (e) {
      status = e instanceof Refuse ? e.status : 500;
      if (status === 500) log.error(e);
      body = { error: e instanceof Refuse ? e.message : 'internal' };
    }
    res.writeHead(status, headers).end(JSON.stringify(body));
  });
}

const isNewTable = (code) => typeof code === 'string' && code.startsWith('new_');
const fullName = (u) => [u.first_name, u.last_name].filter(Boolean).join(' ').trim().slice(0, 64) || 'Mehmon';
