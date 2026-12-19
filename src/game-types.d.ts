/* Types for the rules engine (src/engine.ts) and the screens that read its state.
   Type-only: nothing here exists at runtime.

   Status counters (stun, poison, moon, …) count down turns; 0 means "not active".
   Fields marked optional are only set once the matching hero or effect first applies; until then
   they are absent, and the rules treat absent like 0 / false. */

/** Team letter: 'A' and 'B', or 'A'–'D' in free-for-all. */
type TeamId = string;

/** Game mode: elimination, deathmatch, protect the king, crown, free-for-all. */
type GameMode = 'elim' | 'dm' | 'king' | 'crown' | 'ffa';

/** Who an action can be aimed at. 'enemy2' picks two different enemies. */
type TargetKind = 'enemy' | 'enemy2' | 'ally' | 'armored' | 'dead' | 'none';

/** A skill's effect. `t` is the chosen target (unused by 'none' actions), `t2` the second one for 'enemy2'. */
type SkillFn = (u: Unit, t: Unit, t2?: Unit) => unknown;

/** Hero table row for a skill: [name, MP cost, target kind, description, effect]. */
type Skill = [name: string, cost: number, target: TargetKind, description: string, fn: SkillFn];

interface Hero {
  hp: number;
  mp: number;
  /** Starting shield HP. */
  sh?: number;
  /** Passive ability text. */
  p: string;
  /** The hero's two skills (none for summoned minions). */
  s: Skill[];
  /** Hidden from hero pickers (summons). */
  hid?: boolean;
}

/** An action a unit can take this turn: the basic attack, a skill at its level, or skip. */
interface Action {
  /** Display name, with the level appended. */
  n: string;
  /** MP cost. */
  c: number;
  t: TargetKind;
  /** Description. */
  d: string;
  f: SkillFn;
  /** Skill level (0–3); boosts the effect while the action runs (see Game.lv). */
  lv?: number;
  /** Counts as magic (the Sorcerer's passive reduces magic damage). */
  mg?: boolean;
  /** Not available right now (silenced, or too many skeletons). */
  dis?: boolean;
}

/** A temporary damage bonus: `v` extra damage for `t` more turns. */
interface Boost {
  v: number;
  t: number;
}

interface Unit {
  /** Index into Game.units. */
  id: number;
  /** Key into the hero table. */
  hero: string;
  team: TeamId;
  /** Player name (escaped). */
  pname: string;
  /** Display name, "Hero (player)" (escaped). */
  name: string;
  hp: number;
  maxhp: number;
  mp: number;
  maxmp: number;
  alive: boolean;
  shield: number;

  /* ---- match stats ---- */
  kills: number;
  deaths: number;
  assists: number;
  dealt: number;
  healed: number;
  taken: number;
  /** Units that hurt or stunned this one since its last death (for assists). */
  hitBy: Set<number>;
  /** Unit id -> tick when it last helped this one (buffs, heals), for assists. */
  helpers: Record<number, number>;

  /* ---- progression ---- */
  xp: number;
  /** XP needed for the next upgrade point. */
  next: number;
  /** Unspent upgrade points. */
  pts: number;
  /** Skill levels, one per skill. */
  sl: number[];

  /* ---- respawn (deathmatch and crown; Skeleton hero) ---- */
  /** Deaths so far, which sets how many turns the next respawn waits. */
  skD: number;
  /** Turns left before respawning. */
  rev: number;
  /** Will not come back. */
  perm: boolean;

  /* ---- status effects ---- */
  /** Turns stunned. */
  stun: number;
  /** Of the stun turns, how many are from freezing (only changes the message). */
  frozen: number;
  /** Turns of poison left. */
  poison: number;
  /** Id of the unit that applied the poison (gets the damage credit). */
  pby: number;
  /** Turns damage is halved. */
  halfT: number;
  /** Turns damage is capped at 2. */
  capT: number;
  /** Next attack rolls this many dice (false/0 when not set). */
  triple: number | false;
  /** Turns left in Nirvana (cannot act, cannot be hurt, heals). */
  nirv: number;
  /** Skill level Nirvana was cast at. */
  nl?: number;
  /** Protection spell: hits left at half damage (false/0 when not set). */
  prot: number | false;
  /** Turns the damage-reducing melody lasts, and by how much. */
  meloT: number;
  meloV?: number;
  /** Pixie: the next fatal hit misses (once per life). */
  nimble: boolean;
  /** Temporarily turned into a doll; `orig` holds the real stats. */
  doll: boolean;
  orig?: { hp: number; mp: number; maxhp: number };
  /** Turns immune to status ailments. */
  clean: number;
  /** Turns invisible (dark moon), and the skill level it was cast at. */
  moon: number;
  ml?: number;
  /** Turns intimidated (deals less, takes more). */
  intim: number;
  /** Turns taunting (enemies must target it, takes less). */
  bait: number;
  /** Silenced skill index and turns left. */
  sil: { i: number; n: number } | null;
  /** Heals still to come from a beacon, one per turn, and who cast it. */
  beacon?: number[];
  bsrc?: number;
  /** Acts twice next turn / extra actions left this turn. */
  nextDouble: boolean;
  extra: number;
  /** Active damage boosts. */
  boosts: Boost[];

