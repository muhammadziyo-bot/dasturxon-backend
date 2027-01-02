import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { cleanQuiz, createApp, webhookSecret } from '../src/app.js';
import { signInitData, verifyInitData } from '../src/auth.js';
import { createStore } from '../src/store.js';

const TOKEN = '1:test';
const schema = await readFile(new URL('../database/schema.sql', import.meta.url), 'utf8');

const QUIZ = Array.from({ length: 10 }, (_, i) => ({ a: 'osh', b: 'manti', pick: i % 2 }));

async function setup(t, options = {}) {
  const db = new PGlite();
  await db.exec(schema);
  await db.exec(schema); // must be safe to re-run
  const sent = [];
  const blocked = new Set();
  const tg = async (method, params) => { sent.push({ method, ...params }); if (blocked.has(params.chat_id)) throw Object.assign(new Error('blocked'), { code: 403 }); if (options.refusePhotos && params.result?.type === 'photo') throw new Error('no photo'); return { id: 'prep' }; };
  const app = createApp({ store: createStore(db), tg, log: { error() {} },
    config: { botToken: TOKEN, botUsername: 'b', webUrl: 'https://web.test/', adminId: 1, ...options } });
  await new Promise((r) => app.listen(0, r));
  t.after(async () => { app.closeAllConnections(); app.close(); await db.close(); });
  const base = `http://localhost:${app.address().port}`;
  const call = async (id, name, body = {}, extra = {}) => {
    const init = signInitData({ id, first_name: `U${id}`, allows_write_to_pm: true, ...extra }, TOKEN);
    const res = await fetch(`${base}/api/${name}`, { method: 'POST', headers: { authorization: `tma ${init}` }, body: JSON.stringify(body) });
    return { status: res.status, ...(await res.json()) };
  };
  const host = async (id) => (await call(id, 'host', { cloth: 'atlas', quiz: QUIZ })).me.code;
  /** Plays the whole quiz, getting exactly `score` right. */
  const play = async (id, code, score) => {
    let last = await call(id, 'play', { code });
    for (let step = 0; step < 10; step++) {
      last = await call(id, 'answer', { code, step, choice: step < score ? QUIZ[step].pick : 1 - QUIZ[step].pick });
    }
    return last;
  };
  return { db, sent, blocked, base, call, host, play };
}

test('initData: accepts genuine, rejects tampered, stale and wrong-token', () => {
  const good = signInitData({ id: 5, first_name: 'A' }, TOKEN);
  assert.equal(verifyInitData(good, TOKEN).id, 5);
  assert.equal(verifyInitData(good.replace('5', '6'), TOKEN), null);
  assert.equal(verifyInitData(good, 'other'), null);
  assert.equal(verifyInitData('', TOKEN), null);
  assert.equal(verifyInitData(signInitData({ id: 5 }, TOKEN, 1000), TOKEN), null);
});

test('API refuses unsigned calls, unknown and inherited method names', async (t) => {
  const { base, call } = await setup(t);
  assert.equal((await fetch(`${base}/api/open`, { method: 'POST' })).status, 401);
  assert.equal((await call(1, 'constructor')).status, 404);
});

test('invite loop: host, friend plays, friend becomes host with credit', async (t) => {
  const { db, sent, call, host, play } = await setup(t);
  assert.equal((await call(1, 'open')).table, null);
  const code = await host(1);
  assert.equal((await call(2, 'open', { code })).table.own, false);
  const end = await play(2, code, 7);
  assert.equal(end.done, true);
  assert.equal(end.score, 7);
  assert.equal(end.table.total, 1);
  assert.match(sent.find((m) => m.chat_id === 1).text, /7\/10/);
  await host(2);
  assert.equal(Number((await db.query('select invited_by from users where id = 2')).rows[0].invited_by), 1);
});

test('answers never reach a player before they answer', async (t) => {
  const { call, host } = await setup(t);
  const code = await host(1);
  const seen = [await call(2, 'open', { code }), await call(2, 'play', { code })];
  assert.ok(!JSON.stringify(seen).includes('pick'));
  assert.equal('quiz' in seen[0].table, false);
  const reply = await call(2, 'answer', { code, step: 0, choice: 1 });
  assert.equal(reply.right, false);
  assert.equal(reply.pick, 0);
  assert.equal('pick' in reply.question, false);
});

