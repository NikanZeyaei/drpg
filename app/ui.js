"use strict";
/* DRPG screen code: menus, arena, profile, setup. The rules live in engine.js; online play lives in net.js. */
/* ---- loading helpers: busy buttons, a delayed full-screen overlay, skeleton blocks ---- */
const Load = (() => {
    let timer;
    const el = () => document.getElementById('loading');
    const row = (w, cls = 't') => `<span class="sk ${cls}" style="width:${w}"></span>`;
    const sk = {
        tiles: (n = 6) => `<div class="ptiles skel" aria-hidden="true">${Array.from({ length: n }, () => `<div class=pt>${row('42%', 'h')}${row('72%')}</div>`).join('')}</div>`,
        form: () => `<div class=skel aria-hidden="true">${row('88%')}${row('64%')}<span class="sk btn" style="margin-top:18px"></span><span class="sk btn"></span></div>`,
        stage: () => `<div class=skel aria-hidden="true"><div style="display:flex;gap:10px"><span class="sk" style="width:50%;height:56px"></span><span class="sk" style="width:50%;height:56px"></span></div><span class="sk box" style="margin-top:10px"></span>${row('82%')}${row('58%')}</div>`,
    };
    /* the overlay only appears if the wait lasts longer than `delay` ms, so quick actions never flash it */
    function show(msg, o = {}) {
        clearTimeout(timer);
        timer = setTimeout(() => {
            const e = el();
            if (!e)
                return;
            e.querySelector('.lmsg').textContent = msg || '';
            e.querySelector('.lsub').textContent = o.sub || '';
            e.querySelector('.lsk').innerHTML = o.skel ? sk[o.skel]() : '';
            e.hidden = false;
            e.setAttribute('aria-busy', 'true');
        }, o.delay === undefined ? 180 : o.delay);
    }
    function hide() {
        clearTimeout(timer);
        const e = el();
        if (e) {
            e.hidden = true;
            e.removeAttribute('aria-busy');
        }
    }
    /* a button shows the die spinner and a short label while its action runs */
    function busy(b, on, label) {
        if (!b)
            return;
        if (on) {
            if (b.dataset.l === undefined)
                b.dataset.l = b.innerHTML;
            b.innerHTML = '<span class=spin></span> ' + esc(label || '');
            b.disabled = true;
            b.classList.add('busy');
            b.setAttribute('aria-busy', 'true');
        }
        else if (b.dataset.l !== undefined) {
            b.innerHTML = b.dataset.l;
            delete b.dataset.l;
            b.disabled = false;
            b.classList.remove('busy');
            b.removeAttribute('aria-busy');
        }
    }
    async function run(msg, o, fn) {
        show(msg, o);
        try {
            return await fn();
        }
        finally {
            if (!window.FF)
                hide();
        }
    } /* a match being restored keeps its own overlay */
    function ready() {
        const b = document.getElementById('boot');
        if (!b)
            return;
        const rm = () => {
            if (b.parentNode)
                b.remove();
        };
        b.addEventListener('transitionend', rm, { once: true });
        b.classList.add('done');
        setTimeout(rm, 1500);
        if (matchMedia('(prefers-reduced-motion: reduce)').matches)
            rm();
    }
    return { sk, show, hide, busy, run, ready };
})();
let screenEpoch = 0;
/** querySelector shorthand for elements the page always has (index.html, or the screen being
    drawn), so the result is typed as found. Where an element may be missing, keep the null check
    (or use document.querySelector, typed `| null`). Defaults to HTMLInputElement because most
    lookups read .value/.disabled/.hidden. */
