# DRPG

A turn-based dice RPG for 2 to 10 players, as an installable web app (PWA). Local hot-seat play works offline; online play uses Supabase.

## What is in this folder

| Folder / file                      | What it is                                                                     |
| ---------------------------------- | ------------------------------------------------------------------------------ |
| `app/`                             | **The game. Upload the contents of this folder to your web host.**             |
| `src/`                             | The game's TypeScript source. `pnpm build` compiles it into `app/*.js`.        |
| `app/config.js`                    | Your Supabase URL and key. Yours alone: updates never overwrite it.            |
| `supabase/schema.sql`              | Complete database setup for a new project.                                     |
| `supabase/upgrade-v3.sql`          | Upgrade for a project built with the earlier versions of the game.             |
| `supabase/upgrade-v4.sql`          | Adds friends, unique usernames and room invites.                               |
| `supabase/functions/verify-match/` | The function that checks finished matches and records stats.                   |
| `supabase/cleanup-schedule.sql`    | Optional hourly cleanup of old rooms.                                          |
| `verify/`                          | Tests for the verification logic (`node verify/test-core.mjs` and the others). |
| `build.py`                         | Run after editing `src/` or `app/` (`pnpm build`, see "Changing the game").    |

## Setting it up (in this order)

1. **Database.** In the Supabase SQL Editor run `supabase/schema.sql` (new project). Upgrading an existing project? Run `supabase/upgrade-v3.sql` if you never ran it, then `supabase/upgrade-v4.sql` for friends, unique usernames and invites. The v3 upgrade replaces the seat table's open policies, so run it while nobody is mid-match.
2. **Keys.** In `app/config.js` paste the Project URL and the _publishable_ (anon) key from Project Settings > API. Never the secret key.
3. **Verification function** (recommended). With the Supabase CLI: `supabase login`, `supabase link --project-ref <your-ref>`, `supabase functions deploy verify-match`. It reads its own keys from the platform; nothing to configure. Without it the game still works, but online results are only counted on the player's own device and are labelled as not verified.
4. **Host the `app/` folder over HTTPS** (needed for install and offline): Netlify (drag the folder onto the dashboard), Cloudflare Pages, GitHub Pages or Vercel all work. `app/` already includes `Redaction35-Regular.woff2`; the `.otf` and a bold file are optional extras you can put next to `index.html`.
5. **Optional cleanup.** Enable the `pg_cron` extension (Database > Extensions) and run `supabase/cleanup-schedule.sql`, or run `select drpg_cleanup();` now and then.

Installing: Chrome and Edge offer an install button in the address bar; on iPhone use Share > Add to Home Screen.

## How versions stay in sync

Every build stamps a hash of the rules (`engine.js`, compiled from `src/engine.ts`) and a protocol number. Players announce them when joining a room. A player on a different version is told to reload and is not let into the match, and the host cannot start while someone is out of date. The service worker always fetches the newest files when online, and shows an "update available" bar that waits until a match is over.

## Friends and invites

Online players have a unique username (2–16 letters, numbers or underscores; case-insensitive) claimed on first sign-in. Add a friend by typing their username; the other player accepts or declines. Friends can invite you to the room they are sitting in. The invite appears immediately, and if you were offline it is kept for 10 minutes and shown when you open the app. Invites are in-app only — no email or push notifications.

Friends need the v4 database upgrade: run `supabase/upgrade-v4.sql` (a new project already gets it from `schema.sql`). Without it the Friends screen says which file to run; rooms and matches keep working.

## How stats are verified

When a match ends, each player's browser calls `verify-match`. The function reads the room's message log and replays the whole match with the same rules the browsers use. It only counts a match if:

- the log is a complete, finished match that was started by the room's owner;
- every move was made by the account that controlled that hero (the database records who sent each message, not the sender);
- at least two different accounts played, never one account on both teams, and the match lasted at least 8 turns.

Stats are written only by the function, once per match, and players cannot write them. Illegal moves, forged senders, instant turn skips and enemy takeovers are ignored by both the players' games and the replay.

