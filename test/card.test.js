import test from 'node:test';
import assert from 'node:assert/strict';
import { choosePlates, clock, cleanName, drawCard } from '../src/card.js';

test('names keep letters the fonts have and lose symbols they lack', () => {
  assert.equal(cleanName('muhammadziyo \uF8FF'), 'muhammadziyo');
  assert.equal(cleanName('CHAROS✨❤️'), 'CHAROS');
  assert.equal(cleanName('𝓙𝓪𝓼𝓾𝓻'), 'Jasur');
  assert.equal(cleanName('Ўткир  O‘g‘li'), 'Ўткир O‘g‘li');
  assert.equal(cleanName('🔥🔥'), '');
});

test('times read like a clock', () => {
  assert.deepEqual([5, 42, 125, 3661].map(clock), ['0:05', '0:42', '2:05', '1:01:01']);
});

test('the sharer is always at the table in the picture', () => {
  const guests = Array.from({ length: 12 }, (_, i) => ({ seat: i + 1, dish: 'osh', mine: i === 10 }));
  assert.deepEqual(choosePlates(guests).map((g) => g.seat), [1, 2, 3, 4, 5, 6, 11]);
  assert.equal(choosePlates(guests.slice(0, 3)).length, 3);
});

test('draws a JPEG for an empty table and an unprintable name', async () => {
  for (const [score, guests] of [[undefined, []], [8, [{ seat: 1, dish: null, mine: true }]]]) {
    const jpeg = await drawCard({ bot: 'b', host: '🔥', sharer: '🔥', cloth: 'atlas', score, guests });
    assert.equal(jpeg.subarray(0, 3).toString('hex'), 'ffd8ff');
    assert.ok(jpeg.length < 1_000_000);
  }
});
