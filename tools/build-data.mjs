// Builds data/*.json from the public tarkov.dev JSON API.
//   node tools/build-data.mjs          quests, items and extracts
//   node tools/build-data.mjs --maps   also refresh the map drawings and their bounds
// Drawings and bounds belong together, so they are only ever updated as a pair.
import fs from 'node:fs';
import path from 'node:path';
import { spawnAreas, isPmcSpawn } from './spawns.mjs';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const API = 'https://json.tarkov.dev/';
const DEFS = 'https://raw.githubusercontent.com/the-hideout/tarkov-dev/main/src/data/maps.json';
const MODES = ['pvp-season', 'regular', 'pve'];
const ALIAS = { 'night-factory': 'factory', 'ground-zero-21': 'ground-zero', 'the-lab-dark': 'the-lab' };

const get = async (url, as = 'json') => {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url);
      if (!r.ok) throw new Error(`${r.status} ${url}`);
      return await r[as]();
    } catch (e) {
      if (i == 2) throw e;
      await new Promise(f => setTimeout(f, 3000));
    }
  }
};
const api = async p => (await get(API + p)).data;
const rows = a => '[\n' + a.map(x => JSON.stringify(x)).join(',\n') + '\n]\n';
const write = (f, s) => fs.writeFileSync(path.join(ROOT, f), s);
const r1 = n => Math.round(n * 10) / 10;
const rotate = (x, z, deg) => {
  const a = deg * Math.PI / 180;
  return [x * Math.cos(a) - z * Math.sin(a), x * Math.sin(a) + z * Math.cos(a)];
};

// ---------- maps ----------
const defsFile = path.join(ROOT, 'tools/map-defs.json');
if (process.argv.includes('--maps')) {
  const keep = [];
  for (const g of await get(DEFS)) {
    const d = g.maps.find(m => m.projection == 'interactive' && m.svgPath);
    if (!d) continue;
    const svg = await get(d.svgPath, 'text'), file = d.svgPath.split('/').pop();
    // the page puts these drawings straight into the document, so nothing active may be in them
    if (/<script|<foreignObject|\son\w+\s*=|javascript:/i.test(svg)) throw new Error('Unsafe content in ' + file);
    write('maps/' + file, svg);
    const { bounds, svgBounds, coordinateRotation, svgLayer, layers, labels } = d;
    keep.push({ id: g.normalizedName, file, bounds, svgBounds, coordinateRotation, svgLayer,
      layers: (layers || []).map(({ name, svgLayer, extents }) => ({ name, svgLayer, extents })),
      labels: (labels || []).map(({ position, text }) => ({ position, text })) });
  }
  fs.writeFileSync(defsFile, JSON.stringify(keep, null, 1) + '\n');
}

function makeMap(d, name) {
  const b = d.svgBounds || d.bounds, P = b.map(p => rotate(p[0], p[1], d.coordinateRotation));
  const x0 = Math.min(P[0][0], P[1][0]), x1 = Math.max(P[0][0], P[1][0]);
  const y0 = Math.min(P[0][1], P[1][1]), y1 = Math.max(P[0][1], P[1][1]);
  const svg = fs.readFileSync(path.join(ROOT, 'maps', d.file), 'utf8');
  const [w, h] = svg.match(/<svg[^>]*viewBox="0 0 ([\d.]+) ([\d.]+)"/).slice(1).map(Number);
  // the drawing keeps its proportions and sits centred in its bounds
  const s = Math.min((x1 - x0) / w, (y1 - y0) / h), ox = ((x1 - x0) - w * s) / 2, oy = ((y1 - y0) - h * s) / 2;
  const within = (p, q) => p.x >= Math.min(q[0][0], q[1][0]) && p.x <= Math.max(q[0][0], q[1][0]) && p.z >= Math.min(q[0][1], q[1][1]) && p.z <= Math.max(q[0][1], q[1][1]);
  const m = {
    id: d.id, name, file: 'maps/' + d.file, w: r1(w), h: r1(h), u: Math.round(s * 1000) / 1000,
    floors: [{ name: d.svgLayer == 'Ground_Floor' ? 'Ground floor' : 'Ground', layer: d.svgLayer }, ...d.layers.map(l => ({ name: l.name, layer: l.svgLayer }))],
    extracts: [], labels: [],
  };
  const pt = (x, z) => { const [a, c] = rotate(x, z, d.coordinateRotation); return [r1((a - x0 - ox) / s), r1((y1 - c - oy) / s)]; };
  // height decides the floor; a rule limited to one building beats a general one
  const floor = p => {
    let best = 0, rank = -1;
    d.layers.forEach((l, i) => {
      for (const e of l.extents || []) {
        if (p.y < e.height[0] || p.y >= e.height[1]) continue;
        const r = e.bounds ? (e.bounds.some(q => within(p, q)) ? 1 : -1) : 0;
        if (r > rank) { best = i + 1; rank = r; }
      }
    });
    return best;
  };
  m.labels = d.labels.map(l => ({ t: l.text, p: pt(...l.position) }));
  return { m, pt, floor, unit: s };
}

