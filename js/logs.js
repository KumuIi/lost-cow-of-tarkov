// Reads quest progress from the log files Escape from Tarkov writes.
// Only two kinds of lines are used: which game mode was active, and quest started / failed / finished.
export const LOG_MODE = { regular: 'regular', pvp: 'regular', pve: 'pve', pvpseason: 'pvp-season', seasonal: 'pvp-season', szn: 'pvp-season' };
const STATUS = { 10: 'started', 11: 'failed', 12: 'finished' };
const TIME = String.raw`^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3})`;

export const isAppLog = n => /application(_\d+)?\.log$/i.test(n);
export const isNoteLog = n => /notifications(_\d+)?\.log$/i.test(n);
const time = s => new Date(s.replace(' ', 'T')).getTime();

// One game session: the text of its application log(s) and notification log(s)
export function parseSession(app, notes) {
  const modes = [...app.matchAll(new RegExp(TIME + String.raw`[^\n]*?Session mode: ([^\s|]+)`, 'gm'))]
    .map(m => ({ at: time(m[1]), mode: LOG_MODE[m[2].toLowerCase()] })).sort((a, b) => a.at - b.at);
  const events = [];
  for (const m of notes.matchAll(new RegExp(TIME + String.raw`[^\n]*ChatMessageReceived[^\n]*\r?\n(\{[\s\S]*?^\})`, 'gm'))) {
    let msg;
    try { msg = JSON.parse(m[2]).message; } catch { continue; }
    const status = STATUS[msg?.type], id = String(msg?.templateId || '').split(' ')[0];
    if (!status || !/^[0-9a-f]{24}$/.test(id)) continue;
    const at = time(m[1]), mode = (modes.filter(x => x.at <= at).pop() || modes[0])?.mode;
    if (mode) events.push({ at, id, status, mode });
  }
  return events;
}

// files: [{ path, file }], where path contains the session folder
export async function readLogs(files, progress = () => {}) {
  const sessions = new Map;
  for (const f of files) {
    const parts = f.path.split(/[\\/]/), name = parts.pop(), dir = parts.join('/');
    if (!isAppLog(name) && !isNoteLog(name)) continue;
    if (!sessions.has(dir)) sessions.set(dir, { app: [], notes: [] });
    sessions.get(dir)[isAppLog(name) ? 'app' : 'notes'].push(f);
  }
  const events = [];
  let n = 0;
  const text = async a => (await Promise.all(a.map(f => f.file.text()))).join('\n');
  for (const s of sessions.values()) {
    progress(++n, sessions.size);
    if (s.notes.length) events.push(...parseSession(await text(s.app), await text(s.notes)));
  }
  return { events: events.sort((a, b) => a.at - b.at), sessions: sessions.size };
}

// The last thing that happened to each quest of one mode
export function questStatus(events, mode, since = 0) {
  const last = new Map;
  for (const e of events) if (e.mode == mode && e.at > since) last.set(e.id, e);
  return last;
}
