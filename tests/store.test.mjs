import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore, toCode, fromCode } from '../js/store.js';

const box = (o = {}) => ({ o, getItem: k => o[k] ?? null, setItem(k, v) { o[k] = v; } });
const make = storage => createStore({ onChange() {}, onStatus() {}, storage });
const wait = ms => new Promise(f => setTimeout(f, ms));

test('keeps progress from the first version of the page', () => {
  const s = make(box({ tqm: JSON.stringify({ q1: { at: 5, done: { a: true }, raid: { customs: true } } }) }));
  assert.deepEqual(s.data.quests.q1, { at: 5, done: { a: true }, raid: { customs: true } });
});
test('modes do not mix, and progress survives a reload', () => {
  const b = box(), s = make(b);
  s.change([['quests', 'q1', () => ({ at: 1, done: {} })]]);
  s.setMode('pve');
  assert.deepEqual(s.data.quests, {});
  s.change([['quests', 'q2', () => ({ at: 1, done: {}, fin: 9 })]]);
  const t = make(b);
  assert.equal(t.mode, 'pve'); assert.equal(t.data.quests.q2.fin, 9);
  t.setMode('pvp-season'); assert.ok(t.data.quests.q1);
});
test('a backup restores after the browser was reset, also as a code, and deletes nothing', async () => {
  const s = make(box());
  s.change([['quests', 'q1', () => ({ at: 1, done: { x: true }, fin: 7 })], ['have', 'i1', () => ({ n: 3 })], ['own', 'own-1', () => ({ name: 'Mine', map: 'woods', steps: [{ id: 's', d: 'go', p: [1, 2], f: 0 }] })]]);
  const code = await toCode(s.backup()), t = make(box());
  t.change([['quests', 'other', () => ({ at: 2, done: {} })]]);
  assert.equal(t.restore(await fromCode(code)), 3);
  assert.deepEqual(Object.keys(t.data.quests).sort(), ['other', 'q1']);
  assert.deepEqual(t.data.own['own-1'].steps[0].p, [1, 2]); assert.equal(t.data.have.i1.n, 3);
  assert.throws(() => t.restore('{"app":"something else"}')); assert.throws(() => t.restore('nope'));
});
test('harmful or broken entries in a backup are dropped', () => {
  const s = make(box());
  s.restore('{"app":"tarkov-quest-map","modes":{"pve":{"quests":{"__proto__":{"at":1},"a/b":{"at":1},"ok":{"at":"x","done":{"__proto__":1,"s":1}},"n":null}}}}');
  s.setMode('pve');
  assert.deepEqual(Object.keys(s.data.quests), ['ok']); assert.deepEqual(s.data.quests.ok, { at: 0, done: { s: true }, raid: {} });
});

// a small stand-in for the claude.ai database
function fakeDb(docs, { failures = 0, delay = 5 } = {}) {
  const subs = [], log = [];
  const emit = () => subs.forEach(([c, f]) => f({ metadata: { fromCache: false }, docs: Object.keys(docs).filter(p => p.split('/')[0] == c).map(p => ({ id: p.split('/')[1], data: () => Object.freeze({ ...docs[p] }) })) }));
  const write = async (p, v) => { await wait(1); if (failures-- > 0) throw { code: 'unavailable' }; if (v) docs[p] = v; else delete docs[p]; log.push(p); emit(); };
  return { log, emit, docs, doc: p => ({ set: v => write(p, v), delete: () => write(p, null) }), collection: c => ({ onSnapshot(f) { const e = [c, f]; subs.push(e); setTimeout(emit, delay); return () => subs.splice(subs.indexOf(e), 1); } }) };
}
test('account: a change made before loading finished does not wipe saved data', async () => {
  const db = fakeDb({ 'quests/q1': { at: 1, done: { a: true, b: true } } }, { delay: 30 });
  globalThis.window = { claude: { use: async () => db } };
  const s = make(box()); s.connect(); await wait(5);
  s.change([['quests', 'q1', o => ({ ...(o || { at: 0, done: {} }), done: { ...o?.done, c: true } })]]);
  await wait(120);
  assert.deepEqual(db.docs['quests/q1'].done, { a: true, b: true, c: true });
});
test('account: many changes at once all arrive, retry on failure, and never flicker back', async () => {
  const db = fakeDb({}, { failures: 1 });
  globalThis.window = { claude: { use: async () => db } };
  let seen = 1e9, dropped = false;
  const s = createStore({ onStatus() {}, storage: box(), onChange() { const n = Object.keys(s.data.quests).length; if (n < seen && seen != 1e9) dropped = true; seen = n; } });
  await s.connect(); await wait(30);
  s.change(Array.from({ length: 40 }, (_, i) => ['quests', 'q' + i, () => ({ at: i, done: {} })]));
  await wait(2500);
  assert.equal(Object.keys(db.docs).length, 40); assert.equal(dropped, false);
  delete globalThis.window;
});
