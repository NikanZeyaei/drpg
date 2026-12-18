"use strict";
/* Friends and room invites (Supabase).
   - usernames are unique (drpg_handles) and claimed on first sign-in
   - adding a friend is a request the other player accepts
   - a friend can invite you to the room they are sitting in; the invite
     appears immediately and is kept for 10 minutes if you were offline
   Requires supabase/upgrade-v4.sql (or a fresh schema.sql). */
(function () {
    'use strict';
    const FR = {
        uid: null,
        handle: null,
        needHandle: false,
        list: [],
        invites: [],
        ch: null,
        err: '',
        msg: '',
        toast: null,
        shown: new Set(),
        timer: 0,
        loading: false,
        queued: 0,
        draft: '',
        addDraft: '',
        adding: false,
    };
    const nameOk = (h) => /^[A-Za-z0-9_]{2,16}$/.test(h || '');
    const now = () => Date.now();
    function frErr(e) {
        const m = String((e && (e.message || e.details)) || e || '');
        if (/PGRST202|does not exist|schema cache|function .*drpg_/i.test(m)) {
            return 'Friends need the database upgrade: run supabase/upgrade-v4.sql in the Supabase SQL Editor, then reload.';
        }
        return m || 'Something went wrong.';
    }
    function frSay(m) {
        FR.msg = m || '';
        if (!document.getElementById('friends').hidden)
            frRender();
    }
    async function frRefresh(_render) {
        if (!AU.user)
            return;
        try {
            const d = await sbClient();
            const r = await d.rpc('drpg_claim_handle', { p_handle: auName() || PROF.name || '' });
            if (r.error)
                throw r.error;
            FR.handle = r.data || null;
            FR.needHandle = !r.data;
            FR.err = '';
            if (FR.handle) {
                const [l, iv] = await Promise.all([d.rpc('drpg_friends_list'), d.rpc('drpg_my_invites')]);
                if (l.error)
                    throw l.error;
                if (iv.error)
                    throw iv.error;
                FR.list = l.data || [];
                const fetched = iv.data || [];
                const extra = FR.invites.filter((x) => !fetched.some((y) => String(y.id) === String(x.id)));
                FR.invites = fetched.concat(extra).filter((x) => new Date(x.expires_at).getTime() > now());
            }
            else {
                FR.list = [];
                FR.invites = [];
            }
        }
        catch (e) {
            FR.err = frErr(e);
        }
        if (!document.getElementById('friends').hidden && AU.user)
            frRender();
        frToastNewest();
    }
    function frQueue() {
        clearTimeout(FR.queued);
        FR.queued = setTimeout(() => frRefresh(true), 200);
    }
    async function frListen(uid) {
        try {
            const d = await sbClient();
            if (FR.ch) {
                try {
                    await d.removeChannel(FR.ch);
                }
                catch (e) { }
            }
            FR.ch = d
                .channel('drpg-friends-' + uid)
                .on('postgres_changes', { event: '*', schema: 'public', table: 'drpg_friends' }, frQueue)
                .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'drpg_invites', filter: 'to_uid=eq.' + uid }, (p) => frOnInvite(p.new))
                .subscribe();
        }
        catch (e) { }
    }
    async function frStart() {
        if (window.MP_TRANSPORT || !SUPABASE_CONFIG.url || !AU.user)
            return;
        const uid = AU.user.id;
        if (FR.uid === uid && FR.ch)
            return;
        if (FR.uid !== uid) {
            FR.handle = null;
            FR.list = [];
            FR.invites = [];
            FR.needHandle = false;
            FR.err = '';
            FR.msg = '';
            FR.shown = new Set();
            FR.toast = null;
        }
        FR.uid = uid;
        await frRefresh(false);
        if (!FR.err && FR.handle)
            await frListen(uid);
        frToastNewest();
    }
    function frStop() {
        if (FR.ch) {
            const c = FR.ch;
            FR.ch = null;
            sbClient()
                .then((d) => d.removeChannel(c))
                .catch(() => { });
        }
        FR.uid = null;
        FR.handle = null;
        FR.needHandle = false;
        FR.list = [];
        FR.invites = [];
        FR.err = '';
        FR.msg = '';
        FR.toast = null;
        clearTimeout(FR.timer);
        const f = document.getElementById('friends');
        if (f)
            f.hidden = true;
        const i = document.getElementById('invite');
        if (i)
            i.hidden = true;
    }
    function frToast(inv) {
        if (!inv || (MP.on && MP.started) || !document.getElementById('friends').hidden)
            return;
        FR.toast = inv;
        const f = document.getElementById('ivFrom'), t = document.getElementById('ivText');
        if (f)
            f.textContent = 'Invite from @' + (inv.from_handle || 'friend');
        if (t)
            t.textContent = 'Room ' + inv.code + ' · valid for 10 minutes';
        document.getElementById('invite').hidden = false;
        clearTimeout(FR.timer);
        FR.timer = setTimeout(() => {
            const el = document.getElementById('invite');
            if (el)
                el.hidden = true;
        }, 15000);
    }
    function frToastNewest() {
        if (!FR.toast || document.getElementById('invite').hidden) {
            const inv = FR.invites.find((x) => !FR.shown.has(String(x.id)) && new Date(x.expires_at).getTime() > now());
            if (inv && !(MP.on && MP.started)) {
                FR.shown.add(String(inv.id));
                frToast(inv);
            }
        }
    }
    function frOnInvite(n) {
        if (!n || !AU.user || String(n.to_uid) !== String(AU.user.id))
            return;
        if (FR.invites.some((x) => String(x.id) === String(n.id)))
            return;
        FR.invites.unshift(n);
        if (!document.getElementById('friends').hidden)
            frRender();
        if (!(MP.on && MP.started)) {
            FR.shown.add(String(n.id));
            frToast(n);
        }
    }
    function row(u, actions) {
        return ('<div class="fr-row"><div class="fr-who"><b>@' +
            esc(u.handle) +
            '</b>' +
            (u.status === 'pending' && !u.incoming ? '<span class="st">request sent</span>' : '') +
            '</div><div class="fr-act">' +
            actions +
            '</div></div>');
    }
    function frRender() {
        const b = document.getElementById('frBody');
        if (!b)
            return;
        if (!AU.user) {
            b.innerHTML =
                '<p>Friends need an account. Play online, then come back here.</p><div class="btns"><button class="go" onclick="frLogin()">Log in / register</button></div>';
            return;
        }
        if (window.MP_TRANSPORT || !SUPABASE_CONFIG.url) {
            b.innerHTML =
                '<p class="fr-note">Friends need online play to be set up (Supabase). See Play online for the one-time setup.</p>';
            return;
        }
        if (FR.err) {
            b.innerHTML =
                '<p class="fr-msg">' +
                    esc(FR.err) +
                    '</p><div class="btns"><button onclick="frRetry()">Try again</button></div>';
            return;
        }
        if (FR.needHandle) {
            b.innerHTML =
                '<p>Pick a username so friends can add you. It is shown to them; 2&ndash;16 letters, numbers or underscores.</p>' +
                    '<div class="fr-add"><input id="frHandle" maxlength="16" value="' +
                    esc(FR.draft || auName() || '') +
                    '" placeholder="username" onkeydown="if(event.key===\'Enter\')frSaveHandle()"><button class="go" onclick="frSaveHandle()">Save username</button></div>' +
                    (FR.msg ? '<p class="fr-msg" role="status">' + esc(FR.msg) + '</p>' : '');
            return;
        }
        const room = MP.on && !MP.started ? MP.code : '';
        const inv = FR.invites.filter((x) => new Date(x.expires_at).getTime() > now());
        const req = FR.list.filter((x) => x.status === 'pending' && x.incoming);
        const out = FR.list.filter((x) => x.status === 'pending' && !x.incoming);
        const friends = FR.list.filter((x) => x.status === 'accepted');
        let h = '<p class="fr-note">You are <b>@' +
            esc(FR.handle) +
            '</b>.</p>' +
            '<div class="fr-add"><input id="frName" maxlength="17" placeholder="Add by @username" value="' +
            esc(FR.addDraft || '') +
            '" onkeydown="if(event.key===\'Enter\')frAdd()"><button id="frAddBtn" class="go" onclick="frAdd()"' +
            (FR.adding ? ' disabled' : '') +
            '>' +
            (FR.adding ? 'Sending…' : 'Add friend') +
            '</button></div>' +
            '<p class="fr-note">Use the @username shown under your friend’s Friends heading; with or without the @ is fine.</p>' +
            (FR.msg ? '<p class="fr-msg" role="status">' + esc(FR.msg) + '</p>' : '');
        if (inv.length) {
            h += '<h3>Invites</h3>';
            for (const i of inv) {
                h +=
                    '<div class="fr-invite"><b>@' +
                        esc(i.from_handle) +
                        '</b> invited you to room <b>' +
                        esc(i.code) +
                        '</b>' +
                        '<div class="btns" style="margin-top:6px"><button class="go" onclick="frJoin(\'' +
                        String(i.id) +
                        '\')">Join</button><button onclick="frDismiss(\'' +
                        String(i.id) +
                        '\')">Dismiss</button></div></div>';
            }
        }
        h += '<h3>Requests</h3>';
        if (!req.length && !out.length)
            h += '<p class="fr-note">No pending requests.</p>';
        for (const u of req)
            h += row(u, '<button class="go" onclick="frAnswer(\'' +
                u.uid +
                '\',true)">Accept</button><button onclick="frAnswer(\'' +
                u.uid +
                '\',false)">Decline</button>');
        for (const u of out)
            h += row(u, '<button onclick="frRemove(\'' + u.uid + '\')">Cancel</button>');
        h += '<h3>Friends</h3>';
        if (!friends.length)
            h += '<p class="fr-note">No friends yet. Add someone by their username.</p>';
        for (const u of friends) {
            h += row(u, (room
                ? '<button class="go" onclick="frInvite(\'' + u.uid + '\')">Invite</button>'
                : '<button disabled title="Create a room first">Invite</button>') +
                '<button onclick="frRemove(\'' +
                u.uid +
                '\')">Remove</button>');
        }
        h +=
            '<p class="fr-note">' +
                (room
                    ? 'You are in room <b>' + esc(room) + '</b>. Invites send this code.'
                    : 'Create a room first, then invite friends.') +
                '</p>';
        b.innerHTML = h;
    }
    async function frAdd() {
        if (FR.adding)
            return;
        const el = document.getElementById('frName');
        const raw = ((el && el.value) || '').trim();
        const name = raw.replace(/^@+/, '').trim();
        FR.addDraft = raw;
        if (!name)
            return frSay('Enter your friend’s username (the @name on their Friends screen).');
        if (!nameOk(name))
            return frSay('Username: 2-16 letters, numbers or underscores (the @ is optional).');
        FR.adding = true;
        frSay('Sending request to @' + name + '…');
        try {
            const d = await sbClient();
            const r = await d.rpc('drpg_friend_request', { p_handle: name });
            if (r.error)
                throw r.error;
            const map = {
                sent: 'Request sent to @' + name + '.',
                not_found: 'No player with @' + name + ' — check the exact username on their Friends screen.',
                self: 'That is you.',
                friends: 'You are already friends.',
                pending: 'You already sent that request.',
                incoming: 'They already sent you a request — accept it below.',
            };
            if (r.data === 'sent')
                FR.addDraft = '';
            frSay(map[r.data] || 'Could not send the request.');
            frRefresh(true);
        }
        catch (e) {
            console.error('friend request failed', e);
            frSay(frErr(e));
        }
        finally {
            FR.adding = false;
            if (!document.getElementById('friends').hidden)
                frRender();
        }
    }
    async function frAnswer(uid, ok) {
        try {
            const d = await sbClient();
            const r = await d.rpc('drpg_friend_answer', { p_uid: uid, p_accept: !!ok });
            if (r.error)
                throw r.error;
            frSay(ok ? 'Friend added.' : 'Request declined.');
            frRefresh(true);
        }
        catch (e) {
            frSay(frErr(e));
        }
    }
    async function frRemove(uid) {
        try {
            const d = await sbClient();
            const r = await d.rpc('drpg_friend_remove', { p_uid: uid });
            if (r.error)
                throw r.error;
            frSay('Removed.');
            frRefresh(true);
        }
        catch (e) {
            frSay(frErr(e));
        }
    }
    async function frInvite(uid) {
        if (!MP.on || MP.started)
            return frSay('Create a room first.');
        try {
            const d = await sbClient();
            const r = await d.rpc('drpg_invite_friend', { p_uid: uid, p_code: MP.code });
            if (r.error)
                throw r.error;
            const map = {
                sent: 'Invite sent. It stays for 10 minutes.',
                not_friends: 'They are not on your friends list.',
                no_room: 'That room has closed.',
                not_in_room: 'You are not sitting in that room.',
                bad_code: 'That room code is not valid.',
            };
            frSay(map[r.data] || 'Could not send the invite.');
        }
        catch (e) {
            frSay(frErr(e));
        }
    }
    async function frSaveHandle() {
        const el = document.getElementById('frHandle');
        const h = ((el && el.value) || '').trim();
        FR.draft = h;
        if (!nameOk(h))
            return frSay('Username: 2-16 letters, numbers or underscores.');
        try {
            const d = await sbClient();
            const r = await d.rpc('drpg_claim_handle', { p_handle: h });
            if (r.error)
                throw r.error;
            if (!r.data)
                return frSay('That username is taken. Choose another.');
            const oldName = auName();
            FR.handle = r.data;
            FR.needHandle = false;
            FR.draft = '';
            try {
                await d.auth.updateUser({ data: { username: FR.handle } });
            }
            catch (e) { }
            PROF.name = FR.handle;
            if (typeof S !== 'undefined' && S.pn && S.pn.A && S.pn.A[0] === oldName)
                S.pn.A[0] = FR.handle;
            try {
                saveProf();
            }
            catch (e) { }
            if (typeof cloudQueue === 'function')
                cloudQueue();
            if (typeof menuUser === 'function')
                menuUser();
            if (typeof drawProfile === 'function' && !document.getElementById('profile').hidden)
                drawProfile();
            frSay('You are @' + FR.handle + '.');
            frRefresh(true);
            if (!FR.ch)
                frStart();
        }
        catch (e) {
            frSay(frErr(e));
        }
    }
    async function frDelete(id) {
        try {
            const d = await sbClient();
            await d.from('drpg_invites').delete().eq('id', id);
        }
        catch (e) { }
        FR.invites = FR.invites.filter((x) => String(x.id) !== String(id));
        if (FR.toast && String(FR.toast.id) === String(id))
            FR.toast = null;
    }
    async function frJoin(id) {
        const inv = id ? FR.invites.find((x) => String(x.id) === String(id)) : FR.toast;
        if (!inv)
            return;
        const code = inv.code;
        await frDelete(inv.id);
        const box = document.getElementById('invite');
        if (box)
            box.hidden = true;
        clearTimeout(FR.timer);
        document.getElementById('friends').hidden = true;
        mpJoinCode(code);
    }
    async function frDismiss(id) {
        await frDelete(id);
        frRefresh(true);
    }
    function frLater() {
        document.getElementById('invite').hidden = true;
        clearTimeout(FR.timer);
    }
    async function frOpen() {
        const m = document.getElementById('friends');
        m.hidden = false;
        const box = document.getElementById('invite');
        if (box)
            box.hidden = true;
        clearTimeout(FR.timer);
        document.getElementById('frBody').innerHTML = '<p class="st">Loading…</p>';
        try {
            await auInit();
        }
        catch (e) { }
        if (AU.user) {
            await frStart();
            await frRefresh(false);
        }
        frRender();
    }
    function frLogin() {
        document.getElementById('friends').hidden = true;
        mpOpen();
    }
    async function frRetry() {
        FR.err = '';
        await frRefresh(true);
        if (AU.user && !FR.err && FR.handle && !FR.ch)
            frStart();
    }
    /* expose the inline-handler API */
    window.frOpen = frOpen;
    window.frAdd = frAdd;
    window.frAnswer = frAnswer;
    window.frRemove = frRemove;
    window.frInvite = frInvite;
    window.frSaveHandle = frSaveHandle;
    window.frJoin = frJoin;
    window.frDismiss = frDismiss;
    window.frLater = frLater;
    window.frLogin = frLogin;
    window.frRetry = frRetry;
    window.frJoinInvite = () => frJoin();
    if (SUPABASE_CONFIG.url && !window.MP_TRANSPORT) {
        sbClient()
            .then((d) => d.auth.onAuthStateChange((_e, s) => {
            setTimeout(() => {
                if (s && s.user)
                    frStart();
                else
                    frStop();
            }, 0);
        }))
            .catch(() => { });
        setTimeout(() => {
            if (AU.user)
                frStart();
        }, 1200);
    }
})();
