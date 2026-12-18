// Replays each browser-recorded match in Node with the deployed rules module and compares the exact final state with what the browser ended with.
import fs from 'node:fs';
import { replayMatch } from '../supabase/functions/verify-match/replay.mjs';
const dir = new URL('./fixtures/', import.meta.url).pathname;
let fail = 0;
for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json'))) {
  const fx = JSON.parse(fs.readFileSync(dir + f));
  const hostClient = fx.log.find((m) => m.t === 'hello' && m.host).c;
  const r = await replayMatch(fx.log, { hostClient });
  const same =
    JSON.stringify(r.summary) === JSON.stringify(fx.expected.summary) &&
    JSON.stringify(r.state) === JSON.stringify(fx.expected.state) &&
    r.tick === fx.expected.tick;
  console.log(
    `${same ? 'PASS' : 'FAIL'}  ${f.padEnd(20)} browser: winner ${fx.expected.summary.winner}, tick ${fx.expected.tick}  |  node: winner ${r.summary.winner}, tick ${r.tick}  |  moves applied ${r.applied}, dropped ${r.dropped}`,
  );
  if (!same) fail++;
}
console.log(
  fail ? `${fail} FAILED` : 'Node replay matches the browser exactly for every recorded match',
);
process.exit(fail ? 1 : 0);
