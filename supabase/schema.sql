-- DRPG database, complete setup for a NEW project. (Upgrading an existing one? Run upgrade-v3.sql, then upgrade-v4.sql.)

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
revoke all on function drpg_cleanup from public, anon, authenticated;
