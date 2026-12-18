"use strict";
/* DRPG service worker. build.py rewrites the next line in app/sw.js on every build, which is how browsers notice a new version. */
const V = '38726e44e0';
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
    'status/skill-permanent-buff.png',
    'status/frozen.png',
    'status/poison.png',
    'status/extra-roll.png',
    'status/healing.png',
    'status/stun.png',
    'status/buff.png',
    'status/debuff.png',
    'status/defence-debuff.png',
    'status/defence-buff.png',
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