const $ = (s) => document.querySelector(s), sleep = (ms) => {
    const e = screenEpoch;
    return new Promise((r) => setTimeout(() => {
        if (e === screenEpoch)
            r();
    }, window.FF ? 0 : ms));
};
function log(m) {
    const l = $('#log'), d = document.createElement('div');
    d.innerHTML = m;
    l.appendChild(d);
    l.scrollTop = l.scrollHeight;
}
const DICEWORD = {
    1: 'one',
    2: 'two',
    3: 'three',
    4: 'four',
    5: 'five',
    6: 'six',
};
let ROLL = null;
let SHOWHELP = false;
function dieHtml(v, red = false, delay = 0) {
    return v < 1 || v > 6
        ? `<span class=d>${v}</span>`
        : `<img class="die${red ? ' red' : ''}" style="animation-delay:${delay}ms" src="dice/${DICEWORD[v] || 'one'}${red ? '-red' : ''}.svg" alt="${v}" draggable="false">`;
}
function renderRoll() {
    const st = document.querySelector('#stage');
    if (!st)
        return;
    st.classList.remove('out');
    st.innerHTML = !ROLL ? '' : ROLL.generic ? genericCardHtml(ROLL) : attackCardHtml(ROLL);
}
function genericCardHtml(r) {
    return `<div class="rcard gen"><div class=rgenhead>${esc(r.label || '')}</div><div class="rdice gen">${(r.vals || []).map((v) => dieHtml(v, false)).join('')}</div>${r.note ? `<div class=rgennote>${r.note}</div>` : ''}</div>`;
}
function attackCardHtml(r) {
    const a = r.atk, d = r.def, o = r.outcome;
    const mods = (r.mods || [])
        .slice(0, 4)
        .map(([n, v]) => `<div class=rmod style="color:${v < 0 ? '#F24956' : '#00D22E'}">${v > 0 ? '+' : ''}${v} ${esc(n)}</div>`)
        .join('');
    const dice = (r.rolls || []).map((v, i) => dieHtml(v, i > 0, i * 95)).join('');
    return `<div class=rcard><div class=rtop><span class="rlab left">Attack</span><div class="rwho atk"><b>${esc(a.hero)}</b><small>${esc(a.pname)}</small></div><div class="rwho def"><b>${esc(d.hero)}</b><small>${esc(d.pname)}</small></div><span class="rlab right">Defense</span></div>
 <div class="rdice atk">${dice}</div><div class="rdice def">${r.defRoll != null ? dieHtml(r.defRoll, false) : ''}</div>
 <div class=rmods>${mods}</div>
 <div class=rmath><span class=rnum>${r.tot}</span><span class=rx>×</span><span class=rnum>${r.defDone ? (r.defRoll ?? '—') : '?'}</span></div>
 <div class="rbanner${o ? ' show' : ''}"><span class=rout>${o ? esc(o.label) : ''}</span>${o ? `<b class=rval>${o.val}</b>` : ''}</div></div>`;
}
async function show(label, vals, note = '', ctx) {
    SFX.play('roll');
    log(` ${label}: ${vals.join(', ')} ${note}`);
    if (ctx && ctx.kind === 'attack' && ctx.u && ctx.t) {
        ROLL = {
            atk: ctx.u,
            def: ctx.t,
            rolls: ctx.rolls || vals,
            mods: ctx.mods || [],
            note: ctx.note || note,
            tot: ctx.tot,
            defRoll: null,
            defDone: false,
            outcome: null,
        };
        renderRoll();
    }
    else if (ctx && ctx.kind === 'defense' && ctx.atk && ctx.u) {
        if (!ROLL || !ROLL.atk || ROLL.atk.id !== ctx.atk.id || !ROLL.def || ROLL.def.id !== ctx.u.id) {
            ROLL = {
                atk: ctx.atk,
                def: ctx.u,
                rolls: [],
                mods: [],
                tot: ctx.tot,
                defRoll: null,
                defDone: false,
                outcome: null,
            };
        }
        const r = ctx.roll || 0, t = ctx.tot || 0;
        ROLL.defRoll = r;
        ROLL.defDone = true;
        ROLL.outcome =
            r === 6
                ? { label: 'Reflected', val: t }
                : r >= 4
                    ? { label: 'Half Damage', val: Math.ceil(t / 2) }
                    : { label: 'Full Damage', val: t };
        renderRoll();
    }
    else {
        ROLL = { generic: true, label, vals, note };
        renderRoll();
    }
    await sleep(650);
}
function rollNoDefense(atk, def, tot) {
    if (!ROLL || !ROLL.atk || ROLL.atk.id !== atk.id || !ROLL.def || ROLL.def.id !== def.id)
        return;
    ROLL.defDone = true;
    ROLL.defRoll = null;
    ROLL.outcome = { label: 'Full Damage', val: tot };
    renderRoll();
}
function stageReset() {
    const e = document.querySelector('#stage');
    if (e) {
        e.innerHTML = '';
        e.classList.remove('out');
    }
    ROLL = null;
}
function afterRun() {
    toPanel();
    const sid = game.sid;
    setTimeout(() => {
        if (game && game.sid === sid)
            closeStage();
    }, 1500);
}
function onSpawn(m, o) {
    const w = document.createElement('div');
    w.className = 'cell';
    w.dataset.cid = String(m.id);
    w.innerHTML = `<div class="sp ${o.team}" data-id="${m.id}" onclick="clickCard(${m.id})"><div class=tg>Skeleton</div><div class=sb><i></i></div>${fig('Skeleton')}<div class="refl" aria-hidden="true">${fig('Skeleton')}</div><div class=stx></div></div>`;
    $('#arena').appendChild(w);
    layoutStage();
}
function openGuide() {
    $('#gdBody').innerHTML = `<h2>Player guide</h2>
<h3>Goal</h3><ul><li><b>Elimination:</b> knock out every hero on the other team. The last team standing wins.</li>
<li><b>Deathmatch:</b> every hero respawns after dying, staying down one turn longer each time. Each kill is 1 point for the killer's team. The first team to the kill goal wins.</li></ul>
<h3>Game modes</h3><ul><li><b>Elimination:</b> last team standing.</li><li><b>Deathmatch:</b> heroes respawn, first team to the kill goal wins.</li><li><b>Protect the King:</b> each team crowns one hero. If your King dies, you lose, even if the rest of your team is alive. A crown marks the King.</li><li><b>Crown:</b> one hero holds the Crown and scores a point for its team at the start of each of its turns. Killing the holder takes the Crown. Heroes respawn, and the first team to the goal wins.</li><li><b>Free-for-all:</b> 3 or 4 players, one hero each, last one standing wins.</li></ul>
<h3>Battlefield</h3><ul><li>The compact hex arena is generated each match from random elevation, moisture and temperature, so it reads like real terrain: lakes and swamps in the lows with wetlands on their shores, forests where it is wet, sparse trees and grass where it is drier, and rock (snow-capped when cold) on high ground, deserts with desert hills and ruins in hot dry climates, and farmland around a random settlement.</li><li>Heroes and summoned skeletons can never stand on water, including swamp water. Wetlands are damp ground and can be stood on.</li></ul>
<h3>Setting up</h3><ul><li>Choose the team size and mode, name both teams, and give each player a name.</li><li>Tap a slot to open the hero picker. A team cannot use the same hero twice, but the other team can.</li><li>Use Skill trees to read every hero's passive, skills and upgrades before choosing.</li></ul>
<h3>Your turn</h3><ul><li>Pick <b>Basic Attack</b>, one of the two <b>skills</b>, or <b>Skip Turn</b>. Skills cost MP, and you regain 1 MP at the start of every turn.</li>
<li>Pick the action, then tap a highlighted hero as the target. Some skills need no target, and Spear Dance takes two.</li><li>Teams alternate turns, one hero at a time, in slot order.</li></ul>
<h3>Dice</h3><ul><li><b>Attack:</b> roll a d6 for damage. A 6 gives a bonus roll that adds on, and it can chain.</li>
<li><b>Defense:</b> the target rolls too. 1 to 3 blocks nothing, 4 to 5 halves the damage, and a 6 reflects the full damage back at the attacker.</li>
<li>A stunned, transformed or Nirvana target cannot defend.</li><li>The popup shows attack, defense and result in order, and every roll is also written in the log.</li></ul>
<h3>Status effects</h3><ul><li><b>Stun:</b> skip your turns and cannot defend. Monk cannot be stunned.</li><li><b>Poison:</b> 2 damage at the start of each of your turns. It ignores shields and damage reduction. Healing Hands cleanses it.</li>
<li><b>Doll:</b> a transformed hero has 10 HP, 0 MP and cannot act or defend for a turn.</li><li><b>Nirvana:</b> invulnerable while it lasts.</li><li><b>Protected:</b> the next hit is halved. Angel and Cleansiness Bubble block all status ailments.</li>
<li>Shown as small pills on each card. Hover a card for its passive and full stats.</li></ul>
<h3>XP and upgrades</h3><ul><li>You earn XP for damage dealt (1 per HP), healing (1 per HP), kills (5) and assists (2).</li><li>Every time the XP bar fills you gain an upgrade point, shown as an <b>Upgrade</b> pill. Spend it in the Skill tree on your own turn. It is free and does not use your action.</li>
<li>Each skill goes up to level 3. Every level lowers its MP cost by 1 and makes it stronger.</li><li>An <b>assist</b> is damaging or stunning an enemy that later dies, or helping the hero who gets the kill.</li></ul>
<h3>Reading a card</h3>
<div class=lg>${ico('hp')} Health. The bar and number show current and maximum HP.</div><div class=lg>${ico('mp')} Mana for skills.</div><div class=lg>${ico('sh')} The Knight's shield. Hits break it instead of hurting HP.</div>
<div class=lg>${ico('death')} Deaths so far, and the dead or respawning marker.</div><div class=lg>${ico('r1')} 2 to 3 skill upgrades on this hero.</div><div class=lg>${ico('r2')} 4 or more skill upgrades.</div><div class=lg>${ico('buff')} A buff: a helpful effect on that hero.</div><div class=lg>${ico('upg')} An upgrade point is ready to spend.</div><div class=lg>${ico('mvp')} The match MVP, picked from all heroes by points.</div><div class=lg>${ico('debuff')} A debuff: a harmful effect such as stun, poison or doll.</div>
<ul><li>The thin line at the bottom of a card is progress to the next upgrade point.</li></ul>
<h3>Scoreboard and MVP</h3><ul><li>The banner at the top shows each team's score. Tables below list every hero's kills, deaths, assists, damage dealt, healing, damage taken, XP and skill levels.</li>
<li>When the game ends the MVP is the highest scorer in the whole match, from either team: kills x5 + assists x2 + damage dealt x0.5 + healing x0.5 + damage taken x0.25 - deaths x2.</li></ul>`;
    $('#guide').hidden = false;
}
const FIGURE_SVG = '<circle cx="16" cy="9" r="5"/><path d="M10 16h12l2 12H8z"/><path d="M12 28v10M20 28v10"/>';
const HERO_PROPS = {
    Knight: '<path d="M27 8v22M24.5 12h5"/><path class=f d="M3 17h8v6l-4 4-4-4z"/>',
    Berserker: '<path d="M27 8v28"/><path class=f d="M27 8l-7-1v8l7-1z"/>',
    Monk: '<path d="M27 4v34M11 8h10"/>',
    Priest: '<path d="M27 18v20M23 11h8M27 5v14"/>',
    Mage: '<path class=f d="M10 5l6-13 6 13z"/><path d="M27 6v32"/>',
    Skeleton: '<circle class=f cx="14" cy="9" r="1.2"/><circle class=f cx="18" cy="9" r="1.2"/><path d="M13 13h6"/>',
    Pixie: '<path d="M10 17l-8-7 2 11zM22 17l8-7-2 11z"/>',
    Rogue: '<path d="M11 8h10"/><path class=f d="M28 18l-1.5 10h3z"/>',
    Bard: '<ellipse cx="26" cy="26" rx="4" ry="5"/><path d="M26 21V9"/>',
    Werewolf: '<path class=f d="M11 5l-3-8 6 4zM21 5l3-8-6 4z"/><path d="M8 28l-2 4M24 28l2 4"/>',
    Kraken: '<path d="M9 28q-4 6 0 11M13 28q-2 6 0 11M19 28q2 6 0 11M23 28q4 6 0 11"/>',
    Witch: '<path class=f d="M9 5h14l-7-13z"/><path d="M6 5h20"/>',
    Angel: '<ellipse cx="16" cy="-1" rx="6" ry="1.6"/><path d="M10 17l-9-6 2 11zM22 17l9-6-2 11z"/>',
    Spearman: '<path d="M27 -4v42"/><path class=f d="M27 -8l-2.5 6h5z"/>',
    Chemist: '<path class=f d="M24 24h5l2 9h-9z"/><path d="M25.5 20h2v4h-2z"/>',
    Goblin: '<path class=f d="M11 6l-5-2 4 5zM21 6l5-2-4 5z"/><path d="M27 16v18"/><path class=f d="M25 12h4v6h-4z"/>',
    Thief: '<path class=f d="M10 9a6 6 0 0 1 12 0z"/><path d="M27 18l-1 9M25 18h4"/>',
    Paladin: '<path class=f d="M3 15h9v7l-4.5 5-4.5-5z"/><path d="M27 6v30M23 10h8"/>',
    Sage: '<ellipse cx="27" cy="22" rx="4" ry="2.5"/><circle class=f cx="27" cy="22" r="1.2"/><path d="M27 12v8"/>',
    Necromancer: '<path class=f d="M10 9a6 6 0 0 1 12 0z"/><path d="M27 8v30"/><circle cx="27" cy="5" r="3"/>',
    Hunter: '<path class=f d="M10 9a6 6 0 0 1 12 0z"/><path d="M27 12v20"/><path class=f d="M27 6l-3 6h6z"/>',
    Imp: '<path class=f d="M11 5l-2-6 4 3zM21 5l2-6-4 3z"/><path d="M8 26q-6 0-6 8"/>',
    Pirate: '<path class=f d="M9 6h14l-3-6h-8z"/><path d="M27 12l-1 22M24 16h6"/>',
    Dragon: '<path class=f d="M11 5l-3-7 6 4zM21 5l3-7-6 4z"/><path d="M10 17l-10-9 3 13zM22 17l10-9-3 13z"/><path d="M12 32q-6 3-10 10"/>',
    Cleric: '<ellipse cx="16" cy="-1" rx="6" ry="1.6"/><path d="M27 8v30M24 12h6"/>',
    Sorcerer: '<path class=f d="M11 5l2-5 3 4 3-4 2 5z"/><circle cx="27" cy="6" r="3.5"/><path d="M27 10v28"/>',
    Archer: '<path d="M26 4q10 16 0 32M26 4v32M12 20h14"/>',
    Blacksmith: '<path d="M27 10v28"/><path class=f d="M22 6h10v7H22z"/><path d="M12 18v10h8V18"/>',
    Gambler: '<path class=f d="M11 5h10v-9H11z"/><path d="M9 5h14"/><rect x="24" y="22" width="6" height="6"/>',
};
HERO_PROPS.Minion = HERO_PROPS.Skeleton;
/* heroes with sprite art: image files, or for the Mage an animated pixel sprite (2 frames); every other hero is drawn as an SVG figure */
const MAGE_GIF = 'data:image/gif;base64,R0lGODlhKgAyAIEAAAAAAAAAAP///wAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQJMgABACwAAAAAKgAyAAAI/wAFCBQQoKDBgwgTKlxYcCBBhhAjMnToUKLFiRQFXtyoMGNGjhc9UgQJUuRHkhhNDkQZUaVIlgddeoQZQKbMhitb2lSJU2PKnS5DAr25cahAAEiTxhzZ0WhSpQZPLpX5tCrUnjmnurRqVatPrwO5JnX4FGxCkWKRkr1ak2nFAGm5Hq2qtS7cuFXnlo2aVSHevwDsLgSMV7BfwmnPPhyMWKxiiI0dI3ybMDJXxV8RWu46ue/BzXQ7Z/4Mmi1WxqUDi15sMDVnyppd74VdULZY2ndt5+2r+7YApKR77wbeWvhw1bWNP51b2ThO1L2fR/xLVDpkvNXbSqRaWLtF7nGtMw8UPvqw7vLBe6MvTp51wYAAIfkECTIAAAAsAAAAACoAMgCBAAAAAAAA////AAAACP8AAQgcSLCgwYMIEypcyNCggIcCGkpcCDHixIsIK1bEiFEjRI4cPXoESVHkRpINTY5E6VDlSZYtXa5kKVMkzZoyBb5MiDMngJ0xe/qcOVAoTp0aMxoVEKCpU4JEoS51+rRo0oI9qWqtihToT5xbt0r1ajKs04pUx1oMitZsgLZN1coF4DbsQ7FWH86tu/Wu1rkI+QoO0FLhYL6FEx6uGzTwYrONDz6GjPWj5Ml4ARfEnDnv2s2c01bWezl0XM+GTZ/u+pmgarxeBb7++5W069l2Ww/Endsgb7N+b//WGnz3cOJMCRs/fja57+NIHQ+PvlBwTeoMrQ/V/bzmYduK38oM/M59+W/wz4ejBxAQADs=';
const SPRITES = {
    Knight: { u: 'heroes/knight.png', w: 40, h: 48 },
    Mage: { u: MAGE_GIF, w: 42 },
    Witch: { u: 'heroes/witch.png', w: 40, h: 48 },
    Sage: { u: 'heroes/sage.png', w: 40, h: 48 },
    Priest: { u: 'heroes/priest.png', w: 40, h: 48 },
    Monk: { u: 'heroes/monk.png', w: 40, h: 48 },
    Gambler: { u: 'heroes/gambler.png', w: 40, h: 48 },
};
/* status badges: the small icons in the top-right corner of each model. The name is the tooltip/accessible label. */
const STATUS_ICON = {
    perma: ['status/attack_buff.svg', 'Permanent buff'],
    frozen: ['status/frozen.svg', 'Frozen'],
    poison: ['status/poisoned.svg', 'Poisoned'],
    extra: ['status/extra_roll.svg', 'Extra roll'],
    healing: ['status/healing.svg', 'Healing'],
    stun: ['status/stun.svg', 'Stunned'],
    buff: ['status/attack_buff.svg', 'Attack buff'],
    debuff: ['status/attack_debuff.svg', 'Attack debuff'],
    defdown: ['status/defense_debuff.svg', 'Defence debuff'],
    defup: ['status/defense_buff.svg', 'Defence buff'],
    less: ['status/less_roll.svg', 'Reduced roll'],
    burn: ['status/burn.svg', 'Burning'],
    bleed: ['status/bleeding.svg', 'Bleeding'],
    sleep: ['status/sleep.svg', 'Asleep'],
};
function statusHtml(u) {
    if (!u || !u.alive)
        return '';
    const m = new Map(), add = (k, n) => {
        const a = m.get(k) || [];
        if (!a.includes(n))
            a.push(n);
        m.set(k, a);
    };
    if (u.frozen > 0)
        add('frozen', 'Frozen' + (u.frozen > 1 ? ' (' + u.frozen + ' turns)' : ''));
    else if (u.stun > 0)
        add('stun', 'Stunned' + (u.stun > 1 ? ' (' + u.stun + ' turns)' : ''));
    if (u.poison > 0)
        add('poison', 'Poisoned' + (u.poison > 1 ? ' (' + u.poison + ' turns)' : ''));
    if (u.doll)
        add('debuff', 'Transformed');
    if (u.sil && u.sil.n > 0) {
        const sn = HEROES[u.hero] && HEROES[u.hero].s && HEROES[u.hero].s[u.sil.i]
            ? HEROES[u.hero].s[u.sil.i][0]
            : '';
        add('debuff', 'Silenced' + (sn ? ' (' + sn + ')' : '') + (u.sil.n > 1 ? ' (' + u.sil.n + ' turns)' : ''));
    }
    if (u.halfT > 0)
        add('less', 'Damage halved' + (u.halfT > 1 ? ' (' + u.halfT + ' turns)' : ''));
    if (u.capT > 0)
        add('less', 'Damage capped' + (u.capT > 1 ? ' (' + u.capT + ' turns)' : ''));
    if (u.intim > 0)
        add('defdown', 'Intimidated' + (u.intim > 1 ? ' (' + u.intim + ' turns)' : ''));
    if (u.boosts && u.boosts.length)
        add('buff', '+' +
            u.boosts.reduce((n, b) => n + (+b.v || 0), 0) +
            ' damage (' +
            Math.max(...u.boosts.map((b) => b.t | 0)) +
            ' turns)');
    if (u.nextDouble)
        add('extra', 'Acts twice next turn');
    if (u.extra > 0)
        add('extra', 'Extra action' + (u.extra > 1 ? ' ×' + u.extra : ''));
    if (u.moon > 0)
        add('buff', 'Invisible (' + u.moon + ' turn' + (u.moon > 1 ? 's' : '') + ')');
    if (u.hero === 'Hunter' && u.fire > 0)
        add('burn', 'On fire ×' + (1 + u.fire));
    if (u.hero === 'Pixie' && u.nimble)
        add('buff', 'Nimble');
    if (+u.prot > 0)
        add('defup', 'Protected' + (+u.prot > 1 ? ' ×' + u.prot : ''));
    if (u.meloT > 0)
        add('defup', 'Less damage' + (u.meloT > 1 ? ' (' + u.meloT + ' turns)' : ''));
    if (u.bait > 0)
        add('defup', 'Bait' + (u.bait > 1 ? ' (' + u.bait + ' turns)' : ''));
    if (u.clean > 0)
        add('defup', 'Ailment-proof' + (u.clean > 1 ? ' (' + u.clean + ' turns)' : ''));
    if (u.nirv > 0)
        add('defup', 'Nirvana' + (u.nirv > 1 ? ' (' + u.nirv + ' turns)' : ''));
    if (u.beacon && u.beacon.length)
        add('healing', 'Beacon (' + (u.beacon[0] || 0) + '/turn)');
    if (typeof game !== 'undefined' &&
        game &&
        game.units.some((x) => x !== u && x.alive && x.team === u.team && x.hero === 'Priest'))
        add('healing', 'Healing aura');
    if (+u.triple > 0)
        add('extra', 'Triple roll' + (+u.triple > 1 ? ' (' + u.triple + ' attacks)' : ''));
    if (u.hero === 'Thief' && u.fast)
        add('extra', 'Extra roll');
    if (u.hero === 'Rogue' && u.kills > 0)
        add('perma', 'Bloodsport +' + 2 * u.kills);
    if (u.hero === 'Pirate' && u.sd > 0)
        add('perma', 'Sea Dog +' + u.sd);
    if (u.hero === 'Berserker' && u.rage > 0)
        add('perma', 'Rage +' + u.rage);
    if (u.hero === 'Cleric' && u.assists > 0)
        add('perma', 'Halo');
    if (u.perm)
        add('perma', 'Permanent');
    return [...m]
        .map(([k, a]) => {
        const [src, label] = STATUS_ICON[k], detail = a.join(' · '), title = detail.toLowerCase().includes(label.toLowerCase()) ? detail : label + ': ' + detail;
        return `<span class="st ${k}" data-status="${k}" data-tip="${esc(title)}" title="${esc(title)}" aria-label="${esc(title)}"><img src="${src}" alt="${esc(label)}" width="18" height="18" draggable="false"></span>`;
    })
        .join('');
}
const fig = (k) => SPRITES[k]
    ? `<img class="fig" src="${SPRITES[k].u}" alt="${k}" style="--iw:${SPRITES[k].w}"${SPRITES[k].h ? ` width="${SPRITES[k].w}" height="${SPRITES[k].h}"` : ''}>`
    : `<svg class="fig" viewBox="0 -8 32 48">${FIGURE_SVG}${HERO_PROPS[k] || ''}</svg>`;
