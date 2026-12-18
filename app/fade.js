"use strict";
/* Simple crossfade between the app's top-level screens, using the browser's
   View Transitions API. No overlay, no snapshots of our own: the browser
   captures the old and new screens and crossfades them. Falls back to an
   instant switch where the API is unavailable, and respects reduced motion. */
(function () {
    'use strict';
    const calm = () => document.body.classList.contains('calm') ||
        matchMedia('(prefers-reduced-motion: reduce)').matches;
    function visible() {
        for (const id of ['menu', 'setup', 'profile', 'game']) {
            const el = document.getElementById(id);
            if (el && !el.hidden)
                return el;
        }
        return null;
    }
    /* screen functions are global function declarations, so they live on window and can be wrapped there */
    const w = window;
    function patch(name, target) {
        const orig = w[name];
        if (typeof orig !== 'function')
            return;
        w[name] = function () {
            const from = visible();
            if (!from ||
                from.id === 'game' ||
                from.id === target ||
                calm() ||
                typeof document.startViewTransition !== 'function') {
                return orig.apply(this, arguments);
            }
            const t = document.startViewTransition(() => orig.apply(this, arguments));
            if (t && t.finished)
                t.finished.catch(() => { });
            return t;
        };
    }
    patch('showMenu', 'menu');
    patch('showSetup', 'setup');
    patch('showProfile', 'profile');
})();
