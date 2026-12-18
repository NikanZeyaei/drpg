import fs from 'node:fs';
import { verifyRows } from '../supabase/functions/verify-match/verify-core.mjs';
const dir = new URL('./fixtures/', import.meta.url).pathname;
let fail = 0;
const ok = (c, name, extra = '') => {
  console.log(`${c ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`);
  if (!c) fail++;
};
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// build database-style rows from a recorded log: each client id belongs to its own account, time comes from the stored timestamp
function rowsFrom(log) {
  const uidOfClient = (c) => 'user-' + c;
  return log.map((m, i) => {
    const { _ts, ...msg } = m;
    return { id: i + 1, uid: uidOfClient(m.c), created_at: new Date(_ts).toISOString(), msg };
  });
}
const load = (n) => JSON.parse(fs.readFileSync(dir + n + '.json'));
(async () => {
  for (const n of ['six_players', 'drop_takeover', 'timer_skips']) {
    const fx = load(n),
      rows = rowsFrom(fx.log),
      hostClient = fx.log.find((m) => m.t === 'hello' && m.host).c;
    const r = await verifyRows(rows, 'user-' + hostClient);
    ok(
      r.ok && r.winner === fx.expected.summary.winner && r.tick === fx.expected.tick,
      `genuine match verifies: ${n}`,
      r.ok ? `winner ${r.winner}, tick ${r.tick}, ${r.players.length} accounts credited` : r.error,
    );
    if (r.ok) {
      const tot = (k) => r.players.reduce((a, p) => a + p[k], 0),
        exp = (k) => fx.expected.summary.units.reduce((a, u) => a + u[k], 0);
      ok(
        ['kills', 'deaths', 'assists', 'dealt', 'healed', 'taken'].every((k) => tot(k) === exp(k)),
        `  credited totals equal the browser's totals: ${n}`,
      );
      ok(
        r.players.filter((p) => p.win).length >= 1 &&
          r.players.reduce((a, p) => a + p.mvp, 0) === 1,
        `  one MVP, winners flagged: ${n}`,
      );
    }
  }
  // ---- cheating attempts on a genuine log: none may change who wins or what is credited ----
  const fx = load('timer_skips'),
    hostClient = fx.log.find((m) => m.t === 'hello' && m.host).c,
    hostUid = 'user-' + hostClient;
  const baseRows = rowsFrom(fx.log),
    base = await verifyRows(baseRows, hostUid);
  ok(base.ok, 'baseline (timer match with skipped turns) verifies');
  const clients = [...new Set(fx.log.map((m) => m.c))],
    victim = clients.find((c) => c !== hostClient),
    attacker = 'mallory';
  const acts = baseRows.filter((r) => r.msg.t === 'act'),
    mid = Math.floor(acts.length / 2),
    at = baseRows.indexOf(acts[mid]);
  const ins = (rows, extra, pos = at) => {
    const out = rows.slice();
    out.splice(pos, 0, ...extra);
    return out.map((r, i) => ({ ...r, id: i + 1 }));
  };
  const same = async (rows, name) => {
    const r = await verifyRows(rows, hostUid);
    ok(
      r.ok && eq(r.players, base.players) && r.winner === base.winner,
      `cheat ignored: ${name}`,
      r.ok ? '' : r.error,
    );
  };
  const ts = acts[mid].created_at;
  await same(
    ins(baseRows, [
      { id: 0, uid: attacker, created_at: ts, msg: { ...acts[mid].msg, c: victim, u: 'forged1' } },
    ]),
    "move posted as another player's client id",
  );
  await same(
    ins(baseRows, [
      {
        id: 0,
        uid: attacker,
        created_at: ts,
        msg: { t: 'hello', c: victim, name: 'Victim', u: 'f2' },
      },
    ]),
    'hello claiming to be another player',
  );
  await same(
    ins(baseRows, [
      {
        id: 0,
        uid: attacker,
        created_at: ts,
        msg: { t: 'hello', c: 'evil', host: true, name: 'x', u: 'f3' },
      },
      {
        id: 0,
        uid: attacker,
        created_at: ts,
        msg: {
          t: 'start',
          c: 'evil',
          seed: 5,
          snap: baseRows.find((r) => r.msg.t === 'start').msg.snap,
          u: 'f4',
        },
      },
    ]),
    'forged host hello + forged start',
  );
  await same(
    ins(baseRows, [
      {
        id: 0,
        uid: victim.length ? 'user-' + victim : attacker,
        created_at: ts,
        msg: { t: 'to', c: victim, k: acts[mid].msg.k, u: 'f5', _ts: 9e15 },
      },
    ]),
    "instant 'skip turn' with a forged timestamp",
  );
  await same(
    ins(baseRows, [
      {
        id: 0,
        uid: 'user-' + victim,
        created_at: ts,
        msg: { t: 'ctl', c: victim, unit: 0, to: victim, team: 'A', u: 'f6' },
      },
      {
        id: 0,
        uid: attacker,
        created_at: ts,
        msg: { t: 'ctl', c: attacker, unit: 0, to: attacker, team: 'A', u: 'f7' },
      },
    ]),
    'taking over an enemy hero',
  );
  await same(
    ins(baseRows, [
      {
        id: 0,
        uid: 'user-' + hostClient,
        created_at: ts,
        msg: { ...acts[mid].msg, c: hostClient, u: acts[mid].msg.u },
      },
    ]),
    'the same message id sent twice',
  );
  await same(
    baseRows.concat(
      acts.slice(0, 6).map((r, i) => ({ ...r, id: 9000 + i, msg: { ...r.msg, u: 'late' + i } })),
    ),
    'moves added after the match ended',
  );
  await same(
    ins(baseRows, [
      {
        id: 0,
        uid: 'user-' + hostClient,
        created_at: ts,
        msg: { t: 'act', c: hostClient, f: 'pick', a: [9999], k: acts[mid].msg.k, u: 'f8' },
      },
      {
        id: 0,
        uid: attacker,
        created_at: ts,
        msg: { t: 'act', c: 'x', f: 'eval', a: ['1'], k: 1, u: 'f9' },
      },
    ]),
    'malformed and out-of-range moves',
  );
  // ---- invalid matches are refused outright ----
  const bad = async (rows, hu, name, _why) => {
    const r = await verifyRows(rows, hu);
    ok(!r.ok, `refused: ${name}`, r.ok ? '' : '(' + r.error + ')');
  };
  await bad(
    baseRows.slice(0, Math.floor(baseRows.length / 2)),
    hostUid,
    'a match cut off before it finished',
  );
  await bad(
    baseRows.map((r) => ({ ...r, uid: 'user-solo' })),
    'user-solo',
    'both teams played by one account',
  );
  await bad(
    baseRows.map((r) => ({ ...r, uid: null })),
    hostUid,
    'a log with no verified senders',
  );
  await bad(baseRows, 'user-somebody-else', 'verification requested with the wrong room owner');
  await bad([], hostUid, 'an empty log');
  const dec = await verifyRows(baseRows, hostUid);
  ok(eq(dec, base), 'same input gives the same verdict (deterministic)');
  console.log(fail ? `\n${fail} FAILED` : '\nall verification checks passed');
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
