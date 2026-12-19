"use strict";
/* DRPG online play, accounts and cloud profile (Supabase). Loaded after engine.js and ui.js. */
/* ===================== ONLINE MULTIPLAYER =====================
   Lockstep design: every client runs the same game with the same seeded RNG; the only things sent over the network
   are the room setup and each player's inputs (pick / target / upgrade / chat). The backend only relays messages.
   Paste your Supabase URL and anon key below (setup steps are shown under "Play online"). */
/* SUPABASE_CONFIG lives in config.js (your own file, never overwritten by updates) */
if (typeof SUPABASE_CONFIG === 'undefined')
    window.SUPABASE_CONFIG = {
        url: '',
        anonKey: '',
        missing: true,
    }; /* config.js was not published with the site */
const online = {
    uidOf: {},
    ver: {},
    hostUid: null,
    vstate: '',
    net: 'connecting',
    out: [],
    su: new Set(),
    afk: {},
    pf: {},
    ff: false,
    limit: 0,
    pend: false,
    tk: null,
    seed: null,
    rejoin: false,
    hist: false,
    on: false,
    started: false,
    id: Math.random().toString(36).slice(2, 10),
    code: '',
    seat: null,
    team: null,
    host: false,
    hostId: null,
    bus: null,
    tr: null,
    seats: {},
    ping: {},
    pingT: {},
    pingIv: 0,
    pinging: false,
    nm: {},
    rd: {},
    tn: { A: '', B: '' },
    ctl: {},
    q: [],
    ended: false,
    sent: '',
    okey: '',
    lastCfg: '',
    recorded: null,
    /* set later in a session (see OnlineState) */
    sb: undefined,
    flushing: undefined,
    fitting: undefined,
    hostStart: undefined,
    pendAt: undefined,
    tt0: undefined,
    toSent: undefined,
    verr: undefined,
    rx: undefined,
};
/* the local (offline) versions; online play wraps them below by reassigning the globals */
const localFns = { pick, clickCard, upg, render, buildSetup, buildChat, leave, showMenu };
const sbLoad = () => new Promise((ok, no) => {
    if (window.supabase && 'createClient' in supabase)
        return ok();
    const e = document.createElement('script');
    e.src = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.js';
    e.onload = () => ok();
    e.onerror = () => no(new Error('Could not load Supabase'));
    document.head.appendChild(e);
});
/* Supabase transport: rooms are rows. drpg_log is an append-only message log (its id gives everyone the same order),
   drpg_seats holds the two team seats (primary key (code, role) makes claiming a seat atomic). */
let sbCache = null;
const sbClient = async () => {
    if (!sbCache) {
        await sbLoad();
        sbCache = supabase.createClient(SUPABASE_CONFIG.url, SUPABASE_CONFIG.anonKey, {
            realtime: { params: { eventsPerSecond: 20 } },
        });
    }
    return sbCache;
};
function sbTransport() {
    let cl, hb;
    const init = async () => {
        if (!cl)
            cl = await sbClient();
        return cl;
    };
    /* seat age comes from the database clock (rpc), so players with wrong local clocks cannot look offline */
    const seatRows = async (d, c) => {
        const { data, error } = await d.rpc('drpg_room_seats', { p_code: c });
        if (error)
            throw error;
        return data || [];
    };
    const toMap = (rs) => {
        const m = {};
        for (const r of rs)
            if (r.age_s < 35)
                m[r.role] = r.client;
        return m;
    };
    const beat = (d, c, role, id) => {
        clearInterval(hb);
        hb = setInterval(() => d.rpc('drpg_beat', { p_code: c, p_role: role, p_client: id }).then(() => { }, () => { }), 10000);
    };
    /* uid and created_at are written by the database, not by the sender: that is what makes them safe to trust */
    const wrap = (r) => ({
        ...r.msg,
        _ts: Date.parse(r.created_at),
        _uid: r.uid,
    });
    return {
        async exists(c) {
            const d = await init(), r = await d.from('drpg_rooms').select('code').eq('code', c).limit(1);
            if (r.error)
                throw r.error;
            return r.data.length > 0;
        },
        async hostUid(c) {
            const d = await init(), r = await d.from('drpg_rooms').select('host_uid').eq('code', c).maybeSingle();
            return r.data ? r.data.host_uid : null;
        },
        async claim(c, role, id) {
            const d = await init(), r = await d.rpc('drpg_claim_seat', { p_code: c, p_role: role, p_client: id });
            if (r.error)
                throw r.error;
            if (r.data === true)
                beat(d, c, role, id);
            return r.data === true;
        },
        async release(c, role, final) {
            if (final)
                clearInterval(hb);
            const d = await init();
            await d.rpc('drpg_release_seat', { p_code: c, p_role: role });
        },
        async open(c, onMsg, onSeats, onStatus, onPing) {
            const d = await init(), seen = new Set(), buf = [];
            let ready = false, maxId = 0, first = true;
            onStatus = onStatus || (() => { });
            onPing = onPing || (() => { });
            const push = (r) => {
                if (seen.has(r.id))
                    return;
                seen.add(r.id);
                if (r.id > maxId)
                    maxId = r.id;
                onMsg(wrap(r));
            };
            /* catch-up: anything missed while the realtime socket was down is fetched by id, in order */
            const catchUp = async () => {
                try {
                    const h = await d
                        .from('drpg_log')
                        .select('id,uid,created_at,msg')
                        .eq('code', c)
                        .gt('id', maxId)
                        .order('id');
                    if (h.error)
                        throw h.error;
                    h.data.forEach(push);
                    onSeats(toMap(await seatRows(d, c)));
                    onStatus('online');
                }
                catch (e) {
                    onStatus('connecting');
                }
            };
            const ch = d
                .channel('drpg-' + c + '-' + Math.random().toString(36).slice(2, 6))
                .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'drpg_log', filter: 'code=eq.' + c }, (p) => (ready ? push(p.new) : buf.push(p.new)))
                .on('postgres_changes', { event: '*', schema: 'public', table: 'drpg_seats' }, async () => {
                try {
                    onSeats(toMap(await seatRows(d, c)));
                }
                catch (e) { }
            });
            let pch = null;
            try {
                pch = d.channel('drpg-ping-' + c);
                pch.on('broadcast', { event: 'ping' }, (m) => {
                    const p = m && m.payload;
                    if (!p)
                        return;
                    const id = p.client, ms = Number(p.ms);
                    if (typeof id !== 'string' || !id || !isFinite(ms))
                        return;
                    onPing(id, Math.max(0, Math.min(60000, Math.round(ms))));
                });
                pch.subscribe();
            }
            catch (e) {
                pch = null;
            }
            const iv = setInterval(() => {
                if (ready)
                    catchUp();
            }, 4000);
            await new Promise((ok, no) => ch.subscribe((st) => {
                if (st == 'SUBSCRIBED') {
                    onStatus('online');
                    if (!first && ready)
                        catchUp();
                    ok();
                }
                else if (st == 'CHANNEL_ERROR' || st == 'TIMED_OUT' || st == 'CLOSED') {
                    onStatus('connecting');
                    if (first)
                        no(new Error('Realtime connection failed'));
                }
            }));
            first = false;
            const h = await d.from('drpg_log').select('id,uid,created_at,msg').eq('code', c).order('id');
            if (h.error)
                throw h.error;
            [...h.data, ...buf].sort((x, y) => x.id - y.id).forEach(push);
            ready = true;
            onSeats(toMap(await seatRows(d, c)));
            return {
                send: (m) => d
                    .from('drpg_log')
                    .insert({ code: c, msg: m })
                    .then((r) => {
                    if (r.error)
                        throw r.error;
                }),
                sync: catchUp,
                ping: (id, ms) => {
                    try {
                        const p = pch &&
                            pch.send({
                                type: 'broadcast',
                                event: 'ping',
                                payload: { client: id, ms: Math.round(ms) },
                            });
                        if (p && p.catch)
                            p.catch(() => { });
                    }
                    catch (e) { }
                },
                close() {
                    clearInterval(iv);
                    d.removeChannel(ch);
                    if (pch)
                        d.removeChannel(pch);
                },
            };
        },
    };
}
const mpTr = () => window.MP_TRANSPORT ||
    (SUPABASE_CONFIG.url && SUPABASE_CONFIG.anonKey
        ? (online.sb = online.sb || sbTransport())
        : null);