test('one attempt: no double answers, skipping or replaying; leaving and returning resumes', async (t) => {
  const { call, host, play } = await setup(t);
  const code = await host(1);
  assert.equal((await call(2, 'answer', { code, step: 0, choice: 0 })).error, 'stale'); // not started
  await call(2, 'play', { code });
  const twice = await Promise.all([0, 1].map((choice) => call(2, 'answer', { code, step: 0, choice })));
  assert.deepEqual(twice.map((r) => r.status).sort(), [200, 409]);
  assert.equal((await call(2, 'answer', { code, step: 9, choice: 0 })).error, 'stale');
  assert.equal((await call(2, 'play', { code })).step, 1);
  assert.equal((await call(2, 'open', { code })).table.total, 0); // no seat until finished
  await play(3, code, 4);
  assert.equal((await play(3, code, 10)).error, 'stale');
  assert.equal((await call(3, 'play', { code })).score, 4);
});

test('seating: best score, then fastest; the beaten leader is told', async (t) => {
  const { db, call, host, play, sent } = await setup(t);
  const code = await host(1);
  await play(2, code, 6);
  await play(3, code, 9);
  assert.equal(sent.filter((m) => m.chat_id === 2).length, 1);
  await play(4, code, 9);
  await db.exec(`update guests set started_at = finished_at - interval '90 seconds' where guest_id = 3;
                 update guests set started_at = finished_at - interval '20 seconds' where guest_id = 4`);
  const { table } = await call(1, 'open');
  assert.deepEqual(table.guests.map((g) => [g.name, g.seat]), [['U4', 1], ['U3', 2], ['U2', 3]]);
  assert.deepEqual(table.guests.slice(0, 2).map((g) => g.time), [20, 90]);
  assert.equal((await call(3, 'play', { code })).time, 90);
});

test('quiz can change until someone starts it, then locks', async (t) => {
  const { call, host } = await setup(t);
  const code = await host(1);
  assert.equal((await call(1, 'host', { cloth: 'anor', quiz: QUIZ })).table.locked, false);
  await call(2, 'play', { code });
  assert.equal((await call(1, 'host', { cloth: 'atlas', quiz: QUIZ })).error, 'locked');
});

test('replaying and editing a started quiz work only in test mode', async (t) => {
  for (const testMode of [false, true]) {
    const { call, host, play } = await setup(t, { testMode });
    const code = await host(1);
    await play(2, code, 4);
    const again = await call(2, 'play', { code, again: true });
    assert.equal(again.done, !testMode);
    assert.equal((await call(2, 'open', { code })).table.canReplay, testMode || undefined);
    if (testMode) assert.equal((await play(2, code, 9)).score, 9);
    const [guest] = (await call(1, 'open')).table.guests;
    await call(1, 'remove', { guest: guest.id });
    assert.equal(!!(await call(2, 'open', { code })).table.play, !testMode);
    assert.equal((await call(2, 'play', { code })).error, testMode ? undefined : 'closed');
    assert.equal((await call(1, 'open')).table.locked, !testMode);
    assert.equal((await call(1, 'host', { cloth: 'anor', quiz: QUIZ })).status, testMode ? 200 : 409);
  }
});

test('quiz input is checked and custom text is trimmed', () => {
  const withFirst = (item) => [item, ...QUIZ.slice(1)];
  for (const bad of [null, [], QUIZ.slice(1), withFirst(null), withFirst({ a: 'osh', b: 'manti' }),
    withFirst({ a: '<b>', b: 'osh', pick: 0 }), withFirst({ custom: true, a: ' ', b: 'x', pick: 0 })]) {
    assert.throws(() => cleanQuiz(bad), /bad_input/);
  }
  const [own] = cleanQuiz(withFirst({ custom: true, q: ' Kim? ', a: 'x'.repeat(99), b: ' b ', pick: 1, extra: 1 }));
  assert.deepEqual(own, { custom: true, q: 'Kim?', a: 'x'.repeat(28), b: 'b', pick: 1 });
});

test('dish and note come after the quiz; notes are private to host and author', async (t) => {
  const { call, host, play } = await setup(t);
  const code = await host(1);
  assert.equal((await call(2, 'sit', { code, dish: 'osh' })).status, 403);
  await play(2, code, 5);
  assert.equal((await call(2, 'sit', { code, dish: 'pizza' })).error, 'bad_input');
  assert.equal((await call(2, 'sit', { code, dish: 'osh', note: ' secret ' })).table.guests[0].note, 'secret');
  const other = (await call(3, 'open', { code })).table.guests[0];
  assert.equal(other.hasNote, true);
  assert.equal('note' in other, false);
  assert.equal((await call(1, 'open')).table.guests[0].note, 'secret');
});