const defs = JSON.parse(fs.readFileSync(defsFile, 'utf8'));
const [mapData, mapText] = [await api('regular/maps'), await api('regular/maps_en')];
const allMaps = Object.values(mapData.maps), slug = {}, maps = {};
for (const m of allMaps) slug[m.id] = ALIAS[m.normalizedName] || m.normalizedName;
for (const d of defs) {
  const src = allMaps.find(x => x.normalizedName == d.id), x = maps[d.id] = makeMap(d, mapText[src.name]);
  x.m.players = src.players;
  x.m.spawns = spawnAreas((src.spawns || []).filter(isPmcSpawn).map(s => s.position)).map(s => ({ p: x.pt(s.x, s.z), f: x.floor(s) }));
}
const seen = new Set;
for (const m of allMaps) {
  const d = maps[slug[m.id]];
  for (const e of (d && m.extracts) || []) {
    const n = mapText[e.name] || e.name, p = d.pt(e.position.x, e.position.z);
    const k = d.m.id + n + e.faction + p.map(v => Math.round(v / 8));
    if (!seen.has(k)) { seen.add(k); d.m.extracts.push({ n, f: e.faction, p }); }
  }
}

// ---------- items: price is the stand-in for rarity ----------
const [{ items }, itemText, hideout, traders, traderText] = await Promise.all([
  api('regular/items'), api('regular/items_en'), api('regular/hideout'), api('regular/traders'), api('regular/traders_en')]);
const itemName = i => itemText[items[i]?.name];
const price = i => { const x = items[i]; return !x ? 0 : x.avg24hPrice && x.lastOfferCount >= 5 ? x.avg24hPrice : x.basePrice || 0; };
const inHideout = {};
for (const s of Object.values(hideout)) for (const l of s.levels || []) for (const r of l.itemRequirements || []) inHideout[r.item] = (inHideout[r.item] || 0) + (r.count || 0);
const used = new Set(Object.keys(inHideout).filter(i => itemName(i) && !(items[i].types || []).includes('money')));

