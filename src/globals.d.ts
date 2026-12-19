/* Ambient declarations for the browser game.
   The game is a set of classic <script>s (see app/index.html), not ES modules: every top-level
   declaration in src/*.ts is shared through the page's global scope, so TypeScript sees them
   across files without imports. This file declares what comes from elsewhere. */

/** Supabase project settings, from app/config.js (the deployer's own file, not compiled). */
interface SupabaseConfig {
  url: string;
  anonKey: string;
  /** Set by net.ts when config.js was not published with the site. */
  missing?: boolean;
}
declare var SUPABASE_CONFIG: SupabaseConfig;

/** Version stamp, written to app/version.js by build.py. */
declare const BUILD: { app: string; rules: string; stamp: string };

/** The Supabase JS library, loaded on demand from a CDN as a UMD bundle (see sbLoad in net.ts).
    The types come from the same version of the npm package, a dev dependency used only for types. */
declare var supabase: typeof import('@supabase/supabase-js');
type SupabaseClient = import('@supabase/supabase-js').SupabaseClient;
type RealtimeChannel = import('@supabase/supabase-js').RealtimeChannel;
type User = import('@supabase/supabase-js').User;

interface Window {
  /** Replaces the Supabase transport (local testing of online play). */
  MP_TRANSPORT?: any;
  /** Fast-forward: set while a rejoined match replays its log, so animations and waits are skipped. */
  FF?: boolean;
  /** Safari < 14.1 */
  webkitAudioContext?: typeof AudioContext;
  /* friends.ts exposes these for inline onclick handlers in its HTML */
  frOpen?: () => unknown;
  frAdd?: () => unknown;
  frAnswer?: (...args: any[]) => unknown;
  frRemove?: (...args: any[]) => unknown;
  frInvite?: (...args: any[]) => unknown;
  frSaveHandle?: () => unknown;
  frJoin?: (...args: any[]) => unknown;
  frDismiss?: (...args: any[]) => unknown;
  frLater?: () => unknown;
  frLogin?: () => unknown;
  frRetry?: () => unknown;
  frJoinInvite?: () => unknown;
}