test('removed guests lose their seat for good; only the host can remove', async (t) => {
  const { call, host, play } = await setup(t);
  const code = await host(1);
  await play(2, code, 8);
  const guest = (await play(3, code, 6)).table.guests[0].id;
  assert.equal((await call(3, 'remove', { guest })).status, 404);
  const { table } = await call(1, 'remove', { guest });
  assert.deepEqual(table.guests.map((g) => [g.name, g.seat]), [['U3', 1]]);
  assert.equal((await call(2, 'play', { code })).error, 'closed');
  assert.equal((await call(1, 'play', { code })).error, 'own_table');
});

test('sharing: own invite, or a brag once finished', async (t) => {
  const { call, host, play, sent } = await setup(t);
  const code = await host(1);
  await call(1, 'share', { code });
  assert.ok(sent.at(-1).result.input_message_content.message_text.endsWith(`https://t.me/b?startapp=${code}`));
  assert.equal((await call(2, 'share', { code })).error, 'bad_input');
  await play(2, code, 8);
  await call(2, 'share', { code });
  assert.match(sent.at(-1).result.input_message_content.message_text, /8\/10/);
});

test('sharing a picture: public address, two buttons, text if anything fails', async (t) => {
  const { base, call, host, play, sent } = await setup(t, { publicUrl: 'https://api.test' });
  const code = await host(1);
  assert.equal((await call(2, 'card', { code })).error, 'bad_input'); // has not played
  await play(2, code, 8);
  const { url } = await call(2, 'card', { code });
  assert.match(url, /^https:\/\/api\.test\/card\/[a-f0-9]{40}\.jpg$/);
  const picture = await fetch(url.replace('https://api.test', base));
  assert.equal(picture.headers.get('content-type'), 'image/jpeg');
  assert.ok((await picture.arrayBuffer()).byteLength > 10_000);
  assert.equal((await fetch(`${base}/card/${'0'.repeat(40)}.jpg`)).status, 404);

  const tall = (await call(2, 'card', { code, tall: true })).url;
  assert.notEqual(tall, url);
  const saved = await fetch(`${tall.replace('https://api.test', base)}?save`);
  assert.match(saved.headers.get('content-disposition'), /attachment/);
  assert.equal(saved.headers.get('access-control-allow-origin'), '*');
  await saved.arrayBuffer();

  await call(2, 'share', { code });
  const { result } = sent.at(-1);
  assert.equal(result.type, 'photo');
  assert.equal(result.photo_url, url);
  assert.match(result.caption, /8\/10/);
  assert.deepEqual(result.reply_markup.inline_keyboard.flat().map((b) => b.url),
    [`https://t.me/b?startapp=${code}`, `https://t.me/b?startapp=new_${code}`]);

  const refusing = await setup(t, { publicUrl: 'https://api.test', refusePhotos: true });
  const own = await refusing.host(1);
  assert.equal((await refusing.call(1, 'share', { code: own })).id, 'prep');
  assert.equal(refusing.sent.at(-1).result.type, 'article');
});

test('"lay my own table" opens no table but credits the host', async (t) => {
  const { db, call, host } = await setup(t);
  const code = await host(1);
  const opened = await call(2, 'open', { code: `new_${code}` });
  assert.equal(opened.table, null);
  assert.equal(opened.missing, false);
  assert.equal(Number((await db.query('select invited_by from users where id = 2')).rows[0].invited_by), 1);
  assert.equal((await call(1, 'open', { code: `new_${code}` })).table.own, true);
});

test('the bell button starts the bot, which then may write and leads back to the table', async (t) => {
  const { base, call, host, sent } = await setup(t);
  const code = await host(1);
  const quiet = { allows_write_to_pm: undefined };
  assert.equal((await call(2, 'open', { code }, quiet)).me.canWrite, false);
  await fetch(`${base}/telegram`, { method: 'POST', headers: { 'x-telegram-bot-api-secret-token': webhookSecret(TOKEN) },
    body: JSON.stringify({ message: { from: { id: 2, first_name: 'U2' }, chat: { id: 2, type: 'private' }, text: `/start xabar_${code}` } }) });
  assert.match(sent.at(-1).text, /🔔/);
  assert.equal(sent.at(-1).reply_markup.inline_keyboard[0][0].url, `https://t.me/b?startapp=${code}`);
  assert.equal((await call(2, 'open', { code }, quiet)).me.canWrite, true);
});