/* Minimal stage: no grid. Each team stands in a line facing the other.
   Positions are worked out from the living team lists every time the stage is laid out. */
function planLayout() {
    const T = game.teams;
    game.lay = { pos: {}, ctr: {}, k: 1, teams: T.slice() };
}
function teamLine(t) {
    const us = game.units.filter((u) => u.team == t && !u.gone);
    return [...us.filter((u) => u.minion), ...us.filter((u) => !u.minion)];
}
function layoutStage() {
    const a = $('#arena');
    if (!game || !game.lay || !a || !a.querySelector('svg.bg'))
        return;
    const L = game.lay, W = a.clientWidth || 640, T = game.teams, two = T.length <= 2;
    const narrow = two && W < 560, maxN = Math.max(1, ...T.map((t) => teamLine(t).length));
    const H = Math.round(narrow
        ? Math.max(300, 180 + (maxN - 1) * 80)
        : two
            ? Math.max(230, Math.min(300, W * 0.34))
            : Math.max(260, Math.min(460, W * 0.6))), k = Math.min(1, Math.max(0.62, W / 760));
    a.style.height = H + 'px';
    a.classList.toggle('narrow', narrow);
    L.k = k;
    L.ctr = {};
    T.forEach((t, i) => {
        const line = teamLine(t), n = line.length;
        if (!n)
            return;
        if (narrow) {
            /* phones: one vertical column per team, feet on the sea */
            const dir = i == 0 ? -1 : 1, x = W / 2 + dir * W * 0.19, top = H * 0.36, gap = n > 1 ? Math.min(82, (H - top - 52) / (n - 1)) : 0;
            line.forEach((u, j) => {
                const y = top + j * gap;
                L.pos[u.id] = [x, y];
                L.ctr[u.id] = [x, y, 1];
            });
            return;
        }
        let sx, dir, by;
        if (two) {
            dir = i == 0 ? -1 : 1;
            sx = 0.5 + dir * 0.075;
            by = 0.62;
        }
        else {
            const sp = [
                [0.5, -1, 0.7],
                [0.5, 1, 0.7],
                [0.5, 0, 0.57],
                [0.5, 0, 0.83],
            ][i] || [0.5, 0, 0.7];
            dir = sp[1];
            sx = sp[1] ? 0.5 + sp[1] * 0.09 : 0.5;
            by = sp[2];
        }
        const span = two || dir ? 0.4 : 0.34, avail = two ? W * (0.5 - 0.075) - 30 * k - 48 * k : W * span - 40 * k, gap = Math.min(88 * k + 14, avail / Math.max(n - 1, 1)), stag = gap < 66 * k && n > 3;
        line.forEach((u, j) => {
            let x, y = H * by;
            if (dir) {
                x = W * sx + dir * (j * gap + 36 * k);
                if (two)
                    x = W * sx + dir * (j * gap + 30 * k);
            }
            else
                x = W / 2 + (j - (n - 1) / 2) * gap;
            if (stag && j % 2) {
                y -= 18 * k;
            }
            const dk = k * (stag && j % 2 ? 0.92 : 1);
            L.pos[u.id] = [x, y];
            L.ctr[u.id] = [x, y, dk];
        });
    });
    let sv = '';
    for (const id in L.ctr) {
        const [x, y, dk] = L.ctr[id], u = game.units[+id], cel = a.querySelector(`.cell[data-cid="${id}"]`), spn = cel && cel.firstElementChild, gy = y + ((spn ? spn.offsetHeight : 60) / 2) * dk - 2 * dk;
        sv += `<ellipse class="gs ${u.team}" data-s="${id}" cx="${x.toFixed(1)}" cy="${gy.toFixed(1)}" rx="${(34 * dk).toFixed(1)}" ry="${(9 * dk).toFixed(1)}"/>`;
    }
    a.querySelector('svg.gnd').innerHTML = sv;
    for (const id in L.ctr) {
        const [x, y, dk] = L.ctr[id], w = a.querySelector(`.cell[data-cid="${id}"]`);
        if (!w)
            continue;
        w.style.left = x + 'px';
        w.style.top = y + 'px';
        w.style.setProperty('--k', String(dk));
        w.style.zIndex = String(Math.round(y));
        const s = w.firstElementChild;
        s.classList.toggle('l', x < W / 2);
        s.classList.toggle('r', x >= W / 2);
    }
    updateStage();
}
function sceneHtml() {
    return `<div class="scene" aria-hidden="true">
 <div class="world"><div class="sky"></div><div class="sea"></div><div class="clouds"><i class="cloud c1"></i><i class="cloud c2"></i><i class="cloud c3"></i><i class="cloud c4"></i><i class="cloud c5"></i></div><div class="bloom"></div><div class="shimmer"></div>
  <div class="tint"></div><div class="glow"></div><div class="sun"></div><div class="sunpath"></div><div class="glints"></div>
  <div class="shaft s1"></div><div class="shaft s2"></div><div class="shaft s3"></div>
  <div class="fog"></div></div>
 <div class="tilt top"></div><div class="tilt bot"></div><div class="fg"></div>
 <div class="rock l"></div><div class="rock r"></div>
 <canvas class="motes" width="480" height="270"></canvas><div class="vignette"></div>
</div>`;
}
let MOTES = 0;
function startMotes(cv) {
    if (!cv)
        return;
    cancelAnimationFrame(MOTES);
    MOTES = 0;
    const x = cv.getContext('2d'), W = cv.width, H = cv.height, still = matchMedia('(prefers-reduced-motion:reduce)').matches ||
        document.body.classList.contains('calm'), M = Array.from({ length: 44 }, () => ({
        x: Math.random() * W,
        y: Math.random() * H,
        v: 0.06 + Math.random() * 0.18,
        p: Math.random() * 6,
    }));
    const tick = (ms) => {
        if (!cv.isConnected) {
            MOTES = 0;
            return;
        }
        x.clearRect(0, 0, W, H);
        M.forEach((m) => {
            if (!still) {
                m.x = (m.x + m.v) % W;
                m.y -= m.v * 0.28;
                if (m.y < 0)
                    m.y = H;
            }
            x.globalAlpha = still ? 0.3 : 0.2 + 0.35 * Math.sin(ms / 720 + m.p);
            x.fillStyle = '#ffe9b0';
            const s = m.v > 0.2 ? 2 : 1;
            x.fillRect(m.x | 0, m.y | 0, s, s);
        });
        MOTES = requestAnimationFrame(tick);
    };
    MOTES = requestAnimationFrame(tick);
}
function buildStage() {
    const sp = (u) => `<div class="cell" data-cid="${u.id}"><div class="sp ${u.team}" data-id="${u.id}" onclick="clickCard(${u.id})"><div class=tg>${u.hero}</div><div class=sb><i></i></div>${fig(u.hero)}<div class="refl" aria-hidden="true">${fig(u.hero)}</div><div class=stx></div></div></div>`;
    planLayout();
    $('#arena').innerHTML =
        sceneHtml() +
            '<svg class="bg"></svg><svg class="gnd"></svg><div class=bn></div>' +
            game.units.map(sp).join('');
    layoutStage();
    startMotes($('#arena').querySelector('.motes'));
}
window.addEventListener('resize', () => {
    if (game && !$('#game').hidden)
        layoutStage();
});
const spr = (u) => document.querySelector(`#arena .sp[data-id="${u.id}"]`);
function anim(e, c) {
    if (!e)
        return;
    e.classList.remove(c);
    void e.offsetWidth;
    e.classList.add(c);
}
function fxNum(u, t, c) {
    const e = spr(u);
    if (!e)
        return;
    const n = document.createElement('span');
    n.className = 'num ' + c;
    n.textContent = String(t);
    e.appendChild(n);
    setTimeout(() => n.remove(), 1200);
}
function fxHit(u, d) {
    SFX.play(d > 0 ? 'hit' : 'block');
    fxNum(u, d, 'dmg');
    anim(spr(u), 'hit');
}
function stageAct(u, a, t) {
    const b = $('#arena .bn');
    if (b) {
        b.textContent = a.n;
        anim(b, 'show');
    }
    const att = (a.t == 'enemy' || a.t == 'enemy2') && t;
    SFX.play(att ? 'swing' : 'cast');
    const e = spr(u), L = game.lay;
    if (att && e && L.ctr[u.id] && L.ctr[t.id]) {
        const [x1, y1] = L.ctr[u.id], [x2, y2] = L.ctr[t.id];
        e.style.setProperty('--lx', ((x2 - x1) * 0.6) / L.k + 'px');
        e.style.setProperty('--ly', ((y2 - y1) * 0.6) / L.k + 'px');
        anim(e, 'lunge');
    }
    else
        anim(e, att ? 'lunge' : 'cast');
}
function updateStage() {
    if (!$('#arena .sp'))
        return;
    const w = winner();
    game.units.forEach((u) => {
        const e = spr(u);
        if (u.gone) {
            if (e) {
                e.closest('.cell').remove();
                layoutStage();
                return;
            }
            return;
        }
        if (!e)
            return;
        const tg = game.sel &&
            !game.busy &&
            game.cur &&
            targetsOf(game.sel, game.cur).includes(u) &&
            !(game.pk || []).includes(u);
        e.classList.toggle('dead', !u.alive);
        e.classList.toggle('inv', u.moon > 0);
        {
            const cw = (game.mode == 'king' && u.king) || (game.mode == 'crown' && game.crown === u.id);
            let c = e.querySelector('.crwn');
            if (cw && !c) {
                c = document.createElement('i');
                c.className = 'crwn';
                c.innerHTML = ico('crown');
                e.appendChild(c);
            }
            else if (!cw && c)
                c.remove();
        }
        e.classList.toggle('act', game.cur === u && !game.busy && !w);
        e.classList.toggle('tgt', !!tg);
        {
            const gs = $(`#arena .gs[data-s="${u.id}"]`);
            if (gs) {
                gs.classList.toggle('act', game.cur === u && !game.busy && !w);
                gs.classList.toggle('tgt', !!tg);
                gs.classList.toggle('dead', !u.alive);
            }
        }
        e.querySelector('.sb i').style.width = (100 * u.hp) / u.maxhp + '%';
        const sx = e.querySelector('.stx');
        if (sx)
            sx.innerHTML = statusHtml(u);
    });
}
function notice(title, text, ms = 1900) {
    if (window.FF)
        return Promise.resolve();
    return new Promise((res) => {
        const e0 = screenEpoch;
        SFX.play('notice');
        const n = $('#notice');
        n.innerHTML = `<div class=nt>${title}</div><div>${text}</div><div class=hint>Click to continue</div>`;
        n.classList.remove('out');
        n.hidden = false;
        let done = false;
        const end = () => {
            if (done)
                return;
            done = true;
            n.classList.add('out');
            setTimeout(() => {
                n.hidden = true;
                n.classList.remove('out');
                if (e0 === screenEpoch)
                    res();
            }, 250);
        };
        n.onclick = end;
        setTimeout(end, ms);
    });
}
const SFX = (() => {
    let ctx, m, on = true;
    try {
        on = localStorage.getItem('sfx') !== 'off';
    }
    catch (e) { }
    const ac = () => {
        if (!ctx) {
            ctx = new (window.AudioContext || window.webkitAudioContext)();
            m = ctx.createGain();
            m.gain.value = 0.5;
            m.connect(ctx.destination);
        }
        if (ctx.state == 'suspended')
            ctx.resume();
        return ctx;
    };
    const tone = (f, t, { f2, type = 'square', v = 0.12, d = 0, } = {}) => {
        const c = ac(), o = c.createOscillator(), g = c.createGain(), s = c.currentTime + d;
        o.type = type;
        o.frequency.setValueAtTime(f, s);
        if (f2)
            o.frequency.exponentialRampToValueAtTime(f2, s + t);
        g.gain.setValueAtTime(v, s);
        g.gain.exponentialRampToValueAtTime(0.001, s + t);
        o.connect(g);
        g.connect(m);
        o.start(s);
        o.stop(s + t + 0.02);
    };
    const noise = (t, { fq = 1000, type = 'lowpass', v = 0.2, d = 0, f2, } = {}) => {
        const c = ac(), n = Math.floor(c.sampleRate * t), b = c.createBuffer(1, n, c.sampleRate), a = b.getChannelData(0);
        for (let i = 0; i < n; i++)
            a[i] = Math.random() * 2 - 1;
        const src = c.createBufferSource(), fl = c.createBiquadFilter(), g = c.createGain(), s = c.currentTime + d;
        src.buffer = b;
        fl.type = type;
        fl.frequency.setValueAtTime(fq, s);
        if (f2)
            fl.frequency.exponentialRampToValueAtTime(f2, s + t);
        g.gain.setValueAtTime(v, s);
        g.gain.exponentialRampToValueAtTime(0.001, s + t);
        src.connect(fl);
        fl.connect(g);
        g.connect(m);
        src.start(s);
    };
    const L = {
        click: () => tone(700, 0.04, { v: 0.06 }),
        roll: () => {
            for (let i = 0; i < 5; i++)
                noise(0.04, { fq: 1800 + Math.random() * 1500, type: 'bandpass', v: 0.12, d: i * 0.07 });
        },
        hit: () => {
            noise(0.14, { fq: 900, v: 0.3 });
            tone(170, 0.16, { f2: 55, type: 'sine', v: 0.3 });
        },
        block: () => {
            tone(900, 0.12, { type: 'triangle', v: 0.15 });
            tone(1350, 0.1, { type: 'triangle', v: 0.1, d: 0.02 });
        },
        dodge: () => noise(0.18, { fq: 600, f2: 3000, type: 'bandpass', v: 0.15 }),
        heal: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.14, { type: 'sine', v: 0.12, d: i * 0.08 })),
        buff: () => {
            tone(440, 0.1, { v: 0.08 });
            tone(660, 0.14, { v: 0.08, d: 0.09 });
        },
        stun: () => {
            tone(320, 0.3, { f2: 120, type: 'sawtooth', v: 0.12 });
            noise(0.08, { fq: 2500, type: 'highpass', v: 0.1 });
        },
        poison: () => {
            for (let i = 0; i < 3; i++)
                tone(200 + i * 40, 0.08, { f2: 350, type: 'sine', v: 0.12, d: i * 0.07 });
        },
        death: () => {
            tone(300, 0.6, { f2: 50, type: 'sawtooth', v: 0.15 });
            noise(0.4, { fq: 500, v: 0.2 });
        },
        swing: () => noise(0.2, { fq: 500, f2: 2500, type: 'bandpass', v: 0.18 }),
        cast: () => {
            tone(500, 0.25, { f2: 1200, type: 'sine', v: 0.1 });
            tone(750, 0.25, { f2: 1800, type: 'sine', v: 0.06, d: 0.05 });
        },
        turn: () => {
            tone(660, 0.12, { type: 'triangle', v: 0.1 });
            tone(880, 0.18, { type: 'triangle', v: 0.1, d: 0.1 });
        },
        notice: () => tone(400, 0.2, { f2: 300, type: 'triangle', v: 0.1 }),
        chat: () => tone(520, 0.07, { type: 'triangle', v: 0.08 }),
        point: () => {
            tone(880, 0.12, { type: 'triangle', v: 0.1 });
            tone(1320, 0.2, { type: 'triangle', v: 0.1, d: 0.1 });
        },
        upgrade: () => [392, 523, 659, 784].forEach((f, i) => tone(f, 0.12, { v: 0.09, d: i * 0.07 })),
        win: () => [523, 523, 523, 698, 659, 698, 784].forEach((f, i) => tone(f, 0.22, { v: 0.1, d: i * 0.14 })),
    };
    return {
        play(n) {
            if (window.FF || !on || !L[n])
                return;
            try {
                L[n]();
            }
            catch (e) { }
        },
        on: () => on,
        toggle() {
            on = !on;
            try {
                localStorage.setItem('sfx', on ? 'on' : 'off');
            }
            catch (e) { }
            document
                .querySelectorAll('.snd')
                .forEach((b) => (b.textContent = 'Sound: ' + (on ? 'on' : 'off')));
            if (on)
                this.play('click');
        },
    };
})();
document.addEventListener('click', (e) => {
    if (e.target.closest('button:not(:disabled),.tile,.card.tgt,.sp.tgt'))
        SFX.play('click');
});
document
    .querySelectorAll('.snd')
    .forEach((b) => (b.textContent = 'Sound: ' + (SFX.on() ? 'on' : 'off')));