// ---------- quests ----------
const SKIP = /^give|traderLevel|traderStanding|taskStatus|skill|globalVariable|dialogue|sellItem|buildWeapon|experience/;
const problems = [], results = [], meta = { built: new Date().toISOString(), quests: {} };
for (const mode of MODES) {
  const [T, text] = await Promise.all([api(mode + '/tasks'), api(mode + '/tasks_en')]);
  const nameOf = i => itemName(i) || text[i + ' Name'];
  const flat = a => [...new Set((a || []).flat(9).map(nameOf).filter(Boolean))];
  let outside = 0;
  const list = Object.values(T.tasks).map(t => {
    const objs = [], give = [];
    for (const o of t.objectives) {
      if (o.type == 'giveItem' && o.items?.length) {
        give.push({ id: o.id, i: o.items, n: o.count || 1, ...(o.foundInRaid ? { fir: 1 } : {}), ...(o.items.length > 3 ? { d: text[o.description] } : {}) });
        o.items.forEach(i => used.add(i));
      }
      if (SKIP.test(o.type) && !o.zones?.length) continue;
      const pts = [], add = (mid, p, outline) => {
        const d = maps[slug[mid]];
        if (!d) return;
        const q = d.pt(p.x, p.z), f = d.floor(p);
        if (q[0] < 0 || q[1] < 0 || q[0] > d.m.w || q[1] > d.m.h) { outside++; return; }
        if (pts.some(a => a.m == d.m.id && a.f == f && Math.hypot(a.p[0] - q[0], a.p[1] - q[1]) * d.unit < 5)) return;
        pts.push({ m: d.m.id, p: q, f, ...(outline?.length > 2 ? { o: outline.map(v => d.pt(v.x, v.z)) } : {}) });
      };
      for (const z of o.zones || []) if (z.position) add(z.map, z.position, z.outline);
      for (const l of o.possibleLocations || []) for (const p of l.positions || []) add(l.map, p);
      const bring = o.type == 'mark' ? flat([o.markerItem]) : o.type == 'plantItem' || o.type == 'useItem' ? flat([o.items || o.useAny]) : [], keys = flat(o.requiredKeys);
      objs.push({ id: o.id, d: text[o.description] || o.description, t: o.type, ...(o.optional ? { opt: 1 } : {}), ...(o.type == 'shoot' ? { c: o.count || 1 } : {}),
        m: [...new Set([...(o.maps || []).map(i => slug[i]), ...pts.map(p => p.m)])].filter(Boolean), pts,
        ...(bring.length ? { b: bring.slice(0, 3), n: o.count || 1, any: bring.length } : {}), ...(keys.length ? { k: keys } : {}) });
    }
    const keys = {};
    for (const n of t.neededKeys || []) { const k = slug[n.map]; keys[k] = [...new Set([...(keys[k] || []), flat(n.keys).join(' or ')])]; }
    const req = (t.taskRequirements || []).filter(r => r.status?.includes('complete')).map(r => r.task);
    return { id: t.id, name: text[t.name] || t.normalizedName, trader: traderText[traders[t.trader]?.name] || '', lvl: t.minPlayerLevel || 0, wiki: t.wikiLink,
      ...(t.factionName && t.factionName != 'Any' ? { fac: t.factionName } : {}), ...(t.map ? { map: slug[t.map] } : {}), keys, objs,
      ...(give.length ? { give } : {}), ...(req.length ? { req } : {}) };
  }).sort((a, b) => a.name.localeCompare(b.name));
  // refuse to replace good data with something broken
  const file = `data/quests-${mode}.json`, old = fs.existsSync(path.join(ROOT, file)) ? JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8')).length : 0;
  const placed = list.filter(q => q.objs.some(o => o.pts.length)).length;
  if (list.length < 300 || list.length < old * .8) problems.push(`${mode}: only ${list.length} quests (had ${old})`);
  if (placed < list.length * .3) problems.push(`${mode}: only ${placed} quests have a location`);
  if (outside > 20) problems.push(`${mode}: ${outside} points fall outside their map`);
  meta.quests[mode] = list.length;
  if (mode == 'pvp-season') meta.season = { start: (await api('pvp-season/season')).start };
  console.log(mode, list.length, 'quests,', placed, 'with a location,', outside, 'points outside');
  results.push({ file, list });
}
if (problems.length) { console.error('Not saved:\n' + problems.join('\n')); process.exit(1); }
for (const r of results) write(r.file, rows(r.list));
write('data/maps.json', rows(Object.values(maps).map(d => d.m).sort((a, b) => a.name.localeCompare(b.name))));
write('data/items.json', rows([...used].filter(itemName).map(i => ({ id: i, n: itemName(i), p: price(i), ...(inHideout[i] ? { h: inHideout[i] } : {}) })).sort((a, b) => a.n.localeCompare(b.n))));
write('data/meta.json', JSON.stringify(meta, null, 1) + '\n');
