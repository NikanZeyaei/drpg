# AGENTS.md

Guidance for coding agents (and humans) working on DRPG. `README.md` covers setup and deployment for people hosting the game; this file covers how the code is put together and how to change it safely.

## What this is

DRPG is a turn-based dice RPG for 2 to 10 players, shipped as an installable web app (PWA). Local hot-seat play works offline. Online play uses Supabase as a relay: every client runs the same deterministic game in lockstep, and a Supabase Edge Function (`verify-match`) replays finished matches on the server before it records stats.

## Layout

| Path                                           | What it is                                                                                                                                                  |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/*.ts`                                     | Browser game source (TypeScript). Compiled 1:1 to `app/*.js`.                                                                                               |
| `src/engine.ts`                                | Rules engine. Pure game logic, no DOM. Runs in the browser **and** on the server (see below).                                                               |
| `src/ui.ts`                                    | Screens, arena rendering, sound, profile, setup, the `Load` loading helpers.                                                                                |
| `src/net.ts`                                   | Online play (lockstep over Supabase), accounts, cloud profile, verification calls. Contains `SETUP_SQL`, synced by build.py.                                |
| `src/friends.ts`                               | Friends, usernames and room invites.                                                                                                                        |
| `src/fade.ts`, `src/pwa.ts`                    | Screen crossfades, service worker registration and the update banner.                                                                                       |
| `src/sw/sw.ts`                                 | Service worker. Its own TypeScript project (`src/sw/tsconfig.json`, WebWorker types, `strict: true`).                                                       |
| `src/globals.d.ts`                             | Ambient types: `SUPABASE_CONFIG`, `BUILD`, the Supabase UMD global (typed from supabase-js), extra `window` fields.                                         |
| `src/game-types.d.ts`                          | Engine types: `Unit`, `Game`, `Action`, `Hero`, `GameConfig`, `RoomMessage`, and the engine module API (`EngineHost`, `EngineApi`). Every field documented. |
| `src/app-types.d.ts`                           | Screen and online-play types: `Profile`, `NetMessage` (room messages by kind), `Transport`, `OnlineState`. Every field documented.                          |
| `src/engine-host.d.ts`                         | The screen hooks the engine calls (`log`, `show`, `render`, …) as globals. Only used by the engine-only check.                                              |
| `src/engine-api.check.ts`                      | Compile-time check that the object `createEngine()` returns fits `EngineApi`. Never compiled into `app/`.                                                   |
| `app/`                                         | The deployable site. `index.html`, `styles.css`, images and `manifest.webmanifest` are edited here directly.                                                |
| `app/*.js`                                     | **Generated** by `tsc` from `src/`, except `config.js`. Committed, because hosting publishes `app/` as is.                                                  |
| `app/config.js`                                | The deployer's Supabase URL and publishable key. Hand-written, never generated or overwritten.                                                              |
| `app/version.js`                               | **Generated** by build.py (version stamp).                                                                                                                  |
| `supabase/functions/verify-match/`             | Edge Function (Deno, TypeScript). `index.ts` handler, `verify-core.ts` checks, `replay.ts` replays a log.                                                   |
| `supabase/functions/verify-match/engine.mjs`   | **Generated** by build.py: `app/engine.js` wrapped in `createEngine(host)`. Never edit it.                                                                  |
| `supabase/functions/verify-match/engine.d.mts` | **Generated** by build.py: its types, from `src/game-types.d.ts`. Never edit it.                                                                            |
| `supabase/*.sql`                               | Database schema and upgrades.                                                                                                                               |
| `verify/`                                      | Node tests for the verification logic, with recorded real matches in `verify/fixtures/`.                                                                    |
| `build.py`                                     | Build: syncs SQL, runs `tsc`, stamps versions, generates `engine.mjs` and `engine.d.mts`.                                                                   |

## Architecture notes that matter when editing

- **Classic scripts, one global scope.** `src/*.ts` have no `import`/`export`. `app/index.html` loads them in order (`engine`, `ui`, `version`, `config`, `net`, `friends`, `fade`, `pwa`) and every top-level declaration is visible to every later file and to inline `onclick="…"` handlers in the HTML. TypeScript sees them the same way (one program, no modules). Do not add `import`/`export` to these files: that would turn them into modules and break the page and the engine wrapper.
- **Top-level `function` declarations are wrappable globals.** `net.ts` wraps `pick`, `render`, `buildSetup`, `showMenu` and others for online play by reassigning them through `globalThis`, and `fade.ts` wraps the screen switchers on `window`. Keep those as `function` declarations; a top-level `const`/`let` is not a `window` property.
- **The engine is shared with the server.** build.py pastes the compiled `app/engine.js` into a function body in `engine.mjs`, which Deno (Edge Function) and Node (tests) import. So `src/engine.ts` must not touch the DOM or browser APIs; it calls screen hooks (`log`, `show`, `render`, `SFX`, …) that the host passes in. The hooks (`EngineHost`) and the returned functions (`EngineApi`) are typed in `src/game-types.d.ts` and listed in build.py; keep the two in step (`src/engine-api.check.ts` catches a mismatch in the returned functions).
- **Determinism.** Online play is lockstep and the server replays matches, so the engine must give identical results everywhere: use the seeded `rnd()`/`d6()` in `engine.ts`, never `Math.random()`, `Date.now()` or iteration-order-dependent logic in rules code.
- **Rules version.** The rules hash in `BUILD.rules` / `RULES_VERSION` is the hash of the compiled `app/engine.js`. Any change to `src/engine.ts` (even a comment) changes it: players on another version are asked to reload, and the `verify-match` function must be redeployed.
- **The server function runs in Deno and in Node.** `index.ts` is Deno-only; `verify-core.ts` and `replay.ts` are also imported by the Node tests, which run them with Node's built-in type stripping. So in those two files: plain type annotations only (no `enum`, `namespace` or parameter properties), `import type` for types, and `.ts` extensions in imports.
- **Adding a new browser script** means: a `src/<name>.ts` file, a `<script>` tag in `app/index.html`, an entry in the service worker's `CORE` list (`src/sw/sw.ts`), and the stamp file list in build.py.
- build.py rewrites two lines by regex: `const SETUP_SQL = \`…\`;`in`src/net.ts`and`const V = '…';`in`app/sw.js`. Keep those lines in that shape.

## Commands

Requires Node 22.18+, Python 3 and pnpm (`packageManager` in `package.json` pins the version). Use **pnpm**, not npm or yarn.

```sh
pnpm install      # also installs the pre-commit hook (format check, lint, typecheck)
pnpm build        # compile src/ -> app/, stamp versions, regenerate engine.mjs(+.d.mts), SETUP_SQL
pnpm check        # fmt:check + lint + typecheck + test (what CI runs, minus the build check)
pnpm typecheck    # tsc for the game, engine and service worker, deno check for the function
pnpm lint         # oxlint, warnings are errors
pnpm fmt          # oxfmt (fmt:check to only check)
pnpm test         # verify/test-core, test-replay, test-edge-cases
```

After changing anything in `src/`, `app/` or `supabase/schema.sql`: run `pnpm build` and commit the regenerated files with the change. CI rebuilds and fails if the committed output differs.

## Checks and tests

- `verify/test-replay.mjs` replays matches recorded in a real browser and requires the exact same final state from the Node engine. If it fails after an engine change, the change altered game results; that is only fine if it was intended (then new fixtures are needed).
- `verify/test-core.mjs` and `verify/test-edge-cases.mjs` cover the anti-cheat rules in `verify-core.ts`.
- There are no browser UI tests. For UI changes, run the app from `app/` over HTTP (for example `python3 -m http.server -d app`) and play a quick game.

## TypeScript

- Three TypeScript projects, all run by `pnpm typecheck`:
  - `tsconfig.json` compiles the game, in **strict** mode: no implicit `any`, no unchecked `null`.
  - `tsconfig.engine.json` checks `src/engine.ts` on its own, without the DOM and with only the hooks in `src/engine-host.d.ts`, so the engine cannot come to depend on the page (no output).
  - `src/sw/tsconfig.json` compiles the service worker, strict.
- The Edge Function is checked by `deno check` (`pnpm typecheck:function`), with Deno's defaults (strict). pnpm installs Deno itself (`devEngines.runtime` in `package.json`), so no separate install is needed. The engine's types reach it through the generated `engine.d.mts`.
- Game state is typed in `src/game-types.d.ts`. When you add a unit or game field, add it there with a comment. Status counters on `Unit` are always present (0 = inactive) and are set in `newGame()`, `raise()` and `respawn()`; keep those three in step.
- Screen and online state is typed in `src/app-types.d.ts`; a new room message kind goes into `NetPayload` there. Messages from other players are typed as the game sends them, but nothing checks them at runtime: code that must withstand a cheating client (`ruleStep`, the server) checks fields itself.
- `$()` in `ui.ts` is `document.querySelector` for elements the page always has: its result is typed as found (`HTMLInputElement` by default; pass a type otherwise, e.g. `$<HTMLSelectElement>('#cwho')`). For an element that may be missing, use `document.querySelector` and handle `null`.
- Avoid `any` and non-null assertions (`!`) where a real type or a check will do; `!` is for values the code already guarantees (an element in `index.html`, `game.cur` during a turn).
- supabase-js is a dev dependency for its types only (the page loads the same version from a CDN; keep the two versions equal). Its declarations reference Node's types, which `src/types/node/index.d.ts` stubs out so Node globals stay out of browser code.
- Declare new globals that come from outside `src/` in `src/globals.d.ts`.
- The compiled scripts start with `"use strict"`.

## Main globals

| Name           | File       | What it is                                                             |
| -------------- | ---------- | ---------------------------------------------------------------------- |
| `game`         | engine.ts  | The running match (`Game`). Undefined until the first match starts.    |
| `HEROES`       | engine.ts  | The hero table: stats, passive text, two skills each.                  |
| `setup`        | ui.ts      | The setup screen's choices (mode, team size, picks, names).            |
| `profile`      | ui.ts      | The local player profile, saved in `localStorage` (`PROFILE_KEY`).     |
| `online`       | net.ts     | Online-play state: room, seats, controllers, connection, verification. |
| `auth`         | net.ts     | The signed-in Supabase user.                                           |
| `localFns`     | net.ts     | The offline versions of the functions online play wraps.               |
| `friendsState` | friends.ts | Friends list, invites and username (inside the friends IIFE).          |

Names that cross the network or storage are fixed: the move names `pick`, `clickCard` and `upg`, message fields (`t`, `c`, `k`, `f`, `a`, …), `Unit` fields in replay state, profile fields and `localStorage` keys. Renaming them breaks other clients, saved profiles or the recorded test matches. Everything else can be renamed; `onclick="…"` strings in `app/index.html` and in HTML built by `ui.ts`/`net.ts` refer to globals by name, so search them too.

## Style and conventions

- Formatting is oxfmt (single quotes, width 100); lint is oxlint (`.oxlintrc.json`). Do not hand-format; run `pnpm fmt`.
- Generated files are excluded from formatting and lint. Never edit `app/*.js` (except `config.js`), `app/version.js`, `engine.mjs` or `engine.d.mts` by hand.
- Commit messages and PR titles follow [Conventional Commits](https://www.conventionalcommits.org): `feat:`, `fix:`, `refactor:`, `style:`, `build:`, `ci:`, `docs:`, `test:`, `chore:`.
- The codebase favours short names and compact code; match the surrounding style.

## Security

- Never commit a Supabase **secret** (service role) key. The URL and publishable key in `app/config.js` are public by design.
- Stats are written only by the `verify-match` function. Do not add client-side writes to stats tables.
- Escape anything a player can type (names, chat, room data) with `esc()` before putting it into HTML.