const mpCode = () => {
    const a = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let c = '';
    for (let i = 0; i < 5; i++)
        c += a[Math.floor(Math.random() * a.length)];
    return c;
};
const opp = () => (online.team == 'A' ? 'B' : 'A');
const SEATPREF = ['B0', 'A1', 'B1', 'A2', 'B2', 'A3', 'B3', 'A4', 'B4'];
const SETUP_SQL = `-- DRPG database, complete setup for a NEW project. (Upgrading an existing one? Run upgrade-v3.sql, then upgrade-v4.sql.)

-- rooms: one row per room, created by whoever hosts it (the owner is recorded by the database, not by the client)
create table drpg_rooms (
  code text primary key,
  host_uid uuid not null,
  created_at timestamptz default now());

-- the message log of a room. uid is filled in by the database from the sender's login, so nobody can send as someone else
create table drpg_log (
  id bigint generated always as identity primary key,
  code text not null,
  msg jsonb not null check (pg_column_size(msg) < 20000),
  uid uuid default auth.uid(),
  created_at timestamptz default now());
create index on drpg_log (code, id);

-- seats (A0..A4, B0..B4). Only the functions below write here.
create table drpg_seats (
  code text,
  role text check (role ~ '^[AB][0-4]$'),
  client text not null,
  uid uuid default auth.uid(),
  updated_at timestamptz default now(),
  primary key (code, role));

-- each player's saved profile (avatar, tagline, local stats)
create table drpg_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  username text not null,
  data jsonb not null default '{}',
  updated_at timestamptz default now());

-- verified results: written only by the verify-match function, never by a player
create table drpg_matches (
  code text, seed bigint, winner text, tick int, players jsonb,
  verified_at timestamptz default now(),
  primary key (code, seed));
create table drpg_stats (
  user_id uuid primary key references auth.users(id) on delete cascade,
  played int not null default 0, wins int not null default 0, kills int not null default 0, deaths int not null default 0,
  assists int not null default 0, dealt int not null default 0, healed int not null default 0, taken int not null default 0,
  mvps int not null default 0, heroes jsonb not null default '{}', updated_at timestamptz default now());

alter table drpg_rooms enable row level security;
alter table drpg_log enable row level security;
alter table drpg_seats enable row level security;
alter table drpg_profiles enable row level security;
alter table drpg_matches enable row level security;
alter table drpg_stats enable row level security;

create policy "rooms read" on drpg_rooms for select to authenticated using (true);
create policy "log read" on drpg_log for select to authenticated using (true);
create policy "log add" on drpg_log for insert to authenticated with check (uid = auth.uid());
create policy "seats read" on drpg_seats for select to authenticated using (true);
create policy "own profile read" on drpg_profiles for select to authenticated using (auth.uid() = user_id);
create policy "own profile add" on drpg_profiles for insert to authenticated with check (auth.uid() = user_id);
create policy "own profile edit" on drpg_profiles for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "matches read" on drpg_matches for select to authenticated using (true);
create policy "stats read" on drpg_stats for select to authenticated using (true);

grant usage on schema public to authenticated;
grant select on drpg_rooms, drpg_seats, drpg_matches, drpg_stats to authenticated;
grant select, insert on drpg_log to authenticated;
grant select, insert, update on drpg_profiles to authenticated;

alter table drpg_seats replica identity full;
alter publication supabase_realtime add table drpg_log, drpg_seats;

-- who is sitting where, with each seat's age measured on the database clock (so wrong local clocks cannot matter)
create function drpg_room_seats(p_code text) returns table(role text, client text, age_s double precision)
  language sql stable as $$ select role, client, extract(epoch from now() - updated_at) from drpg_seats where code = p_code $$;

-- take a seat. A0 is the host seat and creates the room; a seat whose owner has gone quiet for 35 s can be taken over.
create function drpg_claim_seat(p_code text, p_role text, p_client text) returns boolean
  language plpgsql security definer set search_path = public as $$
declare cur drpg_seats;
begin
  if auth.uid() is null or p_role !~ '^[AB][0-4]$' or p_code !~ '^[A-Z2-9]{5}$' then return false; end if;
  if p_role = 'A0' then
    insert into drpg_rooms(code, host_uid) values (p_code, auth.uid()) on conflict do nothing;
    if not exists (select 1 from drpg_rooms where code = p_code and host_uid = auth.uid()) then return false; end if;
  elsif not exists (select 1 from drpg_rooms where code = p_code) then
    return false;
  end if;
  select * into cur from drpg_seats where code = p_code and role = p_role;
  if not found then
    insert into drpg_seats(code, role, client, uid) values (p_code, p_role, p_client, auth.uid()) on conflict do nothing;
    return exists (select 1 from drpg_seats where code = p_code and role = p_role and client = p_client and uid = auth.uid());
  elsif cur.client = p_client and cur.uid = auth.uid() then
    update drpg_seats set updated_at = now() where code = p_code and role = p_role;
    return true;
  elsif p_role <> 'A0' and now() - cur.updated_at > interval '35 seconds' then
    update drpg_seats set client = p_client, uid = auth.uid(), updated_at = now() where code = p_code and role = p_role and client = cur.client;
    return exists (select 1 from drpg_seats where code = p_code and role = p_role and client = p_client and uid = auth.uid());
  end if;
  return false;
end $$;

create function drpg_release_seat(p_code text, p_role text) returns void
  language sql security definer set search_path = public as $$ delete from drpg_seats where code = p_code and role = p_role and uid = auth.uid() $$;
create function drpg_beat(p_code text, p_role text, p_client text) returns void
  language sql security definer set search_path = public as $$ update drpg_seats set updated_at = now() where code = p_code and role = p_role and client = p_client and uid = auth.uid() $$;
grant execute on function drpg_room_seats, drpg_claim_seat, drpg_release_seat, drpg_beat to authenticated;

-- records a verified match and updates every player's stats, once per match. Only the verify-match function may call it.
create function drpg_apply_match(p_code text, p_seed bigint, p_winner text, p_tick int, p_players jsonb) returns boolean
  language plpgsql security definer set search_path = public as $$
declare pl jsonb; h record; n int;
begin
  insert into drpg_matches(code, seed, winner, tick, players) values (p_code, p_seed, p_winner, p_tick, p_players) on conflict do nothing;
  get diagnostics n = row_count;
  if n = 0 then return false; end if;
  for pl in select * from jsonb_array_elements(p_players) loop
    insert into drpg_stats(user_id) values ((pl->>'uid')::uuid) on conflict do nothing;
    update drpg_stats set
      played = played + 1, wins = wins + coalesce((pl->>'win')::int, 0), kills = kills + coalesce((pl->>'kills')::int, 0),
      deaths = deaths + coalesce((pl->>'deaths')::int, 0), assists = assists + coalesce((pl->>'assists')::int, 0),
      dealt = dealt + coalesce((pl->>'dealt')::int, 0), healed = healed + coalesce((pl->>'healed')::int, 0),
      taken = taken + coalesce((pl->>'taken')::int, 0), mvps = mvps + coalesce((pl->>'mvp')::int, 0), updated_at = now()
    where user_id = (pl->>'uid')::uuid;
    for h in select key, value from jsonb_each(coalesce(pl->'heroes', '{}'::jsonb)) loop
      update drpg_stats set heroes = jsonb_set(heroes, array[h.key], jsonb_build_object(
        'played', coalesce((heroes->h.key->>'played')::int, 0) + coalesce((h.value->>'played')::int, 0),
        'wins', coalesce((heroes->h.key->>'wins')::int, 0) + coalesce((h.value->>'wins')::int, 0)), true)
      where user_id = (pl->>'uid')::uuid;
    end loop;
  end loop;
  return true;
end $$;
revoke all on function drpg_apply_match from public, anon, authenticated;
grant execute on function drpg_apply_match to service_role;

-- DRPG upgrade v4: friends, unique usernames and room invites.
-- Run this once in the Supabase SQL Editor on a project that already has online play
-- (schema.sql for a new project already includes everything below).
-- Safe to run more than once: tables and indexes use IF NOT EXISTS, policies and
-- functions are recreated, and nothing here deletes game data.

-- one unique, case-insensitive username per account. Only the functions below read it.
create table if not exists drpg_handles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  handle text not null,
  created_at timestamptz default now());
create unique index if not exists drpg_handles_handle_key on drpg_handles (lower(handle));
-- claim the usernames that existing accounts already use (earliest account wins a duplicate).
-- Accounts with no/invalid/duplicate username pick one the first time they open Friends.
insert into drpg_handles(user_id, handle)
select id, uname from (
  select id, raw_user_meta_data->>'username' as uname,
         row_number() over (partition by lower(raw_user_meta_data->>'username') order by created_at) rn
  from auth.users
  where raw_user_meta_data->>'username' ~ '^[A-Za-z0-9_]{2,16}$'
) s
where rn = 1
on conflict do nothing;


-- a friend request. One row per pair; "accepted" means friends in both directions.
-- Declining deletes the row, so a later request can be sent again.
create table if not exists drpg_friends (
  requester uuid not null references auth.users(id) on delete cascade,
  addressee uuid not null references auth.users(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted')),
  created_at timestamptz default now(),
  primary key (requester, addressee),
  check (requester <> addressee));
create index if not exists drpg_friends_addressee on drpg_friends (addressee, status);
create index if not exists drpg_friends_requester on drpg_friends (requester, status);

-- an invitation to a room. It lives for 10 minutes; the recipient sees it live
-- and, if they were offline, when they next open the app before it expires.
create table if not exists drpg_invites (
  id bigint generated always as identity primary key,
  from_uid uuid not null references auth.users(id) on delete cascade,
  to_uid uuid not null references auth.users(id) on delete cascade,
  code text not null check (code ~ '^[A-Z2-9]{5}$'),
  from_handle text not null default 'Player',
  created_at timestamptz default now(),
  expires_at timestamptz not null default (now() + interval '10 minutes'),
  check (from_uid <> to_uid));
create index if not exists drpg_invites_to on drpg_invites (to_uid, expires_at);

alter table drpg_handles enable row level security;
alter table drpg_friends enable row level security;
alter table drpg_invites enable row level security;

drop policy if exists "friends read" on drpg_friends;
drop policy if exists "invites read" on drpg_invites;
drop policy if exists "invites delete" on drpg_invites;
create policy "friends read" on drpg_friends for select to authenticated
  using (auth.uid() in (requester, addressee));
create policy "invites read" on drpg_invites for select to authenticated
  using (auth.uid() = to_uid or auth.uid() = from_uid);
create policy "invites delete" on drpg_invites for delete to authenticated
  using (auth.uid() = to_uid);

revoke all on drpg_handles, drpg_friends, drpg_invites from anon, authenticated;
grant select on drpg_friends to authenticated;
grant select, delete on drpg_invites to authenticated;

do $$ begin alter publication supabase_realtime add table drpg_friends; exception when duplicate_object then null; end $$;
do $$ begin alter publication supabase_realtime add table drpg_invites; exception when duplicate_object then null; end $$;

-- is a username free? used by the sign-up form before creating the account.
create or replace function drpg_handle_free(p_handle text) returns boolean
  language sql stable security definer set search_path = public as $$
  select btrim(coalesce(p_handle,'')) ~ '^[A-Za-z0-9_]{2,16}$'
     and not exists (select 1 from drpg_handles where lower(handle) = lower(btrim(coalesce(p_handle,''))))
$$;

-- claim a username for the signed-in account. Returns the account's username
-- (possibly one claimed earlier), or null when the requested one is taken/invalid.
create or replace function drpg_claim_handle(p_handle text) returns text
  language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); h text := btrim(coalesce(p_handle,'')); cur text;
begin
  if me is null then return null; end if;
  select handle into cur from drpg_handles where user_id = me;
  if found then return cur; end if;
  if h !~ '^[A-Za-z0-9_]{2,16}$' then return null; end if;
  insert into drpg_handles(user_id, handle) values (me, h) on conflict do nothing;
  select handle into cur from drpg_handles where user_id = me;
  return cur;
end $$;

-- send a friend request by username. Status: sent | not_found | self | friends | pending | incoming
create or replace function drpg_friend_request(p_handle text) returns text
  language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); target uuid; st text;
begin
  if me is null then return 'auth'; end if;
  select user_id into target from drpg_handles where lower(handle) = lower(btrim(coalesce(p_handle,'')));
  if not found then return 'not_found'; end if;
  if target = me then return 'self'; end if;
  select status into st from drpg_friends
    where (requester = me and addressee = target) or (requester = target and addressee = me);
  if found then
    if st = 'accepted' then return 'friends'; end if;
    if exists (select 1 from drpg_friends where requester = me and addressee = target) then return 'pending'; end if;
    return 'incoming';
  end if;
  insert into drpg_friends(requester, addressee) values (me, target);
  return 'sent';
end $$;

-- accept or decline a request that was sent to me.
create or replace function drpg_friend_answer(p_uid uuid, p_accept boolean) returns boolean
  language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); n int;
begin
  if me is null then return false; end if;
  if p_accept then
    update drpg_friends set status = 'accepted'
      where requester = p_uid and addressee = me and status = 'pending';
  else
    delete from drpg_friends
      where requester = p_uid and addressee = me and status = 'pending';
  end if;
  get diagnostics n = row_count;
  return n > 0;
end $$;

-- remove a friend, cancel a request I sent, or decline one sent to me.
create or replace function drpg_friend_remove(p_uid uuid) returns boolean
  language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); n int;
begin
  if me is null then return false; end if;
  delete from drpg_friends
    where (requester = me and addressee = p_uid) or (requester = p_uid and addressee = me);
  get diagnostics n = row_count;
  return n > 0;
end $$;

-- the signed-in player's friends and pending requests, with usernames.
create or replace function drpg_friends_list()
  returns table(uid uuid, handle text, status text, incoming boolean, created_at timestamptz)
  language sql stable security definer set search_path = public as $$
  select case when f.requester = auth.uid() then f.addressee else f.requester end,
         h.handle, f.status,
         (f.addressee = auth.uid() and f.status = 'pending'),
         f.created_at
  from drpg_friends f
  join drpg_handles h on h.user_id = case when f.requester = auth.uid() then f.addressee else f.requester end
  where auth.uid() in (f.requester, f.addressee)
  order by case when f.addressee = auth.uid() and f.status = 'pending' then 0
                when f.status = 'accepted' then 1 else 2 end,
           lower(h.handle)
$$;

-- the signed-in player's pending room invites, measured on the database clock.
create or replace function drpg_my_invites()
  returns table(id bigint, code text, from_handle text, created_at timestamptz, expires_at timestamptz)
  language sql stable security definer set search_path = public as $$
  select id, code, from_handle, created_at, expires_at
  from drpg_invites
  where to_uid = auth.uid() and expires_at > now()
  order by created_at desc
$$;

-- invite a friend to the room I am sitting in. Status: sent | auth | self | not_friends | bad_code | no_room | not_in_room
create or replace function drpg_invite_friend(p_uid uuid, p_code text) returns text
  language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); c text := upper(btrim(coalesce(p_code,''))); h text;
begin
  if me is null then return 'auth'; end if;
  if p_uid = me then return 'self'; end if;
  if not exists (select 1 from drpg_friends where status = 'accepted'
                  and ((requester = me and addressee = p_uid) or (requester = p_uid and addressee = me))) then
    return 'not_friends';
  end if;
  if c !~ '^[A-Z2-9]{5}$' then return 'bad_code'; end if;
  if not exists (select 1 from drpg_rooms where code = c) then return 'no_room'; end if;
  if not exists (select 1 from drpg_seats where code = c and uid = me) then return 'not_in_room'; end if;
  select handle into h from drpg_handles where user_id = me;
  delete from drpg_invites where from_uid = me and to_uid = p_uid;
  insert into drpg_invites(from_uid, to_uid, code, from_handle)
    values (me, p_uid, c, coalesce(h, 'Player'));
  return 'sent';
end $$;

grant usage on schema public to anon;
grant execute on function drpg_handle_free(text) to anon, authenticated;
grant execute on function drpg_claim_handle(text), drpg_friend_request(text), drpg_friend_answer(uuid, boolean),
  drpg_friend_remove(uuid), drpg_friends_list(), drpg_my_invites(), drpg_invite_friend(uuid, text) to authenticated;

-- housekeeping: removes rooms, seats and messages older than a day (verified matches and stats are kept)
create function drpg_cleanup() returns void
  language sql security definer set search_path = public as $$
  delete from drpg_log where code in (select code from drpg_rooms where created_at < now() - interval '1 day') or created_at < now() - interval '2 days';
  delete from drpg_seats where code in (select code from drpg_rooms where created_at < now() - interval '1 day') or updated_at < now() - interval '1 day';
  delete from drpg_invites where expires_at < now() - interval '1 day';
  delete from drpg_rooms where created_at < now() - interval '1 day';
$$;
revoke all on function drpg_cleanup from public, anon, authenticated;`;
const auth = {
    /** The signed-in account (null when signed out or not checked yet). */
    user: null,
    /** Which form the login box shows: log in or register. */
    mode: 'in',
    ready: false,
};
const auName = () => auth.user
    ? (auth.user.user_metadata || {}).username || (auth.user.email || '').split('@')[0]
    : '';
