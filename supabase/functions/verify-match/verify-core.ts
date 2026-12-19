// Decides whether a room's message log is a genuine, finished match, and who gets credit.
// rows: [{id, uid, created_at, msg}] in id order, straight from the drpg_log table. uid is filled in by the database
// from the sender's login (the sender cannot choose it); msg is whatever the sender typed, so nothing in it is trusted.
import { replayMatch } from './replay.ts';
import type { LogMessage } from './replay.ts';

/** A row of the drpg_log table. */
export interface LogRow {
  id: number;
  uid: string;
  created_at: string;
  msg: unknown;
}

/** An account's numbers from one match, as drpg_apply_match takes them. */
export interface PlayerResult {
  uid: string;
  win: number;
  kills: number;
  deaths: number;
  assists: number;
  dealt: number;
  healed: number;
  taken: number;
  mvp: number;
  /** Hero -> games played and won with it. */
  heroes: Record<string, { played: number; wins: number }>;
}

export type VerifyResult =
  | { ok: false; error: string }
  | {
      ok: true;
      seed: number;
      winner: string;
      tick: number;
      players: PlayerResult[];
      applied: number;
      dropped: number;
    };

export const MIN_TICKS = 8; // shorter matches do not count towards stats
export const MAX_ROWS = 6000;
export async function verifyRows(rows: unknown, hostUid: unknown): Promise<VerifyResult> {
  if (!Array.isArray(rows) || !rows.length) return { ok: false, error: 'empty log' };
  if (rows.length > MAX_ROWS) return { ok: false, error: 'log too long' };
  if (!hostUid) return { ok: false, error: 'unknown room owner' };
  // 1. who sent what: a client id belongs to the first account that used it; anything claiming it from another account is ignored
  const uidOf: Record<string, string> = {},
    seen = new Set<unknown>(),
    msgs: LogMessage[] = [];
  for (const r of rows as (LogRow | null)[]) {
    const m = (r && r.msg) as LogMessage | null;
    if (!r || !m || typeof m !== 'object' || typeof m.c !== 'string' || !r.uid) continue;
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
  const snap = start.snap!,
    n = snap.cfg.size as number, // replayMatch has checked it
    byUid: Record<string, PlayerResult> = {},
    teams: Record<string, Set<string>> = {};
  for (const u of s.units) {
    const client = u.team === 'A' ? snap.ctl['A' + u.id] : snap.ctl['B' + (u.id - n)];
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
    for (const k of ['kills', 'deaths', 'assists', 'dealt', 'healed', 'taken'] as const)
      p[k] += u[k] | 0;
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
    seed: Number(start.seed) >>> 0,
    winner: s.winner!, // set, since the match is finished
    tick: s.tick,
    players,
    applied: res.applied,
    dropped: res.dropped,
  };
}
