/* Types for the screens (ui.ts) and online play (net.ts). Type-only: nothing here exists at
   runtime. The rules engine's types are in game-types.d.ts. */

/* ---- player profile (saved in localStorage under PROFILE_KEY, and per account in drpg_profiles) ---- */

/** Totals over all matches played on this profile. */
interface ProfileStats {
  played: number;
  wins: number;
  kills: number;
  deaths: number;
  assists: number;
  dealt: number;
  healed: number;
  taken: number;
  mvps: number;
}

/** One row of the profile's recent matches (newest first, at most 20). */
interface HistoryEntry {
  /** When it ended (ms since 1970). */
  t: number;
  mode: GameMode;
  /** Hero, or comma-separated heroes when one player had several. */
  hero: string;
  win: boolean;
  /** Kills, deaths, assists. */
  k: number;
  d: number;
  a: number;
  mvp: boolean;
  /* online matches only */
  online?: boolean;
  /** Room code and seed: identify the match, so it is recorded once. */
  room?: string;
  seed?: number | null;
  /** Opponents' names. */
  opp?: string;
}

interface Profile {
  v: number;
  /** Random id of this local profile. */
  id: string;
  created: number;
  name: string;
  tagline: string;
  /** Hero shown as the avatar. */
  avatar: string;
  account: { type: 'guest' | 'account'; email: string | null | undefined; token: null };
  /** Account the profile belongs to; unset for a guest profile. */
  owner?: string | null;
  stats: ProfileStats;
  online: { played: number; wins: number };
  /** Hero -> matches played and won with it. */
  heroes: Record<string, { played: number; wins: number }>;
  history: HistoryEntry[];
}

/** A player's verified record, a row of drpg_stats (written only by the verify-match function). */
interface VerifiedStats {
  played: number;
  wins: number;
  kills: number;
  deaths: number;
  assists: number;
  mvps: number;
}

/* ---- online play ---- */

/** Connection state shown in the online bars. */
type NetStatus = 'online' | 'connecting' | 'offline';

/** Game version a client runs; a room only plays with matching rules and protocol. */
interface VersionInfo {
  rules: string;
  proto: number;
  app: string;
}

/** The public profile summary a player sends with 'hello'. */
interface PublicProfile {
  avatar: string;
  tagline: string;
  played: number;
  wins: number;
  kills: number;
  deaths: number;
  assists: number;
  mvps: number;
  /** Online matches played and won. */
  op: number;
  ow: number;
  /** Most played hero. */
  fav: string;
}

/** The room setup the host owns. */
interface RoomCfg {
  mode: GameMode;
  size: number;
  goal: number;
  xp: number;
  /** Turn time limit in seconds (0 = none). */
  ttl: number;
}

/** One hero slot a player controls in the lobby. */
interface SlotItem {
  team: TeamId;
  i: number;
  hero: string;
  /** Player name for the slot. */
  pn: string;
}

/** Everything a match starts from, sent by the host with 'start'. The server's verify-match
    replays the match from the same snapshot (see StartSnapshot in verify-match/replay.ts). */
interface StartSnap {
  cfg: { t: 'cfg' } & RoomCfg;
  /** Seat ('A0', 'B2', …) -> client id. */
  ctl: Record<string, string>;
  A: StartTeam;
  B: StartTeam;
}
interface StartTeam {
  name: string;
  picks: string[];
  pn: string[];
  king: number;
}

/** What a client sends to the room log, by kind. Sent with mpSend(), which adds the sender
    fields of NetMessage. */
type NetPayload =
  /** I joined (or rejoined) the room. */
  | { t: 'hello'; name: string; host: boolean; prof: PublicProfile; v: VersionInfo }
  /** The lobby slots I control: heroes, player names, team name and king. */
  | {
      t: 'slots';
      items: SlotItem[];
      tn: Record<TeamId, string>;
      king: Record<TeamId, number>;
    }
  | { t: 'ready'; v: boolean }
  /** The host changed the room setup. */
  | ({ t: 'cfg' } & RoomCfg)
  /** The host starts the match. */
  | { t: 'start'; seed: number; snap: StartSnap; v: VersionInfo }
  /** A move, for tick `k`. */
  | { t: 'act'; f: 'pick' | 'clickCard' | 'upg'; a: number[]; k: number }
  /** The turn at tick `k` timed out; `who` was the player to move. */
  | { t: 'to'; k: number; who: string }
  /** `to` takes over unit `unit` (its player left). */
  | { t: 'ctl'; unit: number; to: string }
  | { t: 'chat'; id: number; text: string }
  | { t: 'leave' };

/** A message from the room log, as every client (the sender included) receives it, in log order.
    Apart from _ts and _uid, which the database fills in, it is whatever the sender wrote: the
    types say what the game sends, not what was checked (ruleStep checks moves itself). */