function topImg(id, on) {
    const b = document.querySelector('#' + id);
    if (!b)
        return;
    const im = b.querySelector('img');
    const base = id === 'btnMenu'
        ? 'menu'
        : id === 'btnScoreboard'
            ? 'scoreboard'
            : id === 'btnChat'
                ? 'chat'
                : 'log';
    if (im)
        im.src = 'icons/nav-' + base + (on ? '-on' : '') + '.svg';
    b.classList.toggle('on', !!on);
}
function ovEl(n) {
    return document.querySelector('#' + { score: 'ovScore', chat: 'ovChat', log: 'ovLog' }[n]);
}
function syncOverlay(n, open) {
    const e = ovEl(n);
    if (!e)
        return;
    e.hidden = !open;
    topImg(n === 'score' ? 'btnScoreboard' : n === 'chat' ? 'btnChat' : 'btnLog', open);
    if (open && n === 'score') {
        const sb = document.querySelector('#sbBody');
        if (sb)
            sb.innerHTML = sbHtml();
    }
    if (open && n === 'chat') {
        document.querySelectorAll('#arena .bub').forEach((b) => b.remove());
        renderChat();
    }
}
function closeOverlay(n) {
    syncOverlay(n, false);
}
function toggleOverlay(n) {
    const e = ovEl(n);
    if (!e)
        return;
    const open = !!e.hidden;
    for (const x of ['score', 'chat', 'log'])
        if (x !== n)
            closeOverlay(x);
    syncOverlay(n, open);
}
function askLeave() {
    const m = document.querySelector('#ovMenu');
    if (!m)
        return;
    if (!m.hidden) {
        closeMenu();
        return;
    }
    for (const x of ['score', 'chat', 'log'])
        closeOverlay(x);
    m.hidden = false;
    topImg('btnMenu', true);
}
function closeMenu() {
    const m = document.querySelector('#ovMenu');
    if (m)
        m.hidden = true;
    topImg('btnMenu', false);
}
function menuOpen(k) {
    closeMenu();
    if (k === 'guide')
        openGuide();
    else if (k === 'settings')
        openSettings();
    else
        leave();
}
function leave() {
    screenEpoch++;
    SHOWHELP = false;
    ROLL = null;
    CHAT = [];
    topImg('btnMenu', false);
    ['#guide', '#tree', '#picker', '#notice', '#ovWin', '#ovMenu'].forEach((x) => {
        const e = document.querySelector(x);
        if (e)
            e.hidden = true;
    });
    for (const x of ['score', 'chat', 'log'])
        closeOverlay(x);
    ['#log', '#stage', '#panel', '#playerbar', '#arena', '#score', '#chat', '#sbBody'].forEach((x) => {
        const e = document.querySelector(x);
        if (e)
            e.innerHTML = '';
    });
    const hd = document.querySelector('#hud');
    if (hd)
        hd.classList.remove('won', 'help');
    const ge = document.querySelector('#game');
    if (ge)
        ge.hidden = true;
    game = null; // no match: the screens check `game` before using it
    showMenu();
}
let CHAT = [];
function buildChat() {
    CHAT = [];
    const c = document.querySelector('#chat');
    if (!c)
        return;
    c.innerHTML = `<div class=chat-msgs id=chatMsgs></div><div class=chat-compose><input id=ctext maxlength=240 placeholder="Type your message" onkeydown="if(event.key=='Enter')sendChat()"><button class=chat-send onclick="sendChat()">Send</button></div>`;
    renderChat();
}
const speaker = () => {
    if (typeof online !== 'undefined' && online.on && online.started && game) {
        const own = game.units.filter((u) => !u.minion && online.ctl[u.id] === online.id);
        return game.cur && online.ctl[game.cur.id] === online.id
            ? game.cur
            : own.find((u) => u.alive) || own[0] || game.cur || undefined;
    }
    return game.cur || (game && game.units.find((u) => !u.minion));
};
const chatSide = (u) => {
    if (typeof online !== 'undefined' && online.on && online.started)
        return online.ctl[u.id] === online.id;
    return !!(game && game.cur && u.team === game.cur.team);
};
function renderChat() {
    const m = document.querySelector('#chatMsgs');
    if (!m)
        return;
    const isTeam = game && game.teams.length <= 2;
    m.innerHTML = CHAT.map((c) => {
        const side = c.mine ? 'out' : 'in';
        return `<div class="cmsg ${side}"><div class=cav><span>${fig(c.u.hero)}</span></div><div class=cbody><div class=cbub>${esc(c.t)}</div><small class=ccap>${esc(c.u.pname)} - ${esc(c.u.hero)} (${isTeam ? 'Team ' : 'Player '}${esc(c.u.team)})</small></div></div>`;
    }).join('');
    m.scrollTop = m.scrollHeight;
}
function sendChat() {
    const i = document.querySelector('#ctext');
    if (!i)
        return;
    const t = i.value.trim();
    if (!t)
        return;
    uiSay(t);
    i.value = '';
}
function say(u, t) {
    if (!u || !game)
        return;
    t = String(t).slice(0, 240);
    const e = spr(u);
    const ov = document.querySelector('#ovChat');
    if (e && (!ov || ov.hidden)) {
        e.querySelectorAll('.bub').forEach((b) => b.remove());
        const b = document.createElement('div');
        b.className = 'bub';
        b.textContent = t;
        e.appendChild(b);
        setTimeout(() => b.remove(), 3800);
    }
    log(`<b>${u.name}</b>: ${esc(t)}`);
    SFX.play('chat');
    CHAT.push({ u, t, mine: chatSide(u) });
    if (CHAT.length > 80)
        CHAT.shift();
    renderChat();
}
/* ---------- Profile (local for now; shaped so an account/sync layer can plug in later) ---------- */
const PROFILE_KEY = 'drpg_profile';
const defProfile = () => ({
    v: 1,
    id: 'local-' + Math.random().toString(36).slice(2, 10),
    created: Date.now(),
    name: 'Player',
    tagline: '',
    avatar: 'Knight',
    account: { type: 'guest', email: null, token: null },
    stats: {
        played: 0,
        wins: 0,
        kills: 0,
        deaths: 0,
        assists: 0,
        dealt: 0,
        healed: 0,
        taken: 0,
        mvps: 0,
    },
    online: { played: 0, wins: 0 },
    heroes: {},
    history: [],
});
let profile = (() => {
    try {
        const o = JSON.parse(localStorage.getItem(PROFILE_KEY) || '{}'), d = defProfile(), p = Object.assign(d, o);
        p.stats = Object.assign(defProfile().stats, o.stats || {});
        p.online = Object.assign({ played: 0, wins: 0 }, o.online || {});
        p.account = { type: 'guest', email: null, token: null };
        return p;
    }
    catch (e) {
        return defProfile();
    }
})();
const saveProf = () => {
    try {
        localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
    }
    catch (e) { }
    try {
        if (typeof cloudQueue == 'function')
            cloudQueue();
    }
    catch (e) { }
};
const sprite = (k) => fig(k);
const pnAttr = (u) => typeof online != 'undefined' &&
    online.on &&
    online.started &&
    online.ctl[u.minion ? u.owner : u.id]
    ? ` style="cursor:pointer;text-decoration:underline dotted" onclick="event.stopPropagation();mpProfileUnit(${u.id})"`
    : '';
function recordOnline(w) {
    if (online.recorded === game ||
        profile.history.some((h) => h.room === online.code && h.seed === online.seed))
        return;
    const us = game.units.filter((u) => !u.minion && online.ctl[u.id] === online.id);
    if (!us.length)
        return;
    online.recorded = game;
    if (typeof mpVerify == 'function')
        mpVerify();
    const tm = us[0].team, mv = mvp(), win = w === tm, st = profile.stats, sum = (k) => us.reduce((n, u) => n + u[k], 0);
    st.played++;
    profile.online.played++;
    if (win) {
        st.wins++;
        profile.online.wins++;
    }
    for (const k of ['kills', 'deaths', 'assists', 'dealt', 'healed', 'taken'])
        st[k] += sum(k);
    if (us.includes(mv))
        st.mvps++;
    us.forEach((u) => {
        const h = profile.heroes[u.hero] || (profile.heroes[u.hero] = { played: 0, wins: 0 });
        h.played++;
        if (win)
            h.wins++;
    });
    const ops = [
        ...new Set(game.units
            .filter((u) => !u.minion && u.team !== tm)
            .map((u) => online.nm[online.ctl[u.id]])
            .filter(Boolean)),
    ].join(', ');
    profile.history.unshift({
        t: Date.now(),
        room: online.code,
        seed: online.seed,
        mode: game.mode,
        online: true,
        opp: ops,
        hero: us.map((u) => u.hero).join(', '),
        win,
        k: sum('kills'),
        d: sum('deaths'),
        a: sum('assists'),
        mvp: us.includes(mv),
    });
    profile.history = profile.history.slice(0, 20);
    saveProf();
}
function recordMatch(w) {
    if (typeof online != 'undefined' && online.on && online.started)
        return recordOnline(w);
    const me = esc((profile.name || '').trim()).toLowerCase();
    if (!me)
        return;
    const mv = mvp();
    let any = false;
    game.units
        .filter((u) => !u.minion && (u.pname || '').toLowerCase() === me)
        .forEach((u) => {
        any = true;
        const win = u.team === w, st = profile.stats;
        st.played++;
        if (win)
            st.wins++;
        st.kills += u.kills;
        st.deaths += u.deaths;
        st.assists += u.assists;
        st.dealt += u.dealt;
        st.healed += u.healed;
        st.taken += u.taken;
        if (mv === u)
            st.mvps++;
        const h = profile.heroes[u.hero] || (profile.heroes[u.hero] = { played: 0, wins: 0 });
        h.played++;
        if (win)
            h.wins++;
        profile.history.unshift({
            t: Date.now(),
            mode: game.mode,
            hero: u.hero,
            win,
            k: u.kills,
            d: u.deaths,
            a: u.assists,
            mvp: mv === u,
        });
    });
    if (any) {
        profile.history = profile.history.slice(0, 20);
        saveProf();
    }
}
function showProfile() {
    $('#menu').hidden = true;
    $('#setup').hidden = true;
    $('#profile').hidden = false;
    drawProfile();
    scrollTo(0, 0);
    if (typeof auInit == 'function')
        auInit()
            .then(() => {
            if (auth.user && !cloudSync.t && cloudSync.state != 'error' && !cloudSync.loading)
                return cloudLoad();
        })
            .then(() => {
            if (!$('#profile').hidden)
                drawProfile();
        }, () => { });
}
function setName(v) {
    if (typeof auth != 'undefined' && auth.user)
        return;
    const old = profile.name;
    profile.name = v;
    saveProf();
    $('#pfTitle').textContent = v || 'Player';
    if (setup.pn.A[0] === old) {
        setup.pn.A[0] = v;
        buildSetup();
    }
}
const pfSub = () => profile.tagline ||
    (typeof auth != 'undefined' && auth.user
        ? 'Online account · ' + auth.user.email
        : 'Guest account, stored on this device');
