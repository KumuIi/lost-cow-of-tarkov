import test from 'node:test';
import assert from 'node:assert/strict';
import { suggest, chains, unlockedBy } from '../js/planner.js';

const step = (id, m, ...pts) => ({ id, d: id, t: 'visit', m: [m], pts: pts.map(p => ({ m, p, f: 0 })) });
const maps = [{ id: 'customs', u: 1 }, { id: 'woods', u: 1 }];
const q = (id, objs, req) => ({ id, name: id, objs, ...(req ? { req } : {}) });

test('groups quests that are close and leaves out the far one', () => {
  const quests = [q('a', [step('a1', 'customs', [0, 0])]), q('b', [step('b1', 'customs', [20, 0])]), q('c', [step('c1', 'customs', [3000, 0])])];
  const [r] = suggest({ quests, maps, active: { a: {}, b: {}, c: {} }, finished: [], count: 1 });
  assert.deepEqual(r.ids.sort(), ['a', 'b']); assert.equal(Math.round(r.far), 20);
});
test('a step with several possible spots uses the closest one', () => {
  const quests = [q('a', [step('a1', 'customs', [0, 0])]), q('b', [step('b1', 'customs', [5000, 0], [10, 0])])];
  assert.equal(suggest({ quests, maps, active: { a: {}, b: {} }, finished: [], count: 1 })[0].far, 10);
});
test('prefers quests that open others, and plans the opened quest next', () => {
  const quests = [q('plain', [step('p1', 'woods', [0, 0])]), q('key', [step('k1', 'customs', [0, 0])]), q('after', [step('x1', 'customs', [5, 5])], ['key'])];
  const r = suggest({ quests, maps, active: { plain: {}, key: {} }, finished: [], count: 3 });
  assert.deepEqual(r[0].ids, ['key']); assert.deepEqual(r[0].opens, ['after']);
  assert.ok(r.slice(1).some(x => x.fresh.includes('after')));
});
test('a quest with many kills is progress, never counted as finished', () => {
  const kills = (id, c) => ({ id, d: id, t: 'shoot', m: ['customs'], pts: [], c });
  const quests = [q('few', [kills('f1', 3)]), q('many', [kills('m1', 15)])];
  const r = suggest({ quests, maps, active: { few: {}, many: {} }, finished: [], count: 1 })[0];
  assert.ok(r.along.includes('few')); assert.deepEqual(r.finish, ['few']);
});
test('done steps, finished quests and missing prerequisites are respected', () => {
  const quests = [q('a', [step('a1', 'customs', [0, 0])]), q('b', [step('b1', 'woods', [0, 0])], ['a', 'z']), q('z', [])];
  assert.deepEqual(suggest({ quests, maps, active: { a: { a1: true } }, finished: [] }), []);
  assert.deepEqual(unlockedBy(['a'], quests, [], []), []); assert.deepEqual(unlockedBy(['a'], quests, ['z'], []), ['b']);
  assert.equal(chains(quests).size.a, 1);
});
