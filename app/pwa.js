"use strict";
/* DRPG: installable app support. Registers the service worker and offers updates without interrupting a match. */
(function () {
    if (!('serviceWorker' in navigator) || !/^https?:$/.test(location.protocol))
        return;
    let reloading = false, hadController = !!navigator.serviceWorker.controller;
    /* the very first install also fires 'controllerchange' (the worker takes control); only a real update should reload the page */
    navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (!hadController) {
            hadController = true;
            return;
        }
        if (reloading)
            return;
        reloading = true;
        location.reload();
    });
    function banner(sw) {
        if (document.getElementById('upd'))
            return;
        const b = document.createElement('div');
        b.id = 'upd';
        b.style.cssText =
            'position:fixed;left:50%;transform:translateX(-50%);bottom:12px;z-index:60;border:1px solid #000;background:#ebebeb;padding:8px 14px;font-size:13px;letter-spacing:1px;display:flex;gap:12px;align-items:center;box-shadow:0 2px 0 #000';
        const t = document.createElement('span'), btn = document.createElement('button');
        btn.style.cssText = 'padding:4px 14px';
        b.append(t, btn);
        document.body.appendChild(b);
        const inMatch = () => typeof online !== 'undefined' &&
            online.on &&
            online.started &&
            !online.ended &&
            typeof game !== 'undefined' &&
            game &&
            !winner();
        const sync = () => {
            const m = inMatch();
            t.textContent = m
                ? 'A new version is ready. Update after your match.'
                : 'A new version is ready.';
            btn.textContent = 'Update now';
            btn.disabled = m;
        };
        sync();
        setInterval(sync, 1500);
        btn.onclick = () => {
            btn.disabled = true;
            if (typeof Load !== 'undefined')
                Load.show('Updating…', { sub: 'The game will reload in a moment', delay: 0 });
            sw.postMessage('skip');
        };
    }
    navigator.serviceWorker
        .register('sw.js')
        .then((reg) => {
        if (reg.waiting && navigator.serviceWorker.controller)
            banner(reg.waiting);
        reg.addEventListener('updatefound', () => {
            const nw = reg.installing;
            if (nw)
                nw.addEventListener('statechange', () => {
                    if (nw.state === 'installed' && navigator.serviceWorker.controller)
                        banner(nw);
                });
        });
        setInterval(() => reg.update().catch(() => { }), 20 * 60 * 1000);
        document.addEventListener('visibilitychange', () => {
            if (!document.hidden)
                reg.update().catch(() => { });
        });
    })
        .catch(() => { });
})();