type NetMessage = NetPayload & {
  /** Sender's client id. */
  c: string;
  /** Sender's team when sent. */
  team?: TeamId | null;
  /** Unique message id, so a message delivered twice is applied once. */
  u?: string;
  /** Server time it was stored, and the sender's account. */
  _ts?: number;
  _uid?: string;
  /** Local time this client queued an act/to/ctl message. */
  t0?: number;
};

/** An open room connection (from Transport.open). */
interface RoomLink {
  send(m: NetMessage): PromiseLike<unknown>;
  /** Fetches anything missed (after a reconnect). */
  sync(): unknown;
  /** Shares this client's round-trip time with the room. */
  ping(id: string, ms: number): void;
  close(): void;
}

/** The backend that relays rooms: Supabase (sbTransport), or window.MP_TRANSPORT for local tests. */
interface Transport {
  exists(code: string): Promise<boolean>;
  /** Account that owns the room (Supabase only). */
  hostUid?(code: string): Promise<string | null>;
  /** Takes seat `role` for client `id`; false when someone else holds it. */
  claim(code: string, role: string, id: string): Promise<boolean>;
  release(code: string, role: string, final?: boolean): Promise<void>;
  /** Joins the room: replays its log through onMsg, then streams new messages. */
  open(
    code: string,
    onMsg: (m: NetMessage) => void,
    onSeats: (seats: Record<string, string>) => void,
    onStatus?: (st: NetStatus) => void,
    onPing?: (id: string, ms: number) => void,
  ): Promise<RoomLink>;
}

/** The room this client was in, saved so a reload can rejoin (localStorage ROOM_KEY). */
interface SavedRoom {
  id: string;
  code: string;
  seat: string;
  started: boolean;
  t: number;
}

/** Online-play state (the `online` global in net.ts). Client ids identify a browser tab in a room. */
interface OnlineState {
  /* ---- connection ---- */
  /** In a room. */
  on: boolean;
  /** The room's match has started. */
  started: boolean;
  /** This client's id. */
  id: string;
  /** Room code. */
  code: string;
  /** My seat ('A0'…'B4') and team. */
  seat: string | null;
  team: TeamId | null;
  /** I am the host (seat A0). */
  host: boolean;
  /** Host's client id, and the account that owns the room. */
  hostId: string | null;
  hostUid: string | null;
  tr: Transport | null;
  /** The room connection; sends wait until it is open. */
  bus: RoomLink | null;
  /** The Supabase transport, created on first use. */
  sb?: Transport;
  net: NetStatus;
  /** Messages not yet accepted by the server, oldest first. */
  out: NetMessage[];
  flushing?: boolean;
  /** Message ids already applied. */
  su: Set<string>;
  /** Replaying the room's log after joining (history), so own old messages apply too. */
  hist: boolean;
  /** Joined by rejoining a saved room. */
  rejoin: boolean;

  /* ---- people ---- */
  /** Seat role -> client id. */
  seats: Record<string, string>;
  /** Client id -> account, version, name, profile summary, ready flag, ping. */
  uidOf: Record<string, string>;
  ver: Record<string, VersionInfo | null>;
  nm: Record<string, string>;
  pf: Record<string, PublicProfile | null>;
  rd: Record<string, boolean>;
  ping: Record<string, number>;
  /** When each ping arrived. */
  pingT: Record<string, number>;
  pingIv: number;
  pinging: boolean;

  /* ---- lobby ---- */
  /** Team names. */
  tn: Record<TeamId, string>;
  /** Last slots message sent, and the part of it that resets ready. */
  sent: string;
  okey: string;
  /** Last setup the host sent. */
  lastCfg: string;
  /** A non-host is moving to a free seat. */
  fitting?: boolean;
  /** Set while the host's own start message is on its way. */
  hostStart?: number;

  /* ---- match ---- */
  /** Unit id -> controlling client id. */
  ctl: Record<number, string>;
  /** Moves waiting to be applied, in log order. */
  q: NetMessage[];
  /** Context ruleStep shares with the server replay. */
  rx?: RuleContext;
  seed: number | null;
  /** Turn limit in seconds (0 = none). */
  limit: number;
  /** Client id -> turns timed out in a row. */
  afk: Record<string, number>;
  /** Fast-forwarding a rejoined match. */
  ff: boolean;
  /** My move was sent and has not come back yet, and when it was sent. */
  pend: boolean;
  pendAt?: number;
  /** Tick the turn timer is running for, when it started, and whether its timeout was sent. */
  tk: number | null;
  tt0?: number;
  toSent?: boolean;
  ended: boolean;
  /** The match whose result was saved to the profile (so it is saved once). */
  recorded: Game | null;
  /** Server verification: state and error text. */
  vstate: '' | 'checking' | 'verified' | 'rejected' | 'error' | 'unavailable';
  verr?: string;
}