  /* ---- hero-specific counters ---- */
  /** Berserker: rage (+1 damage per turn). */
  rage: number;
  /** Turn counter for the Priest's MP aura. */
  pt: number;
  /** Hunter: kills in a row. */
  fire: number;
  /** Pirate: permanent Sea Dog damage. */
  sd?: number;
  /** Imp: id of the last unit attacked. */
  lastT: number | null;
  /** Witch: id of the last attacker (-1 for none). */
  last: number;
  /** Necromancer: Dark Self used. */
  dsUsed?: boolean;
  /** Kraken and Dragon: turn counter (they rest every other turn). */
  kt?: number;
  /** Thief: turn counter, and whether this turn rolls an extra die. */
  tc?: number;
  fast?: boolean;
  /** Protect the King: this unit is its team's king. */
  king?: boolean;

  /* ---- summoned minions (Necromancer skeletons) ---- */
  minion?: boolean;
  /** Id of the summoning unit. */
  owner?: number;
  /** Turns left before it crumbles. */
  ttl?: number;
  /** Removed from the turn order. */
  gone?: boolean;
}

/** A unit's numeric match stats (the scoreboard columns). */
type StatKey = 'kills' | 'deaths' | 'assists' | 'dealt' | 'healed' | 'taken' | 'xp';

/** Setup handed to newGame(). */
interface GameConfig {
  mode: GameMode;
  /** Heroes per team (1 per player in free-for-all). */
  size: number;
  teams: TeamId[];
  /** Hero names per team, in seat order. */
  picks: Record<TeamId, string[]>;
  /** Player names per team, in seat order. */
  pn: Record<TeamId, string[]>;
  /** Index of each team's king (Protect the King). */
  king?: Record<TeamId, number>;
  /** Team names. */
  names: Record<TeamId, string>;
  /** Score to win in deathmatch and crown. */
  goal: number;
  /** XP per upgrade point. */
  xp: number;
}

/** The whole state of a match. */
interface Game {
  units: Unit[];
  /** Turn order (minions are inserted after their owner). */
  order: Unit[];
  /** Index into `order` of the unit whose turn it is. */
  idx: number;
  /** The unit whose turn it is (null before the first turn). */
  cur: Unit | null;
  /** The action picked this turn, waiting for a target. */
  sel: Action | null;
  /** Targets picked so far for an 'enemy2' action. */
  pk?: Unit[] | null;
  /** An action is running; input is ignored. */
  busy: boolean;
  mode: GameMode;
  goal: number;
  teams: TeamId[];
  /** Id of the unit holding the crown. */
  crown: number | null;
  /** Team -> id of its king. */
  kings: Record<TeamId, number>;
  score: Record<TeamId, number>;
  /** Level of the skill being used right now (0 outside of skills). */
  lv: number;
  /** Turns started so far. Moves name the tick they are for. */
  tick: number;
  /** XP per upgrade point. */
  step: number;
  /** Team names (escaped). */
  names: Record<TeamId, string>;
  /** The running action is magic. */
  magic?: boolean;
  /** Counts actions, so the screen can tell animations apart. */
  sid?: number;
  /** While set, kills count for this unit (a skill that makes others deal damage). */
  credit?: Unit | null;

  /* ---- set and used only by the screen code (ui.ts) ---- */
  /** Where each unit stands on the stage. */
  lay?: StageLayout;
  /** Bar key -> width (%) it is drawn at now, so bars animate from there. */
  shown?: Record<string, number>;
  /** Bar key -> fill (0–1) at the last panel draw, and for the draw in progress. */
  pv?: Record<string, number>;
  pvn?: Record<string, number>;
  won?: number;
  /** Panel state at its last draw, to skip redraws that change nothing. */
  pkey?: string;
  /** Timer that settles the bars after a panel draw. */
  ph?: number;
  tab?: string;
}

/** Stage positions, worked out from the living units each time the stage is laid out. */
interface StageLayout {
  /** Unit id -> x, y in pixels. */
  pos: Record<number, [number, number]>;
  /** Unit id -> x, y and scale. */
  ctr: Record<number, [number, number, number]>;
  /** Scale for the stage width. */
  k: number;
  teams: TeamId[];
}

/** Result of one move in ruleStep(). */
interface StepResult {
  st: 'applied' | 'dropped' | 'wait' | 'over';
  /** Promise of the move that was started. */
  p?: unknown;
  /** Client id that made the move. */
  who?: string;
}

/** What ruleStep() needs to know about the room. */
interface RuleContext {
  /** Unit id -> client id controlling it. */
  ctl: Record<number, string>;
  hostId: string;
  /** Turn limit in seconds (0 = none). */
  limit: number;
  /** Client id -> consecutive timeouts. */
  afk: Record<string, number>;
  /** Server time of the last applied move. */
  lastTs: number;
}