test('allowing messages in the app is enough for the bot to write', async (t) => {
  const { call } = await setup(t);
  const quiet = { allows_write_to_pm: undefined };
  assert.equal((await call(2, 'open', {}, quiet)).me.canWrite, false);
  assert.equal((await call(2, 'writable', {}, quiet)).status, 200);
  assert.equal((await call(2, 'open', {}, quiet)).me.canWrite, true);
  assert.equal((await call(3, 'open', {}, quiet)).me.canWrite, false);
});

test('a host replies to a note through the bot', async (t) => {
  const { base, call, host, play, sent, blocked } = await setup(t);
  const code = await host(1);
  const from = async (id, text, extra = {}) => {
    const before = sent.length;
    await fetch(`${base}/telegram`, { method: 'POST', headers: { 'x-telegram-bot-api-secret-token': webhookSecret(TOKEN) },
      body: JSON.stringify({ message: { from: { id, first_name: `U${id}` }, chat: { id, type: 'private' }, text, ...extra } }) });
    return sent.slice(before);
  };
  await play(2, code, 5);
  const guest = (await call(1, 'open')).table.guests[0].id;
  const start = `/start javob_${guest}`;
  assert.match((await from(1, start))[0].text, /topilmadi/); // no note yet
  await call(2, 'sit', { code, dish: 'osh', note: 'Baxtli bo‘l!' });

  // Typing straight away.
  const [question] = await from(1, start);
  assert.match(question.text, /U2 yozuviga javob:\n«Baxtli bo‘l!»/);
  const { offset, length } = question.entities[0];
  assert.equal(question.text.slice(offset, offset + length), 'U2');
  assert.match((await from(1, undefined, { photo: [] }))[0].text, /faqat matn/);
  const [reply, done] = await from(1, 'Rahmat, <b>do‘stim</b>');
  assert.equal(reply.chat_id, 2);
  assert.match(reply.text, /U1 yozuvingizga javob berdi:\n\nRahmat, <b>do‘stim<\/b>/);
  assert.equal(reply.parse_mode, undefined);
  assert.equal(done.chat_id, 1);
  // The next message is an ordinary one again, but answering the old question still works.
  assert.ok((await from(1, 'salom')).every((m) => m.chat_id === 1));
  const asked = { reply_to_message: { from: { username: 'b' }, entities: question.entities } };
  assert.equal((await from(1, 'Yana', asked))[0].chat_id, 2);

  // Nobody else can use the question to write to this guest.
  assert.ok((await from(3, 'Hey', asked)).every((m) => m.chat_id === 3));
  assert.ok((await from(3, start)).every((m) => m.chat_id === 3));

  for (let i = 0; i < 3; i++) await from(1, 'Yana', asked);
  assert.match((await from(1, 'Yana', asked)).at(-1).text, /bugun yetarlicha/);

  // Someone who never started the bot, or has blocked it.
  const quiet = { allows_write_to_pm: undefined };
  await call(4, 'play', { code }, quiet);
  for (let step = 0; step < 10; step++) await call(4, 'answer', { code, step, choice: 0 }, quiet);
  await call(4, 'sit', { code, dish: 'osh', note: 'Salom' }, quiet);
  const second = (await call(1, 'open')).table.guests.find((g) => g.name === 'U4').id;
  const [told, ...rest] = await from(1, `/start javob_${second}`);
  assert.match(told.text, /U4 hali botni boshlamagan/);
  assert.ok(decodeURIComponent(told.reply_markup.inline_keyboard[0][0].url).includes(`start=xabar_${code}`));
  assert.equal(rest.length, 0);
  await from(4, `/start xabar_${code}`);
  assert.match((await from(1, `/start javob_${second}`))[0].text, /yozuviga javob/);
  blocked.add(4);
  const after = await from(1, 'Salom!');
  assert.match(after.at(-1).text, /U4 hali botni boshlamagan/);
});

