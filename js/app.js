import { createStore, MODES, toCode, fromCode } from './store.js';
import { readLogs, questStatus, isAppLog, isNoteLog } from './logs.js';
import { suggest, chains, unlockedBy } from './planner.js';

const $ = i => document.getElementById(i);
const COL = ['#ffd23f', '#ff7a6b', '#6fd3ff', '#b6f069', '#ff9fe0', '#ffa94d', '#c3a6ff', '#5ff0c8', '#ffffff', '#e8b48a'];
// data-k names a control, so the keyboard focus can go back to it after the list is redrawn
const el = (t, p = {}, ...k) => {
  const e = document.createElement(t);
  for (const a in p) if (p[a] != null) a in e && a != 'style' ? e[a] = p[a] : e.setAttribute(a, p[a]);
  e.append(...k.flat(9).filter(x => x != null && x !== false && x !== ''));
  return e;
};
const pref = { get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private window */ } } };
const norm = s => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, ' ').trim();
const day = t => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const plural = (n, w) => `${n} ${w}${n == 1 ? '' : 's'}`;
const rid = () => Math.random().toString(36).slice(2, 10);
const json = async f => { const r = await fetch(f, { cache: 'no-cache' }); if (!r.ok) throw new Error(f); return r.json(); };
const wiki = q => /^https:/.test(q.wiki || '') ? el('a', { href: q.wiki, target: '_blank', rel: 'noopener', textContent: 'Wiki' }) : null;

let maps = [], quests = [], byId = {}, items = {}, meta = {}, links = { next: {}, size: {} };
let cur, floor = 0, show = { pmc: true, scav: false, spawn: false }, mySpawn = -1, view = ['raid', 'keep', 'done'].includes(pref.get('tqm-view')) ? pref.get('tqm-view') : 'all', keepNow = false, skip = [];
let st = {};
const store = createStore({ onChange: () => { own(); render(); }, onStatus: s => { st = s; status(); } });
const Q = () => store.data.quests;
const say = t => { $('msg').textContent = t; };

// ---------- map ----------
const lm = L.map('map', { crs: L.CRS.Simple, zoomSnap: .25, zoomDelta: .5, wheelPxPerZoomLevel: 110, maxZoom: 5, minZoom: -3, attributionControl: false });
L.control.attribution({ prefix: false }).addAttribution('Maps by <a href="https://github.com/the-hideout/tarkov-dev-svg-maps">Shebuka</a> (CC BY-NC-SA 4.0), data from <a href="https://tarkov.dev">tarkov.dev</a>').addTo(lm);
const deco = L.layerGroup().addTo(lm), pins = L.layerGroup().addTo(lm), draft = L.layerGroup().addTo(lm);
let overlay, fit = 0, pinOf = {}, token = 0;
const ll = p => [-p[1], p[0]];
const icon = h => L.divIcon({ className: '', html: h, iconSize: [0, 0] });
function frame() {
  const b = L.latLngBounds([[-cur.h, 0], [0, cur.w]]);
  lm.setMaxBounds(null); lm.setMinZoom(-4); lm.fitBounds(b, { animate: false }); fit = lm.getZoom(); lm.setMinZoom(fit - .5); lm.setMaxBounds(b.pad(.4)); far();
}
function far() { $('map').classList.toggle('far', lm.getZoom() < fit + .75); }
async function showMap(id) {
  cur = maps.find(m => m.id == id) || maps[0]; floor = 0; mySpawn = -1; pref.set('tqm-map', cur.id);
  const my = ++token; $('sel').value = cur.id;
  if (overlay) { overlay.remove(); overlay = null; }
  frame(); if (form && !form.steps.some(s => s.p)) form.map = cur.id; stopPlacing(); render(); drawForm();
  try {
    const r = await fetch(cur.file); if (!r.ok) throw 0;
    const s = new DOMParser().parseFromString(await r.text(), 'image/svg+xml').documentElement;
    if (my != token) return;
    overlay = L.svgOverlay(document.importNode(s, true), [[-cur.h, 0], [0, cur.w]]).addTo(lm); overlay.bringToBack(); paintFloor();
  } catch { if (my == token) say('The map drawing did not load. Reload the page to try again.'); }
}
function paintFloor() {
  if (!overlay) return;
  const svg = overlay.getElement();
  cur.floors.forEach((f, i) => {
    const g = f.layer && svg.querySelector('#' + f.layer);
    if (g) { g.style.display = i == floor || i == 0 ? 'inline' : 'none'; g.style.opacity = i == 0 && floor ? .35 : 1; }
  });
}
lm.on('zoomend', far);
lm.on('popupopen', () => $('bar').classList.add('away')); lm.on('popupclose', () => $('bar').classList.remove('away'));
new ResizeObserver(() => { const whole = lm.getZoom() == fit; lm.invalidateSize(); if (cur && whole) frame(); }).observe($('map'));

// ---------- quests ----------
function own() {
  for (const i in byId) if (byId[i].own) delete byId[i];
  for (const [id, o] of Object.entries(store.data.own)) byId[id] = { id, own: true, name: o.name || 'Own quest', trader: 'Own quest', key: norm(o.name || ''), map: o.map, keys: {},
    objs: o.steps.map(s => ({ id: s.id, d: s.d || o.name, t: 'own', m: [o.map], pts: s.p ? [{ m: o.map, p: s.p, f: s.f || 0 }] : [] })) };
}
const active = () => Object.keys(Q()).filter(i => byId[i] && !Q()[i].fin).sort((a, b) => Q()[a].at - Q()[b].at || (a < b ? -1 : 1));
const finished = () => Object.keys(Q()).filter(i => Q()[i].fin);
const isDone = (q, o) => !!Q()[q.id]?.done[o.id];
const onMap = (q, m) => q.map == m || q.objs.some(o => o.m.includes(m));
const here = (q, m) => q.objs.filter(o => o.m.includes(m) || !o.m.length && (!q.map || q.map == m));
const inRaid = q => !!Q()[q.id]?.raid?.[cur.id];
const mapName = i => maps.find(m => m.id == i)?.name || i.split('-').map(w => w[0].toUpperCase() + w.slice(1)).join(' ');
const mapNames = q => [...new Set([q.map, ...q.objs.flatMap(o => o.m)].filter(Boolean))].map(mapName);
const one = (id, fn) => store.change([['quests', id, fn]]);

