"use strict";
/* DRPG rules engine. It never touches the page, so it runs unchanged in the browser and in Node (server-side verification).
   The host must define these before calling into it: log, show, render, fxNum, fxHit, stageAct, stageReset, afterRun, onSpawn, notice, ico, SFX, sleep. */
let _rs = (Date.now() ^ 0x9e3779b9) >>> 0;
const rnd = () => {
    _rs = (_rs + 0x6d2b79f5) | 0;
    let t = Math.imul(_rs ^ (_rs >>> 15), 1 | _rs);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}, seedRng = (v) => {
    _rs = v >>> 0;
};
const d6 = () => 1 + Math.floor(rnd() * 6);
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const esc = (s) => s.replace(/[&<>"]/g, (c) => ESC[c]), sum = (a) => a.reduce((x, y) => x + y, 0);
// Hero table: [name, mpCost, targetType, description, fn]
const H = {
    Knight: {
        hp: 17,
        mp: 12,
        sh: 5,
        p: 'Holy Shield: 5 HP shield; damage above its HP just shatters it, never hurts you.',
        s: [
            [
                'Cross Slash',
                5,
                'enemy',
                "Also hits target's teammates for half damage",
                async (u, t) => {
                    const a = await atk(u, t, {});
                    for (const x of mates(t))
                        if (x !== t && x.alive)
                            applyDamage(x, Math.ceil(a.tot * Math.min(1, 0.5 + 0.2 * G.lv)), u);
                },
            ],
            [
                'Shield Bash',
                6,
                'enemy',
                'Roll 4+ to stun 1 turn. Always deals 2',
                async (u, t) => {
                    const r = d6();
                    await show(u.name + ' bash', [r], r >= 4 - G.lv ? 'Stunned!' : 'No stun');
                    if (r >= 4 - G.lv)
                        stun(t, 1);
                    applyDamage(t, 2, u);
                },
            ],
        ],
    },
    Berserker: {
        hp: 17,
        mp: 15,
        p: 'Rage: attack +1 for every turn that passes.',
        s: [
            [
                'Brutal Consequence',
                5,
                'enemy',
                'Roll twice; your damage is halved for the next 2 turns',
                async (u, t) => {
                    await atk(u, t, { twice: 1 });
                    u.halfT = Math.max(0, 3 - G.lv);
                },
            ],
            [
                'Arm Wrestle',
                8,
                'enemy',
                'Your roll > their defense roll: +5 dmg. Otherwise you take 5',
                async (u, t) => {
                    const a = calc(u, { tgt: t }), def = t.stun > 0 || t.nirv > 0 || t.doll ? 0 : d6();
                    await show(u.name + ' vs ' + t.name, def ? [a.rolls[0], def] : [a.rolls[0]], def ? 'Attack vs Defense' : 'Target cannot defend');
                    if (a.rolls[0] > def)
                        applyDamage(t, a.tot + 5, u);
                    else
                        applyDamage(u, Math.max(1, 5 - 2 * G.lv), t);
                },
            ],
        ],
    },
    Monk: {
        hp: 20,
        mp: 15,
        p: 'Calm Nerves: cannot be stunned.',
        s: [
            [
                'Steel Focus',
                7,
                'none',
                'Skip turn; next attack rolls 3 times',
                async (u) => {
                    u.triple = 3 + G.lv;
                    log(u.name + ' focuses...');
                },
            ],
            [
                'Nirvana',
                5,
                'none',
                'Skip 2 turns, heal 4 each, invulnerable meanwhile',
                async (u) => {
                    u.nirv = 2;
                    u.nl = G.lv;
                    log(u.name + ' enters Nirvana');
                },
            ],
        ],
    },
    Priest: {
        hp: 15,
        mp: 20,
        p: 'Golden Presence: teammates get +1 HP each turn, +1 MP every 2 turns.',
        s: [
            [
                'Healing Hands',
                4,
                'ally',
                'Heal target by your d6 roll',
                async (u, t) => {
                    const r = d6();
                    const b = 2 * G.lv;
                    await show(u.name + ' heal', [r], b ? '+' + b : '');
                    heal(t, r + b, u);
                    if (t.poison) {
                        t.poison = 0;
                        log(` ${t.name} is cleansed of poison`);
                    }
                },
            ],
            [
                'Resurrection',
                10,
                'dead',
                'Roll 5-6: revive dead teammate at half HP/MP',
                async (u, t) => {
                    const r = d6();
                    await show(u.name + ' resurrection', [r], r >= 5 - G.lv ? 'Success!' : 'Failed');
                    if (r >= 5 - G.lv) {
                        t.alive = true;
                        t.hp = Math.ceil(t.maxhp / 2);
                        t.mp = Math.ceil(t.maxmp / 2);
                        t.rev = 0;
                        log(t.name + ' is resurrected!');
                    }
                },
            ],
        ],
    },
    Mage: {
        hp: 15,
        mp: 20,
        p: 'Ancient Tome: +5 MP when you kill an enemy.',
        s: [
            ['Fireball', 5, 'enemy', 'Doubles your damage roll', (u, t) => atk(u, t, { fire: 1 })],
            [
                'Protection Spell',
                9,
                'ally',
                'Teammate takes half damage next time they are hit',
                async (u, t) => {
                    t.prot = 1 + G.lv;
                    log(t.name + ' is protected');
                },
            ],
        ],
    },
    Skeleton: {
        hp: 10,
        mp: 10,
        p: 'Clinging Soul: revives after dying (1 turn longer each time) while a teammate lives.',
        s: [
            [
                'Shaking Bones',
                5,
                'enemy',
                'First roll not a 6: +3 damage',
                (u, t) => atk(u, t, { shaking: 1 }),
            ],
            [
                'Horrors beyond Grave',
                10,
                'enemy',
                'Roll 6: stun target 2 turns',
                async (u, t) => {
                    const r = d6();
                    await show(u.name + ' horrors', [r], r >= 6 - G.lv ? 'Stunned!' : 'Failed');
                    if (r >= 6 - G.lv)
                        stun(t, 2);
                },
            ],
        ],
    },
    Pixie: {
        hp: 15,
        mp: 17,
        p: 'Nimble: evade one fatal attack completely.',
        s: [
            [
                'Magic Dust',
                5,
                'ally',
                'Restore teammate MP by your d6 roll',
                async (u, t) => {
                    const r0 = d6(), r = r0 + 2 * G.lv;
                    await show(u.name + ' dust', [r0], G.lv ? '+' + 2 * G.lv + ' bonus' : '');
                    t.mp = Math.min(t.maxmp, t.mp + r);
                    log(`${t.name} +${r} MP`);
                },
            ],
            [
                'Mana Curse',
                12,
                'enemy',
                'Roll 5-6: target MP halved',
                async (u, t) => {
                    const r = d6();
                    await show(u.name + ' curse', [r], r >= 5 - G.lv ? 'Cursed!' : 'Failed');
                    if (r >= 5 - G.lv) {
                        if (immune(t))
                            return log(` ${t.name} is immune to status ailments!`);
                        t.mp = Math.floor(t.mp / 2);
                        log(t.name + ' MP halved');
                    }
                },
            ],
        ],
    },
    Rogue: {
        hp: 17,
        mp: 12,
        p: 'Bloodsport: each kill permanently gives +2 damage.',
        s: [
            [
                'Backstab',
                5,
                'enemy',
                '+3 damage vs a stunned enemy',
                (u, t) => atk(u, t, { backstab: 1 }),
            ],
            [
                'Sharpened Dagger',
                10,
                'enemy',
                '5 also counts as 6 (bonus rolls)',
                (u, t) => atk(u, t, { sharp: 1 }),
            ],
        ],
    },
    Bard: {
        hp: 15,
        mp: 17,
        p: 'Heroic Tales: a kill by you or a teammate grants +2 damage for 1 turn.',
        s: [
            [
                'Invigorating Tune',
                5,
                'ally',
                'Teammate +3 damage for 1 turn',
                async (u, t) => {
                    boost(t, 3 + G.lv, 1 + +(t === u));
                    log(t.name + ' +' + (3 + G.lv) + ' damage');
                },
            ],
            [
                'Melodies of Love',
                8,
                'ally',
                'Teammate takes 3 less damage for 1 turn',
                async (u, t) => {
                    t.meloT = 1;
                    t.meloV = 3 + G.lv;
                    log(t.name + ' takes -3 damage');
                },
            ],
        ],
    },
    Werewolf: {
        hp: 20,
        mp: 12,
        p: 'Tough Hide: takes -2 damage.',
        s: [
            [
                'Fangs Flurry',
                6,
                'enemy',
                'Keep rolling while each roll >= previous',
                (u, t) => atk(u, t, { flurry: 1 }),
            ],
            [
                'Bone Breaker',
                8,
                'enemy',
                'Attack; if first roll is even, target stunned 1 turn',
                async (u, t) => {
                    const a = await atk(u, t, {});
                    if (a.rolls[0] % 2 == 0 && t.alive)
                        stun(t, 1);
                },
            ],
        ],
    },
    Kraken: {
        hp: 25,
        mp: 15,
        p: 'Sluggish: +2 on all damage, but you only act every other turn.',
        s: [
            [
                'Tentacle Flurry',
                7,
                'none',
                'One roll hits ALL enemies (no bonus roll on 6)',
                async (u) => {
                    const a = calc(u, { nobonus: 1 });
                    await show(u.name + ' flurry', a.rolls, a.note);
                    for (const x of live(foes(u))) {
                        if (!u.alive)
                            break;
                        await defend(u, x, a.tot);
                    }
                },
            ],
            [
                'Poison Spit',
                10,
                'enemy',
                'Attack; first roll 4+ poisons: 2 dmg/turn for 3 turns (Healing Hands cleanses)',
                async (u, t) => {
                    const a = await atk(u, t, {});
                    if (a.rolls[0] > 3 - G.lv && t.alive) {
                        if (immune(t))
                            return log(` ${t.name} is immune to poison!`);
                        t.poison = 3;
                        t.pby = u.id;
                        log(` ${t.name} is poisoned!`);
                    }
                },
            ],
        ],
    },
    Witch: {
        hp: 17,
        mp: 15,
        p: 'Heretic Daughter: an enemy who attacks you twice in a row is stunned for 1 turn.',
        s: [
            [
                'Shriek',
                7,
                'enemy',
                'Stun target 2 turns, but a random teammate is stunned 1 turn (lvl 2+: no backlash)',
                async (u, t) => {
                    stun(t, 2);
                    const tm = live(mates(u)).filter((x) => x !== u);
                    if (G.lv < 2 && tm.length) {
                        const m = tm[Math.floor(rnd() * tm.length)];
                        log(` Backlash hits ${m.name}`);
                        stun(m, 1);
                    }
                },
            ],
            [
                'Transformation Spell',
                10,
                'enemy',
                'Roll 5+: target becomes a doll (10 HP, 0 MP, cannot act) for 1 turn',
                async (u, t) => {
                    const r = d6();
                    await show(u.name + ' transform', [r], r >= 5 - G.lv ? 'Transformed!' : 'Failed');
                    if (r >= 5 - G.lv) {
                        if (t.nirv > 0)
                            return log(t.name + ' is invulnerable!');
                        if (t.doll)
                            return;
                        if (immune(t))
                            return log(` ${t.name} is immune to status ailments!`);
                        t.orig = { hp: t.hp, mp: t.mp, maxhp: t.maxhp };
                        t.hp = 10;
                        t.maxhp = 10;
                        t.mp = 0;
                        t.doll = true;
                        log(` ${t.name} becomes a doll!`);
                    }
                },
            ],
        ],
    },
    Angel: {
        hp: 15,
        mp: 17,
        p: 'God Blessing: immune to every status ailment (stun, poison, doll, mana curse).',
        s: [
            [
                'Healing Rain',
                7,
                'ally',
                'Keep rolling your heal while each roll >= previous; heal the total',
                async (u, t) => {
                    const rs = [];
                    let p = 0, x, ok, tot = 0;
                    do {
                        x = d6();
                        rs.push(x);
                        ok = x >= p;
                        if (ok)
                            tot += x;
                        p = x;
                    } while (ok);
                    const b = 2 * G.lv;
                    await show(u.name + ' healing rain', rs, `= ${tot}${b ? ' +' + b : ''}`);
                    heal(t, tot + b, u);
                },
            ],
            [
                'Cleansiness Bubble',
                10,
                'ally',
                'Teammate is immune to status ailments for 2 turns (+1 per level)',
                async (u, t) => {
                    t.clean = 2 + G.lv;
                    log(` ${t.name} is protected from status ailments`);
                },
            ],
        ],
    },
    Spearman: {
        hp: 20,
        mp: 15,
        p: 'Tall Tale: +2 damage for every dead teammate.',
        s: [
            [
                'Spear Dance',
                6,
                'enemy2',
                'Hit TWO targets with one roll, at -3 damage (tap two enemies)',
                async (u, t, t2) => {
                    const a = calc(u, { pen: 3 });
                    await show(u.name + ' dance', a.rolls, a.note);
                    for (const x of [t, t2].filter((y) => !!y)) {
                        if (!u.alive)
                            break;
                        if (x.alive)
                            await defend(u, x, a.tot);
                    }
                },
            ],
            [
                'Spear Throw',
                8,
                'enemy',
                '+4 damage, but your damage is capped at 2 for your next 2 turns (lvl 2+: no cap)',
                async (u, t) => {
                    await atk(u, t, { bonus: 4, bn: 'Spear Throw' });
                    u.capT = Math.max(0, 3 - G.lv);
                },
            ],
        ],
    },
    Chemist: {
        hp: 15,
        mp: 15,
        p: 'Poisonous Hands: every attack has a 25% chance to poison the enemy for 2 turns.',
        s: [
            [
                'Poison Fog',
                5,
                'enemy',
                'Roll 6: poison ALL enemies. Roll 3-5: poison only the target. Else fails',
                async (u, t) => {
                    const r = d6(), all = r >= 6 - G.lv, one = r > 2 - G.lv;
                    await show(u.name + ' fog', [r], all ? 'Toxic cloud on everyone!' : one ? 'Target poisoned' : 'Failed');
                    if (all)
                        for (const x of live(foes(u)))
                            poison(x, u, 2);
                    else if (one)
                        poison(t, u, 2);
                },
            ],
            [
                'Super Fumes',
                12,
                'none',
                'Roll 4+: all teammates get +2 damage for 1 turn',
                async (u) => {
                    const r = d6();
                    await show(u.name + ' fumes', [r], r > 3 - G.lv ? 'Boosted!' : 'Failed');
                    if (r > 3 - G.lv)
                        for (const x of live(mates(u))) {
                            boost(x, 2 + G.lv, 1 + +(x === u));
                            if (x !== u)
                                x.helpers[u.id] = G.tick;
                        }
                },
            ],
        ],
    },
    Gambler: {
        hp: 17,
        mp: 12,
        p: 'Lady Luck Favorite: 40% chance to cheat death (survive a fatal hit at 1 HP).',
        s: [
            [
                'Blind Attack',
                6,
                'none',
                'Attack a random enemy with +3 damage',
                async (u) => {
                    const f0 = live(foes(u)), f = f0.filter((x) => !(x.moon > 0)), p = f.length ? f : f0, t = p[Math.floor(rnd() * p.length)];
                    log(` ${u.name} swings blindly at ${t.name}`);
                    await atk(u, t, { bonus: 3, bn: 'Blind Attack' });
                },
            ],
            [
                'Ultimate Gamble',
                12,
                'none',
                'Roll 6: full HP. Roll 1: you die. Otherwise you take 9 damage',
                async (u) => {
                    const r = d6();
                    await show(u.name + ' gamble', [r], r >= 6 - G.lv ? 'JACKPOT!' : r == 1 && G.lv < 3 ? 'Snake eyes...' : 'Ouch');
                    if (r >= 6 - G.lv)
                        heal(u, u.maxhp, u);
                    else if (r == 1 && G.lv < 3) {
                        log(` ${u.name} loses the gamble`);
                        die(u, null);
                    }
                    else {
                        const d = Math.max(1, 9 - 2 * G.lv), real = Math.min(d, u.hp);
                        u.hp -= d;
                        u.taken += real;
                        log(` ${u.name} takes <b>${d}</b> damage`);
                        if (u.hp <= 0 && !luck(u))
                            die(u, null);
                    }
                },
            ],
        ],
    },
    Goblin: {
        hp: 17,
        mp: 15,
        p: 'Shifty: 25% chance to completely dodge an attack.',
        s: [
            [
                'Sweet Fists',
                5,
                'enemy',
                '+5 damage if the target is below half HP',
                (u, t) => atk(u, t, t.hp < t.maxhp / 2 ? { bonus: 5, bn: 'Sweet Fists' } : {}),
            ],
            [
                'Below the belt strike',
                9,
                'enemy',
                'Every roll below 4 gives you another roll automatically',
                (u, t) => atk(u, t, { low: 1 }),
            ],
        ],
    },
    Thief: {
        hp: 15,
        mp: 17,
        p: 'Lightning Fast: every other turn (1st, 3rd, 5th...) your attack gets an extra roll.',
        s: [
            [
                'Sleight of Hand',
                6,
                'none',
                'Roll 5-6: you act twice next turn',
                async (u) => {
                    const r = d6();
                    await show(u.name + ' sleight', [r], r >= 5 - G.lv ? 'Acts twice next turn!' : 'Fumbled');
                    if (r >= 5 - G.lv)
                        u.nextDouble = true;
                },
            ],
            [
                'Dark Moon',
                10,
                'none',
                'Go invisible for 2 turns: you cannot act, and nothing can touch you',
                async (u) => {
                    u.moon = 2;
                    u.ml = G.lv;
                    log(`${u.name} vanishes into the dark moon`);
                },
            ],
        ],
    },
    Paladin: {
        hp: 20,
        mp: 10,
        sh: 10,
        p: 'Holy Armor: a 10 HP armor. Hits that break it never hurt your HP.',
        s: [
            [
                'Inspire',
                5,
                'none',
                'Boost yourself +3 damage for 2 turns',
                async (u) => {
                    boost(u, 3 + G.lv, 3);
                    log(`${u.name} is inspired: +${3 + G.lv} damage`);
                },
            ],
            [
                'Repair',
                8,
                'none',
                'Repair your armor by your d6 roll',
                async (u) => {
                    const r = d6(), b = 2 * G.lv, m = H[u.hero].sh;
                    await show(u.name + ' repair', [r], b ? '+' + b : '');
                    u.shield = Math.min(m, u.shield + r + b);
                    log(`${u.name} repairs armor (${u.shield}/${m})`);
                },
            ],
        ],
    },
    Archer: {
        hp: 17,
        mp: 15,
        p: 'Focused: your total damage dealt / 4 (rounded down) is added to every attack.',
        s: [
            [
                'Weak Point',
                5,
                'enemy',
                'Roll 1-2: +1, roll 3-4: +2, roll 5-6: +3 damage',
                (u, t) => atk(u, t, { wp: 1 }),
            ],
            [
                'Arrow Barrage',
                10,
                'none',
                'Hit EVERY enemy with one attack that has two guaranteed rolls',
                async (u) => {
                    const a = calc(u, { twice: 1 });
                    await show(u.name + ' barrage', a.rolls, a.note);
                    for (const x of live(foes(u))) {
                        if (!u.alive)
                            break;
                        await defend(u, x, a.tot);
                    }
                },
            ],
        ],
    },
    Blacksmith: {
        hp: 20,
        mp: 12,
        p: 'Unit of a Man: takes 3 less damage while below half HP.',
        s: [
            [
                'Till My Hammer Break',
                5,
                'armored',
                'Repair a teammate armor or shield by your d6 roll, but you are stunned next turn',
                async (u, t) => {
                    const r = d6(), b = 2 * G.lv, m = H[t.hero].sh;
                    await show(u.name + ' hammer', [r], b ? '+' + b : '');
                    t.shield = Math.min(m, t.shield + r + b);
                    log(`${t.name} armor repaired (${t.shield}/${m})`);
                    stun(u, 1);
                    log(`${u.name} is worn out`);
                },
            ],
            ['Warhammer', 9, 'enemy', 'Triples your damage roll', (u, t) => atk(u, t, { x3: 1 })],
        ],
    },
    Cleric: {
        hp: 15,
        mp: 20,
        p: 'Halo: every 2 assists gives you +1 bonus to all your healing.',
        s: [
            [
                'Beacon',
                6,
                'none',
                'Heal your whole party 3 now, then 2, then 1 on their next turns',
                async (u) => {
                    const f = 3 + G.lv;
                    for (const x of live(mates(u))) {
                        heal(x, f, u);
                        x.beacon = [2 + G.lv, 1 + G.lv];
                        x.bsrc = u.id;
                    }
                    log(`${u.name} lights the beacon`);
                },
            ],
            [
                'Miracle',
                10,
                'ally',
                'Heal a teammate for double your d6 roll',
                async (u, t) => {
                    const r = d6(), b = 2 * G.lv;
                    await show(u.name + ' miracle', [r], 'x2' + (b ? ' +' + b : ''));
                    heal(t, r * 2 + b, u);
                },
            ],
        ],
    },
    Sorcerer: {
        hp: 15,
        mp: 20,
        p: 'Magic Resistant: takes 2 less damage from magic spells (Fireball, Ice Storm, Cross Lightning).',
        s: [
            [
                'Ice Storm',
                6,
                'enemy',
                'Double damage roll. If it exceeds 10, roll 4+ to freeze the target for 2 turns',
                async (u, t) => {
                    const a = await atk(u, t, { fire: 1 });
                    if (a.tot > 10 && t.alive) {
                        const r = d6();
                        await show(u.name + ' freeze', [r], r >= 4 - G.lv ? 'Frozen!' : 'Resisted');
                        if (r >= 4 - G.lv) {
                            stun(t, 2);
                            if (t.stun > 0) {
                                t.frozen = 2;
                                log(`${t.name} is frozen`);
                            }
                        }
                    }
                },
            ],
            [
                'Cross Lightning',
                15,
                'enemy',
                'Damage dealt also hits the target teammates for 2 less. A roll of 6 stuns the target 1 turn',
                async (u, t) => {
                    const before = t.taken, a = await atk(u, t, {}), got = t.taken - before;
                    if (got > 2)
                        for (const x of mates(t))
                            if (x !== t && x.alive)
                                applyDamage(x, got - 2, u);
                    if (a.rolls[0] >= 6 - G.lv && t.alive) {
                        stun(t, 1);
                        log(`${t.name} is shocked`);
                    }
                },
            ],
        ],
    },
    Pirate: {
        hp: 20,
        mp: 12,
        p: 'Sea Dog: any attack whose dice total goes above 6 (a bonus roll happened) adds a permanent +2 to all your attacks.',
        s: [
            [
                'Booty Bandit',
                6,
                'enemy',
                'Fixed 5 damage (defense applies). Also steals XP equal to your d6 roll',
                async (u, t) => {
                    const r = d6(), st = Math.min(t.xp, r);
                    await show(u.name + ' steal', [r], `steals ${st} XP`);
                    t.xp -= st;
                    addXp(u, st);
                    await defend(u, t, 5 + 2 * G.lv);
                },
            ],
            [
                'Intimidating Presence',
                9,
                'enemy',
                'Roll 5+: target deals 2 less damage and takes 2 more for 2 of its turns',
                async (u, t) => {
                    const r = d6();
                    await show(u.name + ' intimidate', [r], r >= 5 - G.lv ? 'Intimidated!' : 'Unfazed');
                    if (r >= 5 - G.lv) {
                        if (immune(t))
                            return log(`${t.name} is immune to status effects!`);
                        t.intim = 3;
                        log(`${t.name} is intimidated`);
                    }
                },
            ],
        ],
    },
    Dragon: {
        hp: 25,
        mp: 10,
        p: 'Obsidian Scales: takes 2 less damage, but you only act every other turn.',
        s: [
            ['Breath of Fire', 5, 'enemy', 'Triples your damage roll', (u, t) => atk(u, t, { x3: 1 })],
            [
                'Primordial Roar',
                10,
                'enemy',
                'Stun the target 2 turns. Then roll 4+ to hit ALL enemies for 7 damage',
                async (u, t) => {
                    stun(t, 2);
                    log(`${u.name} roars`);
                    const r = d6(), w = 4 - G.lv;
                    await show(u.name + ' roar', [r], r >= w ? 'Shockwave!' : 'Just a roar');
                    if (r >= w)
                        for (const x of live(foes(u)))
                            applyDamage(x, 7 + 2 * G.lv, u);
                },
            ],
        ],
    },
    Sage: {
        hp: 15,
        mp: 17,
        p: 'Wisdom of Solomon: after an attack that hurts, you regain MP equal to 25% of the attack roll.',
        s: [
            [
                'Silence',
                6,
                'enemy',
                'Randomly disable one of the target skills for 2 of its turns',
                async (u, t) => {
                    if (immune(t) || !H[t.hero].s.length)
                        return log(`${t.name} cannot be silenced`);
                    t.sil = { i: Math.floor(rnd() * 2), n: 3 + G.lv };
                    log(`${t.name} loses ${H[t.hero].s[t.sil.i][0]}`);
                },
            ],
            [
                'The Deceiving Eye',
                10,
                'enemy',
                'Confuse the target into attacking a teammate. A kill counts for you; otherwise you get the assist',
                async (u, t) => {
                    const vs = live(mates(t)).filter((x) => x !== t && !(x.moon > 0));
                    if (immune(t) || !vs.length)
                        return log(`${t.name} is not fooled`);
                    const v = vs[Math.floor(rnd() * vs.length)];
                    log(`${t.name} is confused and attacks ${v.name}!`);
                    G.credit = u;
                    try {
                        await atk(t, v, {});
                    }
                    finally {
                        G.credit = null;
                    }
                    if (v.alive)
                        v.hitBy.add(u.id);
                },
            ],
        ],
    },
    Necromancer: {
        hp: 15,
        mp: 17,
        p: 'Dark Self: one free instant resurrection after dying, at half HP.',
        s: [
            [
                'Raise',
                8,
                'none',
                'Summon a skeleton (5 HP, basic attacks only) for 3 turns. Max 2 at once. You control it',
                async (u) => {
                    raise(u);
                },
            ],
            [
                'Blood Absorb',
                6,
                'enemy',
                'Drain half your d6 roll from the target and heal it yourself',
                async (u, t) => {
                    const r = d6(), d = Math.ceil(r / 2) + 2 * G.lv;
                    await show(u.name + ' drain', [r], 'drains ' + d);
                    const tb = t.taken;
                    applyDamage(t, d, u);
                    const got = t.taken - tb;
                    if (got)
                        heal(u, got, u);
                },
            ],
        ],
    },
    Hunter: {
        hp: 17,
        mp: 12,
        p: 'On Fire: killing a target doubles your next attack. Kills in a row stack (x3, x4...). A non-kill resets it.',
        s: [
            [
                'Killing Blow',
                6,
                'enemy',
                '+3 damage. If it kills, you get +3 damage for 3 turns',
                async (u, t) => {
                    const a = await atk(u, t, { bonus: 3, bn: 'Killing Blow' });
                    if (a.killed && u.alive)
                        boost(u, 3 + G.lv, 4);
                },
            ],
            [
                'Herbal Aid',
                8,
                'ally',
                'Heal yourself or a teammate for 4 HP',
                async (u, t) => {
                    heal(t, 4 + 2 * G.lv, u);
                },
            ],
        ],
    },
    Imp: {
        hp: 15,
        mp: 15,
        p: 'Shenanigans: +2 damage whenever you attack a different target than your previous attack.',
        s: [
            [
                'Bait',
                7,
                'none',
                'Roll 4+: enemies can only target you for 2 rounds, and you take 2 less damage',
                async (u) => {
                    const r = d6();
                    await show(u.name + ' bait', [r], r >= 4 - G.lv ? 'Taunted!' : 'Ignored');
                    if (r >= 4 - G.lv) {
                        u.bait = 2;
                        log(`${u.name} draws every eye`);
                    }
                },
            ],
            [
                'Demonic Laughter',
                12,
                'enemy2',
                'Roll 4+: stun two targets for 1 turn (tap two enemies)',
                async (u, t, t2) => {
                    const r = d6();
                    await show(u.name + ' laughter', [r], r >= 4 - G.lv ? 'Stunned!' : 'Nobody laughs');
                    if (r >= 4 - G.lv)
                        for (const x of [t, t2].filter((y) => !!y))
                            stun(x, 1);
                },
            ],
        ],
    },
    Minion: {
        hid: true,
        hp: 5,
        mp: 0,
        p: 'Summoned skeleton: basic attacks only, lasts 3 turns. Controlled by the Necromancer.',
        s: [],
    },
};
let G;
const luck = (t) => {
    if (t.hero == 'Necromancer' && !t.dsUsed) {
        t.dsUsed = true;
        t.hp = Math.ceil(t.maxhp / 2);
        log(`${t.name} rises again (Dark Self)!`);
        return true;
    }
    if (t.hero == 'Gambler' && rnd() < 0.4) {
        t.hp = 1;
        log(` ${t.name} cheats death!`);
        return true;
    }
    return false;
};
function poison(t, src, n) {
    if (immune(t))
        return log(` ${t.name} is immune to poison!`);
    t.poison = Math.max(t.poison, n);
    t.pby = src.id;
    SFX.play('poison');
    log(` ${t.name} is poisoned!`);
}
const immune = (t) => t.hero == 'Angel' || t.clean > 0 || t.moon > 0;
const mates = (u) => G.units.filter((x) => x.team == u.team), foes = (u) => G.units.filter((x) => x.team != u.team), live = (us) => us.filter((x) => x.alive);
function addXp(u, n) {
    u.xp += n;
    while (u.xp >= u.next) {
        u.next += G.step;
        if (u.sl[0] + u.sl[1] + u.pts < 6) {
            u.pts++;
            log(` ${u.name} earned an upgrade point!`);
            SFX.play('point');
        }
    }
}
function boost(u, v, t) {
    SFX.play('buff');
    u.boosts.push({ v, t });
}
function heal(t, n, src = t) {
    if (src.hero == 'Cleric')
        n += Math.floor(src.assists / 2);
    const g = Math.min(n, t.maxhp - t.hp);
    t.hp += g;
    src.healed += g;
    addXp(src, g);
    log(`${t.name} heals ${g} HP`);
    if (g) {
        fxNum(t, '+' + g, 'hl');
        SFX.play('heal');
    }
    render();
}
function stun(t, n) {
    if (t.hero == 'Monk')
        return log(t.name + ' cannot be stunned!');
    if (immune(t))
        return log(` ${t.name} is immune to status ailments!`);
    if (G.cur && G.cur !== t)
        t.hitBy.add(G.cur.id);
    t.stun = Math.max(t.stun, n);
    SFX.play('stun');
    log(t.name + ' is stunned for ' + n);
}
function calc(u, m) {
    let n = m.twice ? 2 : 1;
    if (u.triple) {
        n = u.triple;
        u.triple = 0;
    }
    if (u.fast)
        n++;
    let rolls = [], cnt = [];
    for (let i = 0; i < n; i++) {
        if (m.flurry) {
            let p = 0, x, ok;
            do {
                x = d6();
                rolls.push(x);
                ok = x >= p;
                if (ok)
                    cnt.push(x);
                p = x;
            } while (ok);
        }
        else {
            let x;
            do {
                x = d6();
                rolls.push(x);
                cnt.push(x);
            } while (!m.nobonus && (x == 6 || (m.sharp && x == 5) || (m.low && x < 4)));
        }
    }
    let base = sum(cnt);
    if (m.fire)
        base *= 2;
    if (m.x3)
        base *= 3;
    if (u.hero == 'Hunter' && u.fire > 0)
        base *= 1 + u.fire;
    /* flat modifiers: [label, amount] */
    const f = [];
    if (u.hero == 'Berserker' && u.rage)
        f.push(['Rage', u.rage]);
    if (u.hero == 'Rogue' && u.kills)
        f.push(['Bloodsport', 2 * u.kills]);
    u.boosts.forEach((b) => f.push(['Boost', b.v]));
    if (u.hero == 'Kraken')
        f.push(['Sluggish', 2]);
    if (u.sd)
        f.push(['Sea Dog', u.sd]);
    if (u.hero == 'Imp' && m.tgt && u.lastT !== m.tgt.id)
        f.push(['Shenanigans', 2]);
    if (u.intim > 0)
        f.push(['Intimidated', -2]);
    if (u.hero == 'Archer') {
        const q = Math.floor(u.dealt / 4);
        if (q)
            f.push(['Focused', q]);
    }
    if (m.wp)
        f.push(['Weak Point', [1, 1, 2, 2, 3, 3][rolls[0] - 1]]);
    if (u.hero == 'Spearman') {
        const d = mates(u).filter((x) => !x.alive).length;
        if (d)
            f.push(['Tall Tale', 2 * d]);
    }
    if (m.pen)
        f.push(['Spear Dance', -m.pen]);
    if (m.bonus)
        f.push([m.bn || 'Bonus', m.bonus]);
    if (G.lv)
        f.push(['Skill Lv' + G.lv, 2 * G.lv]);
    if (m.shaking && rolls[0] != 6)
        f.push(['Shaking Bones', 3]);
    if (m.backstab && m.tgt && m.tgt.stun > 0)
        f.push(['Backstab', 3]);
    let tot = Math.max(0, base + sum(f.map((x) => x[1]))), note = f.map((x) => `${x[1] < 0 ? '' : '+'}${x[1]} ${x[0]}`).join(' ');
    if (m.fire)
        note = 'x2 ' + note;
    if (m.x3)
        note = 'x3 ' + note;
    if (u.hero == 'Hunter' && u.fire > 0)
        note = 'x' + (1 + u.fire) + ' ' + note;
    if (u.halfT > 0) {
        tot = Math.floor(tot / 2);
        note += ' (halved)';
    }
    if (u.capT > 0) {
        tot = Math.min(tot, 2);
        note += ' (capped at 2)';
    }
    return { rolls, base, tot, note: `${note} = <b>${tot}</b>` };
}
async function atk(u, t, m) {
    m.tgt = t;
    const a = calc(u, m);
    await show(u.name + ' attack', a.rolls, a.note);
    if (u.hero == 'Pirate' && a.base > 6) {
        u.sd = (u.sd || 0) + 2;
        log(`${u.name}: Sea Dog, +2 permanent damage (total +${u.sd})`);
    }
    if (u.hero == 'Imp')
        u.lastT = t.id;
    const tb = t.taken;
    await defend(u, t, a.tot);
    a.killed = !t.alive;
    if (u.hero == 'Hunter')
        u.fire = a.killed ? (u.fire || 0) + 1 : 0;
    if (u.hero == 'Sage' && t.taken > tb) {
        const g = Math.ceil(a.tot * 0.25);
        u.mp = Math.min(u.maxmp, u.mp + g);
        log(`${u.name} regains ${g} MP (Wisdom of Solomon)`);
    }
    if (u.hero == 'Chemist' && u.alive && t.alive && rnd() < 0.25) {
        log(' Poisonous Hands!');
        poison(t, u, 2);
    }
    return a;
}
async function defend(u, t, tot) {
    if (t.hero == 'Witch') {
        if (t.last === u.id) {
            t.last = -1;
            log(` ${t.name}'s curse stuns ${u.name}!`);
            stun(u, 1);
        }
        else
            t.last = u.id;
    }
    if (t.moon > 0) {
        log(`${t.name} is invisible`);
        return;
    }
    if (t.hero == 'Goblin' && !(t.stun > 0) && !t.doll && !(t.nirv > 0) && rnd() < 0.25) {
        log(`${t.name} dodges the attack!`);
        fxNum(t, 'Dodge', 'hl');
        SFX.play('dodge');
        return;
    }
    if (t.stun > 0 || t.nirv > 0 || t.doll) {
        log(t.name + ' cannot defend');
        applyDamage(t, tot, u);
    }
    else {
        const r = d6();
        await show(t.name + ' defense', [r], r == 6 ? 'Reflect!' : r >= 4 ? 'Half damage' : 'No block');
        if (r == 6)
            applyDamage(u, tot, t);
        else
            applyDamage(t, r >= 4 ? Math.ceil(tot / 2) : tot, u);
    }
}
function undoll(t, keep) {
    const o = t.orig;
    if (keep)
        t.hp = Math.max(1, o.hp - (10 - t.hp));
    t.maxhp = o.maxhp;
    t.mp = o.mp;
    t.doll = false;
}
function applyDamage(t, d, src) {
    if (t.nirv > 0 || t.moon > 0)
        return log(`${t.name} cannot be touched!`);
    if (t.prot) {
        d = Math.ceil(d / 2);
        t.prot--;
    }
    if (t.meloT > 0)
        d -= t.meloV || 3;
    if (t.hero == 'Werewolf')
        d -= 2;
    if (t.hero == 'Dragon')
        d -= 2;
    if (t.bait > 0)
        d -= 2;
    if (t.intim > 0)
        d += 2;
    if (t.hero == 'Blacksmith' && t.hp < t.maxhp / 2)
        d -= 3;
    if (t.hero == 'Sorcerer' && G.magic)
        d -= 2;
    d = Math.max(0, d);
    if (t.shield > 0 && d > 0) {
        SFX.play('block');
        t.shield = Math.max(0, t.shield - d);
        return log(` ${t.name}'s shield absorbs ${d}${t.shield ? '' : ' and shatters'}`);
    }
    if (t.hero == 'Pixie' && t.nimble && d >= t.hp) {
        t.nimble = false;
        return log(` ${t.name} evades a fatal attack!`);
    }
    const real = Math.min(d, t.hp);
    t.hp -= d;
    t.taken += real;
    if (src) {
        src.dealt += real;
        addXp(src, real);
        if (real > 0 && src !== t)
            t.hitBy.add(src.id);
    }
    log(` ${t.name} takes <b>${d}</b> damage`);
    fxHit(t, d);
    render();
    if (t.hp <= 0 && !luck(t))
        die(t, src);
}
function die(t, src) {
    if (G.credit && t.team != G.credit.team)
        src = G.credit;
    if (src && src.minion)
        src = G.units[src.owner];
    if (t.minion) {
        despawn(t);
        return;
    }
    t.hp = 0;
    t.alive = false;
    t.deaths++;
    t.frozen = 0;
    SFX.play('death');
    t.poison = 0;
    t.beacon = [];
    if (t.doll)
        undoll(t);
    const as = new Set(t.hitBy);
    if (src)
        for (const id in src.helpers)
            if (G.tick - src.helpers[id] <= 2 * G.order.length)
                as.add(+id);
    for (const id of as) {
        const x = G.units[id];
        if (x !== src && x !== t && x.team != t.team) {
            x.assists++;
            addXp(x, 2);
            log(` ${x.name} gets an assist`);
        }
    }
    t.hitBy = new Set();
    t.stun = 0;
    t.boosts = [];
    log(`${ico('death')} <b>${t.name}</b> is eliminated`);
    if (G.mode == 'dm' && src && src !== t) {
        G.score[src.team]++;
        log(` ${G.names[src.team]} scores! (${G.teams.map((q) => G.score[q]).join(' - ')})`);
    }
    if (G.mode == 'crown' && G.crown === t.id) {
        const nw = src && src.alive && src.team != t.team
            ? src
            : G.units.filter((x) => x.alive && !x.minion && x.team != t.team)[0];
        G.crown = nw ? nw.id : null;
        if (nw)
            log(`${nw.name} takes the crown!`);
    }
    if (RS()) {
        t.skD++;
        t.rev = t.skD;
    }
    else if (t.hero == 'Skeleton') {
        t.skD++;
        if (live(mates(t)).length)
            t.rev = t.skD;
        else
            t.perm = true;
    }
    if (src && src !== t && src.alive) {
        src.kills++;
        addXp(src, 5);
        if (src.hero == 'Mage')
            src.mp = Math.min(src.maxmp, src.mp + 5);
        if (live(mates(src)).some((x) => x.hero == 'Bard'))
            boost(src, 2, 2);
    }
}
function respawn(u) {
    const h = H[u.hero];
    Object.assign(u, {
        frozen: 0,
        bait: 0,
        sil: null,
        fire: 0,
        lastT: null,
        intim: 0,
        moon: 0,
        nextDouble: false,
        extra: 0,
        capT: 0,
        clean: 0,
        poison: 0,
        doll: false,
        last: -1,
        alive: true,
        hp: u.maxhp,
        mp: u.maxmp,
        shield: h.sh || 0,
        nimble: true,
        rage: 0,
        halfT: 0,
        triple: false,
        prot: false,
        meloT: 0,
        nirv: 0,
        stun: 0,
        boosts: [],
    });
}
const winner = () => {
    const T = G.teams, al = T.filter((t) => live(G.units.filter((u) => u.team == t && !u.minion)).length);
    if (RS()) {
        const b = [...T].sort((x, y) => G.score[y] - G.score[x])[0];
        return G.score[b] >= G.goal ? b : null;
    }
    if (G.mode == 'king')
        for (const t of T)
            if (!G.units[G.kings[t]].alive)
                return T.find((x) => x != t);
    return al.length <= 1 ? al[0] || T[0] : null;
};
function endTurn(u) {
    u.boosts = u.boosts.filter((b) => --b.t > 0);
    if (u.halfT > 0)
        u.halfT--;
    if (u.capT > 0)
        u.capT--;
}
async function advance() {
    while (!winner()) {
        G.idx = (G.idx + 1) % G.order.length;
        G.tick++;
        const u = G.order[G.idx];
        if (u.minion) {
            if (u.gone || u.ttl <= 0 || !G.units[u.owner].alive) {
                despawn(u);
                continue;
            }
            u.ttl--;
        }
        if (!u.alive) {
            if (!RS() && (u.hero != 'Skeleton' || u.perm))
                continue;
            if (!RS() && !live(mates(u)).length) {
                u.perm = true;
                continue;
            }
            if (u.rev > 0) {
                u.rev--;
                log(` ${u.name} is still dead (${u.rev} more)...`);
                continue;
            }
            respawn(u);
            log(` ${u.name} respawns!`);
        }
        if (G.mode == 'crown') {
            if (G.crown == null)
                G.crown = u.id;
            if (G.crown === u.id) {
                G.score[u.team]++;
                log(`${u.name} holds the crown (${G.teams.map((q) => G.score[q]).join(' - ')})`);
                if (winner())
                    return;
            }
        }
        if (u.mp < u.maxmp) {
            u.mp++;
            log(` ${u.name} regains 1 MP`);
        }
        if (u.hero == 'Berserker')
            u.rage++;
        if (u.meloT > 0)
            u.meloT--;
        if (u.intim > 0)
            u.intim--;
        if (u.bait > 0)
            u.bait--;
        if (u.sil && u.sil.n > 0)
            u.sil.n--;
        if (u.clean > 0)
            u.clean--;
        const pr = live(mates(u)).find((x) => x.hero == 'Priest' && x !== u);
        if (pr) {
            u.pt++;
            heal(u, 1, pr);
            if (u.pt % 2 == 0)
                u.mp = Math.min(u.maxmp, u.mp + 1);
        }
        if (u.beacon && u.beacon.length) {
            const h = u.beacon.shift();
            heal(u, h, G.units[u.bsrc]);
            log(`Beacon heals ${u.name}`);
        }
        if (u.poison > 0) {
            u.poison--;
            if (u.nirv > 0 || u.moon > 0)
                log(u.name + ' is immune to poison (Nirvana)');
            else {
                const pb = G.units[u.pby], real = Math.min(2, u.hp);
                u.hp -= 2;
                u.taken += real;
                pb.dealt += real;
                addXp(pb, real);
                log(` ${u.name} takes 2 poison damage`);
                if (u.hp <= 0 && !luck(u)) {
                    die(u, pb);
                    continue;
                }
            }
        }
        if (u.moon > 0) {
            u.moon--;
            if (u.ml)
                heal(u, u.ml, u);
            log(`${u.name} is hidden by the dark moon`);
            render();
            await notice(ico('buff') + ' Invisible', `${u.name} is hidden by the dark moon and cannot act. Nothing can touch them.`);
            continue;
        }
        if (u.nirv > 0) {
            u.nirv--;
            heal(u, 4 + (u.nl || 0), u);
            log(`${u.name} meditates (Nirvana)`);
            render();
            await notice(ico('buff') + ' Nirvana', `${u.name} is meditating and cannot act. Nothing can hurt them, and they heal.`);
            continue;
        }
        if (u.doll) {
            undoll(u, true);
            log(`${u.name} was a doll, skips the turn, and changes back`);
            render();
            await notice(ico('debuff') + ' Transformed', `${u.name} is a doll and cannot act this turn. They change back afterwards.`);
            continue;
        }
        if (u.stun > 0) {
            const left = u.stun - 1, fz = u.frozen > 0;
            u.stun--;
            if (fz)
                u.frozen--;
            log(`${u.name} is stunned and skips the turn`);
            render();
            await notice(ico('debuff') + (fz ? ' Frozen' : ' Stunned'), `${u.name} is ${fz ? 'frozen solid' : 'stunned'} and cannot take any action this turn.` +
                (left ? ` Still stunned for ${left} more turn${left > 1 ? 's' : ''}.` : ''));
            continue;
        }
        if ((u.hero == 'Kraken' || u.hero == 'Dragon') && (u.kt = (u.kt || 0) + 1) % 2 == 0) {
            log(`${u.name} is sluggish and rests`);
            render();
            await notice(ico('debuff') + ' Resting', `${u.name} is sluggish and must rest this turn.`);
            continue;
        }
        if (u.hero == 'Thief') {
            u.tc = (u.tc || 0) + 1;
            u.fast = u.tc % 2 == 1;
        }
        if (u.nextDouble) {
            u.nextDouble = false;
            u.extra = 1;
            log(`${u.name} acts twice this turn!`);
        }
        G.cur = u;
        G.sel = null;
        SFX.play('turn');
        log(`<hr><b>${u.name}</b>'s turn`);
        return;
    }
}
const ACT0 = {
    n: 'Basic Attack',
    c: 0,
    t: 'enemy',
    d: 'Roll d6 (6 = bonus roll)',
    f: (u, t) => atk(u, t, {}),
};
function despawn(m) {
    const i = G.order.indexOf(m);
    if (i >= 0) {
        G.order.splice(i, 1);
        if (i <= G.idx)
            G.idx--;
    }
    m.gone = true;
    m.alive = false;
    m.hp = 0;
    log(`${m.name} crumbles`);
}
function raise(o) {
    if (G.units.filter((m) => m.minion && m.owner == o.id && m.alive).length >= 2)
        return log('Too many skeletons');
    const hp = 5 + 2 * G.lv, m = {
        id: G.units.length,
        hero: 'Minion',
        team: o.team,
        pname: o.pname,
        name: `Skeleton (${o.pname})`,
        hp,
        maxhp: hp,
        mp: 0,
        maxmp: 0,
        alive: true,
        shield: 0,
        stun: 0,
        rage: 0,
        kills: 0,
        boosts: [],
        halfT: 0,
        triple: 0,
        nirv: 0,
        prot: 0,
        meloT: 0,
        nimble: false,
        skD: 0,
        rev: 0,
        perm: false,
        pt: 0,
        deaths: 0,
        dealt: 0,
        healed: 0,
        taken: 0,
        xp: 0,
        next: 99999,
        pts: 0,
        sl: [0, 0],
        assists: 0,
        hitBy: new Set(),
        helpers: {},
        poison: 0,
        pby: 0,
        doll: false,
        clean: 0,
        moon: 0,
        intim: 0,
        bait: 0,
        sil: null,
        fire: 0,
        frozen: 0,
        capT: 0,
        lastT: null,
        nextDouble: false,
        extra: 0,
        last: -1,
        minion: true,
        owner: o.id,
        ttl: 3 + G.lv,
    };
    G.units.push(m);
    G.order.splice(G.order.indexOf(o) + 1, 0, m);
    onSpawn(m, o);
    log(`${o.name} raises a skeleton`);
}
const MAGIC = new Set(['Fireball', 'Ice Storm', 'Cross Lightning']);
const SKIP = {
    n: 'Skip Turn',
    c: 0,
    t: 'none',
    d: 'Do nothing and pass the turn',
    f: async (u) => {
        log(`${u.name} skips the turn`);
    },
};
const acts = (u) => [
    ACT0,
    ...H[u.hero].s.map(([n, c, t, d, f], i) => {
        const lv = u.sl[i];
        return {
            n: n + (lv ? ' Lv' + lv : ''),
            c: Math.max(1, c - lv),
            t,
            d,
            f,
            lv,
            mg: MAGIC.has(n),
            dis: (u.sil && u.sil.n > 0 && u.sil.i === i) ||
                (n == 'Raise' && G.units.filter((m) => m.minion && m.owner == u.id && m.alive).length >= 2),
        };
    }),
    SKIP,
];
const targets = (a, u) => a.t == 'enemy' || a.t == 'enemy2'
    ? ((f) => (f.some((x) => x.bait > 0) ? f.filter((x) => x.bait > 0) : f))(live(foes(u)).filter((x) => !(x.moon > 0)))
    : a.t == 'ally'
        ? live(mates(u))
        : a.t == 'armored'
            ? live(mates(u)).filter((x) => H[x.hero].sh)
            : a.t == 'dead'
                ? mates(u).filter((x) => !x.alive)
                : [];
async function run(a, t, t2) {
    G.busy = true;
    const u = G.cur;
    G.lv = a.lv || 0;
    G.magic = !!a.mg;
    stageReset();
    G.sid = (G.sid || 0) + 1;
    u.mp -= a.c;
    log(`<b>${u.name}</b> uses ${a.n}${t ? ' on ' + t.name + (t2 ? ' & ' + t2.name : '') : ''}`);
    render();
    stageAct(u, a, t);
    await sleep(380);
    await a.f(u, t /* 'none' actions get no target and ignore it */, t2);
    G.magic = false;
    if ((a.t == 'ally' || a.t == 'armored') && t && t !== u)
        t.helpers[u.id] = G.tick;
    const again = u.extra > 0 && u.alive && !winner();
    if (again) {
        u.extra--;
        G.sel = null;
        log(`${u.name} acts again!`);
    }
    else
        endTurn(u);
    render();
    if (!again && !winner())
        await advance();
    G.busy = false;
    render();
    afterRun();
}
const mvpScore = (u) => Math.round((u.kills * 5 + u.assists * 2 + u.dealt * 0.5 + u.healed * 0.5 + u.taken * 0.25 - u.deaths * 2) *
    10) / 10;
function mvp() {
    const w = winner();
    return w
        ? G.units
            .filter((u) => !u.minion)
            .sort((a, b) => mvpScore(b) - mvpScore(a) || b.kills - a.kills || b.dealt - a.dealt)[0]
        : null;
}
const RS = () => G.mode == 'dm' || G.mode == 'crown';
function upg(i) {
    const u = G.cur;
    if (G.busy || !u.pts || u.sl[i] >= 3)
        return;
    u.sl[i]++;
    u.pts--;
    SFX.play('upgrade');
    log(` ${u.name} upgrades ${H[u.hero].s[i][0]} to level ${u.sl[i]}`);
    G.sel = null;
    render();
}
function clickCard(id) {
    if (G.busy || !G.sel)
        return;
    const cur = G.cur, t = G.units.find((x) => x.id == id);
    if (!t || !targets(G.sel, cur).includes(t))
        return;
    if (G.sel.t == 'enemy2') {
        G.pk = G.pk || [];
        if (G.pk.includes(t))
            return;
        G.pk.push(t);
        if (G.pk.length < Math.min(2, live(foes(cur)).length))
            return render();
        const [a, b] = G.pk;
        G.pk = null;
        return run(G.sel, a, b);
    }
    return run(G.sel, t);
}
/* ---- game creation: pure data in, game state out (no page access) ---- */
function newGame(cfg) {
    const TLs = cfg.teams, nn = cfg.mode == 'ffa' ? 1 : cfg.size, T = {};
    for (const q of TLs)
        T[q] = cfg.picks[q].slice(0, nn);
    for (const t in T)
        if (new Set(T[t]).size < T[t].length)
            return { error: `${cfg.names[t] || 'Team ' + t} has duplicate heroes!` };
    G = {
        units: [],
        order: [],
        idx: -1,
        cur: null,
        sel: null,
        busy: true,
        mode: cfg.mode,
        goal: Math.max(1, cfg.goal || 20),
        teams: TLs,
        crown: null,
        kings: {},
        score: Object.fromEntries(TLs.map((q) => [q, 0])),
        lv: 0,
        tick: 0,
        step: Math.max(1, cfg.xp || 25),
        names: Object.fromEntries(TLs.map((q) => [
            q,
            esc((cfg.names[q] || '').trim() || (cfg.mode == 'ffa' ? 'Player ' : 'Team ') + q),
        ])),
    };
    let id = 0;
    for (const t in T)
        T[t].forEach((k, i) => {
            const h = H[k], pn = esc(((cfg.pn[t] || [])[i] || '').trim());
            G.units.push({
                id: id++,
                hero: k,
                team: t,
                pname: pn || (cfg.mode == 'ffa' ? 'Player ' + t : 'Player ' + (i + 1)),
                name: pn ? `${k} (${pn})` : `${k} (${t})`,
                hp: h.hp,
                maxhp: h.hp,
                mp: h.mp,
                maxmp: h.mp,
                alive: true,
                shield: h.sh || 0,
                stun: 0,
                rage: 0,
                kills: 0,
                boosts: [],
                halfT: 0,
                triple: false,
                nirv: 0,
                prot: false,
                meloT: 0,
                nimble: true,
                skD: 0,
                rev: 0,
                perm: false,
                pt: 0,
                deaths: 0,
                dealt: 0,
                healed: 0,
                taken: 0,
                xp: 0,
                next: G.step,
                pts: 0,
                sl: [0, 0],
                assists: 0,
                hitBy: new Set(),
                helpers: {},
                poison: 0,
                pby: 0,
                doll: false,
                /* status effects start inactive (respawn() resets the same fields) */
                frozen: 0,
                capT: 0,
                clean: 0,
                moon: 0,
                intim: 0,
                bait: 0,
                sil: null,
                fire: 0,
                lastT: null,
                nextDouble: false,
                extra: 0,
                last: -1,
            });
        });
    const us = (q) => G.units.filter((u) => u.team == q);
    for (let i = 0; i < nn; i++)
        for (const q of TLs)
            G.order.push(us(q)[i]);
    if (cfg.mode == 'king')
        for (const q of TLs) {
            const ks = us(q), k = ks[Math.min((cfg.king || {})[q] || 0, ks.length - 1)];
            k.king = true;
            G.kings[q] = k.id;
        }
    return {};
}
/* the screen's pick(i) calls this, then highlights targets */
function corePick(i) {
    G.pk = null;
    G.sel = acts(G.cur)[i];
    if (G.sel.t == 'none')
        return run(G.sel);
    render();
    return 'sel';
}
/* ---- shared move rules: the browser's move queue and the server's replay both decide here ----
   m is a room-log message {t:'act'|'to'|'ctl',...}; m._ts is the SERVER time the message was stored (set by the host app, never by the sender).
   x = {ctl: unit id -> controlling client, hostId, limit: turn limit in seconds (0 = none), afk: client -> consecutive timeouts, lastTs}.
   exec(f,args) performs pick/clickCard/upg. Returns {st:'applied'|'dropped'|'wait'|'over', p:<promise when a move was started>, who}.
   'wait' only ever means the game is busy finishing the previous move; a move that is not valid when it reaches the front is dropped at once. */
function ruleStep(m, x, exec) {
    const ctl = x.ctl, ctlU = (u) => ctl[u.minion ? u.owner : u.id], int = Number.isInteger;
    const run1 = (f, a) => {
        try {
            return exec(f, a);
        }
        catch (e) {
            return null;
        }
    }, stamp = () => {
        if (Number.isFinite(m._ts))
            x.lastTs = m._ts;
    };
    /* taking over a hero: only for yourself, and only by someone who already plays on that hero's team (or the host) */
    if (m.t == 'ctl') {
        const un = int(m.unit) && G.units[m.unit];
        if (un &&
            typeof m.to == 'string' &&
            (m.c === x.hostId ||
                (m.to === m.c && G.units.some((y) => !y.minion && y.team === un.team && ctl[y.id] === m.c)))) {
            ctl[m.unit] = m.to;
            return { st: 'applied' };
        }
        return { st: 'dropped' };
    }
    if (G.busy)
        return { st: 'wait' };
    if (winner())
        return { st: 'over' };
    const u = G.cur;
    if (!u)
        return { st: 'wait' };
    if (!int(m.k))
        return { st: 'dropped' };
    /* a timeout skips the turn, but only once the turn limit has really passed on the server clock since the previous move */
    if (m.t == 'to') {
        if (G.tick !== m.k)
            return { st: 'dropped' };
        const c = ctlU(u), lim = x.limit > 0 ? ((x.afk[c] || 0) >= 2 ? Math.min(x.limit, 8) : x.limit) : 0;
        if (!lim ||
            !Number.isFinite(m._ts) ||
            !Number.isFinite(x.lastTs) ||
            m._ts - x.lastTs < lim * 1000 - 2500)
            return { st: 'dropped' };
        x.afk[c] = (x.afk[c] || 0) + 1;
        stamp();
        G.sel = null;
        return { st: 'applied', who: c, p: run1('pick', [acts(u).length - 1]) };
    }
    if (m.t != 'act' ||
        typeof m.f != 'string' ||
        !['pick', 'clickCard', 'upg'].includes(m.f) ||
        !Array.isArray(m.a) ||
        m.a.length != 1 ||
        !int(m.a[0]))
        return { st: 'dropped' };
    if (m.k !== G.tick || ctlU(u) !== m.c)
        return { st: 'dropped' };
    /* a move must be one the game itself would offer: a real action index, affordable, not disabled */
    if (m.f == 'pick') {
        const as = acts(u), a = as[m.a[0]];
        if (!a || a.dis || u.mp < a.c)
            return { st: 'dropped' };
    }
    x.afk[m.c] = 0;
    stamp();
    return { st: 'applied', who: m.c, p: run1(m.f, m.a) };
}
/* final numbers for a finished game (used for stats and for server verification) */
function summarize() {
    const w = winner(), mv = mvp();
    return {
        winner: w || null,
        mvp: mv ? mv.id : null,
        tick: G.tick,
        units: G.units
            .filter((u) => !u.minion)
            .map((u) => ({
            id: u.id,
            hero: u.hero,
            team: u.team,
            kills: u.kills,
            deaths: u.deaths,
            assists: u.assists,
            dealt: u.dealt,
            healed: u.healed,
            taken: u.taken,
        })),
    };
}