test('rankings list only hosts who agreed, and everyone may play there', async (t) => {
  const { db, call, host, play } = await setup(t);
  const [one, two] = [await host(1), await host(2)];
  for (let id = 10; id < 15; id++) await play(id, one, 6);
  for (let id = 10; id < 16; id++) await play(id, two, 9);

  const before = await call(1, 'ranking');
  assert.deepEqual(before.big.list, []);
  assert.equal(before.big.place, 1);
  assert.equal(before.own.joined, false);
  assert.equal((await call(1, 'open')).table.ranked, null);
  assert.equal((await call(50, 'rank', { join: true })).error, 'bad_input'); // has no table
  assert.equal((await call(1, 'rank', { join: 'yes' })).error, 'bad_input');

  assert.equal((await call(1, 'rank', { join: true })).big.list[0].mine, true);
  const mine = await call(1, 'ranking');
  assert.deepEqual(mine.big.list.map((x) => x.name), ['U1']); // U2 has more guests, but did not agree
  const both = await call(2, 'rank', { join: true });
  assert.deepEqual(both.big.list.map((x) => [x.name, x.guests, x.average]), [['U2', 6, 9], ['U1', 5, 6]]);
  const second = await call(1, 'ranking');
  assert.deepEqual([second.big.place, second.big.gap, second.close.place], [2, 2, 2]);

  // The middle time counts, so one very slow guest changes nothing.
  await db.exec(`update guests set started_at = finished_at - (case guest_id when 10 then 9000 else 40 end) * interval '1 second' where host_id = 1`);
  assert.equal((await call(1, 'rank', { join: true })).big.list[1].pace, 40);

  const stranger = await call(60, 'ranking');
  assert.equal(stranger.own, null);
  assert.ok(!JSON.stringify(stranger).includes('pick'));
  assert.equal((await play(60, stranger.big.list[0].code, 3)).done, true);

  assert.deepEqual((await call(2, 'rank', { join: false })).big.list.map((x) => x.name), ['U1']);
  assert.equal((await call(2, 'open')).table.ranked, false);
});

test('announcements: only the admin, seen first, sent once to those who allow it', async (t) => {
  const { base, call, sent, blocked } = await setup(t);
  const from = async (id, text) => {
    const before = sent.length;
    await fetch(`${base}/telegram`, { method: 'POST', headers: { 'x-telegram-bot-api-secret-token': webhookSecret(TOKEN) },
      body: JSON.stringify({ message: { from: { id, first_name: `U${id}` }, chat: { id, type: 'private' }, text } }) });
    return () => sent.slice(before);
  };
  for (const id of [2, 3, 4]) await call(id, 'open');
  await call(5, 'open', {}, { allows_write_to_pm: undefined });
  blocked.add(4);

  await from(2, '/elon Salom');
  await from(2, '/yubor');
  assert.ok(sent.every((m) => m.chat_id === 2 && m.text !== 'Salom'));

  const preview = (await from(1, '/elon Birinchi qator\n\nIkkinchi 👑'))();
  assert.deepEqual(preview.map((m) => m.chat_id), [1, 1]);
  assert.equal(preview[0].text, 'Birinchi qator\n\nIkkinchi 👑');
  const [[ranking], [table]] = preview[0].reply_markup.inline_keyboard;
  assert.deepEqual([ranking.url, ranking.style], ['https://t.me/b?startapp=reyting', 'success']);
  assert.deepEqual([table.web_app.url, table.style], ['https://web.test/', 'primary']);
  assert.match(preview[1].text, /4 kishiga/);

  const out = await from(1, '/yubor');
  while (!out().some((m) => /Yetib bormadi/.test(m.text))) await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(out().filter((m) => m.text.startsWith('Birinchi')).map((m) => m.chat_id), [1, 2, 3, 4]);
  assert.match(out().at(-1).text, /Yuborildi: 3\nYetib bormadi: 1/);
  assert.match((await from(1, '/yubor'))()[0].text, /xabar yo‘q/);
  await from(1, '/elon Yana');
  await from(1, '/bekor');
  assert.match((await from(1, '/yubor'))()[0].text, /xabar yo‘q/);
});

test('stats count who came back, once a day each', async (t) => {
  const { db, call } = await setup(t);
  for (const id of [1, 2, 3, 4]) await call(id, 'open');
  await call(2, 'open');
  await db.exec(`update users set created_at = now() - interval '1 day' where id in (2, 5);
                 update users set created_at = now() - interval '9 days' where id = 3;
                 insert into users (id, code, name, created_at) values (6, 'six', 'U6', now() - interval '1 day')`);
  const s = await createStore(db).stats();
  assert.deepEqual([s.today, s.returned, s.joined_yesterday, s.back_next_day], [4, 2, 2, 1]);
});

