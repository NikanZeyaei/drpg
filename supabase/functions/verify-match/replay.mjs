// Replays a room log with the shared rules and returns the result. Plain ES module: runs in Deno (Supabase Edge) and Node.
import { createEngine } from './engine.mjs';
const noop = () => {};
export async function replayMatch(msgs, opts = {}) {
  try {
    return await replayInner(msgs, opts);
  } catch (e) {
    return { ok: false, error: 'could not replay this match' };
  }
}
async function replayInner(msgs, { hostClient } = {}) {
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
  const snap = start.snap,
    n = snap.cfg && snap.cfg.size;
  if (!Number.isInteger(n) || n < 1 || n > 5 || !snap.A || !snap.B || !snap.ctl)
    return { ok: false, error: 'bad start snapshot' };
  const ctl = {};
  for (let i = 0; i < n; i++) {
    ctl[i] = snap.ctl['A' + i];
    ctl[n + i] = snap.ctl['B' + i];
  }
  const cfg = {
    mode: String(snap.cfg.mode),
    size: n,
    teams: ['A', 'B'],
    picks: { A: snap.A.picks, B: snap.B.picks },
    pn: { A: snap.A.pn || [], B: snap.B.pn || [] },
    king: { A: snap.A.king | 0, B: snap.B.king | 0 },
    names: { A: String(snap.A.name || ''), B: String(snap.B.name || '') },
    goal: +snap.cfg.goal || 20,
    xp: +snap.cfg.xp || 25,
  };
  E.seedRng(start.seed >>> 0);
  const g = E.newGame(cfg);
  if (g.error) return { ok: false, error: g.error };
  await E.advance();
  E.getG().busy = false;
  const exec = (f, a) => (f === 'pick' ? E.corePick(...a) : E[f](...a));
  const x = {
    ctl,
    hostId: start.c,
    limit: +snap.cfg.ttl > 0 ? +snap.cfg.ttl : 0,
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
      let r;
      try {
        r = E.ruleStep(m, x, exec);
      } catch (e) {
        r = { st: 'dropped' };
      }
      if (r.st === 'applied') {
        applied++;
        if (r.p) {
          try {
            await r.p;
          } catch (e) {}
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
