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

-- housekeeping also clears old invites (expired for more than a day)
create or replace function drpg_cleanup() returns void
  language sql security definer set search_path = public as $$
  delete from drpg_log where code in (select code from drpg_rooms where created_at < now() - interval '1 day') or created_at < now() - interval '2 days';
  delete from drpg_seats where code in (select code from drpg_rooms where created_at < now() - interval '1 day') or updated_at < now() - interval '1 day';
  delete from drpg_invites where expires_at < now() - interval '1 day';
  delete from drpg_rooms where created_at < now() - interval '1 day';
$$;
revoke all on function drpg_cleanup from public, anon, authenticated;