/** A room-log message as ruleStep() sees it. Everything except `_ts` comes from the sender and is untrusted. */
interface RoomMessage {
  /** Kind: 'act' (a move), 'to' (turn timeout), 'ctl' (take over a hero). */
  t: string;
  /** Sender's client id. */
  c: string;
  /** Tick the move is for. */
  k?: unknown;
  /** Move: function name and arguments. */
  f?: string;
  a?: unknown;
  /** Takeover: unit id and new controller. */
  unit?: unknown;
  to?: unknown;
  /** Server time the message was stored. */
  _ts?: number;
}

/* ---- the engine as a module ----
   build.py wraps the compiled engine in createEngine(host) for the server
   (supabase/functions/verify-match/engine.mjs) and generates engine.d.mts from this file. */

/** Context for the dice popup: an attack roll, the target's defense roll, or a generic roll. */
interface RollContext {
  kind: 'attack' | 'defense';
  /** Attacker (attack) or defender (defense). */
  u?: Unit;
  /** Target (attack) or attacker (defense). */
  t?: Unit;
  /** Attacker (defense). */
  atk?: Unit;
  /** Attacker's dice (attack). */
  rolls?: number[];
  /** Defender's die (defense). */
  roll?: number;
  /** Plain note for generic rolls. */
  note?: string;
  /** Attack total (damage before defense). */
  tot?: number;
  /** Base roll total before flat modifiers. */
  base?: number;
  /** Flat modifiers: [label, amount]. */
  mods?: [string, number][];
}

/** The screen hooks the engine calls. The browser defines them in ui.ts; the server passes
    do-nothing stand-ins to createEngine(). Must match `host` in build.py. */
interface EngineHost {
  /** Appends a line of HTML to the match log. */
  log(html: string): void;
  /** Shows dice being rolled, with a label and an optional note and popup context. */
  show(label: string, dice: number[], note?: string, ctx?: RollContext): Promise<void>;
  /** Redraws the board. */
  render(): void;
  /** Floats a number or word over a unit (`cls` picks the colour, e.g. 'hl' for heals). */
  fxNum(u: Unit, text: string, cls?: string): void;
  /** Hit animation for `damage` on a unit. */
  fxHit(u: Unit, damage: number): void;
  /** Shows who acts with which action (and on whom). */
  stageAct(u: Unit, a: Action, t?: Unit): void;
  stageReset(): void;
  /** Called after every action, once the game is idle again. */
  afterRun(): void;
  /** A minion `m` was summoned by `owner`. */
  onSpawn(m: Unit, owner: Unit): void;
  /** Shows a message that waits for a click or a timeout. */
  notice(title: string, text: string, ms?: number): Promise<void>;
  /** An icon as inline SVG HTML. */
  ico(name: string): string;
  SFX: { play(name: string): void };
  /** Waits `ms` (skipped while fast-forwarding). */
  sleep(ms: number): Promise<void>;
}

/** One hero's numbers in a match summary. */
interface UnitSummary {
  id: number;
  hero: string;
  team: TeamId;
  kills: number;
  deaths: number;
  assists: number;
  dealt: number;
  healed: number;
  taken: number;
}

/** Final numbers of a match, from summarize() (used for stats and server verification). */
interface MatchSummary {
  /** Winning team, or null while the match is still running. */
  winner: TeamId | null;
  /** Unit id of the most valuable player (null while running). */
  mvp: number | null;
  tick: number;
  /** Every hero, without summoned minions. */
  units: UnitSummary[];
}

/** What createEngine() returns. Must match the object build.py returns
    (checked by src/engine-api.check.ts). */
interface EngineApi {
  newGame(cfg: GameConfig): { error?: string };
  /** Moves to the next turn that needs a player (runs automatic turns on the way). */
  advance(): Promise<void>;
  /** Applies, waits on or drops one room message (see RuleContext). */
  ruleStep(
    m: RoomMessage,
    x: RuleContext,
    exec: (f: string, args: unknown[]) => unknown,
  ): StepResult;
  /** The 'pick' move: choose action `i` of the current unit. */
  corePick(i: number): unknown;
  /** The 'clickCard' move: aim the chosen action at unit `id`. */
  clickCard(id: number): unknown;
  /** The 'upg' move: spend an upgrade point on skill `i`. */
  upg(i: number): void;
  /** Winning team, or null/undefined while the match is running. */
  winner(): TeamId | null | undefined;
  summarize(): MatchSummary;
  /** Seeds the dice. Every client and the server use the room's seed. */
  seedRng(v: number): void;
  /** Actions unit `u` can choose from. */
  acts(u: Unit): Action[];
  /** Units action `a` by `u` can be aimed at. */
  targets(a: Action, u: Unit): Unit[];
  /** The running match. */
  getG(): Game;
}