const addList = qs => { const t = Date.now(); store.change(qs.map((q, i) => ['quests', q.id, o => o ? { ...o, fin: 0 } : { at: t + i / 1e3, done: {} }])); };
function setDone(q, o, v) {
  one(q.id, s => { if (!s) return s; const d = { ...s.done }; if (v) d[o.id] = true; else delete d[o.id]; return { ...s, done: d }; });
  if (v) toast('Marked done', () => setDone(q, o, false));
}
const setRaid = (qs, on, m = cur.id) => store.change(qs.map(q => ['quests', q.id, s => { if (!s) return s; const r = { ...s.raid }; if (on) r[m] = true; else delete r[m]; return { ...s, raid: r }; }]));
function finish(q) {
  const old = { ...Q()[q.id] }, haves = [];
  // handing items in takes them out of the stash
  for (const g of q.give || []) { const k = itemKey(g), h = store.data.have[k]; if (h) haves.push([k, h.n, Math.max(0, h.n - g.n)]); }
  store.change([['quests', q.id, s => ({ ...s, fin: Date.now(), raid: {} })], ...haves.map(([k, , n]) => ['have', k, () => n ? { n } : null])]);
  const opens = unlockedBy([q.id], quests, finished(), active(), links.next).map(i => byId[i]).slice(0, 3);
  toast('Finished ' + q.name, () => store.change([['quests', q.id, () => old], ...haves.map(([k, n]) => ['have', k, () => ({ n })])]), opens);
}
function remove(q) {
  const old = Q()[q.id], o = store.data.own[q.id];
  store.change([['quests', q.id, () => null], ...(o ? [['own', q.id, () => null]] : [])]);
  toast('Removed ' + q.name, () => store.change([...(o ? [['own', q.id, () => o]] : []), ['quests', q.id, () => old]]));
}
let tt;
function toast(text, undo, opens = []) {
  const t = $('toast'), hide = () => { t.hidden = true; };
  t.replaceChildren(el('div', {}, el('span', { textContent: text }), undo && el('button', { textContent: 'Undo', onclick() { hide(); undo(); } })),
    ...opens.map(q => el('div', {}, el('span', { textContent: 'Should now be open: ' + q.name }), el('button', { textContent: 'Add', onclick(e) { addList([q]); e.target.parentNode.remove(); } }))));
  t.hidden = false; clearTimeout(tt); tt = setTimeout(hide, opens.length ? 15000 : 7000);
}

