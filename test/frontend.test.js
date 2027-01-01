// Checks the app against the server. Needs the frontend repository next to this one, in ../frontend.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { DISHES as DRAWN, dish, isDrawn } from '../src/art.js';
import { cleanQuiz } from '../src/app.js';
import { DISHES } from '../src/store.js';

const frontend = new URL('../../frontend/', import.meta.url);
const here = existsSync(frontend);
const { PACKS, OPTIONS, draw } = here ? await import(new URL('bank.js', frontend)) : {};
const { t } = here ? await import(new URL('i18n.js', frontend)) : {};
const options = { skip: !here && 'no ../frontend folder' };

test('the drawings are the same as in the app', options, async () => {
  const [ours, theirs] = await Promise.all([new URL('../src/art.js', import.meta.url), new URL('art.js', frontend)].map((f) => readFile(f, 'utf8')));
  assert.ok(ours === theirs, 'copy frontend/art.js to backend/src/art.js');
});

test('every bank question can be shown and is accepted by the server', options, () => {
  for (const [name, pack] of Object.entries(PACKS)) {
    assert.ok(pack.length >= 12, `${name} needs spare questions for swapping`);
    assert.equal(new Set(pack.map((p) => `${p.a}-${p.b}`)).size, pack.length);
    for (const id of pack.flatMap((p) => [p.a, p.b])) {
      assert.equal(OPTIONS[id]?.length, 2, id);
      if (!OPTIONS[id][0]) assert.ok(isDrawn(id) && dish(id).includes('<svg'), `${id} has no picture`);
    }
    cleanQuiz(draw(name, 10).map((p) => ({ ...p, pick: 0 })));
  }
});

test('draw never repeats a question already in the quiz', options, () => {
  const used = draw('milliy', 10);
  assert.equal(draw('milliy', 5, used).length, PACKS.milliy.length - 10);
});

test('every dish has texts, and the dish lists match the server', options, () => {
  assert.deepEqual(DRAWN, DISHES);
  assert.deepEqual(Object.keys(t.dishes).sort(), [...DISHES].sort());
});

test('everything is in Uzbek, written in Latin letters', options, async () => {
  const files = [...['i18n.js', 'bank.js', 'app.js'].map((f) => new URL(f, frontend)), new URL('../src/messages.js', import.meta.url)];
  for (const file of files) {
    assert.doesNotMatch(await readFile(file, 'utf8'), /\p{Script=Cyrillic}/u, file.pathname);
  }
});
