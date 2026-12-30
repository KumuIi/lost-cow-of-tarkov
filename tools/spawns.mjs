// Turns single PMC spawn points into spawn areas. The game keeps about 5 points per area, one per squad member.
const SQUAD = 5;
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const gap = (a, b) => Math.min(...a.flatMap(p => b.map(q => dist(p, q))));

export const isPmcSpawn = s => s.categories?.includes('player') && (s.sides?.includes('pmc') || s.sides?.includes('all'));

// returns [{ x, y, z, n }], the middle of each area and its number of points
export function spawnAreas(points, near = 12, loose = 30) {
  const left = [...points], groups = [];
  while (left.length) {
    const g = [left.pop()];
    for (let i = 0; i < g.length; i++) for (let j = left.length - 1; j >= 0; j--) if (dist(g[i], left[j]) < near && Math.abs(g[i].y - left[j].y) < 6) g.push(left.splice(j, 1)[0]);
    groups.push(g);
  }
  // a squad whose points are spread out falls apart above: join the pieces that make up one squad
  for (;;) {
    let best = null;
    groups.forEach((a, i) => groups.forEach((b, j) => { if (j > i && a.length + b.length <= SQUAD) { const d = gap(a, b); if (d < loose && (!best || d < best.d)) best = { d, i, j }; } }));
    if (!best) break;
    groups[best.i].push(...groups.splice(best.j, 1)[0]);
  }
  const mid = (g, k) => g.reduce((s, p) => s + p[k], 0) / g.length;
  return groups.map(g => ({ x: mid(g, 'x'), y: mid(g, 'y'), z: mid(g, 'z'), n: g.length })).sort((a, b) => a.x - b.x || a.z - b.z);
}