// ---------- drawing the list ----------
const bringText = o => (o.n > 1 ? o.n + ' × ' : '') + o.b.join(' or ');
// more than 3 accepted items: the step's own text already names the kind
const needs = o => [o.b && o.any <= 3 && 'Bring: ' + bringText(o), o.k && 'Key: ' + o.k.join(' or ')].filter(Boolean);
const planBtn = q => el('button', { className: 'plan', 'data-k': 'plan' + q.id, textContent: inRaid(q) ? 'In raid' : 'Add to raid', 'aria-pressed': inRaid(q), 'aria-label': (inRaid(q) ? 'Take out of raid: ' : 'Add to raid: ') + q.name, onclick() { setRaid([q], !inRaid(q)); } });
function popup(q, o, p) {
  const alt = o.pts.filter(x => x.m == cur.id).length;
  return el('div', {}, el('b', { textContent: q.name }), el('p', { textContent: o.d }), el('small', { textContent: [q.objs.length > 1 && `Step ${q.objs.indexOf(o) + 1} of ${q.objs.length}`, o.opt && 'optional', cur.floors.length > 1 && cur.floors[p.f]?.name, alt > 1 && alt + ' spots, Done clears all', alsoOn(q)].filter(Boolean).join(', ') }),
     needs(o).map(t => el('p', { className: 'need', textContent: t })),
    el('div', { className: 'acts' }, el('button', { className: 'main', textContent: 'Done', 'aria-label': 'Done, remove marker', onclick() { lm.closePopup(); setDone(q, o, true); } }), planBtn(q), el('button', { textContent: 'Open quest', onclick() { openQuest(q); } }), wiki(q)));
}
function render() {
  if (!cur || !quests.length) return;
  const focus = document.activeElement?.dataset?.k, y = $('side').scrollTop;
  const qs = active().map(i => byId[i]);
  if (openId && !qs.includes(byId[openId])) openId = null;
  const full = openId && byId[openId];
  const spot = q => q.objs.some(o => o.pts.some(p => p.m == cur.id)), any = q => !q.map && !q.objs.some(o => o.m.length), group = q => spot(q) ? 1 : onMap(q, cur.id) ? 0 : any(q) ? 2 : 3;
  const mine = [0, 1, 2].flatMap(g => qs.filter(q => group(q) == g)), rest = qs.filter(q => group(q) == 3), pinned = mine.filter(spot);
  const num = q => pinned.indexOf(q) + 1, color = q => COL[Math.max(0, num(q) - 1) % COL.length];
  const planned = mine.filter(inRaid), shown = full ? [full] : view == 'raid' ? planned : mine;
  for (const op of $('sel').options) {
    const n = qs.reduce((a, q) => a + q.objs.filter(o => !o.opt && o.m.includes(op.value) && !isDone(q, o)).length, 0);
    op.textContent = mapName(op.value) + (n ? ` (${n} to do)` : '');
  }
  for (const b of $('view').children) { b.setAttribute('aria-pressed', b.dataset.v == view); if (b.dataset.v == 'raid') b.textContent = 'My raid' + (planned.length ? ` (${planned.length})` : ''); }
  $('addbox').hidden = $('form').hidden = view != 'all' || !!full; $('keepbox').hidden = view != 'keep' || !!full;
  drawMarkers(shown, num, color);
  const counts = cur.floors.map((_, i) => shown.reduce((a, q) => a + q.objs.filter(o => !o.opt && !isDone(q, o) && o.pts.some(p => p.m == cur.id && p.f == i)).length, 0));
  $('bar').replaceChildren(...(cur.floors.length > 1 ? cur.floors.map((f, i) => el('button', { 'data-k': 'fl' + i, textContent: f.name + (counts[i] ? ` (${counts[i]})` : ''), 'aria-pressed': i == floor, onclick() { floor = i; paintFloor(); render(); } })) : []),
    ...[['pmc', 'PMC extracts'], ['scav', 'Scav extracts'], ['spawn', 'PMC spawns']].map(([k, t]) => el('button', { 'data-k': k, textContent: t, 'aria-pressed': show[k], onclick() { show[k] = !show[k]; if (k == 'spawn') mySpawn = -1; render(); } })));
  const kids = full ? drawQuest(full, spot(full) ? num(full) : 0, color(full), group(full) != 3) : view == 'keep' ? drawKeep() : view == 'done' ? drawHistory() : [];
  if (view == 'raid' && !full) kids.push(...drawRaid(qs, planned));
  if ((view == 'all' || view == 'raid') && !full) {
    if (!qs.length) kids.push(el('p', { className: 'dimtext', textContent: 'No quests yet. Import them from the game, or type a quest name.' }));
    shown.forEach((q, i) => {
      const g = group(q);
      if (!i || group(shown[i - 1]) != g) kids.push(el('h2', { textContent: ['On ' + cur.name + ', no marker', 'Marked on ' + cur.name, 'Any map'][g] }));
      kids.push(card(q, spot(q) ? num(q) : 0, color(q)));
    });
    if (view == 'raid' && planned.length) kids.push(el('button', { 'data-k': 'clear', textContent: 'Clear raid plan', onclick() { const m = cur.id; setRaid(planned, false, m); toast('Raid plan cleared', () => setRaid(planned, true, m)); } }), ...drawSuggest(false));
    if (view == 'all' && rest.length) kids.push(el('h2', { textContent: 'On other maps' }), ...rest.map(q => el('div', { className: 'quest' }, el('div', { className: 'qh' }, el('span'), el('div', {}, nameBtn(q), el('small', {}, (mapNames(q).join(', ') || 'No map') + ' ', wiki(q)))), foot(q))));
  }
  $('list').replaceChildren(...kids); $('side').scrollTop = y;
  if (focus) document.querySelector(`[data-k="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
}
function foot(q) {
  const steps = q.objs.filter(o => !o.opt), ready = steps.length > 0 && steps.every(o => isDone(q, o));
  return el('div', { className: 'foot' }, el('button', { className: ready ? 'ready' : '', 'data-k': 'fin' + q.id, textContent: 'Finish quest', 'aria-label': 'Finish quest: ' + q.name, onclick() { finish(q); } }),
    q.own && el('button', { 'data-k': 'ed' + q.id, textContent: 'Edit', onclick() { openForm(q.id); } }),
    view == 'all' && el('button', { 'data-k': 'rm' + q.id, textContent: 'Remove', 'aria-label': 'Remove ' + q.name, onclick() { remove(q); } }));
}
function card(q, n, c) {
  const list = here(q, cur.id), left = list.some(o => !o.opt && !isDone(q, o)), badge = el('span', n ? { className: 'num', textContent: n } : {});
  badge.style.setProperty('--c', c);
  const stepKeys = q.objs.flatMap(o => o.k || []), extra = left ? (q.keys[cur.id] || []).filter(k => k && !k.split(' or ').every(x => stepKeys.includes(x))) : [];
  return el('div', { className: 'quest' },
    el('div', { className: 'qh' }, badge, el('div', {}, nameBtn(q), el('small', { textContent: [q.trader, q.fac, !left && list.length && 'all done on this map', alsoOn(q)].filter(Boolean).join(', ') })), planBtn(q)),
    extra.map(k => el('span', { className: 'need lone', textContent: 'Key: ' + k })),
    list.map(o => stepRow(q, o)),
    !list.length && el('small', { className: 'lone' }, q.give ? 'Only items to hand in, see Don’t sell. ' : 'Nothing to do in raid. ', wiki(q)), foot(q));
}
function stepRow(q, o) {
  const dn = isDone(q, o), pt = o.pts.find(p => p.m == cur.id) || (openId && o.pts.find(p => maps.some(m => m.id == p.m))), fl = pt && maps.find(m => m.id == pt.m).floors;
  const note = [o.opt && 'Optional', fl?.length > 1 && fl[pt.f]?.name, !pt && 'No fixed spot'].filter(Boolean).join(', ');
  const body = [el('span', { className: 'txt', textContent: o.d + (o.c > 1 ? ` (${o.c}×)` : '') }), note && el('small', { textContent: note }), dn ? [] : needs(o).map(t => el('span', { className: 'need', textContent: t }))];
  return el('div', { className: 'ob' + (dn ? ' done' : '') + (o.opt ? ' opt' : '') }, el('input', { type: 'checkbox', checked: dn, 'data-k': 'c' + q.id + o.id, 'aria-label': o.d, onchange(e) { setDone(q, o, e.target.checked); } }),
    pt && !dn ? el('button', { 'data-k': 'g' + q.id + o.id, onclick() { if (pt.m != cur.id) showMap(pt.m); focusPin(o, pt); } }, body) : el('div', { className: 'plain' }, body));
}

// ---------- one quest in full ----------
let openId = null, listY = 0, fromMap = null;
const nameBtn = q => el('b', {}, el('button', { className: 'name', 'data-k': 'n' + q.id, textContent: q.name, 'aria-label': 'Open quest: ' + q.name, onclick() { openQuest(q); } }));
const stepMaps = o => { const known = o.m.filter(i => maps.some(m => m.id == i)); return [...new Set((known.length ? known : o.m).map(mapName))]; };
const orList = a => a.length > 1 ? a.slice(0, -1).join(', ') + ' or ' + a[a.length - 1] : a[0];
// maps where this quest still has a required step that can't be done on the current one
const alsoOn = q => { const a = [...new Set(q.objs.filter(o => !o.opt && !isDone(q, o) && o.m.length && !o.m.includes(cur.id)).map(o => orList(stepMaps(o))))]; return a.length ? 'also on ' + a.join(' and ') : ''; };
function openQuest(q) {
  if (!openId) { listY = $('side').scrollTop; fromMap = cur.id; }
  lm.closePopup(); openId = q.id; render();
  // on a phone the header fills most of the list area, so go straight to the quest
  const s = $('side'); s.scrollTop = matchMedia('(max-width:800px)').matches ? $('list').getBoundingClientRect().top - s.getBoundingClientRect().top + s.scrollTop - $('view').offsetHeight - 38 : 0;
  document.querySelector('[data-k=closeq]').focus({ preventScroll: true });
}
// back to where the quest was opened, also when a step led to another map
function closeQuest() { const id = openId; openId = null; if (fromMap && fromMap != cur.id) showMap(fromMap); else render(); $('side').scrollTop = listY; document.querySelector(`[data-k="${CSS.escape('n' + id)}"]`)?.focus({ preventScroll: true }); }
function drawQuest(q, n, c, near) {
  const must = q.objs.filter(o => !o.opt), left = must.filter(o => !isDone(q, o)).length, names = a => [...new Set(a.map(i => byId[i]?.name).filter(x => x && x != q.name))];
  const badge = el('span', n ? { className: 'num', textContent: n } : {}); badge.style.setProperty('--c', c);
  const out = [], usedKeys = new Set(q.objs.flatMap(o => o.k || [])); let last;
  for (const o of q.objs) {
    const ms = stepMaps(o), title = ms.length ? 'On ' + orList(ms) : 'Any map';
    if (title != last) {
      const one = ms.length == 1 && maps.find(m => m.name == ms[0]);
      out.push(el('div', { className: 'mh' }, el('h3', { textContent: title }), one && one.id != cur.id && el('button', { 'data-k': 'sm' + o.id, textContent: 'Show map', 'aria-label': 'Show map: ' + one.name, onclick() { showMap(one.id); } })));
      for (const k of o.m.flatMap(m => q.keys[m] || [])) if (k && !k.split(' or ').every(x => usedKeys.has(x))) { k.split(' or ').forEach(x => usedKeys.add(x)); out.push(el('span', { className: 'need lone', textContent: 'Key: ' + k })); }
      last = title;
    }
    out.push(stepRow(q, o));
  }
  const give = (q.give || []).map(g => { const have = store.data.have[itemKey(g)]?.n || 0; return el('li', {}, g.d ? `${g.d} (${g.n}×)` : `${g.n} × ${g.i.map(i => items[i]?.n).filter(Boolean).join(' or ')}`, el('small', { textContent: [g.fir && 'Found in raid', have && `you have ${have}`].filter(Boolean).join(', ') })); });
  const first = names((q.req || []).filter(i => !Q()[i]?.fin)), after = names(links.next[q.id] || []);
  return [el('button', { 'data-k': 'closeq', textContent: 'Back to the list', onclick: closeQuest }),
    el('div', { className: 'qh full' }, badge, el('div', {}, el('h2', { textContent: q.name }), el('small', {}, [q.trader, q.fac, q.lvl > 1 && 'level ' + q.lvl].filter(Boolean).join(', ') + ' ', wiki(q))), near && planBtn(q)),
    must.length > 0 && el('p', { textContent: left ? `${must.length - left} of ${plural(must.length, 'step')} done.` : 'All steps done.' }), ...out,
    ...(give.length ? [el('h3', { textContent: 'Hand in' }), el('ul', {}, give)] : []),
    ...(first.length ? [el('h3', { textContent: 'Needs first' }), el('p', { textContent: first.join(', ') })] : []),
    ...(after.length ? [el('h3', { textContent: 'Opens after this' }), el('p', { textContent: after.join(', ') })] : []),
    foot(q), el('small', { textContent: 'The map shows only this quest while it’s open.' })].filter(Boolean);
}
function drawMarkers(shown, num, color) {
  lm.closePopup(); pins.clearLayers(); deco.clearLayers(); pinOf = {};
  for (const l of cur.labels) L.marker(ll(l.p), { icon: icon(el('div', { className: 'lab', textContent: l.t })), interactive: false, keyboard: false }).addTo(deco);
  for (const e of cur.extracts) {
    if (!(e.f == 'pmc' ? show.pmc : e.f == 'scav' ? show.scav : show.pmc || show.scav)) continue;
    const d = el('div', { className: 'ext', textContent: e.n }); d.style.setProperty('--e', e.f == 'pmc' ? '#7dff8a' : e.f == 'scav' ? '#ffb35c' : '#8fd8ff');
    L.marker(ll(e.p), { icon: icon(d), interactive: false, keyboard: false }).addTo(deco);
  }
  drawSpawns();
  const used = [];
  for (const q of shown) for (const o of q.objs) for (const p of isDone(q, o) ? [] : o.pts) {
    if (p.m != cur.id) continue;
    const c = color(q), on = p.f == floor;
    if (p.o) L.polygon(p.o.map(ll), { color: c, weight: 2, fillOpacity: .2, opacity: on && !o.opt ? .9 : .4, interactive: false }).addTo(pins);
    const d = el('div', { className: 'pin' + (on ? '' : ' off') + (o.opt ? ' opt' : ''), textContent: num(q) }); d.style.setProperty('--c', c);
    const n = used.filter(u => Math.hypot(u[0] - p.p[0], u[1] - p.p[1]) < cur.w / 90).length; used.push(p.p);
    const mk = L.marker(ll(p.p), { icon: L.divIcon({ className: '', html: d, iconSize: [32, 32], iconAnchor: [16 - n * 20, 16] }), title: q.name + (o.opt ? ' (optional): ' : ': ') + o.d, riseOnHover: true, zIndexOffset: (on ? 500 : 0) - (o.opt ? 250 : 0) }).addTo(pins);
    mk.bindPopup(() => popup(q, o, p), { maxWidth: 290, minWidth: 210, autoPanPaddingTopLeft: [56, 12] }); (pinOf[o.id] ??= []).push(mk);
  }
}
function showNear() {
  const me = cur.spawns[mySpawn], by = [...cur.spawns].sort((a, b) => Math.hypot(a.p[0] - me.p[0], a.p[1] - me.p[1]) - Math.hypot(b.p[0] - me.p[0], b.p[1] - me.p[1]));
  lm.fitBounds(L.latLngBounds(by.slice(0, NEAR + 1).map(s => ll(s.p))).pad(.25), { maxZoom: fit + 2, paddingTopLeft: [40, 100], paddingBottomRight: [40, 100] });
}
// PMC spawn areas. Press the one you spawned at to see how far away the closest others are.
const NEAR = 5;
function drawSpawns() {
  const info = $('spawninfo'), list = cur.spawns || [], me = list[mySpawn]; info.hidden = !show.spawn;
  if (!show.spawn) return;
  const far = s => Math.hypot(s.p[0] - me.p[0], s.p[1] - me.p[1]) * cur.u;
  const near = me ? list.map((s, i) => ({ i, d: far(s) })).filter(x => x.i != mySpawn).sort((a, b) => a.d - b.d).slice(0, NEAR) : [];
  const metres = d => Math.max(5, Math.round(d / 5) * 5) + ' m';
  list.forEach((s, i) => {
    const n = near.find(x => x.i == i), you = i == mySpawn;
    if (n) L.polyline([ll(me.p), ll(s.p)], { color: '#ff5d5d', weight: 2, opacity: .7, dashArray: '5 6', interactive: false }).addTo(deco);
    const d = el('div', { className: 'spawn' + (you ? ' you' : n ? ' near' : me ? ' rest' : ''), textContent: you ? 'You' : n ? metres(n.d) : '' });
    L.marker(ll(s.p), { icon: icon(d), title: you ? 'Your spawn' : 'PMC spawn' + (n ? ', ' + metres(n.d) + ' away' : ''), zIndexOffset: you || n ? 700 : -100 }).on('click', () => { mySpawn = you ? -1 : i; render(); if (mySpawn >= 0) showNear(); }).addTo(deco);
  });
  const total = `${cur.name} has ${plural(list.length, 'spawn area')}` + (/^(\d+)-\1$/.test(cur.players) ? ` for ${cur.players.split('-')[0]} players.` : ` for ${cur.players.replace('-', ' to ')} players.`);
  info.replaceChildren(el('span', {}, me ? near.length ? 'These are the closest spawns. Each can be empty or taken.' : 'No other spawns on this map.' : total + ' Press the one you spawned at.'),
    ...(me ? [el('button', { 'data-k': 'spawnclear', textContent: 'Clear', onclick() { mySpawn = -1; render(); } })] : []));
}
function focusPin(o, pt) {
  if (pt.f != floor) { floor = pt.f; paintFloor(); render(); }
  const ms = pinOf[o.id] || []; if (!ms.length) return;
  if (ms.length > 1) lm.fitBounds(L.latLngBounds(ms.map(m => m.getLatLng())).pad(.4), { maxZoom: fit + 2 }); else lm.setView(ms[0].getLatLng(), Math.max(lm.getZoom(), fit + 1.5));
  ms.forEach(m => { const d = m.getElement()?.firstChild; d?.classList.add('hot'); setTimeout(() => d?.classList.remove('hot'), 1600); });
}

// ---------- my raid ----------
function drawRaid(qs, planned) {
  if (!planned.length) return [el('p', { textContent: `Nothing planned for ${cur.name} yet. Take a suggestion, or press Add to raid on quests in the Quests tab.` }), ...drawSuggest(true)];
  const bring = new Map, other = [], keys = new Set;
  for (const q of planned) {
    const todo = here(q, cur.id).filter(o => !isDone(q, o)); if (!todo.length) continue;
    const step = q.objs.flatMap(o => o.k || []);
    for (const k of q.keys[cur.id] || []) if (k && !k.split(' or ').every(x => step.includes(x))) keys.add(k);
    for (const o of todo) {
      if (o.k) keys.add(o.k.join(' or ') + (o.opt ? ' (optional)' : '')); if (!o.b) continue;
      if (o.any > 3) other.push(q.name + ': ' + o.d); else { const n = o.b.join(' or '); bring.set(n, (bring.get(n) || 0) + (o.n || 1)); }
    }
  }
  const rows = [...[...bring].map(([n, c]) => c + ' × ' + n), ...other, ...keys];
  return [el('h2', { textContent: 'What to bring' }), rows.length ? el('ul', {}, rows.map(t => el('li', { textContent: t }))) : el('p', { textContent: 'No items or keys needed for these quests.' })];
}
function drawSuggest(open) {
  const list = suggest({ quests: Object.values(byId), maps, active: Object.fromEntries(active().map(i => [i, Q()[i].done])), finished: finished(), skip });
  if (!list.length) return [];
  const names = a => a.map(i => byId[i].name), near = r => r.ids.length > 1 && r.far ? `Markers at most ${Math.max(10, Math.round(r.far / 10) * 10)} m apart` : '';
  const cards = list.map((r, i) => {
    const all = [...r.ids, ...r.along], wait = r.fresh.length;
    return el('div', { className: 'sug' }, el('h3', { textContent: (i ? 'Then ' : 'Next: ') + mapName(r.map) }),
      el('ul', {}, all.map(id => el('li', { textContent: byId[id].name + (r.fresh.includes(id) ? ' (opens after the raid before)' : r.finish.includes(id) ? '' : ' (part of it)') }))),
      el('small', { textContent: [`${plural(r.finish.length, 'quest')} can be finished`, near(r), r.opens.length && 'Should open ' + names(r.opens).slice(0, 3).join(', ') + (r.opens.length > 3 ? ` and ${r.opens.length - 3} more` : '')].filter(Boolean).join('. ') + '.' }),
      !i && el('button', { className: 'main', 'data-k': 'take', textContent: 'Plan this raid', async onclick() {
        const m = r.map, was = active().filter(id => Q()[id].raid?.[m]).map(id => byId[id]), now = all.map(id => byId[id]);
        store.change([...was.filter(q => !now.includes(q)).map(q => ['quests', q.id, s => { const x = { ...s.raid }; delete x[m]; return { ...s, raid: x }; }]), ...now.map(q => ['quests', q.id, s => s && { ...s, raid: { ...s.raid, [m]: true } }])]);
        skip = []; setView('raid'); if (cur.id != m) await showMap(m);
      } }),
      !i && !wait && el('button', { 'data-k': 'other', textContent: 'Suggest another map', onclick() { skip = skip.length > 4 ? [] : [...skip, r.map]; render(); } }));
  });
  const info = el('small', { textContent: 'Based on how many quests fit together, how close their markers are and what they open. It can’t see walls, bosses or trader levels.' });
  return open ? [el('h2', { textContent: 'Suggested raids' }), ...cards, info] : [el('h2', { textContent: 'Suggested raids' }), el('small', { textContent: 'Taking one replaces the plan for that map.' }), ...cards, info];
}

// ---------- don't sell ----------
const TIERS = [[150000, 'Very rare: always pick up'], [50000, 'Rare: always pick up'], [25000, 'Medium: still pick these up'], [0, 'Common: easy to find again']];
const itemKey = g => g.i.length <= 3 ? [...g.i].sort().join('+') : 'any-' + g.id;
function needList() {
  const groups = new Map, rows = new Map, S = Q();
  for (const q of quests) (groups.get(q.name) || groups.set(q.name, []).get(q.name)).push(q);
  for (const g of groups.values()) {
    // some quests exist once per faction: count the player's own version, or just one of them
    const mineHere = g.filter(q => S[q.id]);
    for (const q of g.length > 1 ? (mineHere.length ? mineHere : g.slice(0, 1)) : g) {
      if (S[q.id]?.fin) continue;
      for (const x of q.give || []) {
        const k = itemKey(x), r = rows.get(k) || rows.set(k, { k, ids: x.i, n: 0, now: 0, quests: [], fir: 0, name: x.d || x.i.map(i => items[i]?.n).filter(Boolean).join(' or '), p: Math.min(...x.i.map(i => items[i]?.p || 0)), any: !!x.d, h: x.i.length == 1 ? items[x.i[0]]?.h : 0 }).get(k);
        r.n += x.n; r.fir ||= x.fir || 0; if (S[q.id]) r.now += x.n; r.quests.push(q.name + (S[q.id] ? ' (current)' : ''));
      }
    }
  }
  return [...rows.values()];
}
// which items count for an "any of these" step; what was searched for comes first
function kindText(r, match) {
  const all = r.ids.map(i => items[i]?.n).filter(Boolean).sort((a, b) => match ? match(b) - match(a) : 0);
  return `Counts: ${all.slice(0, 3).join(', ')}${all.length > 3 ? ` and ${all.length - 3} more` : ''}`;
}
function itemRow(r, match) {
  const have = store.data.have[r.k]?.n || 0, set = n => store.change([['have', r.k, () => n > 0 ? { n } : null]]), qs = [...new Set(r.quests)].sort((a, b) => b.endsWith('(current)') - a.endsWith('(current)'));
  return el('div', { className: 'item' + (have >= r.n ? ' got' : '') },
    el('div', {}, el('b', { textContent: r.name }), el('small', {}, r.now ? el('span', { className: 'tag', textContent: 'Needed now' }) : null, qs.slice(0, 2).join(', ') + (qs.length > 2 ? ` and ${qs.length - 2} more` : '') + (r.any ? '. ' + kindText(r, match) : ` · about ${Math.max(1, Math.round(r.p / 1000))}k\u00a0₽`) + (r.fir ? '' : ' · doesn’t need to be found in raid') + (r.h ? ` · hideout uses ${r.h} too` : ''))),
    el('div', { className: 'step' }, el('button', { 'data-k': 'm' + r.k, textContent: '−', 'aria-label': 'One less: ' + r.name, disabled: !have, onclick() { set(have - 1); } }), el('span', { textContent: `${have} / ${r.n}` }), el('button', { 'data-k': 'p' + r.k, textContent: '+', 'aria-label': 'One more: ' + r.name, onclick() { set(have + 1); } })));
}
function drawKeep() {
  $('kall').setAttribute('aria-pressed', !keepNow); $('know').setAttribute('aria-pressed', keepNow);
  const rows = needList().sort((a, b) => b.p - a.p), t = norm($('kq').value);
  if (t) {
    const w = t.split(' '), match = s => { const x = norm(s); return w.every(y => x.includes(y)); };
    const hit = rows.filter(r => match(r.name) || r.ids.some(i => items[i] && match(items[i].n))), known = new Set(hit.flatMap(r => r.ids));
    const hide = Object.values(items).filter(i => i.h && !known.has(i.id) && match(i.n));
    if (!hit.length && !hide.length) return [el('p', { textContent: 'None of your unfinished quests needs an item with that name, and neither does the hideout.' })];
    return [...(hit.length ? [el('h2', { textContent: 'Keep it for quests' }), ...hit.map(r => itemRow(r, match))] : []), ...(hide.length ? [el('h2', { textContent: 'Only used in the hideout' }), ...hide.slice(0, 20).map(i => el('div', { className: 'item' }, el('div', {}, el('b', { textContent: i.n }), el('small', { textContent: `${i.h} for all hideout upgrades together` }))))] : [])];
  }
  const list = rows.filter(r => r.fir && (!keepNow || r.now)), out = [el('p', { className: 'dimtext', textContent: 'Items your unfinished quests want found in raid. Sorted by flea market price, because rare items cost more there. Count what you already have with + and −.' })];
  TIERS.forEach(([min, name], i) => { const part = list.filter(r => !r.any && r.p >= min && (!i || r.p < TIERS[i - 1][0])); if (part.length) out.push(el('h2', { textContent: name }), ...part.map(r => itemRow(r))); });
  const kinds = list.filter(r => r.any); if (kinds.length) out.push(el('h2', { textContent: 'Any item of a kind' }), ...kinds.map(r => itemRow(r)));
  if (!list.length) out.push(el('p', { textContent: keepNow ? 'Your current quests don’t need any items found in raid.' : 'Nothing left to collect.' }));
  return out;
}

// ---------- history ----------
function drawHistory() {
  const ids = finished().filter(i => byId[i]).sort((a, b) => Q()[b].fin - Q()[a].fin);
  if (!ids.length) return [el('p', { textContent: 'No finished quests yet. Press Finish quest on a quest, or import your quests from the game.' })];
  return [el('h2', { textContent: plural(ids.length, 'finished quest') }), ...ids.map(i => el('div', { className: 'item' }, el('div', {}, el('b', { textContent: byId[i].name }), el('small', {}, `${byId[i].trader}, ${day(Q()[i].fin)} `, wiki(byId[i]))),
    el('button', { 'data-k': 'back' + i, textContent: 'Put back', 'aria-label': 'Put back: ' + byId[i].name, onclick() { const old = Q()[i]; one(i, s => ({ ...s, fin: 0 })); toast(byId[i].name + ' is back in your quests', () => one(i, () => old)); } })))];
}

// ---------- own quests ----------
let form = null, placing = -1;
function openForm(id) {
  const o = id && store.data.own[id];
  form = o ? { id, ...JSON.parse(JSON.stringify(o)) } : { id: 'own-' + rid(), name: '', map: cur.id, steps: [{ id: rid(), d: '' }] };
  setView('all'); if (form.map != cur.id) showMap(form.map); else drawForm();
  $('oname')?.focus(); $('form').scrollIntoView({ block: 'nearest' });
}
function stopPlacing() { placing = -1; $('map').classList.remove('placing'); }
function drawForm() {
  draft.clearLayers();
  if (!form) { $('form').replaceChildren(); return; }
  form.steps.forEach((s, i) => { if (s.p && form.map == cur.id) L.marker(ll(s.p), { icon: L.divIcon({ className: '', html: el('div', { className: 'pin draft', textContent: i + 1 }), iconSize: [32, 32] }), interactive: false, zIndexOffset: 900 }).addTo(draft); });
  $('form').replaceChildren(el('h2', { textContent: (store.data.own[form.id] ? 'Edit quest on ' : 'Own quest on ') + mapName(form.map) }),
    el('label', { htmlFor: 'oname', textContent: 'Name' }), el('input', { id: 'oname', value: form.name, maxLength: 120, autocomplete: 'off', oninput(e) { form.name = e.target.value; } }),
    ...form.steps.map((s, i) => el('div', { className: 'st' }, el('label', { htmlFor: 'os' + i, textContent: 'Step ' + (i + 1) }), el('input', { id: 'os' + i, value: s.d, maxLength: 400, autocomplete: 'off', placeholder: 'What to do', oninput(e) { s.d = e.target.value; } }),
      el('div', { className: 'row' }, el('button', { 'aria-pressed': placing == i, textContent: placing == i ? 'Now click the spot on the map' : s.p ? 'Move marker' : 'Place marker', onclick() { if (placing == i) stopPlacing(); else if (form.map != cur.id) { showMap(form.map).then(() => {}); return; } else { placing = i; $('map').classList.add('placing'); } drawForm(); } }),
        form.steps.length > 1 && el('button', { textContent: 'Delete step', onclick() { stopPlacing(); form.steps.splice(i, 1); drawForm(); } })))),
    el('div', { className: 'row' }, el('button', { textContent: 'Add step', onclick() { form.steps.push({ id: rid(), d: '' }); drawForm(); $('os' + (form.steps.length - 1)).focus(); } }), el('button', { textContent: 'Cancel', onclick() { form = null; stopPlacing(); drawForm(); } }),
      el('button', { className: 'main', textContent: 'Save quest', onclick() {
        if (!form.name.trim()) { say('Give the quest a name first.'); $('oname').focus(); return; }
        const f = form; form = null; stopPlacing(); say('');
        store.change([['own', f.id, () => ({ name: f.name.trim(), map: f.map, steps: f.steps })], ['quests', f.id, s => s || { at: Date.now(), done: {} }]]); drawForm();
      } })));
}
lm.on('click', e => {
  if (placing < 0 || !form) return;
  const x = e.latlng.lng, y = -e.latlng.lat;
  if (x < 0 || y < 0 || x > cur.w || y > cur.h) return;
  Object.assign(form.steps[placing], { p: [Math.round(x * 10) / 10, Math.round(y * 10) / 10], f: floor }); stopPlacing(); drawForm();
});

// ---------- search ----------
let pick = 0, hitsNow = [];
function find(t) {
  t = norm(t); if (!t) return [];
  const w = t.split(' ');
  return quests.filter(q => w.every(x => q.key.includes(x))).sort((a, b) => (b.key == t) - (a.key == t) || b.key.startsWith(t) - a.key.startsWith(t) || onMap(b, cur.id) - onMap(a, cur.id) || a.name.length - b.name.length);
}
const isActive = q => Q()[q.id] && !Q()[q.id].fin;
function hits() { const v = $('q').value; hitsNow = /[,\n;]/.test(v) ? [] : find(v).filter(q => !isActive(q)).slice(0, 12); pick = 0; drawHits(); }
function drawHits() { $('hits').replaceChildren(...hitsNow.map((q, i) => el('button', { className: i == pick ? 'on' : '', onclick() { choose(q); } }, q.name, el('small', { textContent: [Q()[q.id]?.fin ? 'Finished' : '', q.trader + (q.fac ? ' (' + q.fac + ')' : ''), mapNames(q).join(', ') || 'Any map'].filter(Boolean).join(', ') })))); }
function choose(q) { addList([q]); $('q').value = ''; hits(); $('q').focus(); say(onMap(q, cur.id) || here(q, cur.id).length || !mapNames(q).length ? '' : q.name + ' is on ' + mapNames(q).join(', ') + '.'); }
$('q').oninput = hits;
$('q').onkeydown = e => {
  if (e.key == 'ArrowDown' || e.key == 'ArrowUp') { e.preventDefault(); pick = (pick + (e.key == 'ArrowDown' ? 1 : -1) + hitsNow.length) % (hitsNow.length || 1); drawHits(); }
  else if (e.key == 'Escape') { hitsNow = []; drawHits(); }
  else if (e.key == 'Enter') {
    const v = $('q').value;
    if (/[,;\n]/.test(v)) {
      const miss = [], add = [];
      for (const t of v.split(/[,;\n]/)) { if (!norm(t)) continue; const q = find(t)[0]; if (!q) miss.push(t.trim()); else if (!isActive(q)) add.push(q); }
      if (add.length) addList(add); $('q').value = miss.join(', '); hits(); say(miss.length ? 'Not found: ' + miss.join(', ') : '');
    } else if (hitsNow[pick]) choose(hitsNow[pick]); else if (v.trim()) say(find(v).length ? 'Already on your list.' : 'No quest called “' + v.trim() + '”.');
  }
};
$('q').addEventListener('paste', e => { const t = e.clipboardData.getData('text'); if (/\n/.test(t.trim())) { e.preventDefault(); $('q').value = t.trim().replace(/\s*\n\s*/g, ', '); hits(); say('Press Enter to add these.'); } });
document.addEventListener('pointerdown', e => { if (!$('add').contains(e.target)) { hitsNow = []; drawHits(); } });

// ---------- import from the game ----------
let dirHandle = null, liveTimer;
const topPage = (() => { try { return window.top === window; } catch { return false; } })();
const canPick = topPage && 'showDirectoryPicker' in window, canSave = topPage && 'showSaveFilePicker' in window;
// small key-value box for file handles, which localStorage cannot hold
const box = (mode, fn) => new Promise((ok, no) => { const r = indexedDB.open('tqm', 1); r.onupgradeneeded = () => r.result.createObjectStore('h'); r.onerror = () => no(r.error); r.onsuccess = () => { const t = r.result.transaction('h', mode), q = fn(t.objectStore('h')); t.oncomplete = () => { r.result.close(); ok(q.result); }; t.onerror = () => no(t.error); }; });
const putHandle = (k, v) => box('readwrite', s => s.put(v, k)).catch(() => {}), getHandle = k => box('readonly', s => s.get(k)).catch(() => null);

function compare(events, since) {
  const last = questStatus(events, store.mode, since), S = Q(), r = { add: [], fin: [], unknown: 0, seen: last.size, newest: 0 };
  for (const e of last.values()) {
    r.newest = Math.max(r.newest, e.at);
    const q = byId[e.id]; if (!q) { r.unknown += e.status == 'started'; continue; }
    if (e.status == 'finished' && !S[e.id]?.fin) r.fin.push({ q, at: e.at }); else if (e.status == 'started' && !S[e.id]) r.add.push({ q, at: e.at }); else if (e.status == 'started' && S[e.id].fin && e.at > S[e.id].fin) r.add.push({ q, at: e.at });
  }
  return r;
}
const applyLog = (add, fin, newest) => store.change([...add.map(x => ['quests', x.q.id, s => s ? { ...s, fin: 0 } : { at: x.at, done: {} }]), ...fin.map(x => ['quests', x.q.id, s => ({ ...(s || { at: x.at, done: {} }), fin: x.at, raid: {} })]), ['meta', 'log', () => ({ at: newest })]]);
// progress from before the current season does not count for the season
const startOf = () => store.mode == 'pvp-season' ? meta.season?.start || 0 : 0;

async function importFiles(files) {
  const note = $('lognote');
  if (!files.some(f => isNoteLog(f.path.split(/[\\/]/).pop()))) { note.textContent = 'No game logs in that folder. Choose the folder called Logs inside your Tarkov folder.'; return; }
  note.textContent = 'Reading…';
  let r; try { r = await readLogs(files, (a, b) => { note.textContent = `Reading session ${a} of ${b}…`; }); } catch { note.textContent = 'The files could not be read. Try again.'; return; }
  const c = compare(r.events, startOf());
  if (!c.seen) { note.textContent = `Read ${plural(r.sessions, 'session')}, but found no ${MODES[store.mode]} quests. Check the game mode at the top.`; return; }
  note.textContent = '';
  const extra = c.unknown ? el('p', { className: 'dimtext', textContent: `${plural(c.unknown, 'active quest')} can’t be added because the quest database doesn’t have ${c.unknown == 1 ? 'it' : 'them'} yet, usually event quests. You can add ${c.unknown == 1 ? 'it' : 'them'} with Own quest.` }) : null;
  if (!c.add.length && !c.fin.length) { note.textContent = 'Everything is already up to date.'; store.change([['meta', 'log', () => ({ at: c.newest })]]); if (extra) note.append(' ' + extra.textContent); return; }
  const rows = a => a.sort((x, y) => y.at - x.at).map(x => el('label', { className: 'pick' }, x.box = el('input', { type: 'checkbox', checked: true }), el('span', { textContent: x.q.name }), el('small', { textContent: day(x.at) })));
  $('found').replaceChildren(el('p', { textContent: `From your ${MODES[store.mode]} progress. Untick anything you don’t want to change.` }),
    c.add.length ? el('h3', { textContent: `Add to your quests (${c.add.length})` }) : '', ...rows(c.add), c.fin.length ? el('h3', { textContent: `Move to History (${c.fin.length})` }) : '', ...rows(c.fin), extra || '',
    el('div', { className: 'row' }, el('button', { className: 'main', textContent: 'Apply', onclick() {
      const before = JSON.parse(JSON.stringify(Q())), add = c.add.filter(x => x.box.checked), fin = c.fin.filter(x => x.box.checked);
      applyLog(add, fin, c.newest); $('review').close(); $('panel').close();
      toast(`${add.length} added, ${fin.length} moved to History`, () => store.change([...add, ...fin].map(x => ['quests', x.q.id, () => before[x.q.id] || null])));
    } })));
  if (!$('review').open) $('review').showModal();
}
async function walk(dir, path, out, newestOnly) {
  let kids = []; for await (const h of dir.values()) kids.push(h);
  let dirs = kids.filter(h => h.kind == 'directory');
  if (newestOnly) dirs = dirs.sort((a, b) => logTime(b.name) - logTime(a.name)).slice(0, 2);
  for (const h of kids) if (h.kind == 'file' && (isAppLog(h.name) || isNoteLog(h.name))) out.push({ path: path + '/' + h.name, file: await h.getFile() });
  for (const h of dirs) await walk(h, path + '/' + h.name, out);
  return out;
}
const logTime = n => { const m = n.match(/(\d{4})\.(\d+)\.(\d+)_(\d+)-(\d+)-(\d+)/); return m ? new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime() : 0; };
async function sync() {
  if (!dirHandle || document.querySelector('dialog[open]#review')) return;
  try {
    const { events } = await readLogs(await walk(dirHandle, 'Logs', [], true)), since = Math.max(store.data.meta.log?.at || 0, startOf()), c = compare(events, since);
    if (c.add.length || c.fin.length) { applyLog(c.add, c.fin, c.newest); toast('From the game: ' + [c.add.length && `${c.add.length} added`, c.fin.length && `${c.fin.length} finished`].filter(Boolean).join(', ')); }
  } catch { live(null); }
}
function live(h) { dirHandle = h; clearInterval(liveTimer); if (h) liveTimer = setInterval(sync, 20000); $('loglive').setAttribute('aria-pressed', !!h); $('loglive').textContent = h ? 'In sync, press to stop' : 'Keep in sync while open'; }

// ---------- saving ----------
function status() {
  const w = $('where'); if (!w) return;
  const ago = st.backupAt ? 'Last backup: ' + day(st.backupAt) + '.' : 'You have no backup yet.';
  w.textContent = st.loading ? 'Loading your saved progress…' : st.where == 'claude' ? 'In your Claude account. It stays there if you reset your browser, and shows up on your other devices.' :
    store.fileState == 'on' ? 'In this browser, and in your save file after every change. If you reset the browser, open this page again and choose that file.' :
    !st.localOk ? 'Nowhere yet: this browser blocks saving. Download a backup before you close the page.' : 'Only in this browser. Resetting it or clearing its website data deletes your progress, so keep a backup. ' + ago;
  $('bfile').textContent = store.fileState == 'on' ? 'Stop saving to the file' : store.fileState == 'lost' ? 'Reconnect save file' : 'Save to a file automatically';
  const due = st.where == 'browser' && store.fileState != 'on' && st.changed >= 25 && Date.now() - (st.backupAt || 0) > 6048e5;
  $('panelbtn').textContent = due ? 'Backup due' : 'Save & import'; $('panelbtn').classList.toggle('main', due);
  if (st.error) say(st.error); else if (/online|reached/.test($('msg').textContent)) say('');
}
const bnote = t => { $('bnote').textContent = t; };
$('bdown').onclick = async () => {
  const name = `tarkov-quests-${new Date().toLocaleDateString('sv')}.json`, data = store.backup();
  try {
    if (window.claude?.use) { const d = await window.claude.use('downloads'); if (!d) throw 0; await d.save({ filename: name, data }); }
    else { const u = URL.createObjectURL(new Blob([data], { type: 'application/json' })); const a = el('a', { href: u, download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 5000); }
    store.markBackup(); bnote('Backup saved as ' + name + '.');
  } catch { bnote('The download was not saved. You can use Copy backup code instead.'); }
};
$('bcopy').onclick = async () => { const c = await toCode(store.backup()); try { await navigator.clipboard.writeText(c); store.markBackup(); bnote('Copied. Paste it somewhere safe, or into this page on another device.'); } catch { $('bcode').value = c; $('bcode').select(); bnote('Copy the text from the box below.'); } };
async function restore(text) { try { const n = store.restore(await fromCode(text)); $('bcode').value = ''; bnote(n ? `Restored ${plural(n, 'entry').replace('entrys', 'entries')}. Nothing was deleted.` : 'Everything in that backup is already here.'); } catch { bnote('That is not a backup from this page.'); } }
$('brestore').onclick = () => $('bcode').value.trim() ? restore($('bcode').value) : bnote('Paste a backup code into the box first.');
$('bpick').onchange = async e => { const f = e.target.files[0]; if (f) await restore(await f.text()); e.target.value = ''; };
async function useSaveFile(h) {
  // an existing save file is read before it is written, so choosing it after a browser reset brings everything back
  const old = await (await h.getFile()).text().catch(() => ''); if (old.trim()) await restore(old);
  await store.linkFile(h); putHandle('save', h); status();
}
$('bfile').onclick = async () => {
  if (store.fileState == 'on') { store.unlinkFile(); putHandle('save', null); bnote(''); return; }
  try {
    let h = store.fileState == 'lost' && await getHandle('save');
    if (h && await h.requestPermission({ mode: 'readwrite' }) != 'granted') h = null;
    h ||= await window.showSaveFilePicker({ suggestedName: 'tarkov-quests.json', types: [{ description: 'Quest progress', accept: { 'application/json': ['.json'] } }] });
    await useSaveFile(h);
  } catch (e) { if (e?.name != 'AbortError') bnote('That file could not be used.'); }
};
$('loglive').onclick = async () => {
  if (dirHandle) { live(null); putHandle('logs', null); return; }
  try {
    let h = await getHandle('logs'); if (h && await h.requestPermission({ mode: 'read' }) != 'granted') h = null;
    h ||= await window.showDirectoryPicker({ id: 'tarkov-logs' }); putHandle('logs', h);
    $('lognote').textContent = 'Reading…'; await importFiles(await walk(h, 'Logs', [])); live(h);
  } catch (e) { if (e?.name != 'AbortError') $('lognote').textContent = 'That folder could not be opened. Use Choose Logs folder instead.'; }
};
$('logpick').onchange = async e => { const f = [...e.target.files].map(file => ({ path: file.webkitRelativePath || file.name, file })); e.target.value = ''; if (f.length) await importFiles(f); };

// ---------- controls ----------
function setView(v) { openId = null; view = v; pref.set('tqm-view', v); render(); $('side').scrollTop = 0; }
$('view').onclick = e => { if (e.target.dataset.v) setView(e.target.dataset.v); };
$('sel').onchange = e => { fromMap = null; showMap(e.target.value); };
$('mode').onchange = async e => { const m = e.target.value; form = null; openId = null; drawForm(); try { await loadMode(m); store.setMode(m); own(); render(); } catch { say('The quests for that mode did not load.'); e.target.value = store.mode; } };
$('kq').oninput = render; $('kall').onclick = () => { keepNow = false; render(); }; $('know').onclick = () => { keepNow = true; render(); };
$('panelbtn').onclick = $('fromgame').onclick = e => { $('panel').showModal(); if (e.currentTarget.id == 'fromgame') $('logpick').previousElementSibling.scrollIntoView({ block: 'center' }); };
$('ownbtn').onclick = () => openForm();
for (const d of document.querySelectorAll('dialog')) { d.querySelector('.close').onclick = () => d.close(); d.addEventListener('click', e => { if (e.target == d) d.close(); }); }

async function loadMode(m) {
  quests = await json(`data/quests-${m}.json`); byId = {};
  for (const q of quests) { q.key = norm(q.name); byId[q.id] = q; }
  links = chains(quests);
}
(async () => {
  try {
    const [m, i, t] = await Promise.all([json('data/maps.json'), json('data/items.json'), json('data/meta.json'), loadMode(store.mode)]);
    maps = m; items = Object.fromEntries(i.map(x => [x.id, x])); meta = t;
  } catch { say('The quest data did not load. Reload the page to try again.'); return; }
  own();
  $('sel').replaceChildren(...maps.map(m => el('option', { value: m.id, textContent: m.name })));
  $('mode').replaceChildren(...Object.entries(MODES).map(([k, n]) => el('option', { value: k, textContent: n }))); $('mode').value = store.mode;
  $('built').textContent = 'Quest data from tarkov.dev, ' + day(meta.built) + '.';
  $('loglive').hidden = !canPick; $('bfile').hidden = !canSave || !!window.claude;
  say(''); showMap(pref.get('tqm-map') || 'customs'); await store.connect();
  if (canSave && !window.claude) { const h = await getHandle('save'); if (h) { if (await h.queryPermission({ mode: 'readwrite' }) == 'granted') await useSaveFile(h); else await store.linkFile(h, 'lost'); } }
  if (canPick) { const h = await getHandle('logs'); if (h && await h.queryPermission({ mode: 'read' }) == 'granted') { live(h); sync(); } }
})();
