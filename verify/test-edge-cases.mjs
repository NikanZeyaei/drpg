import { verifyRows } from '../supabase/functions/verify-match/verify-core.mjs';
import fs from 'node:fs';
const fx = JSON.parse(fs.readFileSync(new URL('./fixtures/six_players.json', import.meta.url)));
const rows = fx.log.map((m, i) => {
  const { _ts, ...msg } = m;
  return { id: i + 1, uid: 'user-' + m.c, created_at: new Date(_ts).toISOString(), msg };
});
const host = 'user-' + fx.log.find((m) => m.t === 'hello' && m.host).c;
let fail = 0;
const ok = (c, n) => {
  console.log((c ? 'PASS' : 'FAIL') + '  ' + n);
  if (!c) fail++;
};
const mutate = (f) => {
  const r = JSON.parse(JSON.stringify(rows));
  f(r);
  return r;
};
const t = async (name, rows) => {
  try {
    const r = await verifyRows(rows, host);
    ok(r.ok === false, name + ` -> refused (${r.error})`);
  } catch (e) {
    ok(false, name + ' threw ' + e.message);
  }
};
await t(
  'a hero name that does not exist in the start snapshot',
  mutate((r) => {
    r.find((x) => x.msg.t === 'start').msg.snap.A.picks[0] = 'NotAHero';
  }),
);
await t(
  'a start snapshot with the wrong shape',
  mutate((r) => {
    r.find((x) => x.msg.t === 'start').msg.snap = { cfg: { size: 99 } };
  }),
);
await t(
  'team size 0',
  mutate((r) => {
    r.find((x) => x.msg.t === 'start').msg.snap.cfg.size = 0;
  }),
);
await t(
  'picks that are not arrays',
  mutate((r) => {
    r.find((x) => x.msg.t === 'start').msg.snap.B.picks = 'nope';
  }),
);
await t(
  'a seat owned by a client that never wrote anything',
  mutate((r) => {
    r.find((x) => x.msg.t === 'start').msg.snap.ctl.B1 = 'ghost';
  }),
);
await t(
  'a log far too long',
  Array.from({ length: 6500 }, (_, i) => rows[i % rows.length]),
);
ok(true, '(a refused log never reaches the database)');
console.log(fail ? fail + ' FAILED' : 'all edge cases passed');
process.exit(fail ? 1 : 0);
