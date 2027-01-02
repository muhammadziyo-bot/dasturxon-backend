import test from 'node:test';
import assert from 'node:assert/strict';
import { rank } from '../src/ranking.js';

const table = (id, guests, average, more = {}) => ({ id, code: `c${id}`, name: `T${id}`, guests, average, pace: 60, reached: id, ...more });
const names = (r) => r.list.map((x) => x.name);

test('one ranking by guests, the other by average from five guests', () => {
  const r = rank([table(1, 4, 10), table(2, 10, 9.3), table(3, 30, 6)], undefined, 99);
  assert.deepEqual(names(r.big), ['T3', 'T2', 'T1']);
  assert.deepEqual(names(r.close), ['T2', 'T3']);
  assert.equal(r.big.place, null);
});

test('ties: first to reach the number of guests; then the faster guests', () => {
  const r = rank([table(1, 9, 8.04, { reached: 50, pace: 30 }), table(2, 9, 8, { reached: 20, pace: 20 })], undefined, 99);
  assert.deepEqual(names(r.big), ['T2', 'T1']);
  assert.deepEqual(names(r.close), ['T2', 'T1']); // both show as 8/10
});

test('at most a hundred are listed, but everyone learns their place', () => {
  const many = Array.from({ length: 130 }, (_, i) => table(i + 1, 500 - i, 5));
  const r = rank(many, many[119], 120);
  assert.equal(r.big.list.length, 100);
  assert.equal(r.big.place, 120);
});

test('the gap really lifts the viewer, and a hidden table still learns its place', () => {
  const others = [table(1, 9, 5), table(2, 7, 9)];
  const own = table(3, 7, 4);
  const r = rank(others, own, 3);
  assert.deepEqual([r.big.place, r.big.gap], [3, 1]);
  assert.deepEqual(names(r.big), ['T1', 'T2']);
  assert.equal(rank(others, { ...own, guests: 8 }, 3).big.place, 2);
  assert.deepEqual(names(rank([...others, own], own, 3).big), ['T1', 'T2', 'T3']);
  assert.equal(rank([own], own, 3).big.gap, null);
  assert.equal(rank(others, table(3, 2, 10), 3).close.place, null);
});