function setTag(v) {
    profile.tagline = v;
    saveProf();
    $('#pfSub').textContent = pfSub();
}
function setAvatar(k) {
    profile.avatar = k;
    saveProf();
    $('#pfAv').innerHTML = sprite(k);
    document
        .querySelectorAll('.pfgrid button')
        .forEach((b) => b.classList.toggle('on', b.title == k));
}
let rsT;
function resetStats(b) {
    if (!b.dataset.sure) {
        b.dataset.sure = '1';
        b.textContent = 'Click again to confirm';
        clearTimeout(rsT);
        rsT = setTimeout(() => {
            b.dataset.sure = '';
            b.textContent = 'Reset stats';
        }, 3000);
        return;
    }
    profile.stats = defProfile().stats;
    profile.online = { played: 0, wins: 0 };
    profile.heroes = {};
    profile.history = [];
    saveProf();
    drawProfile();
}
function exportProf() {
    $('#pfData').value = JSON.stringify(profile, null, 1);
    $('#pfMsg').textContent = 'Copy this text to back up or move your profile.';
}
function importProf() {
    try {
        const o = JSON.parse($('#pfData').value);
        if (!o || typeof o != 'object' || !o.stats)
            throw 0;
        const p = Object.assign(defProfile(), o);
        p.stats = Object.assign(defProfile().stats, o.stats);
        p.online = Object.assign({ played: 0, wins: 0 }, o.online || {});
        p.account = { type: 'guest', email: null, token: null };
        p.owner = null;
        if (typeof auth != 'undefined' && auth.user) {
            p.owner = auth.user.id;
            p.name = auName();
            p.account = { type: 'account', email: auth.user.email, token: null };
        }
        profile = p;
        saveProf();
        drawProfile();
        $('#pfMsg').textContent = 'Profile imported.';
    }
    catch (e) {
        $('#pfMsg').textContent = 'That text is not a valid profile.';
    }
}
function drawProfile() {
    const p = profile, s = p.stats, tile = (l, v) => `<div class=pt><b>${v}</b><span>${l}</span></div>`, rate = s.played ? Math.round((100 * s.wins) / s.played) + '%' : '-', hs = Object.entries(p.heroes).sort((a, b) => b[1].played - a[1].played), av = HEROES[p.avatar] ? p.avatar : HERO_NAMES[0], acct = typeof auth != 'undefined' && !!auth.user, on = p.online || { played: 0, wins: 0 };
    $('#profile').innerHTML =
        `<div class=pfhead><div class=pfav id="pfAv">${sprite(av)}</div><div><h1 id="pfTitle">${esc(p.name || 'Player')}</h1><div class=st id="pfSub">${esc(pfSub())}</div></div></div>
<h3>Edit profile</h3><div class=row><label>Display name <input id="pfName" maxlength=16 value="${esc(p.name)}" oninput="setName(this.value)" ${acct ? 'readonly title="Your username comes from your account"' : ''}></label><label>Tagline <input id="pfTag" maxlength=40 value="${esc(p.tagline)}" oninput="setTag(this.value)"></label></div>
<div class=st>${acct ? 'Your display name is your account username, so it is what your opponent sees online. ' : ''}Local matches count when a player slot has exactly your display name (it is filled into Team A, Player 1). Online matches always count, using the heroes you controlled.</div>
<h3>Avatar</h3><div class=pfgrid>${HERO_NAMES.map((k) => `<button class="${k == av ? 'on' : ''}" title="${k}" onclick="setAvatar('${k}')">${sprite(k)}</button>`).join('')}</div>
<h3>Career</h3><div class=ptiles>${tile('Matches', s.played)}${tile('Wins', s.wins)}${tile('Win rate', rate)}${tile('Kills', s.kills)}${tile('Deaths', s.deaths)}${tile('K/D', (s.kills / Math.max(1, s.deaths)).toFixed(2))}${tile('Assists', s.assists)}${tile('MVPs', s.mvps)}${tile('Damage dealt', s.dealt)}${tile('Healing', s.healed)}${tile('Damage taken', s.taken)}${tile('Favourite hero', hs[0] ? hs[0][0] : '-')}${tile('Online matches', on.played)}${tile('Online wins', on.wins)}${tile('Online win rate', on.played ? Math.round((100 * on.wins) / on.played) + '%' : '-')}</div>
${typeof verifiedBlock == 'function' ? verifiedBlock() : ''}<h3>Heroes played</h3>${hs.length ? `<table><tr><th>Hero<th>Played<th>Wins<th>Win rate</tr>${hs.map(([k, v]) => `<tr><td>${k}<td>${v.played}<td>${v.wins}<td>${Math.round((100 * v.wins) / v.played)}%</tr>`).join('')}</table>` : '<p class=st>No matches recorded yet.</p>'}
<h3>Recent matches</h3>${p.history.length ? `<table><tr><th>Date<th>Mode<th>Opponent<th>Hero<th>Result<th>K / D / A<th></tr>${p.history.map((m) => `<tr><td>${new Date(m.t).toLocaleDateString()}<td>${m.online ? 'Online · ' : ''}${MODES[m.mode] || m.mode}<td>${m.online ? esc(m.opp || '-') : '-'}<td>${esc(m.hero)}<td>${m.win ? 'Win' : 'Loss'}<td>${m.k} / ${m.d} / ${m.a}<td>${m.mvp ? '<i class=tag>MVP</i>' : ''}</tr>`).join('')}</table>` : '<p class=st>Play a match (online matches always count) to start your history.</p>'}
<h3>Account</h3>${acct ? `<p>Signed in as <b>${esc(auName())}</b> <span class=st>${esc(auth.user.email || '')}</span></p><div class=btns><button onclick="auOut(true)">Log out</button></div><div class=st style="margin-top:8px">Account ID: ${esc(String(auth.user.id).slice(0, 8))} · stats and history are saved to your account and follow you to any device. <span id="pfSync">${clText()}</span></div>` : `<p>Signed in as <b>Guest</b>. Log in or register to play online. Your stats and history stay on this device.</p><div class=btns><button onclick="auth.mode='in';mpOpen()">Log in</button><button onclick="auth.mode='up';mpOpen()">Register</button></div><div class=st style="margin-top:8px">Profile ID: ${esc(p.id)}</div>`}
<h3>Your data</h3><textarea id="pfData" rows=5 placeholder="Export fills this box. Paste a profile here and press Import."></textarea><div class=st id="pfMsg" style="margin:6px 0"></div>
<div class=btns><button onclick="exportProf()">Export</button><button onclick="importProf()">Import</button><button onclick="resetStats(this)">Reset stats</button></div>
<div class=btns style="margin-top:20px"><button class="go" onclick="showMenu()">Back to menu</button></div>`;
}
function showSetup() {
    $('#menu').hidden = true;
    $('#setup').hidden = false;
    const s = $('#setup');
    if (s)
        s.scrollTop = 0;
    scrollTo(0, 0);
    const b = document.querySelector('#slots .slot');
    if (b && matchMedia('(hover:hover)').matches)
        b.focus({ preventScroll: true });
}
function showMenu() {
    $('#profile').hidden = true;
    $('#setup').hidden = true;
    $('#menu').hidden = false;
    menuUser();
    menuFocus();
    scrollTo(0, 0);
}
/* the account chip on the main menu: avatar, name, and a log in / log out icon */
function menuUser() {
    const nm = $('#mmName'), av = $('#mmAva'), out = $('#mmOut');
    if (!nm)
        return;
    const signed = typeof auth !== 'undefined' && !!auth.user;
    nm.textContent = profile.name || 'Guest';
    av.innerHTML = fig(HEROES[profile.avatar] ? profile.avatar : HERO_NAMES[0]);
    out.title = out.ariaLabel = signed ? 'Log out' : 'Log in';
    $('#mmChip').ariaLabel = 'Open your profile (' + (profile.name || 'Guest') + ')';
}
function menuAccount() {
    if (typeof auth !== 'undefined' && auth.user) {
        auOut(true).then(menuUser, menuUser);
    }
    else if (typeof mpOpen === 'function') {
        auth.mode = 'in';
        mpOpen();
    }
}
/* the first entry is focused when the menu shows (mouse and keyboard devices), arrow keys move through the entries */
function menuFocus() {
    if (!matchMedia('(hover:hover)').matches)
        return;
    const b = document.querySelector('#menu .mm-item');
    if (b)
        b.focus({ preventScroll: true });
}
document.addEventListener('click', (e) => {
    const t = e.target;
    const u = t.closest && t.closest('#mmUser');
    if (u && !t.closest('#mmOut'))
        showProfile();
});
document.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')
        return;
    const m = $('#menu');
    if (!m || m.hidden)
        return;
    if (['guide', 'tree', 'picker', 'mpjoin', 'mpprof'].some((id) => {
        const x = document.getElementById(id);
        return x && !x.hidden;
    }))
        return;
    const items = [...m.querySelectorAll('.mm-item')], i = items.indexOf(document.activeElement);
    if (i < 0 && document.activeElement !== document.body)
        return;
    e.preventDefault();
    items[i < 0
        ? e.key === 'ArrowDown'
            ? 0
            : items.length - 1
        : (i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus();
});
function quick() {
    setup.size = 3;
    setup.mode = 'elim';
    for (const t of 'AB')
        setup.picks[t] = [...HERO_NAMES].sort(() => Math.random() - 0.5).slice(0, 3);
    buildSetup();
    $('#menu').hidden = true;
    start();
}
function toggleCalm() {
    const c = document.body.classList.toggle('calm');
    try {
        localStorage.setItem('calm', c ? '1' : '0');
    }
    catch (e) { }
    $('#calmBtn').textContent = 'Reduced motion: ' + (c ? 'on' : 'off');
}
function openSettings() {
    $('#gdBody').innerHTML =
        `<h2>Settings</h2><h3>Sound</h3><p>Sound effects are generated in your browser.</p><div class=btns><button class="snd" onclick="SFX.toggle()">Sound: ${SFX.on() ? 'on' : 'off'}</button></div>
<h3>Motion</h3><p>Turns off animations and transitions.</p><div class=btns><button id="calmBtn" onclick="toggleCalm()">Reduced motion: ${document.body.classList.contains('calm') ? 'on' : 'off'}</button></div>`;
    $('#guide').hidden = false;
}
try {
    if (localStorage.getItem('calm') == '1')
        document.body.classList.add('calm');
}
catch (e) { }
function closeStage() {
    const e = $('#stage');
    if (!e.innerHTML)
        return;
    e.classList.add('out');
    setTimeout(() => {
        if (e.classList.contains('out')) {
            e.innerHTML = '';
            e.classList.remove('out');
            ROLL = null;
        }
    }, 250);
}
const small = () => matchMedia('(max-width:850px)').matches;
function toTargets() {
    if (!small())
        return;
    const els = [...document.querySelectorAll('.sp.tgt')];
    if (!els.length)
        return;
    const rs = els.map((e) => e.getBoundingClientRect());
    if (Math.min(...rs.map((x) => x.top)) >= 0 && Math.max(...rs.map((x) => x.bottom)) <= innerHeight)
        return;
    $('#arena').scrollIntoView({ behavior: 'smooth', block: 'start' });
}
function toPanel() {
    if (!small())
        return;
    const p = $('#panel').getBoundingClientRect();
    if (p.top >= 0 && p.top < innerHeight * 0.5)
        return;
    $('#panel').scrollIntoView({ behavior: 'smooth', block: 'start' });
}
function pick(i) {
    const r = corePick(i);
    if (r === 'sel')
        requestAnimationFrame(toTargets);
}
const ICO = {
    hp: '<path d="M8 13.25 C5.5 11.75 2 9.25 2 5.75 C2 3.9 3.4 2.5 5.15 2.5 C6.45 2.5 7.45 3.25 8 4.35 C8.55 3.25 9.55 2.5 10.85 2.5 C12.6 2.5 14 3.9 14 5.75 C14 9.25 10.5 11.75 8 13.25 Z" fill="currentColor"/>',
    mp: '<path d="M4.139 4.792 L4.216 4.695 L7.716 1.445 L7.792 1.389 L8 1.333 L8.208 1.389 L8.284 1.445 L11.784 4.695 L11.861 4.792 L11.708 4.639 L11.5 4.583 L11.314 4.627 L8 6.284 L4.686 4.627 L4.5 4.583 L4.292 4.639 Z M11.917 5 L11.917 11 L11.861 11.208 L11.784 11.305 L8.284 14.555 L8.208 14.611 L8 14.667 L7.792 14.611 L7.716 14.555 L4.216 11.305 L4.139 11.208 L4.083 11 L4.083 5 L4.139 5.208 L4.292 5.361 L4.314 5.373 L7.583 7.008 L7.583 14 L7.639 14.208 L7.792 14.361 L8 14.417 L8.208 14.361 L8.361 14.208 L8.417 14 L8.417 7.008 L11.686 5.373 L11.708 5.361 L11.861 5.208 Z" fill="currentColor" fill-rule="evenodd" stroke="none"/>',
    sh: '<path d="M5 2.5 L11 2.5 A2 2 0 0 1 13 4.5 L13 6.525 C13 8.02 13 9.805 8 14 C3 9.805 3 8.02 3 6.525 L3 4.5 A2 2 0 0 1 5 2.5 Z" fill="currentColor"/>',
    death: '<path d="M3 7.5 A5 5 0 0 1 13 7.5 L13 10 L11 10 L11 13.5 L5 13.5 L5 10 L3 10 L3 7.5 Z M6.496 7.511 L6.343 7.32 L6.122 7.214 L5.878 7.214 L5.657 7.32 L5.504 7.511 L5.45 7.75 L5.504 7.989 L5.657 8.18 L5.878 8.286 L6.122 8.286 L6.343 8.18 L6.496 7.989 L6.55 7.75 Z M10.496 7.511 L10.343 7.32 L10.122 7.214 L9.878 7.214 L9.657 7.32 L9.504 7.511 L9.45 7.75 L9.504 7.989 L9.657 8.18 L9.878 8.286 L10.122 8.286 L10.343 8.18 L10.496 7.989 L10.55 7.75 Z" fill="currentColor" fill-rule="evenodd" stroke="none"/><path d="M3 7.5 A5 5 0 0 1 13 7.5 V10 H11 V13.5 H5 V10 H3 Z" fill="none"/>',
};
const ico = (t) => `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="0.833" stroke-linecap="round" stroke-linejoin="round"><g>${ICO[t]}</g></svg>`;
ICO.r1 =
    '<path d="M8 1.75 L13.375 4.875 L13.375 11.125 L8 14.25 L2.625 11.125 L2.625 4.875 L8 1.75 Z M9.994 9.204 L10.042 9.236 L10.25 9.292 L10.458 9.236 L10.611 9.083 L10.667 8.875 L10.611 8.667 L10.506 8.546 L8.256 6.796 L8.208 6.764 L8 6.708 L7.792 6.764 L7.744 6.796 L5.494 8.546 L5.389 8.667 L5.333 8.875 L5.389 9.083 L5.542 9.236 L5.75 9.292 L5.958 9.236 L6.006 9.204 L8 7.653 Z" fill="currentColor" fill-rule="evenodd" stroke="none"/><path d="M8 1.75 L13.375 4.875 L13.375 11.125 L8 14.25 L2.625 11.125 L2.625 4.875 L8 1.75 Z" fill="none"/>';
