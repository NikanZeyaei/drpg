// Replays a room log with the shared rules and returns the result. Runs in Deno (Supabase Edge) and
// in Node (the tests), which strips the types; so: type-only imports, no enums or namespaces.
import { createEngine } from './engine.mjs';
import type { GameConfig, MatchSummary, RoomMessage, RuleContext, StepResult } from './engine.mjs';

/** A room-log message after verify-core has stamped it with server data. Fields beyond RoomMessage
    come from the sender and are untrusted. */
export interface LogMessage extends RoomMessage {
  /** Server time the message was stored (always set here). */
  _ts: number;
  /** Account that sent it. */
  _uid?: string;
  /** Message id, for dropping repeats. */
  u?: unknown;
  /** 'hello': the sender is the room's host. */
  host?: unknown;
  /** 'start': the dice seed and the setup snapshot. */
  seed?: unknown;
  snap?: StartSnapshot;
}

/** The setup the host sends with 'start'. It comes from the sender: the shape is what the game
    sends, and replayInner checks or coerces each field before the rules see it. */
export interface StartSnapshot {
  cfg: { mode: unknown; size: unknown; goal?: unknown; xp?: unknown; ttl?: unknown };
  A: TeamSnapshot;
  B: TeamSnapshot;
  /** Seat ('A0', 'B2', …) -> client id. */
  ctl: Record<string, string>;
}
interface TeamSnapshot {
  picks: string[];
  pn?: string[];
  king?: unknown;
  name?: unknown;
}

export type ReplayResult =
  | { ok: false; error: string }
  | {
      ok: boolean;
      error?: undefined;
      applied: number;
      dropped: number;
      ctl: Record<number, string>;
      summary: MatchSummary;
      tick: number;
      /** Per unit: hp, mp, alive, shield, stun, kills, deaths, assists, dealt, healed, taken, xp. */
      state: (number | boolean)[][];
    };

const noop = () => {};
export async function replayMatch(
  msgs: LogMessage[],
  opts: { hostClient?: string } = {},
): Promise<ReplayResult> {
  try {
    return await replayInner(msgs, opts);
  } catch {
    return { ok: false, error: 'could not replay this match' };
  }
}
async function replayInner(
  msgs: LogMessage[],
  { hostClient }: { hostClient?: string },
): Promise<ReplayResult> {
  const E = createEngine({
    log: noop,
    show: async () => {},
    render: noop,
    fxNum: noop,
    fxHit: noop,
    stageAct: noop,
    stageReset: noop,
    afterRun: noop,
    onSpawn: noop,
    notice: async () => {},
    ico: () => '',
    SFX: { play: noop },
    sleep: () => Promise.resolve(),
  });
  const start = msgs.find(
    (m) => m && m.t === 'start' && m.snap && (!hostClient || m.c === hostClient),
  );
  if (!start) return { ok: false, error: 'no start message' };
  const snap = start.snap!,
    n = snap.cfg && snap.cfg.size;
  if (
    typeof n !== 'number' ||
    !Number.isInteger(n) ||
    n < 1 ||
    n > 5 ||
    !snap.A ||
    !snap.B ||
    !snap.ctl
  )
    return { ok: false, error: 'bad start snapshot' };
  const ctl: Record<number, string> = {};
  for (let i = 0; i < n; i++) {
    ctl[i] = snap.ctl['A' + i];
    ctl[n + i] = snap.ctl['B' + i];
  }
  const cfg: GameConfig = {
    mode: String(snap.cfg.mode) as GameConfig['mode'],
    size: n,
    teams: ['A', 'B'],
    picks: { A: snap.A.picks, B: snap.B.picks },
    pn: { A: snap.A.pn || [], B: snap.B.pn || [] },
    king: { A: Number(snap.A.king) | 0, B: Number(snap.B.king) | 0 },
    names: { A: String(snap.A.name || ''), B: String(snap.B.name || '') },
    goal: Number(snap.cfg.goal) || 20,
    xp: Number(snap.cfg.xp) || 25,
  };
  E.seedRng(Number(start.seed) >>> 0);
  const g = E.newGame(cfg);
  if (g.error) return { ok: false, error: g.error };
  await E.advance();
  E.getG().busy = false;
  // f is a move name the rules engine has already checked ('pick', 'clickCard' or 'upg')
  const exec = (f: string, a: unknown[]) =>
    f === 'pick' ? E.corePick(...(a as [number])) : E[f as 'clickCard' | 'upg'](...(a as [number]));
  const ttl = Number(snap.cfg.ttl);
  const x: RuleContext = {
    ctl,
    hostId: start.c,
    limit: ttl > 0 ? ttl : 0,
    afk: {},
    lastTs: start._ts,
  };
  let applied = 0,
    dropped = 0,
    after = false;
  for (const m of msgs) {
    if (applied + dropped > 5000) break; // work limit
    if (m === start) {
      after = true;
      continue;
    }
    if (!after || !m || !['act', 'to', 'ctl'].includes(m.t)) continue;
    for (let spin = 0; ; spin++) {
      let r: StepResult;
      try {
        r = E.ruleStep(m, x, exec);
      } catch {
        r = { st: 'dropped' };
      }
      if (r.st === 'applied') {
        applied++;
        if (r.p) {
          try {
            await r.p;
          } catch {}
        }
        break;
      }
      if (r.st === 'dropped' || r.st === 'over') {
        dropped++;
        break;
      }
      if (spin > 3) {
        dropped++;
        break;
      } // a 'wait' that never resolves: the live game drops it too
      await new Promise((res) => setTimeout(res, 0));
    }
  }
  const G = E.getG();
  return {
    ok: !!E.winner(),
    applied,
    dropped,
    ctl,
    summary: E.summarize(),
    tick: G.tick,
    state: G.units.map((u) => [
      u.hp,
      u.mp,
      u.alive,
      u.shield,
      u.stun,
      u.kills,
      u.deaths,
      u.assists,
      u.dealt,
      u.healed,
      u.taken,
      u.xp,
    ]),
  };
}