const needLogin = () => !window.MP_TRANSPORT && !auth.user;
async function auInit() {
    if (auth.ready || window.MP_TRANSPORT || !SUPABASE_CONFIG.url)
        return;
    auth.ready = true;
    const d = await sbClient();
    const { data } = await d.auth.getSession();
    auth.user = data && data.session ? data.session.user : null;
    if (auth.user) {
        auAdopt();
        cloudLoad();
    }
    d.auth.onAuthStateChange((_e, ses) => {
        const id = auth.user && auth.user.id, nu = ses ? ses.user : null;
        auth.user = nu;
        if ((nu && nu.id) != id) {
            if (nu) {
                auAdopt();
                cloudLoad();
            }
            if (!$('#mpjoin').hidden && !online.on)
                mpOpen();
            if (!$('#profile').hidden)
                drawProfile();
        }
    });
}
function auAdopt() {
    if (typeof menuUser === 'function')
        setTimeout(menuUser, 0);
    const n = auName();
    const user = auth.user;
    if (profile.owner && profile.owner !== user.id)
        return;
    profile.account = { type: 'account', email: user.email, token: null };
    if (n)
        profile.name = n;
    try {
        saveProf();
    }
    catch (e) { }
    if (setup.pn.A[0] !== undefined && n)
        setup.pn.A[0] = n;
}
async function mpOpen() {
    const b = $('#mpBody');
    online.tr = mpTr();
    $('#mpjoin').hidden = false;
    if (online.tr && !auth.ready && !window.MP_TRANSPORT)
        b.innerHTML = Load.sk.form();
    if (!online.tr) {
        b.innerHTML = `<div class=card style="margin-bottom:14px"><b>What this site loaded from config.js</b><br>${SUPABASE_CONFIG.missing ? 'config.js was not found on this site (it did not get published).' : `Project URL: <b>${SUPABASE_CONFIG.url ? 'set' : 'empty'}</b> &middot; key: <b>${SUPABASE_CONFIG.anonKey ? 'set' : 'empty'}</b>`}<br><span class=st>If online play works on your own computer, then the config.js published on this website is missing your keys. Publish your edited config.js (see README, "Online play shows the setup screen").</span></div><p>Online play needs a free Supabase project. One-time setup:</p><p>1. Create a project at <b>supabase.com</b>.<br>2. Open the <b>SQL Editor</b>, paste this and run it:</p><pre>${SETUP_SQL}</pre><p>3. Project Settings → API Keys: copy the <b>Project URL</b> and the <b>publishable</b> key (never the secret key) into <code>SUPABASE_CONFIG</code> in <code>config.js</code> (next to index.html).<br>4. Recommended: deploy the <code>verify-match</code> function so stats are checked by the server (see README.md). 5. Optional: under Authentication → Providers → Email, turn off <b>Confirm email</b> so new accounts can play immediately.</p>`;
        return;
    }
    try {
        await auInit();
    }
    catch (e) {
        b.innerHTML = `<p style="color:var(--b)">Connection failed: ${esc(e.message)}</p>`;
        return;
    }
    if (needLogin())
        return auForm();
    b.innerHTML =
        mpRejoinCard() +
            `${window.MP_TRANSPORT ? '' : `<div class=card style="margin-bottom:14px">Signed in as <b>${esc(auName())}</b> <span class=st>${esc(auth.user.email || '')}</span> <button onclick="frOpen()" style="margin-left:8px;padding:4px 12px">Friends</button> <button onclick="auOut()" style="margin-left:8px;padding:4px 12px">Log out</button></div>`}<p>One player creates a room and shares the code; the other joins with it. You play on separate devices, each controlling one team.</p><div class=btns><button class="go" onclick="mpCreate()">Create room</button></div><div class=btns style="margin-top:14px"><input id="mpc" maxlength=5 placeholder="ROOM CODE" style="width:150px;text-transform:uppercase;letter-spacing:4px"><button onclick="mpJoin()">Join room</button></div><p id="mpErr" style="color:var(--b);margin-top:10px"></p>`;
}
function auForm() {
    const up = auth.mode == 'up';
    $('#mpBody').innerHTML =
        `<p>Log in or create an account to play online.</p><div class="seg" style="margin-bottom:12px"><button class="${up ? '' : 'on'}" onclick="auth.mode='in';auForm()">Log in</button><button class="${up ? 'on' : ''}" onclick="auth.mode='up';auForm()">Register</button></div>
 <input id="auEmail" type="email" autocomplete="email" placeholder="Email" style="width:100%;margin-bottom:8px">
 ${up ? '<input id="auUser" maxlength=16 autocomplete="username" placeholder="Username (shown to your opponent)" style="width:100%;margin-bottom:8px">' : ''}
 <input id="auPass" type="password" autocomplete="${up ? 'new' : 'current'}-password" placeholder="Password${up ? ' (6+ characters)' : ''}" style="width:100%;margin-bottom:12px" onkeydown="if(event.key=='Enter')auSubmit()">
 <div class=btns><button class="go" onclick="auSubmit()">${up ? 'Create account' : 'Log in'}</button></div><p id="mpErr" style="color:var(--b);margin-top:10px"></p>`;
}
async function auSubmit0() {
    const em = ($('#auEmail').value || '').trim(), pw = $('#auPass').value || '', up = auth.mode == 'up', un = up ? ($('#auUser').value || '').trim() : '';
    if (!em || !pw)
        return mpErr('Enter your email and password');
    if (up && un.length < 2)
        return mpErr('Pick a username (2-16 characters)');
    if (up && !/^[A-Za-z0-9_]{2,16}$/.test(un))
        return mpErr('Username: 2-16 letters, numbers or underscores');
    if (up && pw.length < 6)
        return mpErr('Password needs at least 6 characters');
    try {
        mpErr(up ? 'Creating account…' : 'Logging in…');
        const d = await sbClient();
        if (up) {
            const f = await d.rpc('drpg_handle_free', { p_handle: un });
            if (!f.error && f.data === false)
                return mpErr('That username is taken');
        }
        if (up) {
            const { data, error } = await d.auth.signUp({
                email: em,
                password: pw,
                options: { data: { username: un } },
            });
            if (error)
                return mpErr(error.message);
            if (!data.session) {
                auth.mode = 'in';
                auForm();
                return mpErr('Account created. Check your email to confirm it, then log in.');
            }
            auth.user = data.session.user;
        }
        else {
            const { data, error } = await d.auth.signInWithPassword({ email: em, password: pw });
            if (error)
                return mpErr(error.message);
            auth.user = data.session.user;
        }
        auAdopt();
        mpOpen();
    }
    catch (e) {
        mpErr('Connection failed: ' + e.message);
    }
}
/* ---- cloud profile: one row per account in drpg_profiles; this device keeps a local copy and syncs it ---- */
const cloudSync = {
    state: 'idle',
    /** Pending save timer. */
    t: null,
    loading: false,
};
const clText = () => ({
    saving: 'Saving to your account…',
    saved: 'Synced to your account',
    error: 'Could not sync, will retry on your next change',
})[cloudSync.state] || '';
function clState(st) {
    cloudSync.state = st;
    const e = $('#pfSync');
    if (e)
        e.textContent = clText();
}
const cloudData = () => ({
    tagline: profile.tagline,
    avatar: profile.avatar,
    created: profile.created,
    stats: profile.stats,
    online: profile.online,
    heroes: profile.heroes,
    history: profile.history,
});
function cloudQueue() {
    if (!auth.user || cloudSync.loading)
        return;
    clearTimeout(cloudSync.t ?? undefined);
    clState('saving');
    cloudSync.t = setTimeout(() => {
        cloudSync.t = null;
        cloudPush();
    }, 1200);
}
async function cloudPush() {
    if (!auth.user)
        return;
    try {
        const d = await sbClient(), r = await d.from('drpg_profiles').upsert({
            user_id: auth.user.id,
            username: auName(),
            data: cloudData(),
            updated_at: new Date().toISOString(),
        });
        if (r.error)
            throw r.error;
        clState('saved');
    }
    catch (e) {
        console.error('profile sync failed', e);
        clState('error');
    }
}
async function cloudFlush() {
    if (cloudSync.t) {
        clearTimeout(cloudSync.t);
        cloudSync.t = null;
        await cloudPush();
    }
}
function clMerge(a, b) {
    const o = { ...a };
    o.stats = { ...a.stats };
    for (const k in b.stats) {
        const key = k;
        o.stats[key] = (o.stats[key] || 0) + b.stats[key];
    }
    o.online = {
        played: (a.online.played || 0) + (b.online ? b.online.played : 0),
        wins: (a.online.wins || 0) + (b.online ? b.online.wins : 0),
    };
    o.heroes = { ...a.heroes };
    for (const k in b.heroes) {
        const h = o.heroes[k] || (o.heroes[k] = { played: 0, wins: 0 });
        o.heroes[k] = { played: h.played + b.heroes[k].played, wins: h.wins + b.heroes[k].wins };
    }
    o.history = [...a.history, ...b.history].sort((x, y) => y.t - x.t).slice(0, 20);
    o.tagline = a.tagline || b.tagline;
    return o;
}
/* On login: the account's saved profile wins. Guest progress on this device is merged in once; data left by a different account is never adopted. */
async function cloudLoad() {
    if (!auth.user)
        return;
    cloudSync.loading = true;
    let push = false;
    try {
        const d = await sbClient(), uid = auth.user.id, r = await d.from('drpg_profiles').select('data').eq('user_id', uid).maybeSingle();
        if (r.error)
            throw r.error;
        const cloud = r.data && r.data.data, local = profile, guest = !local.owner && local.stats.played > 0;
        let next;
        if (cloud) {
            next = Object.assign(defProfile(), cloud);
            next.stats = Object.assign(defProfile().stats, cloud.stats || {});
            next.online = Object.assign({ played: 0, wins: 0 }, cloud.online || {});
            if (guest) {
                next = clMerge(next, local);
                push = true;
            }
        }
        else if (!local.owner || local.owner === uid) {
            next = local;
            push = true;
        }
        else {
            next = defProfile();
            push = true;
        }
        next.id = local.id;
        next.owner = uid;
        next.name = auName();
        next.account = { type: 'account', email: auth.user.email, token: null };
        profile = next;
        saveProf();
        if (setup.pn.A[0] !== undefined)
            setup.pn.A[0] = profile.name;
        clState('saved');
    }
    catch (e) {
        console.error('profile load failed', e);
        clState('error');
    }
    cloudSync.loading = false;
    if (push)
        await cloudPush();
    if (!$('#profile').hidden)
        drawProfile();
}
async function auOut(fromProfile) {
    try {
        await cloudFlush();
    }
    catch (e) { }
    try {
        const d = await sbClient();
        await d.auth.signOut();
    }
    catch (e) { }
    auth.user = null;
    auth.mode = 'in';
    clState('idle');
    profile = defProfile();
    try {
        saveProf();
    }
    catch (e) { }
    if (typeof menuUser === 'function')
        menuUser();
    if (fromProfile === true)
        drawProfile();
    else
        mpOpen();
}
const mpErr = (t) => {
    const e = $('#mpErr');
    if (e)
        e.textContent = t;
};
/* Seats: every hero has a seat (A0..A4, B0..B4). A player sits in one seat and plays that hero. Seats nobody took are played by
   the team captain (the lowest-numbered seated player of that team), so a 2-player 5v5 still works. The host always holds A0.
   Everything that changes the game goes through the room log and is applied in log order by every client (own moves included),
   so late/rejoining clients can replay the log from the start seed and arrive at exactly the same state. */