test('the news channel is linked from the app and the welcome message, if there is one', async (t) => {
  for (const channel of ['@gap', undefined]) {
    const { base, call, sent } = await setup(t, { channel });
    assert.equal((await call(1, 'open')).channel, channel ? 'https://t.me/gap' : null);
    await fetch(`${base}/telegram`, { method: 'POST', headers: { 'x-telegram-bot-api-secret-token': webhookSecret(TOKEN) },
      body: JSON.stringify({ message: { from: { id: 2, first_name: 'U2' }, chat: { id: 2, type: 'private' }, text: '/start' } }) });
    assert.deepEqual(sent.at(-1).reply_markup.inline_keyboard.slice(1).flat().map((b) => b.url), channel ? ['https://t.me/gap'] : []);
  }
});

test('channel posts: only the admin, seen first, with formatting kept', async (t) => {
  const run = async (options) => {
    const { base, sent, blocked } = await setup(t, options);
    const from = async (id, text, entities) => {
      const before = sent.length;
      await fetch(`${base}/telegram`, { method: 'POST', headers: { 'x-telegram-bot-api-secret-token': webhookSecret(TOKEN) },
        body: JSON.stringify({ message: { from: { id, first_name: `U${id}` }, chat: { id, type: 'private' }, text, entities } }) });
      return sent.slice(before);
    };
    return { from, sent, blocked };
  };
  const { from, sent, blocked } = await run({ channel: '@gap' });
  await from(2, '/kanal Salom');
  await from(2, '/yubor');
  assert.ok(sent.every((m) => m.chat_id === 2 && m.text !== 'Salom'));

  const text = '/kanal\n👀 Nima gap?\n\nYangilik ';
  const preview = await from(1, text, [{ type: 'bot_command', offset: 0, length: 6 }, { type: 'bold', offset: 7, length: 12 }, { type: 'italic', offset: text.indexOf('Yangilik'), length: 9 }]);
  assert.deepEqual(preview.map((m) => m.chat_id), [1, 1]);
  const [post] = await from(1, '/yubor');
  assert.equal(post.chat_id, '@gap');
  assert.equal(post.text, '👀 Nima gap?\n\nYangilik');
  assert.deepEqual(post.entities.map((e) => [e.type, post.text.slice(e.offset, e.offset + e.length)]), [['bold', '👀 Nima gap?'], ['italic', 'Yangilik']]);
  assert.ok(post.reply_markup.inline_keyboard.flat().every((b) => b.url?.startsWith('https://t.me/b?startapp')));
  assert.match((await from(1, '/yubor'))[0].text, /xabar yo‘q/);

  blocked.add('@gap'); // not an admin there
  await from(1, '/kanal Yana');
  assert.match((await from(1, '/yubor')).at(-1).text, /Post chiqmadi/);

  assert.match((await (await run({})).from(1, '/kanal Salom'))[0].text, /CHANNEL/);
});

test('busy hosts are not flooded', async (t) => {
  const { call, host, play, sent } = await setup(t);
  const code = await host(1);
  for (let id = 2; id <= 12; id++) await play(id, code, 5);
  assert.equal(sent.filter((m) => m.chat_id === 1).length, 6); // guests 1-5 and 10
});

test('webhook needs the secret; /start replies; /stats is admin only', async (t) => {
  const { base, sent } = await setup(t);
  const post = (id, text, secret) => fetch(`${base}/telegram`, { method: 'POST',
    headers: { 'x-telegram-bot-api-secret-token': secret },
    body: JSON.stringify({ message: { from: { id, first_name: 'A' }, chat: { id, type: 'private' }, text } }) });
  assert.equal((await post(2, '/start', 'nope')).status, 403);
  assert.equal(sent.length, 0);
  await post(2, '/start', webhookSecret(TOKEN));
  assert.equal(sent[0].reply_markup.inline_keyboard[0][0].web_app.url, 'https://web.test/');
  await post(2, '/stats', webhookSecret(TOKEN));
  assert.ok(!sent[1].text.startsWith('Foydalanuvchilar'));
  await post(1, '/stats', webhookSecret(TOKEN));
  assert.match(sent[2].text, /^Foydalanuvchilar: 2\nBot yoza oladiganlar: 2\n/);
});
