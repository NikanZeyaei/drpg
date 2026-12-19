"use strict";
/* DRPG service worker. build.py rewrites the next line in app/sw.js on every build, which is how browsers notice a new version. */
const V = '8c6de2052a';
/* `self` is typed for any worker; this file only ever runs as a service worker */
const sw = self;
const CACHE = 'drpg-' + V;
const CORE = [
    './',
    'index.html',
    'styles.css',
    'logo.svg',
    'engine.js',
    'ui.js',
    'friends.js',
    'fade.js',
    'version.js',
    'config.js',
    'net.js',
    'pwa.js',
    'manifest.webmanifest',
    'icons/icon-192.png',
    'icons/icon-512.png',
    'icons/favicon-32.png',
    'icons/nav-menu.svg',
    'icons/nav-scoreboard.svg',
    'icons/nav-chat.svg',
    'icons/nav-log.svg',
    'icons/versus.svg',
    'icons/btn-default.svg',
    'icons/btn-hover.svg',
    'icons/btn-active.svg',
    'icons/btn-deactive.svg',
    'icons/nav-menu-on.svg',
    'icons/nav-scoreboard-on.svg',
    'icons/nav-chat-on.svg',
    'icons/nav-log-on.svg',
    'icons/btn-red.svg',
    'icons/btn-white.svg',
    'icons/ribbon-gold.svg',
    'icons/ribbon-grey.svg',
    'icons/upg.svg',
    'icons/bar-end.svg',
    'icons/sb-1.svg',
    'icons/sb-2.svg',
    'icons/sb-3.svg',
    'icons/sb-4.svg',
    'icons/sb-5.svg',
    'icons/sb-6.svg',
    'icons/sb-7.svg',
    'dice/one.svg',
    'dice/two.svg',
    'dice/three.svg',
    'dice/four.svg',
    'dice/five.svg',
    'dice/six.svg',
    'dice/one-red.svg',
    'dice/two-red.svg',
    'dice/three-red.svg',
    'dice/four-red.svg',
    'dice/five-red.svg',
    'dice/six-red.svg',
    'status/attack_buff.svg',
    'status/attack_debuff.svg',
    'status/bleeding.svg',
    'status/burn.svg',
    'status/defense_buff.svg',
    'status/defense_debuff.svg',
    'status/extra_roll.svg',
    'status/frozen.svg',
    'status/healing.svg',
    'status/less_roll.svg',
    'status/poisoned.svg',
    'status/sleep.svg',
    'status/stun.svg',
    'bg/sky.png',
    'bg/sea.png',
    'bg/sea-water.png',
    'bg/cloud1.png',
    'bg/cloud2.png',
    'bg/cloud3.png',
    'bg/cloud4.png',
    'bg/cloud5.png',
    'bg/cloud6.png',
    'bg/cloud7.png',
    'heroes/knight.png',
    'heroes/witch.png',
    'heroes/sage.png',
    'heroes/priest.png',
    'heroes/monk.png',
    'heroes/gambler.png',
];
const OPTIONAL = ['Redaction35-Regular.woff2', 'Redaction35-Regular.otf']; // your font files, if they sit next to index.html
sw.addEventListener('install', (e) => {
    e.waitUntil((async () => {
        const c = await caches.open(CACHE);
        await c.addAll(CORE);
        await Promise.all(OPTIONAL.map((u) => c.add(u).catch(() => { })));
        /* no skipWaiting here: the page asks first, so an update never swaps the game files under a running match */
    })());
});
sw.addEventListener('activate', (e) => {
    e.waitUntil((async () => {
        for (const k of await caches.keys())
            if (k.startsWith('drpg-') && k !== CACHE)
                await caches.delete(k);
        await sw.clients.claim();
    })());
});
sw.addEventListener('message', (e) => {
    if (e.data === 'skip')
        sw.skipWaiting();
});
sw.addEventListener('fetch', (e) => {
    const r = e.request;
    if (r.method !== 'GET')
        return;
    const u = new URL(r.url);
    if (u.origin === location.origin) {
        /* network first: while online every player gets the newest files, so everyone runs the same rules. The cache is only the offline fallback. */
        e.respondWith((async () => {
            try {
                const res = await fetch(r, { cache: 'no-cache' });
                if (res.ok) {
                    const c = await caches.open(CACHE);
                    c.put(r, res.clone());
                }
                return res;
            }
            catch (err) {
                return ((await caches.match(r)) ||
                    (r.mode === 'navigate' && (await caches.match('index.html'))) ||
                    Response.error());
            }
        })());
    }
    else if (u.hostname === 'fonts.googleapis.com' || u.hostname === 'fonts.gstatic.com') {
        e.respondWith((async () => {
            const c = await caches.open(CACHE + '-fonts'), hit = await c.match(r);
            const net = fetch(r)
                .then((res) => {
                if (res.ok)
                    c.put(r, res.clone());
                return res;
            })
                .catch(() => hit || Response.error());
            return hit || net;
        })());
    }
    /* everything else (the Supabase API and realtime connection) goes straight to the network, untouched */
});