const nmOf = (c) => online.nm[c] || 'Player';
const seatOf = (c) => Object.keys(online.seats).find((r) => online.seats[r] === c);
const captain = (t) => {
    for (let i = 0; i < 5; i++)
        if (online.seats[t + i])
            return online.seats[t + i];
    return online.hostId;
};
const ctlOf = (t, i) => online.seats[t + i] || captain(t);
const ctlU = (u) => online.ctl[u.minion ? u.owner : u.id];
const mpLive = (c) => Object.values(online.seats).includes(c);
function mpPingDraw() {
    const T = Date.now();
    document.querySelectorAll('[data-ping]').forEach((e) => {
        const c = e.getAttribute('data-ping'), ms = online.ping[c], t = online.pingT[c];
        if (ms == null || !t || T - t > 16000) {
            e.className = 'ping none';
            e.textContent = '● —';
            return;
        }
        const k = ms < 150 ? 'good' : ms < 300 ? 'warn' : 'bad';
        e.className = 'ping ' + k;
        e.textContent = '● ' + ms + ' ms';
    });
}
const plink = (c) => `<a class=plink onclick="mpProfile('${c}')">${esc(nmOf(c))}</a>`;
const pingTag = (c) => `<span class="ping none" data-ping="${esc(c)}">● —</span>`;
/* ---- connection state, saved session, reliable outbox ---- */
const PROTO = 3;
const myVersion = () => ({
    rules: typeof BUILD != 'undefined' ? BUILD.rules : 'dev',
    proto: PROTO,
    app: typeof BUILD != 'undefined' ? BUILD.app : 'dev',
});
const verBad = (v) => !v || v.rules !== myVersion().rules || v.proto !== PROTO;
const ROOM_KEY = 'drpg-mp';
const mpSaved = () => {
    try {
        const o = JSON.parse(localStorage.getItem(ROOM_KEY) || 'null');
        return o && Date.now() - o.t < 3 * 3600e3 ? o : null;
    }
    catch (e) {
        return null;
    }
};
const mpSave = () => {
    try {
        if (online.on)
            localStorage.setItem(ROOM_KEY, JSON.stringify({
                id: online.id,
                code: online.code,
                seat: online.seat,
                started: online.started,
                t: Date.now(),
            }));
    }
    catch (e) { }
};
const mpUnsave = () => {
    try {
        localStorage.removeItem(ROOM_KEY);
    }
    catch (e) { }
};
const NET_LABELS = { online: '● Connected', connecting: '◌ Reconnecting…', offline: '○ Offline' };
function mpNetSet(st) {
    online.net = st;
    mpNetDraw();
}
const netText = () => NET_LABELS[online.net || 'connecting'] +
    (online.out.length ? ` · ${online.out.length} unsent` : '') +
    (online.ff ? ' · restoring match…' : '');
