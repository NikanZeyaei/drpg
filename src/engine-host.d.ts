/* The screen hooks the rules engine calls, as globals. In the browser they are ui.ts's functions;
   on the server (verify-match/replay.ts) they are the stand-ins passed to createEngine().
   They are documented on EngineHost in game-types.d.ts.
   Only the strict engine check (tsconfig.engine.json) reads this file; the main project sees the
   real implementations in ui.ts instead. */

declare const log: EngineHost['log'];
declare const show: EngineHost['show'];
declare const render: EngineHost['render'];
declare const fxNum: EngineHost['fxNum'];
declare const fxHit: EngineHost['fxHit'];
declare const stageAct: EngineHost['stageAct'];
declare const stageReset: EngineHost['stageReset'];
declare const afterRun: EngineHost['afterRun'];
declare const onSpawn: EngineHost['onSpawn'];
declare const notice: EngineHost['notice'];
declare const ico: EngineHost['ico'];
declare const SFX: EngineHost['SFX'];
declare const sleep: EngineHost['sleep'];
/* optional screen hook: tells the popup that the target cannot defend */
declare const rollNoDefense: ((atk: Unit, def: Unit, tot: number) => void) | undefined;
