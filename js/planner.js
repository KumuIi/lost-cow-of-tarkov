// Suggests which quests to do together, and what to do after that.
// Distances are straight lines in metres; walls, danger and spawns are not known here.
const onMap = (o, m) => o.m.includes(m);
// more than this many kills is progress, not something to count on in one raid
const KILLS = 5, big = o => o.c > KILLS;

// How many quests wait behind each quest, directly or further down the line
export function chains(quests) {
  const next = {};
  for (const q of quests) for (const r of q.req || []) (next[r] ??= []).push(q.id);
  const size = {};
  for (const q of quests) {
    const seen = new Set, todo = [...(next[q.id] || [])];
    while (todo.length) { const i = todo.pop(); if (!seen.has(i)) { seen.add(i); todo.push(...(next[i] || [])); } }
    size[q.id] = seen.size;
  }
  return { next, size };
}

export function unlockedBy(ids, quests, finished, active, next = chains(quests).next) {
  const by = Object.fromEntries(quests.map(q => [q.id, q])), fin = new Set([...finished, ...ids]), names = new Set([...active, ...fin].map(i => by[i]?.name));
  return [...new Set(ids.flatMap(i => next[i] || []))].filter(i => by[i] && !names.has(by[i].name) && by[i].req.every(r => fin.has(r)));
}

function route(steps) {
  // walk to the nearest open step each time; a step with several possible spots counts with its closest one
  let best = null;
  for (const start of steps[0]) {
    const left = steps.slice(1), path = [start]; let len = 0;
    while (left.length) {
      const [x, y] = path[path.length - 1]; let d = Infinity, k = 0, at;
      left.forEach((s, i) => s.forEach(p => { const e = Math.hypot(p[0] - x, p[1] - y); if (e < d) { d = e; k = i; at = p; } }));
      len += d; path.push(at); left.splice(k, 1);
    }
    if (!best || len < best.len) best = { len, path };
  }
  return best;
}

function bestOn(map, ids, by, done, size) {
  const cand = [], along = [];
  for (const id of ids) {
    const q = by[id], open = q.objs.filter(o => !o.opt && !done[id]?.[o.id]), here = open.filter(o => onMap(o, map.id));
    if (!here.length) continue;
    const spots = here.map(o => o.pts.filter(p => p.m == map.id).map(p => p.p)).filter(s => s.length);
    const finish = open.every(o => (onMap(o, map.id) || !o.m.length) && !big(o));
    let value = (finish ? 10 : 4) + Math.min(size[id], 8) * 1.5;
    for (const o of here) { if (o.c) value -= o.c <= 3 ? 1 : o.c <= 10 ? 4 : 7; if (o.k) value -= 1.5; if (o.b) value -= 1; }
    if (q.give) value -= 1;
    const x = { id, value, finish, spots };
    (spots.length ? cand : along).push(x);
  }
  let best = null;
  const score = set => {
    const steps = set.flatMap(x => x.spots), r = route(steps), metres = r.len * map.u;
    let far = 0; for (const a of r.path) for (const b of r.path) far = Math.max(far, Math.hypot(a[0] - b[0], a[1] - b[1]) * map.u);
    return { score: set.reduce((n, x) => n + x.value, 0) - metres / 60 - Math.max(0, set.length - 3) * 4 - steps.length * .5, metres, far };
  };
  const top = cand.sort((a, b) => b.value - a.value).slice(0, 14);
  const grow = (set, from) => {
    if (set.length) { const s = score(set); if (!best || s.score > best.score) best = { ...s, set: [...set] }; }
    if (set.length < 4) for (let i = from; i < top.length; i++) grow([...set, top[i]], i + 1);
  };
  grow([], 0);
  if (!best && !along.length) return null;
  best ??= { score: 0, metres: 0, far: 0, set: [] };
  // quests without a spot (kills, extracting) cost no detour, so the best two come along
  const extra = along.filter(x => x.value > 0).sort((a, b) => b.value - a.value).slice(0, 2);
  if (!best.set.length && !extra.length) return null;
  return { map: map.id, score: best.score + extra.reduce((n, x) => n + x.value * .5, 0), far: best.far, ids: best.set.map(x => x.id), along: extra.map(x => x.id), finish: [...best.set, ...extra].filter(x => x.finish).map(x => x.id) };
}

// state: { active: { id: { stepId: true } }, finished: [ids] }; skip: maps not to start with
export function suggest({ quests, maps, active, finished, count = 3, skip = [] }) {
  const by = Object.fromEntries(quests.map(q => [q.id, q])), { next, size } = chains(quests);
  let now = Object.keys(active).filter(i => by[i]), fin = [...finished];
  const done = Object.fromEntries(now.map(i => [i, { ...active[i] }])), fresh = new Set, out = [];
  while (out.length < count) {
    const all = maps.map(m => bestOn(m, now, by, done, size)).filter(Boolean).filter(r => out.length || !skip.includes(r.map)).sort((a, b) => b.score - a.score);
    const r = all[0];
    if (!r) break;
    r.fresh = [...r.ids, ...r.along].filter(i => fresh.has(i));
    r.opens = unlockedBy(r.finish, quests, fin, now, next);
    out.push(r);
    // carry on as if this raid went well
    for (const i of [...r.ids, ...r.along]) for (const o of by[i].objs) if (onMap(o, r.map) && !big(o)) (done[i] ??= {})[o.id] = true;
    fin.push(...r.finish);
    now = now.filter(i => !r.finish.includes(i));
    for (const i of r.opens) { now.push(i); done[i] = {}; fresh.add(i); }
  }
  return out;
}
