import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnAreas, isPmcSpawn } from '../tools/spawns.mjs';
import fs from 'node:fs';
const p = (x, z, y = 0) => ({ x, y, z });

test('five close points are one area, a far group is another', () => {
  const a = spawnAreas([p(0, 0), p(3, 0), p(6, 0), p(0, 4), p(3, 4), p(200, 0), p(203, 0), p(206, 0), p(200, 4), p(203, 4)]);
  assert.deepEqual(a.map(g => g.n), [5, 5]);
});
test('a spread-out squad is joined, but two full squads stay apart', () => {
  assert.equal(spawnAreas([p(0, 0), p(3, 0), p(6, 0), p(9, 0), p(30, 0)]).length, 1);
  assert.equal(spawnAreas([0, 20].flatMap(x => [p(x, 0), p(x, 1), p(x, 2), p(x, 3), p(x, 4)])).length, 2);
});
test('only spawns that PMC players can use count', () => {
  assert.ok(isPmcSpawn({ sides: ['pmc'], categories: ['player'] })); assert.ok(isPmcSpawn({ sides: ['all'], categories: ['player'] }));
  assert.ok(!isPmcSpawn({ sides: ['scav'], categories: ['player', 'bot'] })); assert.ok(!isPmcSpawn({ sides: ['pmc'], categories: ['boss'] }));
});
test('every map has spawns on its drawing or right at its edge', () => {
  for (const m of JSON.parse(fs.readFileSync(new URL('../data/maps.json', import.meta.url)))) {
    assert.ok(m.spawns.length, m.id); assert.match(m.players, /^\d+-\d+$/);
    // some gates, like Factory's Courtyard Gate, lie just outside the drawn area
    const edge = 20 / m.u;
    for (const s of m.spawns) assert.ok(s.p[0] >= -edge && s.p[1] >= -edge && s.p[0] <= m.w + edge && s.p[1] <= m.h + edge, `${m.id} ${s.p}`);
  }
});