ICO.r2 =
    '<path d="M8 1.75 L13.375 4.875 L13.375 11.125 L8 14.25 L2.625 11.125 L2.625 4.875 L8 1.75 Z M9.994 7.579 L10.042 7.611 L10.25 7.667 L10.458 7.611 L10.611 7.458 L10.667 7.25 L10.611 7.042 L10.506 6.921 L8.256 5.171 L8.208 5.139 L8 5.083 L7.792 5.139 L7.744 5.171 L5.494 6.921 L5.389 7.042 L5.333 7.25 L5.389 7.458 L5.542 7.611 L5.75 7.667 L5.958 7.611 L6.006 7.579 L8 6.028 Z M9.994 10.579 L10.042 10.611 L10.25 10.667 L10.458 10.611 L10.611 10.458 L10.667 10.25 L10.611 10.042 L10.506 9.921 L8.256 8.171 L8.208 8.139 L8 8.083 L7.792 8.139 L7.744 8.171 L5.494 9.921 L5.389 10.042 L5.333 10.25 L5.389 10.458 L5.542 10.611 L5.75 10.667 L5.958 10.611 L6.006 10.579 L8 9.028 Z" fill="currentColor" fill-rule="evenodd" stroke="none"/><path d="M8 1.75 L13.375 4.875 L13.375 11.125 L8 14.25 L2.625 11.125 L2.625 4.875 L8 1.75 Z" fill="none"/>';
ICO.buff =
    '<g><rect x="2.25" y="2.25" width="11.5" height="11.5" rx="0"/><path d="M5 7.25 L8 4.25 L11 7.25"/><path d="M5 11 L8 8 L11 11"/></g>';
ICO.debuff =
    '<g transform="rotate(180 8 8)"><rect x="2.25" y="2.25" width="11.5" height="11.5" rx="0"/><path d="M5 7.25 L8 4.25 L11 7.25"/><path d="M5 11 L8 8 L11 11"/></g>';
ICO.upg =
    '<g><path d="M8 1.75 L13.375 4.875 L13.375 11.125 L8 14.25 L2.625 11.125 L2.625 4.875 L8 1.75 Z"/><line x1="8" y1="5" x2="8" y2="11"/><path d="M5.5 7.5 L8 5 L10.5 7.5"/></g>';
ICO.mvp =
    '<g><line x1="2.25" y1="2.5" x2="13.75" y2="2.5"/><path d="M4 2.5 L4 13.5 L8 11 L12 13.5 L12 2.5"/><path d="M8 4.5 L8.617 5.901 L10.14 6.055 L8.999 7.074 L9.323 8.57 L8 7.8 L6.677 8.57 L7.001 7.074 L5.86 6.055 L7.383 5.901 L8 4.5 Z"/></g>';
ICO.crown =
    '<path d="M2 12.5 L1.5 5 L5 8 L8 3 L11 8 L14.5 5 L14 12.5 Z" fill="currentColor"/><path d="M2 14 H14"/>';
