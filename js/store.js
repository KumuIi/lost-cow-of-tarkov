// Keeps progress. Every change goes to this browser first, then to the Claude account (on claude.ai)
// or to a save file the player linked (Chrome and Edge elsewhere).
export const MODES = { 'pvp-season': 'Season', regular: 'PvP', pve: 'PvE' };
const KINDS = ['quests', 'own', 'have', 'meta'], KEY = 'tqm2', APP = 'tarkov-quest-map';
const blank = () => ({ quests: {}, own: {}, have: {}, meta: {} });
const copy = v => v === undefined ? undefined : JSON.parse(JSON.stringify(v));
const okId = i => /^[\w:+-]{1,180}$/.test(i) && i != '__proto__';
const sleep = ms => new Promise(f => setTimeout(f, ms));
const num = v => Number.isFinite(+v) ? +v : 0;
const str = (v, n) => String(v ?? '').slice(0, n);
const flags = o => Object.fromEntries(Object.keys(o && typeof o == 'object' ? o : {}).filter(k => okId(k) && o[k]).map(k => [k, true]));

// Saved data can come from an old version, a file or another device, so it is rebuilt field by field
export const clean = {
  quests: v => ({ at: num(v.at), done: flags(v.done), raid: flags(v.raid), ...(num(v.fin) ? { fin: num(v.fin) } : {}) }),
  own: v => ({ name: str(v.name, 120), map: str(v.map, 40), steps: (Array.isArray(v.steps) ? v.steps : []).slice(0, 30).filter(s => s && okId(String(s.id))).map(s => ({ id: String(s.id), d: str(s.d, 400),
    ...(Array.isArray(s.p) && s.p.length == 2 ? { p: s.p.map(num), f: num(s.f) } : {}) })) }),
  have: v => ({ n: Math.max(0, Math.min(999, Math.round(num(v.n)))) }),
  meta: v => ({ at: num(v.at) }),
};
function cleanMode(m) {
  const out = blank();
  for (const k of KINDS) for (const [id, v] of Object.entries(m?.[k] || {})) if (okId(id) && v && typeof v == 'object') out[k][id] = clean[k](v);
  return out;
}
const path = (mode, kind, id) => `${kind}${mode == 'pvp-season' ? '' : '-' + mode}` + (id ? '/' + id : '');