const netHtml = () => `<span class="net ${online.net || 'connecting'}">${netText()}</span>`;
function mpNetDraw() {
    document.querySelectorAll('.net').forEach((e) => {
        e.className = 'net ' + (online.net || 'connecting');
        e.textContent = netText();
    });
}
async function mpPing() {
    if (!online.on || online.pinging)
        return;
    const code = online.code, id = online.id;
    online.pinging = true;
    try {
        const d = await sbClient(), t0 = performance.now(), r = await d.rpc('drpg_room_seats', { p_code: code });
        if (r.error)
            throw r.error;
        const ms = Math.max(1, Math.min(60000, Math.round(performance.now() - t0)));
        if (!online.on || online.code !== code || online.id !== id)
            return;
        online.ping[id] = ms;
        online.pingT[id] = Date.now();
        if (online.bus && online.bus.ping)
            online.bus.ping(id, ms);
    }
    catch (e) {
    }
    finally {
        if (online.code === code && online.id === id)
            online.pinging = false;
        mpPingDraw();
    }
}
function mpPingStart() {
    mpPingStop();
    mpPing();
    online.pingIv = setInterval(mpPing, 5000);
}
function mpPingStop() {
    clearInterval(online.pingIv);
    online.pingIv = 0;
    online.pinging = false;
    online.ping = {};
    online.pingT = {};
}
addEventListener('online', () => {
    if (online.on) {
        mpNetSet('connecting');
        mpFlush();
        if (online.bus && online.bus.sync)
            online.bus.sync();
    }
});
addEventListener('offline', () => {
    if (online.on)
        mpNetSet('offline');
});
let msgCount = 0;
function mpSend(m) {
    if (!online.bus)
        return;
    online.out.push({
        ...m,
        c: online.id,
        team: online.team,
        u: online.id + '.' + ++msgCount + '.' + Date.now().toString(36),
    });
    mpFlush();
}
async function mpFlush() {
    if (online.flushing)
        return;
    online.flushing = true;
    while (online.out.length && online.bus) {
        const m = online.out[0];
        try {
            await online.bus.send(m);
            online.out.shift();
            mpNetSet('online');
            if (m.t == 'act' || m.t == 'to' || m.t == 'ctl')
                setTimeout(() => online.bus && online.bus.sync && online.bus.sync(), 600);
        }
        catch (e) {
            mpNetSet(navigator.onLine ? 'connecting' : 'offline');
            await new Promise((r) => setTimeout(r, 1500));
        }
    }
    online.flushing = false;
    mpNetDraw();
}
/* ---- rooms ---- */
async function mpCreate0() {
    if (needLogin())
        return mpOpen();
    try {
        mpErr('Creating…');
        let code, tries = 0;
        do {
            code = mpCode();
            if (++tries > 6)
                return mpErr('Could not find a free room code, try again');
        } while (await online.tr.exists(code));
        if (!(await online.tr.claim(code, 'A0', online.id)))
            return mpErr('Room code was just taken, try again');
        await mpEnter(code, 'A0');
    }
    catch (e) {
        mpErr('Connection failed: ' + e.message);
    }
}
async function mpJoin0(codeArg) {
    if (needLogin())
        return mpOpen();
    const code = (codeArg || $('#mpc').value || '').trim().toUpperCase();
    if (code.length != 5)
        return mpErr('Enter the 5-letter room code');
    try {
        mpErr('Joining…');
        const tr = online.tr;
        if (!(await tr.exists(code)))
            return mpErr('Room not found');
        let seat = null;
        for (const r of SEATPREF)
            if (await tr.claim(code, r, online.id)) {
                seat = r;
                break;
            }
        if (!seat)
            return mpErr('That room is full');
        await mpEnter(code, seat);
    }
    catch (e) {
        mpErr('Connection failed: ' + e.message);
    }
}
async function mpRejoin0() {
    const sv = mpSaved();
    if (!sv)
        return;
    if (needLogin())
        return mpOpen();
    const old = online.id;
    try {
        mpErr('Rejoining…');
        online.id = sv.id;
        online.tr = mpTr();
        if (!(await online.tr.claim(sv.code, sv.seat, sv.id))) {
            online.id = old;
            mpUnsave();
            mpOpen();
            return mpErr('Your seat was taken or the room has closed.');
        }
        await mpEnter(sv.code, sv.seat, true);
    }
    catch (e) {
        online.id = old;
        online.on = false;
        mpErr('Connection failed: ' + e.message);
    }
}
const mpRejoinCard = () => {
    const sv = mpSaved();
    return sv && !online.on
        ? `<div class=card style="margin-bottom:14px">You were in room <b>${esc(sv.code)}</b> (Team ${sv.seat[0]}, seat ${+sv.seat[1] + 1}${sv.started ? ', match in progress' : ''}).<div class=btns style="margin-top:8px"><button class="go" onclick="mpRejoin()">Rejoin</button><button onclick="mpForget()">Forget it</button></div></div>`
        : '';
};
/* loading feedback: the pressed button shows a spinner, and a full-screen overlay appears if the wait is long */
const _btn = (sel) => document.querySelector('#mpBody ' + sel);
async function auSubmit() {
    const b = _btn('.btns button.go'), up = auth.mode == 'up';
    Load.busy(b, true, up ? 'Creating account…' : 'Logging in…');
    try {
        await auSubmit0();
    }
    finally {
        Load.busy(b, false);
    }
}
async function mpCreate() {
    const b = _btn('[onclick="mpCreate()"]');
    Load.busy(b, true, 'Creating room…');
    try {
        await Load.run('Opening your room…', { sub: 'Connecting to the server' }, mpCreate0);
    }
    finally {
        Load.busy(b, false);
    }
}
async function mpJoin() {
    const b = _btn('[onclick="mpJoin()"]');
    Load.busy(b, true, 'Joining…');
    try {
        await Load.run('Joining the room…', { sub: 'Connecting to the server' }, mpJoin0);
    }
    finally {
        Load.busy(b, false);
    }
}
async function mpJoinCode(code) {
    if (needLogin())
        return mpOpen();
    try {
        if (online.on)
            mpClose();
        await mpOpen();
        await Load.run('Joining the room…', { sub: 'Connecting to the server' }, () => mpJoin0(code));
    }
    catch (e) {
        mpErr('Connection failed: ' + e.message);
    }
}
async function mpRejoin() {
    const b = _btn('[onclick="mpRejoin()"]');
    Load.busy(b, true, 'Rejoining…');
    try {
        await Load.run('Rejoining your match…', { sub: 'Connecting to the server' }, mpRejoin0);
    }
    finally {
        Load.busy(b, false);
    }
}
function mpForget() {
    mpUnsave();
    mpOpen();
}
function mpProf() {
    const s = profile.stats, hs = Object.entries(profile.heroes).sort((a, b) => b[1].played - a[1].played);
    return {
        avatar: profile.avatar,
        tagline: profile.tagline || '',
        played: s.played,
        wins: s.wins,
        kills: s.kills,
        deaths: s.deaths,
        assists: s.assists,
        mvps: s.mvps,
        op: profile.online.played,
        ow: profile.online.wins,
        fav: hs[0] ? hs[0][0] : '',
    };
}
async function mpEnter(code, seat, rejoin) {
    mpPingStop();
    Object.assign(online, {
        on: true,
        started: false,
        code,
        seat,
        team: seat[0],
        host: seat == 'A0',
        hostId: seat == 'A0' ? online.id : null,
        seats: {},
        ping: {},
        pingT: {},
        nm: { [online.id]: profile.name || 'Player' },
        pf: { [online.id]: mpProf() },
        rd: {},
        tn: { A: '', B: '' },
        ctl: {},
        q: [],
        ended: false,
        sent: '',
        okey: '',
        lastCfg: '',
        recorded: null,
        hist: true,
        rejoin: !!rejoin,
        uidOf: {},
        ver: {},
        hostUid: null,
        vstate: '',
        out: [],
        su: new Set(),
        afk: {},
        ff: false,
        net: 'connecting',
        limit: 0,
        pend: false,
        tk: null,
        seed: null,
    });
    if (!rejoin) {
        setup.mode = 'elim';
        setup.size = Math.max(2, Math.min(setup.size || 3, 5));
        setup.pn[seat[0]][+seat[1]] = profile.name || 'Player';
    }
    mpSave();
    let real = null, ok, fail;
    const ready = new Promise((a, b) => {
        ok = a;
        fail = b;
    });
    ready.catch(() => { });
    online.bus = {
        send: (m) => ready.then(() => real.send(m)),
        close: () => real && real.close(),
        sync: () => real && real.sync && real.sync(),
        ping: (id, ms) => real && real.ping && real.ping(id, ms),
    };
    try {
        if (online.tr.hostUid)
            online.hostUid = await online.tr.hostUid(code);
    }
    catch (e) { }
    let h;
    try {
        h = await online.tr.open(code, mpMsg, (seats) => {
            online.seats = seats;
            if (!online.hostId && seats.A0)
                online.hostId = seats.A0;
            mpBars();
            if (!online.started && !$('#setup').hidden)
                buildSetup();
            mpFit();
        }, (st) => mpNetSet(st), (id, ms) => {
            if (!online.on || id === online.id || !mpLive(id))
                return;
            online.ping[id] = ms;
            online.pingT[id] = Date.now();
            mpPingDraw();
        });
    }
    catch (e) {
        fail(e);
        online.on = false;
        online.bus = null;
        throw e;
    }
    real = h;
    ok();
    online.hist = false;
    if (!online.on)
        return;
    mpPingStart();
    mpSend({
        t: 'hello',
        name: profile.name || 'Player',
        host: online.host,
        prof: mpProf(),
        v: myVersion(),
    });
    $('#mpjoin').hidden = true;
    if (!online.started) {
        $('#menu').hidden = true;
        $('#profile').hidden = true;
        $('#setup').hidden = false;
        scrollTo(0, 0);
        buildSetup();
    }
    mpNetDraw();
    mpBars();
}
/* ---- inbound messages: the room log is replayed in order for everybody ---- */
function mpMsg(m) {
    if (!m || !online.on)
        return;
    /* when the database supplies the sender's account (_uid), a client id belongs to the first account that used it; anything else is a forgery */
    if (m._uid) {
        const o = online.uidOf[m.c];
        if (o && o !== m._uid)
            return;
        online.uidOf[m.c] = m._uid;
    }
    if (m.u) {
        if (online.su.has(m.u))
            return;
        online.su.add(m.u);
    }
    if (m.c == online.id &&
        !online.hist &&
        m.t != 'act' &&
        m.t != 'to' &&
        m.t != 'ctl' &&
        !(m.t == 'start' && online.hostStart))
        return;
    const lobby = () => !online.started && !$('#setup').hidden;
    if (m.t == 'hello') {
        online.nm[m.c] = m.name || 'Player';
        online.pf[m.c] = m.prof || null;
        online.ver[m.c] = m.v || null;
        if (m.host && (!online.hostUid || !m._uid || m._uid === online.hostUid))
            online.hostId = m.c;
        if (m.host && m.c !== online.id && verBad(m.v) && !online.host) {
            mpClose();
            localFns.showMenu();
            notice('Update needed', `This room runs a different version of the game (host: ${m.v ? m.v.app + ' build ' + m.v.rules : 'older'}, you: ${myVersion().app} build ${myVersion().rules}). Reload the page to get the latest version, then join again.`, 6000);
            return;
        }
        if (lobby())
            buildSetup();
    }
    else if (m.t == 'slots') {
        for (const it of m.items) {
            setup.picks[it.team][it.i] = it.hero;
            setup.pn[it.team][it.i] = it.pn;
        }
        for (const t in m.tn)
            online.tn[t] = m.tn[t];
        for (const t in m.king)
            setup.king[t] = m.king[t];
        if (lobby())
            buildSetup();
    }
    else if (m.t == 'ready') {
        online.rd[m.c] = !!m.v;
        if (lobby())
            buildSetup();
        else
            mpBars();
    }
    else if (m.t == 'cfg' && (!online.host || online.hist)) {
        setup.mode = m.mode;
        setup.size = m.size;
        $('#goal').value = String(m.goal);
        $('#xp').value = String(m.xp);
        $('#ttl').value = String(m.ttl || 0);
        if (!online.hist) {
            mpUnready();
            mpFit();
        }
        if (lobby())
            buildSetup();
    }
    else if (m.t == 'start')
        mpBegin(m);
    else if (m.t == 'act' || m.t == 'to' || m.t == 'ctl') {
        m.t0 = Date.now();
        online.q.push(m);
    }
    else if (m.t == 'chat') {
        if (!online.hist && !online.ff && game && game.units[m.id])
            say(game.units[m.id], m.text);
    }
    else if (m.t == 'leave') {
        if (m.c == online.id)
            return;
        online.rd[m.c] = false;
        if (!online.started && m.c === online.hostId && !online.host) {
            mpClose();
            localFns.showMenu();
            notice('Room closed', 'The host left the room.', 3000);
            return;
        }
        if (online.started && game && !online.ended && !online.ff)
            log(`<b>${esc(nmOf(m.c))}</b> left the match`);
        if (lobby())
            buildSetup();
        else
            mpBars();
    }
}
function mpUnready() {
    if (online.rd[online.id]) {
        online.rd[online.id] = false;
        mpSend({ t: 'ready', v: false });
    }
}
function mpCfg() {
    return {
        t: 'cfg',
        mode: setup.mode,
        size: setup.size,
        goal: +$('#goal').value || 20,
        xp: +$('#xp').value || 25,
        ttl: +($('#ttl') || { value: '' }).value || 0,
    };
}
/* send what this player controls (hero picks, names) so everyone's lobby matches */
function mpSync() {
    if (!online.on || online.started || !online.seat || online.hist)
        return;
    const n = setup.size, items = [], tn = {}, king = {}, own = [];
    for (const t of 'AB') {
        for (let i = 0; i < n; i++)
            if (ctlOf(t, i) === online.id) {
                const mineSeat = online.seats[t + i] === online.id, it = {
                    team: t,
                    i,
                    hero: setup.picks[t][i],
                    pn: mineSeat ? setup.pn[t][i] || profile.name || 'Player' : profile.name || 'Player',
                };
                items.push(it);
                if (mineSeat)
                    own.push(it);
            }
        if (captain(t) === online.id) {
            const el = $('#name' + t);
            tn[t] = el ? el.value : online.tn[t];
            online.tn[t] = tn[t];
            king[t] = setup.king[t] || 0;
        }
    }
    const key = JSON.stringify({ items, tn, king }), ok = JSON.stringify({ own, tn, king });
    if (key !== online.sent) {
        online.sent = key;
        if (online.okey && ok !== online.okey)
            mpUnready();
        online.okey = ok;
        mpSend({ t: 'slots', items, tn, king });
    }
    if (online.host) {
        const c = mpCfg(), ck = JSON.stringify(c);
        if (ck !== online.lastCfg) {
            online.lastCfg = ck;
            mpSend(c);
        }
    }
    mpBars();
}
/* move to another seat (also used when the host shrinks the team size under you) */
async function mpMove(role) {
    if (online.started || !online.on || online.host || online.seats[role])
        return false;
    try {
        if (!(await online.tr.claim(online.code, role, online.id)))
            return false;
        const old = online.seat;
        online.seat = role;
        online.team = role[0];
        online.seats[role] = online.id;
        delete online.seats[old];
        try {
            online.tr.release(online.code, old);
        }
        catch (e) { }
        setup.pn[role[0]][+role[1]] = profile.name || 'Player';
        online.sent = '';
        mpUnready();
        mpSave();
        buildSetup();
        return true;
    }
    catch (e) {
        return false;
    }
}
async function mpFit() {
    if (online.started ||
        online.fitting ||
        !online.on ||
        !online.seat ||
        online.host ||
        +online.seat[1] < setup.size)
        return;
    online.fitting = true;
    const cand = [];
    for (const t of [online.team, opp()])
        for (let i = 0; i < setup.size; i++)
            cand.push(t + i);
    for (const r of cand) {
        if (online.seats[r])
            continue;
        if (await mpMove(r))
            break;
    }
    online.fitting = false;
}
function mpCan() {
    const n = setup.size, cl = [...new Set(Object.values(online.seats))], wait = [];
    for (const c of cl) {
        if (c === online.hostId)
            continue;
        const r = seatOf(c);
        if (+r[1] >= n)
            wait.push(nmOf(c) + ' (needs a seat)');
        else if (online.ver[c] && verBad(online.ver[c]))
            wait.push(nmOf(c) + ' (needs to update the game)');
        else if (!online.rd[c])
            wait.push(nmOf(c));
    }
    const hasB = Object.keys(online.seats).some((r) => r[0] == 'B' && +r[1] < n);
    return { ok: !wait.length && hasB && cl.length > 1, wait, hasB, count: cl.length };
}
/* ---- profile popup: a player's public summary, sent along with their hello ---- */
function mpProfile(c) {
    const p = online.pf[c], nm = nmOf(c), r = seatOf(c) ||
        (online.started && game
            ? (() => {
                const u = game.units.find((x) => !x.minion && online.ctl[x.id] === c);
                return u ? u.team : '';
            })()
            : ''), live = mpLive(c) || c === online.id, tile = (l, v) => `<div class=pt><b>${v}</b><span>${l}</span></div>`;
    let h = `<div class=pfhead><div class=pfav>${p && HEROES[p.avatar] ? sprite(p.avatar) : ''}</div><div><h1 style="margin:0">${esc(nm)}${c === online.id ? ' (you)' : ''}</h1><div class=st>${esc((p && p.tagline) || '')}</div><div class=st>${live ? '● Connected' : '○ Offline'}${r ? ' · Team ' + esc(String(r)[0]) : ''}${c === online.hostId ? ' · host' : ''}</div></div></div>`;
    if (p) {
        const kd = (p.deaths ? p.kills / p.deaths : p.kills).toFixed(2);
        h += `<div class=ptiles style="margin-top:12px">${tile('Matches', p.played)}${tile('Wins', p.wins)}${tile('Win rate', p.played ? Math.round((100 * p.wins) / p.played) + '%' : '-')}${tile('K/D', kd)}${tile('Assists', p.assists)}${tile('MVPs', p.mvps)}${tile('Online matches', p.op)}${tile('Online wins', p.ow)}${tile('Favourite hero', esc(p.fav || '-'))}</div>`;
    }
    else
        h += '<p class=st>No profile details were shared by this player.</p>';
    h +=
        '<div id="mpProfVer" class=st style="margin-top:10px">' +
            (online.uidOf[c] && !window.MP_TRANSPORT ? Load.sk.tiles(3) : '') +
            '</div>';
    $('#mpProfBody').innerHTML = h;
    $('#mpprof').hidden = false;
    if (online.uidOf[c] && !window.MP_TRANSPORT)
        statsOf(online.uidOf[c]).then((s) => {
            const e = $('#mpProfVer');
            if (e)
                e.innerHTML = s
                    ? `<b>Verified online record</b><div class=ptiles style="margin-top:8px">${vTiles(s)}</div>`
                    : 'No verified online matches yet. The numbers above are self-reported.';
        }, () => {
            const e = $('#mpProfVer');
            if (e)
                e.textContent = 'Could not load the verified record right now.';
        });
}
function mpProfileUnit(id) {
    const u = game && game.units[id];
    const c = u && ctlU(u);
    if (c)
        mpProfile(c);
}
const mpPlayers = (t) => {
    const out = [];
    if (!game)
        return out;
    for (const u of game.units) {
        if (u.minion || u.team !== t)
            continue;
        const c = online.ctl[u.id];
        if (c && !out.includes(c))
            out.push(c);
    }
    return out;
};
/* ---- turn timer: if the player whose turn it is does nothing, a shared 'to' message skips the turn on every client ---- */
const mpLimit = () => {
    if (!online.limit || !game || !game.cur)
        return 0;
    const c = ctlU(game.cur);
    return (online.afk[c] || 0) >= 2 ? Math.min(online.limit, 8) : online.limit;
};
function mpTurnWatch() {
    if (online.ff || game.busy || winner() || !game.cur)
        return;
    if (online.tk !== game.tick) {
        online.tk = game.tick;
        online.tt0 = Date.now();
        online.toSent = false;
        online.pend = false;
    }
    const lim = mpLimit();
    if (!lim || online.toSent)
        return;
    const el = (Date.now() - online.tt0) / 1000, live = [...new Set(Object.values(online.seats))].sort(), rank = Math.max(0, live.indexOf(online.id));
    if (el > lim + rank * 1.2) {
        online.toSent = true;
        mpSend({ t: 'to', k: game.tick, who: ctlU(game.cur) });
    }
}
function mpTick() {
    const e = $('#mptm');
    if (!e || !online.started || !game || !game.cur || game.busy || winner() || online.ff) {
        if (e)
            e.textContent = '';
        return;
    }
    const l = mpLimit();
    if (!l) {
        e.textContent = '';
        return;
    }
    const left = Math.max(0, Math.ceil(l - (Date.now() - online.tt0) / 1000));
    e.textContent = `⏱ ${left}s`;
    e.className = left <= 10 ? 'low' : '';
}
setInterval(mpTick, 500);
function mpBars() {
    const b = $('#mpbar');
    if (!online.on) {
        b.hidden = true;
        $('#mpgbar').hidden = true;
        return;
    }
    const can = mpCan(), roster = (t) => Object.keys(online.seats)
        .filter((r) => r[0] == t)
        .sort()
        .map((r) => plink(online.seats[r]) +
        (online.seats[r] === online.hostId ? ' (host)' : '') +
        (online.rd[online.seats[r]] ? ' ✓' : '') +
        pingTag(online.seats[r]))
        .join(', ') || '-';
    b.hidden = false;
    b.innerHTML = `${netHtml()} Room <b>${online.code}</b> · you are <b>Team ${online.team}</b>, seat ${+online.seat[1] + 1}${online.host ? ' (host)' : ''} · ${can.count} player${can.count == 1 ? '' : 's'} · v${esc(myVersion().app)}<br><span class=st>Team A: ${roster('A')} · Team B: ${roster('B')}</span>${online.host ? `<br><span class=st>${!can.hasB ? 'Waiting for a player on Team B' : can.wait.length ? 'Waiting on: ' + esc(can.wait.join(', ')) : 'Everyone is ready'}</span>` : ''}${online.on && !online.started ? ' <button class="fr-lobby" onclick="frOpen()">Invite friends</button>' : ''}`;
    const g = $('#goBtn');
    if (g) {
        g.onclick = mpGo;
        g.textContent = online.host ? 'Start match' : online.rd[online.id] ? 'Not ready' : 'Ready';
        g.disabled = online.host ? !can.ok : false;
    }
    if (online.started && game) {
        const gb = $('#mpgbar'), cu = game.cur, c = cu && ctlU(cu), mine = c === online.id, off = c && !mpLive(c), take = off && cu && !online.ff && (cu.team === online.team || online.host);
        gb.hidden = false;
        const who = ['A', 'B']
            .map((t) => 'Team ' +
            t +
            ': ' +
            mpPlayers(t)
                .map((x) => `<a class=plink onclick="mpProfile('${x}')">${mpLive(x) || x === online.id ? '●' : '○'} ${esc(nmOf(x))}</a>` +
                pingTag(x))
                .join(', '))
            .join(' · ');
        gb.innerHTML = online.ff
            ? '<b>Restoring the match…</b>'
            : online.ended
                ? '<b>Match ended</b>'
                : (cu && !winner()
                    ? `Online · you are <b>Team ${online.team}</b> · ${mine ? '<b>your turn</b>' : `waiting for ${plink(c)}${off ? ' (offline)' : ''} to play ${esc(cu.name)}`} <span id="mptm"></span>${take ? ' <button onclick="mpTakeover()" style="padding:4px 12px;margin-left:8px">Take over</button>' : ''}`
                    : `Online · you are <b>Team ${online.team}</b>`) +
                    (winner() && vsText()
                        ? `<br><b>${vsText()}</b>${online.vstate && online.vstate != 'checking' && online.vstate != 'verified' ? ' <button onclick="mpVerify()" style="padding:3px 10px;margin-left:8px">Retry verification</button>' : ''}`
                        : '') +
                    `<br><span class=st>${who}</span>`;
        gb.insertAdjacentHTML('afterbegin', netHtml() + ' ');
        $('#panel').classList.toggle('wait', !!cu && !mine && !winner());
        mpTick();
    }
    mpNetDraw();
    mpPingDraw();
}
/* ---- verified results: after a match, ask the server to replay it; only the server writes verified stats ---- */
async function mpVerify() {
    const code = online.code;
    if (window.MP_TRANSPORT || !SUPABASE_CONFIG.url || !auth.user) {
        online.vstate = '';
        return;
    }
    online.vstate = 'checking';
    mpBars();
    try {
        const d = await sbClient();
        for (let i = 0; i < 4; i++) {
            const r = await d.functions.invoke('verify-match', { body: { code } });
            if (r.error) {
                let msg = '', st = 0;
                try {
                    const c = r.error.context;
                    st = (c && c.status) || 0;
                    const body = await c.clone().json();
                    msg = (body && (body.error || body.message)) || '';
                }
                catch (e) { }
                online.vstate =
                    st === 404 && !/room not found/.test(msg)
                        ? 'unavailable'
                        : st === 404
                            ? 'rejected'
                            : 'error';
                online.verr = msg || String(r.error.message || '');
                console.warn('verify-match', code, st, online.vstate, online.verr);
                break;
            }
            if (r.data && r.data.verified) {
                online.vstate = 'verified';
                break;
            }
            if (r.data && /not finished|never started/.test(r.data.error || '') && i < 3) {
                await new Promise((x) => setTimeout(x, 2500));
                continue;
            }
            online.vstate = 'rejected';
            online.verr = (r.data && r.data.error) || '';
            break;
        }
    }
    catch (e) {
        online.vstate = 'unavailable';
    }
    if (online.vstate == 'verified')
        verifiedStats.own = null;
    mpBars();
    if (!$('#profile').hidden)
        drawProfile();
}
const vsText = () => ({
    checking: '<span class=spin></span> Verifying the result…',
    verified: '✔ Result verified by the server',
    rejected: '⚠ Result could not be verified' + (online.verr ? ' (' + esc(online.verr) + ')' : ''),
    error: '⚠ Verification failed' +
        (online.verr ? ' (' + esc(online.verr) + ')' : '') +
        ' — try again later',
    unavailable: 'Result not verified (verification is not set up on this server)',
}[online.vstate] || '');
const verifiedStats = {
    /** My verified record: null until loaded, false when there is none. */
    own: null,
    busy: false,
};
async function statsOf(uid) {
    const d = await sbClient(), r = await d.from('drpg_stats').select('*').eq('user_id', uid).maybeSingle();
    return r.data || null;
}
const vTiles = (s) => {
    const t = (l, v) => `<div class=pt><b>${v}</b><span>${l}</span></div>`;
    return (t('Verified matches', s.played) +
        t('Verified wins', s.wins) +
        t('Win rate', s.played ? Math.round((100 * s.wins) / s.played) + '%' : '-') +
        t('K/D', (s.deaths ? s.kills / s.deaths : s.kills).toFixed(2)) +
        t('MVPs', s.mvps) +
        t('Assists', s.assists));
};
/* profile page: your own verified record, loaded from the database */
function verifiedBlock() {
    if (window.MP_TRANSPORT || !SUPABASE_CONFIG.url || !auth.user)
        return '';
    if (verifiedStats.own === null && !verifiedStats.busy) {
        verifiedStats.busy = true;
        statsOf(auth.user.id)
            .then((s) => {
            verifiedStats.own = s || false;
        }, () => {
            verifiedStats.own = false;
        })
            .then(() => {
            verifiedStats.busy = false;
            if (!$('#profile').hidden)
                drawProfile();
        });
    }
    return (`<h3>Verified online record</h3>` +
        (verifiedStats.own
            ? `<div class=ptiles>${vTiles(verifiedStats.own)}</div><div class=st style="margin-top:6px">Counted by the server from replayed matches, so it cannot be edited.</div>`
            : verifiedStats.own === false
                ? '<div class=st>No verified online matches yet. Play an online match and it will appear here.</div>'
                : Load.sk.tiles(6)));
}
function mpTakeover() {
    const u = game && game.cur;
    if (!u || !online.started)
        return;
    mpSend({ t: 'ctl', unit: u.minion ? u.owner : u.id, to: online.id });
}
function mpGo() {
    if (!online.on)
        return start();
    $('#err').textContent = '';
    if (!online.host) {
        const v = !online.rd[online.id];
        online.rd[online.id] = v;
        mpSend({ t: 'ready', v });
        buildSetup();
        return;
    }
    const can = mpCan();
    if (!can.ok)
        return;
    mpSync();
    const n = setup.size, snap = { cfg: mpCfg(), ctl: {} };
    for (const t of 'AB') {
        const p = setup.picks[t].slice(0, n);
        if (new Set(p).size < p.length)
            return ($('#err').textContent = `Team ${t} has duplicate heroes!`);
        const pn = [];
        for (let i = 0; i < n; i++) {
            const c = ctlOf(t, i);
            snap.ctl[t + i] = c;
            pn.push((setup.pn[t][i] || nmOf(c)).slice(0, 16));
        }
        snap[t] = {
            name: online.tn[t] || 'Team ' + t,
            picks: p,
            pn,
            king: setup.king[t] || 0,
        };
    }
    online.hostStart = 1;
    mpSend({ t: 'start', seed: Math.floor(Math.random() * 4294967296), snap, v: myVersion() });
}
function mpBegin(m) {
    if (online.started)
        return;
    if (online.hostUid && m._uid && m._uid !== online.hostUid)
        return;
    if (m.v && verBad(m.v)) {
        mpClose();
        localFns.showMenu();
        notice('Update needed', 'This match uses a different version of the game. Reload the page to update, then rejoin.', 6000);
        return;
    }
    if (online.hist && !online.rejoin) {
        mpClose();
        localFns.showMenu();
        notice('Match in progress', 'That room has already started its match.', 3500);
        return;
    }
    if (m.c == online.id && !online.hostStart && !online.hist)
        return;
    const n = m.snap, sz = n.cfg.size;
    online.hostId = m.c;
    setup.mode = n.cfg.mode;
    setup.size = sz;
    $('#goal').value = String(n.cfg.goal);
    $('#xp').value = String(n.cfg.xp);
    for (const q of 'AB') {
        setup.picks[q] = n[q].picks.slice();
        setup.pn[q] = n[q].pn.slice();
        setup.king[q] = n[q].king;
    }
    online.ctl = {};
    for (let i = 0; i < sz; i++) {
        online.ctl[i] = n.ctl['A' + i];
        online.ctl[sz + i] = n.ctl['B' + i];
    }
    online.limit = n.cfg.ttl || 0;
    online.seed = m.seed;
    online.afk = {};
    online.rx = {
        ctl: online.ctl,
        hostId: m.c,
        limit: online.limit,
        afk: online.afk,
        lastTs: m._ts || 0,
    };
    if (online.hist && online.rejoin) {
        online.ff = true;
        window.FF = true;
        Load.show('Restoring your match…', {
            sub: 'Replaying the moves so far',
            skel: 'stage',
            delay: 0,
        });
    }
    online.started = true;
    mpSave();
    $('#setup').hidden = false;
    buildSetup();
    for (const q of 'AB')
        $('#name' + q).value = n[q].name;
    seedRng(m.seed);
    online.hostStart = 0;
    if (!online.ff)
        Load.show('Starting the match…', { delay: 150 });
    Promise.resolve(start()).finally(() => {
        if (!window.FF)
            Load.hide();
    });
    mpBars();
}
/** Runs a move with the offline function (the moves take one number each). */
const runMove = (f, a) => localFns[f](...a);
/* gate the in-game inputs: only the player who controls the hero whose turn it is may act. A move is only sent here; it is applied
   (by everyone, including the sender) when it comes back through the room log, which keeps the order identical everywhere. */
