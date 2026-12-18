// Decides whether a room's message log is a genuine, finished match, and who gets credit.
// rows: [{id, uid, created_at, msg}] in id order, straight from the drpg_log table. uid is filled in by the database
// from the sender's login (the sender cannot choose it); msg is whatever the sender typed, so nothing in it is trusted.
import { replayMatch } from './replay.mjs';
export const MIN_TICKS = 8; // shorter matches do not count towards stats
export const MAX_ROWS = 6000;
export async function verifyRows(rows, hostUid) {
  if (!Array.isArray(rows) || !rows.length) return { ok: false, error: 'empty log' };
  if (rows.length > MAX_ROWS) return { ok: false, error: 'log too long' };
  if (!hostUid) return { ok: false, error: 'unknown room owner' };
  // 1. who sent what: a client id belongs to the first account that used it; anything claiming it from another account is ignored
  const uidOf = {},
    seen = new Set(),
    msgs = [];
  for (const r of rows) {
    const m = r && r.msg;
    if (!m || typeof m !== 'object' || typeof m.c !== 'string' || !r.uid) continue;
    if (uidOf[m.c] === undefined) uidOf[m.c] = r.uid;
    else if (uidOf[m.c] !== r.uid) continue;
    if (m.u) {
      if (seen.has(m.u)) continue;
      seen.add(m.u);
    }
    msgs.push({ ...m, _ts: Date.parse(r.created_at), _uid: r.uid }); // _ts/_uid always come from the database, never from the sender
  }
  // 2. the host is the room owner's own client; only its start message can begin the match
  const hello = msgs.find((m) => m.t === 'hello' && m.host === true && uidOf[m.c] === hostUid);
  if (!hello) return { ok: false, error: 'room owner never joined' };
  const hostClient = hello.c;
  const start = msgs.find((m) => m.t === 'start' && m.c === hostClient && m.snap);
  if (!start) return { ok: false, error: 'match never started' };
  const res = await replayMatch(msgs, { hostClient });
  if (res.error) return { ok: false, error: res.error };
  if (!res.ok) return { ok: false, error: 'match was not finished' };
  const s = res.summary;
  if (!(s.tick >= MIN_TICKS)) return { ok: false, error: 'match too short' };
  // 3. credit: the account sitting in a hero's seat when the match started
  const n = start.snap.cfg.size,
    byUid = {},
    teams = {};
  for (const u of s.units) {
    const client = u.team === 'A' ? start.snap.ctl['A' + u.id] : start.snap.ctl['B' + (u.id - n)];
    const uid = uidOf[client];
    if (!uid) return { ok: false, error: 'a seat has no verified account' };
    (teams[uid] = teams[uid] || new Set()).add(u.team);
    const p = (byUid[uid] = byUid[uid] || {
      uid,
      win: s.winner === u.team ? 1 : 0,
      kills: 0,
      deaths: 0,
      assists: 0,
      dealt: 0,
      healed: 0,
      taken: 0,
      mvp: 0,
      heroes: {},
    });
    for (const k of ['kills', 'deaths', 'assists', 'dealt', 'healed', 'taken']) p[k] += u[k] | 0;
    if (s.mvp === u.id) p.mvp = 1;
    const h = (p.heroes[u.hero] = p.heroes[u.hero] || { played: 0, wins: 0 });
    h.played++;
    if (s.winner === u.team) h.wins++;
  }
  for (const uid in teams)
    if (teams[uid].size > 1) return { ok: false, error: 'one account on both teams' };
  const players = Object.values(byUid);
  if (players.length < 2) return { ok: false, error: 'a match needs two different accounts' };
  return {
    ok: true,
    seed: start.seed >>> 0,
    winner: s.winner,
    tick: s.tick,
    players,
    applied: res.applied,
    dropped: res.dropped,
  };
}
