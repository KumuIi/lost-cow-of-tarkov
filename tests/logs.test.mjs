import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSession, readLogs, questStatus } from '../js/logs.js';

const Q = 'a'.repeat(24), R = 'b'.repeat(24);
const mode = (t, m) => `2026-11-0${t} 10:00:00.000|1.4.0.1.1|Info|application|Session mode: ${m}\r\n`;
const note = (t, type, id) => `2026-11-0${t} 10:05:00.000|1.4.0.1.1|Info|push-notifications|Got notification | ChatMessageReceived\r\n{\r\n  "type": "new_message",\r\n  "message": {\r\n    "type": ${type},\r\n    "templateId": "${id} successMessageText"\r\n  }\r\n}\r\n`;

test('reads quest events with the mode that was active at the time', () => {
  const e = parseSession(mode(1, 'Regular') + mode(3, 'PvpSeason'), note(2, 10, Q) + note(4, 12, R));
  assert.deepEqual(e.map(x => [x.id, x.status, x.mode]), [[Q, 'started', 'regular'], [R, 'finished', 'pvp-season']]);
});
test('ignores player messages, broken entries and unknown modes', () => {
  assert.equal(parseSession(mode(1, 'Regular'), note(2, 1, Q) + note(2, 10, 'nonsense') + '2026-11-02 10:00:00.000|x|ChatMessageReceived\r\n{ broken\r\n}\r\n').length, 0);
  assert.equal(parseSession(mode(1, 'Arena'), note(2, 10, Q)).length, 0);
});
test('last status wins, and events before the season start do not count', async () => {
  const f = (path, text) => ({ path, file: { text: async () => text } });
  const { events, sessions } = await readLogs([
    f('Logs/log_2/x application_000.log', mode(3, 'PvpSeason')), f('Logs/log_2/x push-notifications_000.log', note(4, 12, Q)),
    f('Logs/log_1/x application_000.log', mode(1, 'PvpSeason')), f('Logs/log_1/x push-notifications_000.log', note(1, 10, Q) + note(1, 10, R)),
    f('Logs/log_1/x backend_000.log', 'never read')]);
  assert.equal(sessions, 2);
  assert.equal(questStatus(events, 'pvp-season').get(Q).status, 'finished');
  const late = questStatus(events, 'pvp-season', new Date('2026-11-02').getTime());
  assert.equal(late.has(R), false);
  assert.equal(questStatus(events, 'pve').size, 0);
});