function mpAct(f, a) {
    if (!online.on || !online.started)
        return runMove(f, a);
    const u = game && game.cur;
    if (!u ||
        game.busy ||
        ctlU(u) !== online.id ||
        winner() ||
        online.ended ||
        online.ff ||
        online.pend)
        return;
    if (f == 'clickCard' && !game.sel)
        return;
    online.pend = true;
    online.pendAt = Date.now();
    mpSend({ t: 'act', f, a, k: game.tick });
}
globalThis.pick = (i) => mpAct('pick', [i]);
globalThis.clickCard = (id) => mpAct('clickCard', [id]);
globalThis.upg = (i) => mpAct('upg', [i]);
function mpFFcheck() {
    if (!online.ff || online.hist || !game || game.busy)
        return;
    online.ff = false;
    window.FF = false;
    Load.hide();
    try {
        $('#notice').hidden = true;
        closeStage();
    }
    catch (e) { }
    render();
    mpBars();
}
setInterval(() => {
    if (!online.on || !online.started || !game)
        return;
    if (online.pend && Date.now() - online.pendAt > 10000)
        online.pend = false;
    mpTurnWatch();
    const m = online.q[0];
    if (!m) {
        mpFFcheck();
        return;
    }
    /* whether a move applies, waits or is dropped is decided by ruleStep in engine.js (the server replay uses the same function) */
    const r = ruleStep(m, online.rx, runMove);
    if (r.st == 'wait') {
        if (!game.busy && m.t != 'ctl' && Date.now() - m.t0 > 8000) {
            online.q.shift();
            if (m.c === online.id)
                online.pend = false;
        }
        return;
    }
    online.q.shift();
    if (r.st == 'over') {
        online.q.length = 0;
        mpFFcheck();
        return;
    }
    if (r.st == 'dropped') {
        if (m.c === online.id)
            online.pend = false;
        return;
    }
    if (m.t == 'ctl') {
        mpBars();
        return;
    }
    if (m.t == 'to') {
        if (r.who === online.id)
            online.pend = false;
    }
    else if (m.c === online.id)
        online.pend = false;
}, 60);
function uiSay(t) {
    const u = speaker();
    if (!u)
        return;
    if (online.on && online.started)
        mpSend({ t: 'chat', id: u.id, text: String(t).slice(0, 240) });
    say(u, t);
}
globalThis.render = function () {
    const r = localFns.render.call(this);
    if (online.on && online.started)
        mpBars();
    return r;
};
globalThis.buildChat = function () {
    localFns.buildChat();
    if (online.on && online.started) {
        const s = $('#cwho');
        if (s) {
            [...s.options].forEach((o) => {
                if (o.value == 'cur' || ctlU(game.units[+o.value]) !== online.id)
                    o.remove();
            });
            if (s.options.length)
                s.value = s.options[0].value;
        }
    }
};
/* setup screen in online mode: the host owns mode/size/goal/timer; every player edits only the heroes they control */
globalThis.buildSetup = function () {
    if (!online.on || online.started)
        return localFns.buildSetup();
    if (setup.mode == 'ffa')
        setup.mode = 'elim';
    setup.ffaN = 3;
    localFns.buildSetup();
    const n = setup.size;
    for (const x of document.querySelectorAll('#sizeSeg button,#modeSeg button'))
        x.disabled = !online.host;
    $('#goal').disabled = !online.host;
    $('#xp').disabled = !online.host;
    $('#ttlL').hidden = false;
    $('#ttl').disabled = !online.host;
    for (const x of document.querySelectorAll('#modeSeg button'))
        if (/'ffa'/.test(x.getAttribute('onclick') || ''))
            x.remove();
    ['A', 'B'].forEach((t, ti) => {
        const col = $('#slots').children[ti];
        if (!col)
            return;
        const cap = captain(t), capMe = cap === online.id, ni = col.querySelector('input[id^=name]');
        if (ni) {
            if (capMe) {
                if (online.tn[t] && !ni.dataset.touched)
                    ni.value = online.tn[t];
                ni.oninput = () => {
                    ni.dataset.touched = '1';
                };
            }
            else {
                ni.value = online.tn[t] || 'Team ' + t;
                ni.readOnly = true;
            }
        }
        const sl = col.querySelectorAll('button.slot'), pn = col.querySelectorAll('input.pn-in'), ks = col.querySelectorAll('button.ksel');
        for (let i = 0; i < n && sl[i]; i++) {
            const role = t + i, ow = online.seats[role], ctl = ow || cap;
            if (ctl !== online.id) {
                sl[i].disabled = true;
                pn[i].readOnly = true;
            }
            if (ks[i])
                ks[i].disabled = !capMe;
            const who = ow
                ? (ow === online.id ? 'You' : plink(ow)) +
                    (ow === online.hostId ? ' (host)' : '') +
                    (online.rd[ow] ? ' · ready' : '')
                : 'Open seat' + (cap ? ' · played by ' + plink(cap) : '');
            sl[i].insertAdjacentHTML('afterend', `<div class=st style="margin:-4px 0 8px">${who}${ow ? pingTag(ow) : ''}${!ow && !online.host ? ` <button onclick="mpMove('${role}')" style="padding:3px 12px;margin-left:8px">Sit here</button>` : ''}</div>`);
        }
    });
    $('#slots').oninput = mpSync;
    $('#goal').oninput = $('#xp').oninput = mpSync;
    $('#ttl').onchange = mpSync;
    mpSync();
    mpPingDraw();
};
globalThis.showMenu = function () {
    if (online.on && !online.started)
        mpClose();
    localFns.showMenu();
};
globalThis.leave = function () {
    if (online.on)
        mpClose();
    localFns.leave();
};
function mpClose() {
    mpPingStop();
    if (online.bus) {
        try {
            mpSend({ t: 'leave' });
            if (online.seat)
                online.tr.release(online.code, online.seat, true);
            setTimeout(() => {
                try {
                    if (online.bus)
                        online.bus.close();
                }
                catch (e) { }
            }, 1500);
        }
        catch (e) { }
    }
    mpUnsave();
    window.FF = false;
    Load.hide();
    Object.assign(online, {
        on: false,
        started: false,
        team: null,
        seat: null,
        seats: {},
        ping: {},
        pingT: {},
        nm: {},
        rd: {},
        ctl: {},
        q: [],
        ended: true,
        sent: '',
        okey: '',
        ff: false,
        hist: false,
        uidOf: {},
        ver: {},
        vstate: '',
    });
    $('#mpbar').hidden = true;
    $('#mpgbar').hidden = true;
    $('#panel').classList.remove('wait');
    const g = $('#goBtn');
    if (g) {
        g.onclick = () => start();
        g.textContent = 'Start game';
        g.disabled = false;
    }
}
if (SUPABASE_CONFIG.url && SUPABASE_CONFIG.anonKey && !window.MP_TRANSPORT)
    auInit()
        .then(() => {
        const sv = mpSaved();
        if (sv && sv.started && !online.on)
            mpOpen();
    })
        .catch(() => { });
