// Supabase Edge Function: verify-match
// A player's browser calls this when a match ends: { code: "ABCDE" }.
// It reads the room's message log, replays the whole match with the game's own rules, and only if the log is a genuine finished match
// does it record the result and update every player's stats (once per match). Players can never write stats themselves.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { verifyRows, MAX_ROWS } from './verify-core.mjs';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' },
  });

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const { code } = await req.json();
    if (typeof code !== 'string' || !/^[A-Z2-9]{5}$/.test(code))
      return json({ verified: false, error: 'bad room code' }, 400);
    const sb = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    );

    // who is asking (the platform has already checked the login token; we need the account id)
    const token = (req.headers.get('Authorization') || '').replace('Bearer ', '');
    const { data: who } = await sb.auth.getUser(token);
    if (!who?.user) {
      console.warn('verify-match: not signed in');
      return json({ verified: false, error: 'sign in first' }, 401);
    }

    const { data: room, error: roomErr } = await sb
      .from('drpg_rooms')
      .select('host_uid')
      .eq('code', code)
      .maybeSingle();
    if (roomErr) throw roomErr;
    if (!room) {
      console.warn('verify-match: room not found', code);
      return json({ verified: false, error: 'room not found' }, 404);
    }

    // the API returns at most 1000 rows per request, so read the log in pages
    const rows: unknown[] = [];
    for (let from = 0; from <= MAX_ROWS; from += 1000) {
      const { data, error } = await sb
        .from('drpg_log')
        .select('id,uid,created_at,msg')
        .eq('code', code)
        .order('id')
        .range(from, from + 999);
      if (error) throw error;
      rows.push(...(data || []));
      if (!data || data.length < 1000) break;
    }

    console.log('verify-match: log rows', code, rows.length);
    const v = await verifyRows(rows, room.host_uid);
    if (!v.ok) {
      console.warn('verify-match: rejected', code, v.error);
      return json({ verified: false, error: v.error });
    }
    if (!v.players.some((p: { uid: string }) => p.uid === who.user.id)) {
      console.warn('verify-match: caller not in match', code);
      return json({ verified: false, error: 'you were not in this match' }, 403);
    }

    const { data: counted, error: e2 } = await sb.rpc('drpg_apply_match', {
      p_code: code,
      p_seed: v.seed,
      p_winner: v.winner,
      p_tick: v.tick,
      p_players: v.players,
    });
    if (e2) {
      console.error('verify-match: apply failed', code, e2);
      throw e2;
    }
    console.log('verify-match: counted', code, counted, v.tick, v.players.length);
    return json({ verified: true, counted: counted === true, winner: v.winner, tick: v.tick });
  } catch (e) {
    console.error('verify-match: failed', e);
    return json({ verified: false, error: String((e as Error)?.message || e) }, 500);
  }
});