export function createStore({ onChange, onStatus, storage = globalThis.localStorage }) {
  const read = k => { try { return JSON.parse(storage.getItem(k)); } catch { return null; } };
  let localOk = true;
  const all = { mode: 'pvp-season', modes: {}, backupAt: 0, changed: 0 };
  const load = () => {
    const s = read(KEY), old = !s && read('tqm');
    for (const m in MODES) all.modes[m] = cleanMode(s?.modes?.[m]);
    if (old) all.modes['pvp-season'] = cleanMode({ quests: old });
    if (s) Object.assign(all, { mode: MODES[s.mode] ? s.mode : 'pvp-season', backupAt: num(s.backupAt), changed: num(s.changed) });
  };
  const keep = () => { try { storage.setItem(KEY, JSON.stringify(all)); localOk = true; } catch { localOk = false; } };
  load();

  // ---- Claude account ----
  let db = null, subs = [], ready = {}, pending = [], timer, where = 'browser';
  const queue = new Map;            // path -> value or null, waiting to be written
  let writing = null, pumping = false;
  const status = (extra = {}) => onStatus({ where, localOk, waiting: queue.size + (writing ? 1 : 0), backupAt: all.backupAt, changed: all.changed, ...extra });
  async function pump() {
    if (pumping || !db) return;
    pumping = true;
    while (queue.size) {
      const [p, v] = queue.entries().next().value;
      queue.delete(p); writing = [p, v];
      for (let i = 0; ; i++) {
        try { await (v ? db.doc(p).set(v) : db.doc(p).delete()); break; }
        catch (e) {
          if (queue.has(p)) break;
          if (i < 6 && !['invalid_argument', 'revoked', 'not_granted', 'quota_exceeded', 'capability_disabled'].includes(e?.code)) { await sleep(800 * 2 ** i); continue; }
          status({ error: 'Could not save online. Your last changes are only in this browser.' }); break;
        }
      }
      writing = null;
    }
    pumping = false; status();
  }
  function push(mode, kind, id) {
    if (where == 'claude') { queue.set(path(mode, kind, id), copy(all.modes[mode][kind][id]) ?? null); pump(); }
  }
  function subscribe() {
    subs.forEach(f => f()); subs = []; ready = {}; pending = [];
    if (!db) return;
    const mode = all.mode;
    clearTimeout(timer);
    timer = setTimeout(() => status({ error: 'Your saved quests can’t be reached yet. Changes are kept here and saved once it works.' }), 10000);
    for (const kind of KINDS) {
      subs.push(db.collection(path(mode, kind)).onSnapshot(s => {
        if (s.metadata?.fromCache || mode != all.mode) return;
        const next = {};
        for (const d of s.docs) if (okId(d.id)) next[d.id] = clean[kind](d.data());
        // changes of ours that have not reached the account yet win over what it sent
        for (const [p, v] of [...(writing ? [writing] : []), ...queue]) {
          const [c, id] = p.split('/');
          if (c == path(mode, kind)) { if (v) next[id] = copy(v); else delete next[id]; }
        }
        const same = JSON.stringify(sorted(next)) == JSON.stringify(sorted(all.modes[mode][kind]));
        all.modes[mode][kind] = next;
        if (!ready[kind]) {
          ready[kind] = true;
          const mine = pending.filter(x => x[0] == kind); pending = pending.filter(x => x[0] != kind);
          for (const [, id, fn] of mine) apply(mode, kind, id, fn);
          for (const id of new Set(mine.map(x => x[1]))) push(mode, kind, id);
          if (KINDS.every(k => ready[k])) { clearTimeout(timer); status(); }
          keep(); onChange();
        } else if (!same) { keep(); onChange(); }
      }, () => { clearTimeout(timer); status({ error: 'Your saved quests can’t be reached. Changes stay in this browser for now.' }); }));
    }
  }
  const sorted = o => Object.keys(o).sort().map(k => [k, o[k].at, o[k].fin, o[k].n, o[k].name, o[k].map, o[k].steps, o[k].done && Object.keys(o[k].done).sort(), o[k].raid && Object.keys(o[k].raid).sort()]);

  function apply(mode, kind, id, fn) {
    const box = all.modes[mode][kind], v = fn(copy(box[id]));
    if (v) box[id] = clean[kind](v); else delete box[id];
  }

  // ---- save file ----
  let file = null, fileTimer, fileState = 'none';
  async function writeFile() {
    if (!file) return;
    try { const w = await file.createWritable(); await w.write(api.backup()); await w.close(); fileState = 'on'; all.backupAt = Date.now(); all.changed = 0; keep(); }
    catch { fileState = 'lost'; }
    status();
  }

  const api = {
    get mode() { return all.mode; },
    get data() { return all.modes[all.mode]; },
    get fileState() { return fileState; },
    setMode(m) { if (!MODES[m] || m == all.mode) return; all.mode = m; keep(); subscribe(); },
    // list of [kind, id, fn]: fn gets the old value (or undefined) and returns the new one, or null to delete
    change(list) {
      const mode = all.mode;
      for (const [kind, id, fn] of list) {
        apply(mode, kind, id, fn);
        if (where == 'claude' && !ready[kind]) pending.push([kind, id, fn]); else push(mode, kind, id);
      }
      all.changed++;
      if (all.changed == 1) globalThis.navigator?.storage?.persist?.().catch(() => {});
      keep(); status(); onChange();
      if (file) { clearTimeout(fileTimer); fileTimer = setTimeout(writeFile, 1200); }
    },
    async connect() {
      const use = globalThis.window?.claude?.use;
      if (!use) { where = 'browser'; status(); return; }
      where = 'claude'; status({ loading: true });
      try { db = await use.call(window.claude, 'db'); } catch { db = null; }
      if (!db) { where = 'browser'; pending = []; status(); return; }
      subscribe();
    },
    backup() { return JSON.stringify({ app: APP, version: 1, savedAt: new Date().toISOString(), modes: all.modes }, null, 1); },
    markBackup() { all.backupAt = Date.now(); all.changed = 0; keep(); status(); },
    // adds a backup to what is already here; nothing is deleted
    restore(text) {
      const b = JSON.parse(text);
      if (b?.app != APP || !b.modes) throw new Error('not a backup');
      let n = 0;
      for (const m in MODES) {
        const c = cleanMode(b.modes[m]);
        for (const kind of KINDS) for (const id in c[kind]) {
          if (JSON.stringify(all.modes[m][kind][id]) == JSON.stringify(c[kind][id])) continue;
          all.modes[m][kind][id] = c[kind][id]; n++;
          if (where == 'claude' && m == all.mode && !ready[kind]) pending.push([kind, id, () => c[kind][id]]); else push(m, kind, id);
        }
      }
      keep(); status(); onChange();
      return n;
    },
    async linkFile(handle, state = 'on') { file = state == 'on' ? handle : null; fileState = state; if (file) await writeFile(); else status(); },
    unlinkFile() { file = null; fileState = 'none'; status(); },
  };
  globalThis.addEventListener?.('storage', e => { if (e.key == KEY && where == 'browser') { const m = all.mode; load(); all.mode = m; onChange(); } });
  return api;
}

// A backup as one line of text, to move progress to another device without an account
export async function toCode(text) {
  const b = new Uint8Array(await new Response(new Blob([JSON.stringify(JSON.parse(text))]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
  let s = ''; for (const c of b) s += String.fromCharCode(c);
  return 'TQM1:' + btoa(s);
}
export async function fromCode(code) {
  const c = code.trim();
  if (!c.startsWith('TQM1:')) return c;
  const b = Uint8Array.from(atob(c.slice(5).replace(/\s/g, '')), x => x.charCodeAt(0));
  return new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
}
