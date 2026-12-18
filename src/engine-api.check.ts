/* Compile-time check, never run: the object build.py returns from createEngine() must fit
   EngineApi, which the server code relies on. Keep it in step with the return line in build.py.
   Only tsconfig.engine.json reads this file. */
const engineApi: EngineApi = {
  newGame,
  advance,
  ruleStep,
  corePick,
  clickCard,
  upg,
  winner,
  summarize,
  seedRng,
  acts: actionsOf,
  targets: targetsOf,
  getG: () => game,
};
