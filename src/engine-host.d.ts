/* The screen hooks the rules engine calls. In the browser they are ui.ts's functions; on the server
   (verify-match/replay.mjs) they are do-nothing stand-ins passed to createEngine(). The list must
   match `host` in build.py.
   Only the strict engine check (tsconfig.engine.json) reads this file; the main project sees the
   real implementations in ui.ts instead. */

/** Appends a line of HTML to the match log. */
declare function log(html: string): void;
/** Shows dice being rolled, with a label and a note. */
declare function show(label: string, dice: number[], note?: string): Promise<void>;
/** Redraws the board. */
declare function render(): void;
/** Floats a number or word over a unit (`cls` picks the colour, e.g. 'hl' for heals). */
declare function fxNum(u: Unit, text: string, cls?: string): void;
/** Hit animation for `damage` on a unit. */
declare function fxHit(u: Unit, damage: number): void;
/** Shows who acts with which action (and on whom). */
declare function stageAct(u: Unit, a: Action, t?: Unit): void;
declare function stageReset(): void;
/** Called after every action, once the game is idle again. */
declare function afterRun(): void;
/** A minion `m` was summoned by `owner`. */
declare function onSpawn(m: Unit, owner: Unit): void;
/** Shows a message that waits for a click or a timeout. */
declare function notice(title: string, text: string, ms?: number): Promise<void>;
/** An icon as inline SVG HTML. */
declare function ico(name: string): string;
declare const SFX: { play(name: string): void };
/** Waits `ms` (skipped while fast-forwarding). */
declare function sleep(ms: number): Promise<void>;