**What this does not stop:** two friends who agree to play a real, legal match to farm results. Credit goes to the account that sat in each hero's seat when the match began, even if a teammate took over later.

## Changing the game

The game's code is TypeScript in `src/`. Each file compiles to one plain script in `app/` (`src/ui.ts` → `app/ui.js`, the service worker `src/sw/sw.ts` → `app/sw.js`); there is no bundler, and `app/` stays a folder you can upload as it is. Edit `src/` (never the compiled `app/*.js`), and edit `app/index.html`, `app/styles.css` and the images directly.

One-time setup: Node 22.18 or newer, Python 3 and [pnpm](https://pnpm.io), then `pnpm install` (this also installs a pre-commit hook that checks formatting, lint and types).

Then run `pnpm build` (it runs `build.py`). It compiles `src/` into `app/`, refreshes the version stamp, the service worker's version, the server copy of the rules (`supabase/functions/verify-match/engine.mjs` and its types) and the setup SQL shown in the app. Commit the compiled files too: the hosting workflows publish `app/` as it is. **If you change `src/engine.ts`, redeploy the function** (step 3), otherwise the server would check matches with old rules.

| Command          | What it does                                                                                  |
| ---------------- | --------------------------------------------------------------------------------------------- |
| `pnpm build`     | Compile and stamp everything (run before committing).                                         |
| `pnpm check`     | Everything CI checks except the build: format, lint, types, tests.                            |
| `pnpm typecheck` | Type checks: `tsc` for the game, `deno check` for the server function. No output written.     |
| `pnpm lint`      | [oxlint](https://oxc.rs/docs/guide/usage/linter); `pnpm lint:fix` fixes what it can.          |
| `pnpm fmt`       | Format with [oxfmt](https://oxc.rs/docs/guide/usage/formatter); `pnpm fmt:check` only checks. |
| `pnpm test`      | The verification tests in `verify/`.                                                          |

## Known limits

- The SQL and the Edge Function were written and reviewed but not run against a live Supabase project; everything else was tested. Try one online match end to end after deploying, plus one friend request and one room invite.
- Online play needs a connection; a dropped player's seat is held for about 35 seconds, then teammates can take over.
- The installable app was tested in Chromium. Safari on iPhone installs through "Add to Home Screen" and may behave differently.

## GitHub

`cd` into this folder, then either `gh repo create drpg --private --source=. --push` (GitHub CLI), or create an empty repo on github.com and run `git init -b main && git add . && git commit -m "DRPG" && git remote add origin <repo-url> && git push -u origin main`.

The workflows in `.github/workflows/`:

- `ci.yml` checks formatting, lint and types, runs the verification tests on every push, and fails if you forgot `pnpm build`.
- `pages.yml` publishes `app/` to GitHub Pages on every push to `main`. Set Settings > Pages > Source to "GitHub Actions". Your keys reach the live site in one of two ways: commit `app/config.js` with your keys in it (they are public by design), or add the settings `SUPABASE_URL` and `SUPABASE_ANON_KEY` under Settings > Secrets and variables > Actions (as Variables or Secrets, exact names). If both settings are set they replace `config.js` on the live site; if either is missing, the committed `config.js` is published as it is. The run logs a warning when the published `config.js` has no keys. (Pages on a private repo needs a paid GitHub plan.)
- `function.yml` (optional) redeploys `verify-match` when it changes. Needs the secret `SUPABASE_ACCESS_TOKEN` and the variable `SUPABASE_PROJECT_REF`.

Never commit your Supabase _secret_ key. The URL and publishable key are public by design (every visitor's browser downloads them), so they are safe in `config.js` if you would rather commit them.

## Loading states

Everything that waits has visible feedback, built from a few helpers in `src/ui.ts` (the `Load` object), so new features can reuse them:

- `Load.run('Message', {sub:'detail', skel:'stage'}, asyncFn)`: shows a full-screen overlay only if the wait lasts longer than 180 ms (quick actions never flash it).
- `Load.busy(button, true, 'Label…')` / `Load.busy(button, false)`: turns a button into a disabled "spinner + label" while its action runs.
- `Load.sk.tiles(n)`, `Load.sk.form()`, `Load.sk.stage()`: shimmering placeholder blocks to drop into a panel while its data loads.
- The startup screen lives in `index.html` and is removed by `Load.ready()`. It says "still loading" after 4 seconds and offers a Reload button if a game file fails to load.

All animation stops when the device asks for reduced motion.

## Online play shows the setup screen on the live site (but works on my computer)

The setup screen means the `config.js` published on the website has no keys. "Play online" now says what the site loaded ("Project URL: empty, key: empty", or "config.js was not found"). Check:

1. Open `https://<your-site>/config.js` in the browser. It should show your URL and publishable key. If it shows empty quotes, or a 404, the keys never reached the server.
2. On your host, upload or commit the **edited** `config.js` (the one with your keys). Netlify and Cloudflare Pages publish exactly the folder you upload, so re-upload `app/` with your `config.js` inside.
3. On GitHub Pages: either commit `app/config.js` with your keys, or set `SUPABASE_URL` and `SUPABASE_ANON_KEY` (see above), then push or run the "publish game" workflow again.
4. Hard-refresh the live page (Ctrl+Shift+R). If the installed app still shows the old file, close and reopen it once.

## Main menu (from the Figma design)

The main menu follows the "Main menu" frame in Figma: dark background, the DRPG logo (`logo.svg`, exported from Figma), five entries, and the account chip. The colour rules from the design: **yellow** (`#ffc300`) marks an entry that is active, focused or pressed, **dark grey** (`#424242`) marks hover, and **light-grey boxes** (`#d9d9d9`) are reserved for images. The colours, sizes and spacing are CSS variables and values at the end of `styles.css` under "main menu".

- **Image slot:** the big light-grey square on the left is empty on purpose. To fill it, save your image next to `index.html` (for example `menu-art.jpg`) and add `--menu-art:url(menu-art.jpg)` to the `#menu{...}` rule. It is hidden on windows narrower than 860 px.
- **Account chip:** click the avatar or name to open the profile; the small icon logs in (guests) or logs out (signed-in players). The small avatar box shows the player's avatar sprite; replace that with your own image later if you like.
- **Entries:** Start game, Quick game, Play online, Guide and Setting (spelled as in the design). Skill trees is no longer on the menu; it is still in the top bar of the setup screen and during a match. The first entry is highlighted on load on devices with a mouse or keyboard, and the arrow keys move between entries.
- **Fonts:** the design uses Redaction 35 (regular and bold). `app/Redaction35-Regular.woff2` is included; add `.otf` or bold files next to `index.html` if you have them. Bold is synthesised from the regular file otherwise.
- All screens are laid out in landscape (desktop, tablet and mobile); in portrait the game shows a rotate prompt, and the installed PWA is locked to landscape in `manifest.webmanifest`.
- The Arena screen follows the "Arena 1–8" designs: score pills and the turn number in the top bar with menu, scoreboard, chat (`chat`) and log buttons that turn yellow when open; the arena fills the middle; and the bottom HUD shows the current hero (grayscale portrait, name and `[Nirvana]`/`[Dark Moon]`/`[Doll]` tags, upgrade emblem, status icons with tooltips, and shield/HP/MP ribbon bars with pointed ends and grey value caps that deplete toward their caps) next to the four cutout-shaped action buttons (`btn-*.svg` shapes with transparent corners) and the skill-details/passive-card toggle. Normal-attack dice results appear in a translucent Attack × Defense card with red bonus dice, modifier lines and a sliding outcome banner.
- Scoreboard (Arena 3) opens from the top bar with team tables and the seven stat icons; the Menu popup (Arena 6) holds Guide, Setting and Leave Game; Chat (Arena 7) slides in from the right with bubbles, captions, input and Send. When a hero has upgrade points, its skills turn red until upgraded and show a yellow level circle (I–III) once ranked. The victory popup (Arena 8) shows the MVP, team ribbon, Kills/Deaths/Assists ribbon and a white dot beside any new personal-best stat.