const STATUS_MARKS = {
    '#': 'crown',
    '%': 'upg',
    '@': 'death',
    '^': 'buff',
    '!': 'debuff',
};
const rank = (u) => {
    const n = u.sl[0] + u.sl[1];
    return n >= 2
        ? `<span class=rk title="${n} skill upgrades">${ico(n >= 4 ? 'r2' : 'r1')}</span>`
        : '';
};
const barFill = (k, p, st) => {
    p = Math.max(0, Math.min(1, p));
    const sh = game.shown && game.shown[k], from = sh != null ? sh / 100 : p;
    return `<i data-k="${k}" data-to="${p * 100}" style="width:${from * 100}%;${st}"></i>`;
};
const statRow = (t, p, txt, col, id) => {
    p = Math.max(0, Math.min(1, p));
    const k = id + t;
    (game.pvn = game.pvn || {})[k] = p;
    return `<div class=stat style="color:${col}">${ico(t)}<div class=bar>${barFill(k, p, 'background:' + col)}</div><span>${txt}</span></div>`;
};
function mvpHtml() {
    const m = mvp();
    return m
        ? `<div class="card mvpc" style="margin:8px 0;border-color:var(--ink)">${ico('mvp')} <b>MVP: ${m.hero}</b> (${game.names[m.team]})<br>${m.kills} kills · ${m.assists} assists · ${m.dealt} dmg dealt · ${m.healed} healing · ${m.taken} dmg taken · ${m.deaths} deaths — <b>${mvpScore(m)} pts</b><div class=st>MVP points = kills×5 + assists×2 + damage dealt×0.5 + healing×0.5 + damage taken×0.25 − deaths×2. The MVP is the highest scorer in the whole match, from either team.</div></div>`
        : '';
}
function board() {
    const mv = mvp(), mx = (k) => Math.max(1, ...game.units.map((u) => u[k]));
    return game.teams
        .map((T) => {
        const us = game.units.filter((u) => u.team == T && !u.minion), tot = (k) => sum(us.map((u) => u[k])), sc = hasRespawns() ? game.score[T] : tot('kills'), db = (u, k) => `<td class=db style="--w:${(100 * u[k]) / mx(k)}%">${u[k]}`;
        return (`<section class="tb ${T}"><header><h3>${game.names[T]}</h3><div class=sc><small>${hasRespawns() ? 'Score' : 'Kills'}</small>${sc}</div></header>
 <table><tr><th>Hero<th>Kills<th>Deaths<th>Assists<th>Dmg dealt<th>Healing<th>Dmg taken<th>XP<th>Skills<th>${ico('mvp')}MVP</tr>` +
            us
                .map((u) => `<tr class="${mv === u ? 'mvp' : ''}"><td class=hn><b>${u.hero}</b>${rank(u)}${mv === u ? `<i class=tag>${ico('mvp')}MVP</i>` : ''}<br><span class=st>${u.pname}</span><td>${u.kills}<td>${u.deaths}<td>${u.assists}${db(u, 'dealt')}${db(u, 'healed')}${db(u, 'taken')}<td>${u.xp}<td>${u.sl.join(' / ')}<td><b>${mvpScore(u)}</b></tr>`)
                .join('') +
            `<tr class=tot><td>Total<td>${tot('kills')}<td>${tot('deaths')}<td>${tot('assists')}<td>${tot('dealt')}<td>${tot('healed')}<td>${tot('taken')}<td>${tot('xp')}<td><td></tr></table></section>`);
    })
        .join('');
}
function setPanel(html, key) {
    const p = document.querySelector('#panel');
    if (!p)
        return;
    p.innerHTML = html;
    p.dataset.key = key || '';
}
function toggleHelp() {
    SHOWHELP = !SHOWHELP;
    render();
}
function scoreVal(T) {
    const us = game.units.filter((u) => u.team == T && !u.minion);
    return hasRespawns() ? game.score[T] : sum(us.map((u) => u.kills));
}
function scoreSub(T) {
    const us = game.units.filter((u) => u.team == T && !u.minion), al = living(us).length, K = game.mode == 'king' ? game.units[game.kings[T]] : null;
    return hasRespawns()
        ? 'first to ' + game.goal
        : game.mode == 'king'
            ? 'king ' + (K ? K.hp + '/' + K.maxhp + ' HP' : '')
            : al + '/' + us.length + ' alive';
}
function teamPill(T) {
    return `<div class="ts ${T}" title="${esc(game.names[T] + ' — ' + scoreVal(T) + ' (' + scoreSub(T) + ')')}"><span class=ts-name>${game.names[T]}</span></div>`;
}
function scoreDigit(T) {
    return `<b class=ts-sc title="${esc(game.names[T] + ': ' + scoreVal(T) + ' — ' + scoreSub(T))}"><span>${scoreVal(T)}</span></b>`;
}
function topScoreHtml() {
    const vs = `<img class="vs-img" src="icons/versus.svg" alt="VS">`;
    if (game.teams.length <= 2) {
        const A = game.teams[0], B = game.teams[1];
        return teamPill(A) + scoreDigit(A) + vs + scoreDigit(B) + teamPill(B);
    }
    return game.teams
        .map((T) => `<span class="ts-pair">${teamPill(T)}${scoreDigit(T)}</span>`)
        .join(vs);
}
function stateTag(u) {
    if (u.nirv > 0)
        return '[Nirvana]';
    if (u.moon > 0)
        return '[Dark Moon]';
    if (u.doll)
        return '[Doll]';
    return '';
}
function sbHtml() {
    const icons = [1, 2, 3, 4, 5, 6, 7]
        .map((i) => `<div class="sb-cell sb-ic"><img src="icons/sb-${i}.svg" alt=""></div>`)
        .join('');
    return (`<div class="sb-grid">` +
        game.teams
            .map((T) => {
            const us = game.units.filter((u) => u.team == T && !u.minion);
            return (`<section class="sb-team ${T}"><div class="sb-row sb-head"><div class=sb-player></div>${icons}</div>` +
                us
                    .map((u) => {
                    const vals = [
                        u.kills,
                        u.deaths,
                        u.assists,
                        u.dealt,
                        u.taken,
                        u.healed,
                        Math.round(mvpScore(u)),
                    ];
                    return (`<div class=sb-row><div class=sb-player><b>${esc(u.hero)}</b><span>${esc(u.pname)}</span></div>` +
                        vals
                            .map((v, i) => `<div class="sb-cell ${i < 3 ? 'pri' : 'sec'}">${v}</div>`)
                            .join('') +
                        `</div>`);
                })
                    .join('') +
                `</section>`);
        })
            .join('') +
        `</div>`);
}
function loadPB() {
    try {
        return (JSON.parse(localStorage.getItem('drpg_pb') || '{}') || {});
    }
    catch (e) {
        return {};
    }
}
function winData(w) {
    const m = mvp();
    if (!m)
        return null;
    const pb = loadPB(), key = (m.pname || '') + '|' + m.hero, prev = pb[key] || null, st = { kills: m.kills, deaths: m.deaths, assists: m.assists }, dots = {};
    if (prev) {
        dots.kills = st.kills > prev.kills;
        dots.assists = st.assists > prev.assists;
        dots.deaths = st.deaths < prev.deaths;
    }
    else {
        dots.kills = true;
        dots.assists = true;
    }
    pb[key] = {
        kills: prev ? Math.max(prev.kills, st.kills) : st.kills,
        assists: prev ? Math.max(prev.assists, st.assists) : st.assists,
        deaths: prev ? Math.min(prev.deaths, st.deaths) : st.deaths,
    };
    try {
        localStorage.setItem('drpg_pb', JSON.stringify(pb));
    }
    catch (e) { }
    return { w, m, stats: st, dots };
}
function winHtml(d) {
    const m = d.m, st = d.stats, dots = d.dots, dot = (k) => (dots[k] ? `<i class=wdot title="New personal best"></i>` : '');
    const rows = [
        ['Kill', 'kills'],
        ['Death', 'deaths'],
        ['Assist', 'assists'],
    ];
    return `<div class=win-panel><i class="wcorner tr"></i><i class="wcorner bl"></i><h1>Victory!</h1><div class=wribbon>${esc(game.names[d.w])}</div><h2>MVP of the Game</h2><div class=wmvp><div class=wm-av>${fig(m.hero)}</div><div class=wm-info><b>${esc(m.pname)}</b><span>As ${esc(m.hero)}</span><span>${esc(game.names[m.team])}</span></div></div>
 <div class=wstats>${rows.map(([lbl, k]) => `<div class=wstat><small>${lbl}</small><b>${st[k]}${dot(k)}</b></div>`).join('')}</div>
 <div class=wbtns><button class="wbtn score" onclick="winScore()">Scoreboard</button><button class="wbtn exit" onclick="leave()">Exit</button></div></div>`;
}
function renderWin() {
    const e = document.querySelector('#ovWin');
    if (!e)
        return;
    const gx = game;
    if (game && gx.winInfo) {
        e.innerHTML = winHtml(gx.winInfo);
        e.hidden = false;
    }
    else
        e.hidden = true;
}
function winScore() {
    if (ovEl('score'))
        syncOverlay('score', true);
}
let BARSEQ = 0;
function barPath(kind, w) {
    const n = 11.5, mid = +(w - n).toFixed(2);
    if (kind === 'rect')
        return `M0 0H${w}V32H0Z`;
    if (kind === 'left')
        return `M${n} 0H${w}V32H${n}C${n} 23.16 6.35 16 0 16C6.35 16 ${n} 8.84 ${n} 0Z`;
    return `M${mid} 0H0V32H${mid}C${mid} 23.16 ${mid + 5.15} 16 ${w} 16C${mid + 5.15} 16 ${mid} 8.84 ${mid} 0Z`;
}
function barUnitHtml(cls, title, w, kind, track, fill, pct, anchorRight, capSide, capVal) {
    const id = 'bc' + ++BARSEQ, p = Math.max(0, Math.min(100, pct || 0)), cw = (w * p) / 100, rect = anchorRight
        ? `<rect x="${(w - cw).toFixed(2)}" y="0" width="${cw.toFixed(2)}" height="32"/>`
        : `<rect x="0" y="0" width="${cw.toFixed(2)}" height="32"/>`, d = barPath(kind, w);
    return `<div class="bar-unit ${cls}" title="${esc(title)}"><svg viewBox="0 0 ${w} 32" preserveAspectRatio="none" aria-hidden="true"><defs><clipPath id="${id}">${rect}</clipPath></defs><path d="${d}" fill="${track}"/><path d="${d}" fill="${fill}" clip-path="url(#${id})"/></svg><span class="bar-cap cap-${capSide}"><b>${capVal}</b></span></div>`;
}
function pbBars(u) {
    const maxhp = Math.max(1, u.maxhp), hp = Math.max(0, u.hp), sh = Math.max(0, u.shield || 0), maxsh = Math.max(0, HEROES[u.hero].sh || 0), maxmp = Math.max(1, u.maxmp), mp = Math.max(0, u.mp), hpP = (100 * hp) / maxhp, shP = maxsh ? (100 * sh) / maxsh : 0, mpP = (100 * mp) / maxmp, shield = maxsh > 0, tip = (t, v, m) => esc(t + ' ' + v + '/' + m);
    let h = '';
    if (shield)
        h += barUnitHtml('shield', tip('Shield', sh, maxsh), 107, 'left', '#7C5F00', '#FFC300', shP, true, 'left', sh);
    if (shield)
        h += barUnitHtml('hp', tip('HP', hp, maxhp), 132, 'rect', '#662B2B', '#F24956', hpP, true, 'left', maxhp);
    else
        h += barUnitHtml('hp', tip('HP', hp, maxhp), 239, 'left', '#662B2B', '#F24956', hpP, true, 'left', maxhp);
    h +=
        `<div class="bar-gap" aria-hidden="true"></div>` +
            barUnitHtml('mp', tip('MP', mp, maxmp), 237, 'right', '#064D53', '#00A6B5', mpP, false, 'right', mp);
    return `<div class="pb-bars${shield ? '' : ' no-shield'}" role="group" aria-label="Health, shield and mana">${h}</div>`;
}
function playerBarHtml(u) {
    const st = statusHtml(u), tag = stateTag(u), upg = u.pts
        ? `<span class=pb-upg title="${u.pts} upgrade point${u.pts > 1 ? 's' : ''} available" aria-label="Upgrade available"><img src="icons/upg.svg" alt=""></span>`
        : '';
    return `<div class=pb-panel><button class=pb-avatar onclick="openTree('${u.hero}',game.units[${u.id}])" aria-label="Open ${esc(u.hero)} skill tree" title="Skill tree${u.pts ? ' — ' + u.pts + ' upgrade point' + (u.pts > 1 ? 's' : '') : ''}">${fig(u.hero)}</button><div class=pb-info><div class=pb-name>${esc(u.hero)}${tag ? ` <span class=pb-tag>${esc(tag)}</span>` : ''}</div><div class=pb-player>${esc(u.pname)}</div></div><div class="stx pb-status">${upg}${st}</div></div>${pbBars(u)}`;
}
function actionPanelHtml(u) {
    const list = actionsOf(u), dis = (a) => u.mp < a.c || a.dis || (a.t != 'none' && !targetsOf(a, u).length), skills = HEROES[u.hero].s || [];
    const btns = list
        .map((a, i) => {
        const si = i - 1, isSkill = i > 0 && si < skills.length, lvl = isSkill ? u.sl[si] || 0 : 0, canUp = isSkill && u.pts > 0 && lvl < 3, disp = isSkill ? a.n.replace(/\s+Lv\d+$/, '') : a.n, raw = i === 0 ? 'Normal\nAttack' : disp === 'Skip Turn' ? 'Skip\nTurn' : disp, html = raw.split('\n').map(esc).join('<br>'), rom = ['', 'I', 'II', 'III'][lvl] || '', click = canUp ? `upg(${si})` : `pick(${i})`, off = !canUp && dis(a);
        return `<button class="act-btn${game.sel == a && !canUp ? ' on' : ''}${canUp ? ' upg' : ''}" onclick="${click}" ${off ? 'disabled' : ''} title="${canUp ? esc('Upgrade ' + a.n + ' — tap to spend 1 upgrade point') : ''}">${lvl ? `<span class=lvl>${rom}</span>` : ''}<span class=abn>${html}</span>${a.c ? `<span class=abmp>${a.c} MP</span>` : ''}${SHOWHELP && a.d ? `<span class=abdesc>${esc(a.d)}</span>` : ''}</button>`;
    })
        .join('');
    const upgBox = u.pts
        ? `<div class=pc-upg><small>${u.pts} upgrade point${u.pts > 1 ? 's' : ''}</small><div class=pc-btns>${skills
            .map((s, i) => {
            const lv = u.sl[i] || 0;
            return `<button onclick="upg(${i})" ${lv >= 3 ? 'disabled' : ''}>${esc(s[0])} Lv ${lv}→${lv + 1}</button>`;
        })
            .join('')}</div></div>`
        : '';
    const passive = SHOWHELP
        ? `<aside class=passive-card><b>${esc(u.hero)}</b><small>Passive</small><p>${esc(HEROES[u.hero].p)}</p>${upgBox}</aside>`
        : '';
    return `<div class="panel-inner${SHOWHELP ? ' showhelp' : ''}">${passive}<div class="act-wrap">${btns}<button class="help-btn${SHOWHELP ? ' on' : ''}" onclick="toggleHelp()" aria-label="${SHOWHELP ? 'Hide skill descriptions' : 'Show skill descriptions'}" title="${SHOWHELP ? 'Hide details' : 'Show skill details'}">${SHOWHELP ? '×' : ''}</button></div></div>`;
}
function render() {
    const scoreEl = document.querySelector('#score');
    if (scoreEl) {
        scoreEl.innerHTML = topScoreHtml();
        scoreEl.classList.toggle('many', game.teams.length > 2);
    }
    const tu = document.querySelector('#turn');
    if (tu)
        tu.textContent = 'Turn ' + String(Math.max(1, game.tick)).padStart(2, '0');
    const sbOv = document.querySelector('#ovScore');
    if (sbOv && !sbOv.hidden) {
        const sb = document.querySelector('#sbBody');
        if (sb)
            sb.innerHTML = sbHtml();
    }
    updateStage();
    requestAnimationFrame(() => requestAnimationFrame(() => layoutStage()));
    const w = winner(), hud = document.querySelector('#hud'), gx = game;
    if (w && !game.won) {
        game.won = 1;
        SFX.play('win');
        recordMatch(w);
        gx.winInfo = winData(w);
        renderWin();
    }
    if (!w) {
        const e = document.querySelector('#ovWin');
        if (e)
            e.hidden = true;
        if (gx.winInfo) {
            gx.winInfo = null;
            if (e)
                e.innerHTML = '';
        }
    }
    if (hud) {
        hud.classList.remove('won');
        hud.classList.toggle('help', SHOWHELP && !w);
    }
    const u = game.cur;
    const pb = document.querySelector('#playerbar');
    if (!u) {
        if (pb)
            pb.innerHTML = '';
        setPanel('', 'none');
        return;
    }
    if (pb)
        pb.innerHTML = playerBarHtml(u);
    if (game.busy) {
        setPanel('<div class="hud-busy"><span class="spin"></span> Resolving…</div>', 'busy');
        return;
    }
    setPanel(actionPanelHtml(u), 't' +
        u.id +
        '-' +
        game.tick +
        '-' +
        (game.sel ? game.sel.n : '') +
        '-' +
        SHOWHELP +
        '-' +
        u.mp +
        '-' +
        u.pts +
        '-' +
        u.sl.join(''));
}
const setup = {
    size: 5,
    mode: 'elim',
    /** Hero names per team, in seat order. */
    picks: { A: [], B: [], C: [], D: [] },
    /** Player names per team, in seat order. */
    pn: { A: [], B: [], C: [], D: [] },
    /** Index of each team's king (Protect the King). */
    king: { A: 0, B: 0 },
    ffaN: 3,
    /** The slot open in the hero picker (team, index), and the hero chosen there. */
    slot: null,
    pend: null,
    /* player numbers shown as placeholders, rebuilt by buildSetup */
    nums: undefined,
}, HERO_NAMES = Object.keys(HEROES).filter((k) => !HEROES[k].hid);
const MODES = {
    elim: 'Elimination',
    dm: 'Deathmatch',
    king: 'Protect the King',
    crown: 'Crown',
    ffa: 'Free-for-all',
};
const MLABEL = {
    elim: 'Elimination',
    dm: 'Deathmatch',
    king: 'Protect',
    crown: 'Crown',
    ffa: 'Free for All',
};
/* artwork per game mode: save a file next to index.html and name it here, e.g. {elim:'mode-elim.png'}; '' keeps the grey square */
const MODE_ART = { elim: '', dm: '', king: '', crown: '', ffa: '' };
const MODE_DESC = {
    elim: 'Knock out every enemy hero. The last team standing wins.',
    dm: 'Heroes respawn. The first team to the kill goal wins.',
    king: 'Pick one King per team. If your King falls, your team loses.',
    crown: 'One hero holds the Crown and scores a point each of its turns. Kill the holder to steal it. Heroes respawn.',
    ffa: 'Every player for themselves, 3 or 4 players. The last hero standing wins.',
};
const teamLetters = () => setup.mode == 'ffa' ? 'ABCD'.slice(0, setup.ffaN).split('') : ['A', 'B'];
function buildSetup() {
    if (setup.pn.A[0] === undefined && profile.name)
        setup.pn.A[0] = profile.name;
    const old = {};
    for (const q of 'ABCD') {
        const e = document.getElementById('name' + q);
        if (e && e.type !== 'hidden')
            old[q] = e.value;
    }
    setup.nums = {};
    const ffa = setup.mode == 'ffa', TLs = teamLetters(), nn = ffa ? 1 : setup.size;
    $('#sizeLbl').textContent = ffa ? 'Players' : 'Team size';
    $('#sizeSeg').setAttribute('aria-label', ffa ? 'Number of players' : 'Team size');
    $('#sizeSeg').innerHTML = (ffa ? [3, 4] : [2, 3, 4, 5])
        .map((n) => {
        const on = (ffa ? setup.ffaN : setup.size) == n;
        return `<button class="su-size${on ? ' on' : ''}" aria-pressed="${on}" onclick="${ffa ? 'setup.ffaN' : 'setup.size'}=${n};buildSetup()">${ffa ? n + ' players' : n + 'v' + n}</button>`;
    })
        .join('');
    $('#modeSeg').innerHTML = Object.keys(MODES)
        .map((v) => {
        const on = setup.mode == v;
        return `<button class="su-mode${on ? ' on' : ''}" aria-pressed="${on}" onclick="setup.mode='${v}';buildSetup()" style="--art:${MODE_ART[v] ? `url('${MODE_ART[v]}')` : 'none'}"><span class="su-thumb" aria-hidden="true"></span><span class="su-mlabel">${MLABEL[v]}</span></button>`;
    })
        .join('');
    $('#modeDesc').textContent = MODE_DESC[setup.mode];
    const goalOn = setup.mode == 'dm' || setup.mode == 'crown';
    $('#goalL').hidden = !goalOn;
    if (goalOn)
        $('#goalL').firstElementChild.textContent =
            setup.mode == 'crown' ? 'Points to Win' : 'Kills to Win';
    for (const t of TLs) {
        const p = setup.picks[t];
        p.length = Math.min(p.length, nn);
        if (setup.king[t] >= nn)
            setup.king[t] = 0;
        while (p.length < nn)
            p.push(HERO_NAMES.find((k) => !p.includes(k) && !TLs.slice(0, TLs.indexOf(t)).some((q) => setup.picks[q].includes(k))) || HERO_NAMES.find((k) => !p.includes(k)));
    }
    let h = '', num = 0;
    const rows = (q) => {
        const p = setup.picks[q];
        return p
            .map((k, i) => {
            num++;
            setup.nums[q + i] = num;
            return (`<div class="su-player${setup.mode == 'king' ? ' hasking' : ''}">` +
                `<span class="su-plab" aria-hidden="true">Player ${String(num).padStart(2, '0')}:</span>` +
                `<button class="slot" id="slot${q}${i}" onclick="openPick('${q}',${i})" aria-label="Player ${num}, ${k}. Change hero">${k}</button>` +
                `<input class="pn-in" id="pn${q}${i}" maxlength="16" tabindex="-1" aria-hidden="true" value="${esc(setup.pn[q][i] || '')}" oninput="setup.pn['${q}'][${i}]=this.value">` +
                (setup.mode == 'king'
                    ? `<button class="ksel${setup.king[q] == i ? ' on' : ''}" aria-pressed="${setup.king[q] == i}" title="${setup.king[q] == i ? 'This player is the King' : 'Make this player the King'}" onclick="setup.king['${q}']=${i};buildSetup()">${ico('crown')}</button>`
                    : '') +
                `</div>`);
        })
            .join('');
    };
    if (ffa) {
        h +=
            `<div class="su-team"><div class="su-thead"><span class="su-th">Players</span><span class="su-cols">Name</span></div>` +
                TLs.map((t) => rows(t)).join('') +
                `</div>`;
        h += TLs.map((t, i) => `<input type="hidden" id="name${t}" value="${esc(old[t] || 'Player ' + String(i + 1).padStart(2, '0'))}">`).join('');
    }
    else
        h += TLs.map((t, ti) => `<div class="su-team"><div class="su-thead"><span class="su-teamname"><input id="name${t}" maxlength="20" value="${esc(old[t] || 'Team ' + t)}" aria-label="Team ${t} name"><span class="su-colon">:</span></span>${ti ? '<span class="su-cols su-cols-b">Name</span>' : '<span class="su-cols">Name</span>'}</div>` +
            rows(t) +
            `</div>`).join('');
    $('#slots').innerHTML = h;
    $('#slots').classList.toggle('many', TLs.length > 2);
}
const A = (...x) => [1, 2, 3].map((L) => `+${2 * L} damage` + (x.length ? ' · ' + x[L - 1] : ''));
const UPGRADE_TEXT = {
    'Cross Slash': A('splash 70%', 'splash 90%', 'splash 100%'),
    'Shield Bash': ['stun on 3+', 'stun on 2+', 'stun on 1+'],
    'Brutal Consequence': A('penalty lasts 1 turn', 'no penalty', 'no penalty'),
    'Arm Wrestle': A('self-damage 3', 'self-damage 1', 'self-damage 1'),
    'Steel Focus': ['4 attack rolls', '5 attack rolls', '6 attack rolls'],
    Nirvana: ['heal 5 per turn', 'heal 6 per turn', 'heal 7 per turn'],
    'Healing Hands': ['+2 healing', '+4 healing', '+6 healing'],
    Resurrection: ['revive on 4+', 'revive on 3+', 'revive on 2+'],
    Fireball: A(),
    'Protection Spell': ['absorbs 2 hits', 'absorbs 3 hits', 'absorbs 4 hits'],
    'Shaking Bones': A(),
    'Horrors beyond Grave': ['stun on 5+', 'stun on 4+', 'stun on 3+'],
    'Magic Dust': ['+2 MP', '+4 MP', '+6 MP'],
    'Mana Curse': ['works on 4+', 'works on 3+', 'works on 2+'],
    Backstab: A(),
    'Sharpened Dagger': A(),
    'Invigorating Tune': ['+4 damage boost', '+5 damage boost', '+6 damage boost'],
    'Melodies of Love': ['4 less damage', '5 less damage', '6 less damage'],
    'Fangs Flurry': A(),
    'Bone Breaker': A(),
    'Tentacle Flurry': A(),
    'Poison Spit': A('poison on 3+', 'poison on 2+', 'poison on any roll'),
    Shriek: ['backlash remains', 'no backlash on teammates', 'no backlash on teammates'],
    'Transformation Spell': ['works on 4+', 'works on 3+', 'works on 2+'],
    'Healing Rain': ['+2 healing', '+4 healing', '+6 healing'],
    'Cleansiness Bubble': ['lasts 3 turns', 'lasts 4 turns', 'lasts 5 turns'],
    'Spear Dance': A(),
    'Sweet Fists': A(),
    'Below the belt strike': A(),
    'Sleight of Hand': ['works on 4+', 'works on 3+', 'works on 2+'],
    'Weak Point': A(),
    'Arrow Barrage': A(),
    'Till My Hammer Break': ['repair +2', 'repair +4', 'repair +6'],
    Warhammer: A(),
    Beacon: ['heal 4, 3, 2', 'heal 5, 4, 3', 'heal 6, 5, 4'],
    Miracle: ['+2 healing', '+4 healing', '+6 healing'],
    'Ice Storm': A('freeze on 3+', 'freeze on 2+', 'freeze on 1+'),
    'Cross Lightning': A('stun on 5+', 'stun on 4+', 'stun on 3+'),
    'Booty Bandit': ['fixed damage 7', 'fixed damage 9', 'fixed damage 11'],
    'Intimidating Presence': ['works on 4+', 'works on 3+', 'works on 2+'],
    'Breath of Fire': A(),
    'Primordial Roar': [
        'wave on 3+, 9 damage',
        'wave on 2+, 11 damage',
        'wave on any roll, 13 damage',
    ],
    Silence: ['lasts 3 turns', 'lasts 4 turns', 'lasts 5 turns'],
    'The Deceiving Eye': ['+2 damage on the confused hit', '+4 damage', '+6 damage'],
    Raise: ['skeleton 7 HP, 4 turns', 'skeleton 9 HP, 5 turns', 'skeleton 11 HP, 6 turns'],
    'Blood Absorb': ['drain +2', 'drain +4', 'drain +6'],
    'Killing Blow': A('boost +4', 'boost +5', 'boost +6'),
    'Herbal Aid': ['heal 6', 'heal 8', 'heal 10'],
    Bait: ['works on 3+', 'works on 2+', 'works on any roll'],
    'Demonic Laughter': ['works on 3+', 'works on 2+', 'works on any roll'],
    'Dark Moon': ['heal 1 per hidden turn', 'heal 2 per hidden turn', 'heal 3 per hidden turn'],
    Inspire: ['+4 damage boost', '+5 damage boost', '+6 damage boost'],
    Repair: ['repair +2', 'repair +4', 'repair +6'],
    'Spear Throw': A('cap lasts 1 turn', 'no damage cap', 'no damage cap'),
    'Poison Fog': ['all on 5+, target on 2+', 'all on 4+, target always', 'all on 3+, target always'],
    'Super Fumes': ['works on 3+, +3 boost', 'works on 2+, +4 boost', 'always works, +5 boost'],
    'Blind Attack': A(),
    'Ultimate Gamble': [
        'jackpot on 5+, damage 7',
        'jackpot on 4+, damage 5',
        'jackpot on 3+, no death on 1, damage 3',
    ],
};
let treeView = {};
function openTree(k, u) {
    treeView = { k, u };
    drawTree();
    $('#tree').hidden = false;
}
function drawTree() {
    const { k, u } = treeView, h = HEROES[k], inGame = game && !$('#game').hidden;
    $('#trTabs').innerHTML = (inGame
        ? game.units
            .filter((x) => !x.minion)
            .map((x) => `<button class="${x === u ? 'on' : ''}" onclick="openTree('${x.hero}',game.units[${x.id}])">${x.hero} (${x.team})</button>`)
        : HERO_NAMES.map((x) => `<button class="${x == k ? 'on' : ''}" onclick="openTree('${x}')"></button>`)).join('');
    $('#trBody').innerHTML =
        `<h2 style="margin:0">${k}</h2><div class=st>HP ${h.hp} · MP ${h.mp}${u ? ` · upgrade points: ${u.pts} · XP ${u.xp}/${u.next}` : ''}</div><div class=card style="margin:8px 0"> <b>Passive</b> — ${h.p}</div><div class=cols>` +
            h.s
                .map((s, i) => {
                const lv = u ? u.sl[i] : 0;
                return (`<div class=br><b>Skill ${i + 1}: ${s[0]}</b><div class="node base">Lv 0 · ${s[1]} MP · ${s[3]}</div>` +
                    [1, 2, 3]
                        .map((L) => {
                        const can = u && u === game.cur && !game.busy && u.pts > 0 && L == lv + 1;
                        return `<div class="node ${L <= lv ? 'got' : can ? 'can' : ''}" ${can ? `onclick="upg(${i});drawTree()"` : ''}>${L <= lv ? 'Owned' : can ? ico('upg') + ' Click to upgrade' : 'Locked'} Lv ${L} · ${Math.max(1, s[1] - L)} MP · ${UPGRADE_TEXT[s[0]][L - 1]}</div>`;
                    })
                        .join('') +
                    '</div>');
            })
                .join('') +
            '</div><div class=st>Every level also lowers the MP cost by 1 (minimum 1). Upgrades are earned with XP during the match.</div>';
}
function openPick(t, i) {
    setup.slot = [t, i];
    setup.pend = setup.picks[t][i];
    $('#pkTitle').textContent = `${$('#name' + t).value || 'Team ' + t} — Player ${i + 1}`;
    const n = $('#pkName');
    n.value = setup.pn[t][i] || '';
    n.placeholder = 'Player ' + String((setup.nums && setup.nums[t + i]) || i + 1).padStart(2, '0');
    drawPick();
    $('#picker').hidden = false;
}
/* the roster shows hero names; a player's own name is set here */
function pickerName(v) {
    if (!setup.slot)
        return;
    const [t, i] = setup.slot;
    setup.pn[t][i] = v;
    const el = document.getElementById('pn' + t + i);
    if (el)
        el.value = v;
    try {
        if (typeof online !== 'undefined' &&
            online.on &&
            !online.started &&
            typeof mpSync === 'function')
            mpSync();
    }
    catch (e) { }
}
function drawPick() {
    const [t, i] = setup.slot, p = setup.picks[t];
    $('#pkGrid').innerHTML = HERO_NAMES.map((k) => {
        const taken = p.includes(k) && p[i] != k;
        return `<button class="tile ${setup.pend == k ? 'sel' : ''}" ${taken ? 'disabled' : ''} onclick="setup.pend='${k}';drawPick()" ondblclick="confirmPick()"><b>${k}</b><br><small>HP ${HEROES[k].hp} · MP ${HEROES[k].mp}</small>${taken ? '<br><small>taken</small>' : ''}</button>`;
    }).join('');
    const k = setup.pend;
    $('#pkOk').disabled = !k;
    $('#pkInfo').innerHTML = k
        ? `<b>${k}</b> — HP ${HEROES[k].hp} · MP ${HEROES[k].mp}<br>Passive: ${HEROES[k].p}<br>` +
            HEROES[k].s.map((x) => ` <b>${x[0]}</b> (${x[1]} MP): ${x[3]}`).join('<br>') +
            `<br><button onclick="openTree('${k}')"> View skill tree</button>`
        : 'Tap a hero to see details.';
}
function confirmPick() {
    if (!setup.pend)
        return;
    const [t, i] = setup.slot;
    setup.picks[t][i] = setup.pend;
    closePick();
    buildSetup();
    const b = document.getElementById('slot' + t + i);
    if (b && matchMedia('(hover:hover)').matches)
        b.focus({ preventScroll: true });
}
function randPick() {
    const [t, i] = setup.slot;
    const f = HERO_NAMES.filter((k) => !setup.picks[t].includes(k) || setup.picks[t][i] == k);
    setup.pend = f[Math.floor(Math.random() * f.length)];
    drawPick();
}
function closePick() {
    $('#picker').hidden = true;
}
async function start() {
    const TLs = teamLetters(), nn = setup.mode == 'ffa' ? 1 : setup.size;
    let nx = 0;
    const pn = {};
    for (const t of TLs) {
        pn[t] = [];
        for (let i = 0; i < nn; i++) {
            nx++;
            pn[t][i] = (setup.pn[t] || [])[i] || 'Player ' + String(nx).padStart(2, '0');
        }
    }
    const cfg = {
        mode: setup.mode,
        size: setup.size,
        teams: TLs,
        picks: setup.picks,
        pn,
        king: setup.king,
        goal: +$('#goal').value,
        xp: +$('#xp').value,
        names: Object.fromEntries(TLs.map((q) => [
            q,
            $('#name' + q).value.trim() || (setup.mode == 'ffa' ? 'Player ' : 'Team ') + q,
        ])),
    };
    const r = newGame(cfg);
    if (r.error)
        return ($('#err').textContent = r.error);
    $('#menu').hidden = true;
    $('#setup').hidden = true;
    $('#game').hidden = false;
    buildStage();
    buildChat();
    await advance();
    game.busy = false;
    render();
}
const ARABIC_SCRIPT = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/;
function tagFa(root) {
    const f = (i) => {
        i.setAttribute('dir', 'auto');
        i.classList.toggle('fa', ARABIC_SCRIPT.test(i.value));
    };
    const el = root;
    if (el.matches && el.matches('input,textarea'))
        f(el);
    if (el.querySelectorAll)
        el.querySelectorAll('input,textarea').forEach(f);
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = w.nextNode()))
        if (ARABIC_SCRIPT.test(n.nodeValue) && n.parentElement)
            n.parentElement.classList.add('fa');
}
new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => {
    if (n.nodeType == 1)
        tagFa(n);
    else if (n.nodeType == 3 && ARABIC_SCRIPT.test(n.nodeValue) && n.parentElement)
        n.parentElement.classList.add('fa');
}))).observe(document.body, { childList: true, subtree: true });
document.addEventListener('input', (e) => {
    const t = e.target;
    if (t.matches && t.matches('input,textarea'))
        t.classList.toggle('fa', ARABIC_SCRIPT.test(t.value));
});
buildSetup();
menuUser();
menuFocus();
tagFa(document.body);
/* the startup screen goes away once the menu is built and fonts have had a moment to arrive */
Promise.race([
    document.fonts ? document.fonts.ready : 0,
    new Promise((r) => setTimeout(r, 1200)),
]).then(() => Load.ready());
