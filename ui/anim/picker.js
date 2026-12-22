/*
 * Homie animation library: the picker.
 *
 * Decides what Homie does next. Nothing here uses Math.random: every choice
 * is worked out from a seed and a turn number, so every screen that asks
 * with the same numbers gets the same answer.
 *
 * Time is cut into turns, the same turns the screensaver uses: 16 beats
 * while music plays, 12 seconds when it is quiet. Turns are grouped into
 * blocks. For each block the animations that suit the moment are shuffled
 * (better matches are more likely to come early) and dealt out one after
 * another, so nothing repeats inside a block; and the first picks of a
 * block are never the last picks of the one before, so nothing repeats
 * across the join either. A block can be worked out on its own, which is
 * what lets a screen that joins late land on the same animation as the rest.
 *
 *   Homie.anim.pick({ kind, genres, tempo, energy, seed, index })
 *       -> { id, name, anim, flip, startIndex, turns, endIndex }
 *   Homie.anim.picker({ seed })            a stepper that remembers where it is
 *       .next({ kind, genres, tempo, energy }) -> the same, plus durationMs
 *   Homie.anim.reaction(event, { seed, dir })  -> { id, anim, flip }
 *   Homie.anim.provider                    the screensaver's provider
 *   Homie.anim.install({ reactions })      plug both in
 */
(function (H) {
  'use strict';
  var A = H.anim;

  var BLOCK = { dance: 24, idle: 20, sleep: 20 };   // turns in a block
  var KEEP_APART = 3;                               // picks held back to end a block

  /* ---- Numbers from text, the same on every screen ------------------------ */
  function hash(text) {
    var h = 2166136261;
    text = String(text);
    for (var i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    h ^= h >>> 15; h = Math.imul(h, 2246822507);
    h ^= h >>> 13; h = Math.imul(h, 3266489909);
    h ^= h >>> 16;
    return h >>> 0;
  }
  /* A number from just above 0 to 1. */
  function unit(text) { return (hash(text) + 1) / 4294967297; }

  /* ---- What suits the moment ---------------------------------------------- */

  /* The genre family for a list of genre strings, or null when there is
     nothing to go on. Uses the table in js/dance-styles.js. */
  var FAMILY = { festive: 'holiday', hiphop: 'hip-hop' };
  function family(genres) {
    if (typeof genres === 'string' && A.GENRES.indexOf(genres) >= 0) return genres;
    if (!H.danceStyleFor) return null;
    var s = H.danceStyleFor(genres);
    if (!s || !s.matched) return null;
    return FAMILY[s.id] || s.id;
  }

  var FAMILY_ENERGY = { chill: 0.6, classical: 1.6, jazz: 2, country: 2.4, pop: 2.6, kids: 2.8, holiday: 2.4, 'hip-hop': 2.6, rock: 3.2, electronic: 3.2 };

  /* How lively he should be, 0 to 4, when nobody says. */
  function wantedEnergy(kind, fam, tempo, energy) {
    if (energy != null && isFinite(energy)) return Math.max(0, Math.min(4, +energy));
    if (kind === 'idle') return 1;
    if (kind === 'sleep') return 0;
    var e = fam ? FAMILY_ENERGY[fam] : 2.4;
    if (tempo) {
      var t = tempo < 75 ? 0.8 : tempo < 95 ? 1.6 : tempo < 120 ? 2.4 : tempo < 140 ? 3 : 3.5;
      e = fam ? (e + t) / 2 : t;
    }
    return e;
  }

  function weightOf(e, q) {
    var w = 1, d;
    if (q.kind === 'dance') {
      if (q.family) {
        if (e.genres.indexOf(q.family) < 0) return 0;
        if (e.genres.length <= 4) w *= 2.5;          // made for this kind of music
      } else {
        // Nothing known about the music, which is the usual case: the dances
        // that suit anything, and now and then one borrowed from a genre
        // that would not look odd. Occasions (holiday, kids) stay away.
        if (e.genres.indexOf('pop') >= 0) w *= e.genres.length >= 10 ? 1.4 : 1;
        else if (e.genres.indexOf('holiday') >= 0 || e.genres.indexOf('kids') >= 0 || e.genres.indexOf('classical') >= 0) return 0;
        else w *= 0.12;
      }
      if (e.tempo) {
        var bpm = q.tempo || A.REF_BPM;
        d = bpm < e.tempo[0] ? e.tempo[0] - bpm : bpm > e.tempo[1] ? bpm - e.tempo[1] : 0;
        if (d) {
          if (!q.tempo) w *= 0.6;
          else { w *= Math.exp(-(d / 22) * (d / 22)); if (w < 0.03) return 0; }
        }
      }
    }
    d = (e.energy - q.energy) / (q.kind === 'dance' ? 1.15 : 1.6);
    w *= Math.exp(-d * d);
    return w < 0.02 ? 0 : w;
  }

  var pools = {}, poolKeys = [];
  function poolFor(q) {
    var key = q.kind + '|' + (q.family || '') + '|' + (q.tempo || '') + '|' + q.energy;
    if (pools[key]) return pools[key];
    var out = [];
    for (var i = 0; i < A.list.length; i++) {
      var e = A.list[i];
      if (e.kind !== q.kind) continue;
      var w = weightOf(e, q);
      if (w > 0) out.push({ e: e, w: w });
    }
    // Never leave him with nothing to do.
    if (!out.length) for (i = 0; i < A.list.length; i++) if (A.list[i].kind === q.kind) out.push({ e: A.list[i], w: 1 });
    pools[key] = out;
    poolKeys.push(key);
    if (poolKeys.length > 12) delete pools[poolKeys.shift()];
    return out;
  }

  /* The pool in the order it will be dealt for one block: a weighted
     shuffle, the same for the same seed and block. */
  function dealt(q, block) {
    var pool = poolFor(q), scored = [];
    for (var i = 0; i < pool.length; i++) {
      scored.push({ e: pool[i].e, s: -Math.log(unit(q.seed + '|' + q.kind + '|' + block + '|' + pool[i].e.id)) / pool[i].w });
    }
    scored.sort(function (a, b) { return a.s - b.s || (a.e.id < b.e.id ? -1 : 1); });
    return scored.map(function (x) { return x.e; });
  }

  var plans = {}, planKeys = [];
  /* Every turn of one block: plan[i] = { e, start, turns }. */
  function planFor(q, block) {
    var key = q.kind + '|' + (q.family || '') + '|' + (q.tempo || '') + '|' + q.energy + '|' + q.seed + '|' + block;
    if (plans[key]) return plans[key];
    var n = BLOCK[q.kind] || 20, order = dealt(q, block), turns = [], i, t;
    var keep = order.length >= 9 ? KEEP_APART : order.length >= 3 ? 1 : 0;

    function put(e, limit) {
      var slot = { e: e, start: turns.length, turns: Math.max(1, Math.min(e.turns, limit)) };
      for (var k = 0; k < slot.turns; k++) turns.push(slot);
    }

    if (!order.length) {
      for (i = 0; i < n; i++) turns.push({ e: null, start: i, turns: 1 });
    } else if (order.length <= 2) {
      // One or two to choose from: take turns, counted from the very start
      // so the joins between blocks alternate too.
      for (i = 0; i < n; i++) put(order[(block * n + i) % order.length], 1);
    } else {
      var tail = order.slice(0, keep), before = dealt(q, block - 1).slice(0, keep);
      var mid = order.slice(keep).filter(function (e) { return before.indexOf(e) < 0; });
      var tailTurns = 0;
      for (i = 0; i < tail.length; i++) tailTurns += tail[i].turns;
      for (i = 0; turns.length < n - tailTurns; i++) put(mid[i % mid.length], n - tailTurns - turns.length);
      for (t = 0; t < tail.length && turns.length < n; t++) put(tail[t], n - turns.length);
      while (turns.length < n) turns.push(turns[turns.length - 1]);
    }
    plans[key] = turns;
    planKeys.push(key);
    if (planKeys.length > 8) delete plans[planKeys.shift()];
    return turns;
  }

  /* Text and symbols must not be mirrored. Looked for once, in the frames. */
  var NOFLIP = /^(z|Z|hi|q|bang|talk|sign|digit\d|yes|arrowR|F_(hi|q|zz|one|two|three|ok|no|clock|ffwd|rew|bang|lowbat|fullbat|midbat|vol\d))$/;
  function mayFlip(e) {
    if (e.noflip) return false;
    if (e._mayFlip != null) return e._mayFlip;
    var frames = e.anim.frames, ok = true;
    for (var i = 0; ok && i < frames.length; i++) {
      var fx = frames[i].fx;
      for (var k = 0; fx && k < fx.length; k++) if (NOFLIP.test(fx[k][0])) { ok = false; break; }
    }
    e._mayFlip = ok;
    return ok;
  }

  function query(o) {
    var kind = o.kind === 'reaction' ? 'idle' : (BLOCK[o.kind] ? o.kind : 'idle');
    var fam = kind === 'dance' ? family(o.genres) : null;
    var tempo = kind === 'dance' && o.tempo > 0 ? Math.round(o.tempo / 5) * 5 : null;
    return {
      kind: kind, family: fam, tempo: tempo,
      energy: Math.round(wantedEnergy(kind, fam, tempo, o.energy) * 2) / 2,
      seed: o.seed == null ? 0 : o.seed
    };
  }

  function slotAt(q, index) {
    var n = BLOCK[q.kind] || 20;
    index = Math.max(0, Math.floor(index || 0));
    var block = Math.floor(index / n), plan = planFor(q, block), slot = plan[index % n];
    return { slot: slot, block: block, base: block * n, plan: plan };
  }

  function result(q, at, e) {
    var slot = at.slot;
    e = e || slot.e;
    if (!e) return null;      // the library has nothing of this kind
    return {
      id: e.id, name: e.name, anim: e.anim, entry: e,
      flip: mayFlip(e) && unit(q.seed + '|flip|' + at.block + '|' + slot.start) < 0.5,
      startIndex: at.base + slot.start, turns: slot.turns, endIndex: at.base + slot.start + slot.turns,
      family: q.family, energy: q.energy
    };
  }

  /*
   * What to show on turn `index`.
   *   kind     'dance' | 'idle' | 'sleep'
   *   genres   the song's genre strings (free text, often empty), or one of
   *            the ten family names
   *   tempo    beats a minute, or null
   *   energy   0 calm to 4 wild, or null to let the music decide
   *   seed     anything that is the same on every screen: the track id
   *   index    the turn number, from the start of the song or from the clock
   * The answer holds until endIndex: ask again then.
   */
  function pick(o) {
    o = o || {};
    var q = query(o);
    return result(q, slotAt(q, o.index));
  }

  /* How long one turn lasts, in milliseconds. */
  function turnMs(kind, tempo) {
    if (kind !== 'dance') return A.TURN_MS;
    return H.sprites.tickMs({ beat: true }, tempo) * A.TURN_TICKS;
  }

  /* ---- A stepper, for anything that just wants "the next one" ------------- */
  function picker(opts) {
    opts = opts || {};
    var seed = opts.seed == null ? 0 : opts.seed;
    var where = {}, recent = [], memory = opts.memory || 6;
    return {
      /* The next animation for this kind of moment. Give `seed` to start a
         new sequence (a new song); the same seed carries on where it was. */
      next: function (o) {
        o = o || {};
        var s = o.seed == null ? seed : o.seed;
        var q = query({ kind: o.kind, genres: o.genres, tempo: o.tempo, energy: o.energy, seed: s });
        var key = q.kind + '|' + (q.family || '') + '|' + q.tempo + '|' + q.energy + '|' + s;
        var index = where[key] || 0, r = null;
        for (var tries = 0; tries < 12; tries++) {
          r = result(q, slotAt(q, index));
          if (!r) return null;
          index = r.endIndex;
          if (recent.indexOf(r.id) < 0) break;    // seen a moment ago under another seed: skip it
        }
        where[key] = index;
        recent.push(r.id);
        if (recent.length > memory) recent.shift();
        r.durationMs = r.turns * turnMs(q.kind, o.tempo);
        return r;
      },
      recent: function () { return recent.slice(); },
      reset: function () { where = {}; recent = []; }
    };
  }

  /* ---- Reactions ---------------------------------------------------------- */
  var byEvent = null, lastReaction = {};
  function reactionsFor(event) {
    if (!byEvent) {
      byEvent = {};
      A.list.forEach(function (e) {
        if (e.kind === 'reaction' && e.event) (byEvent[e.event] = byEvent[e.event] || []).push(e);
      });
    }
    return byEvent[event] || [];
  }
  /*
   * The reaction to play for an event.
   *   event  'added' | 'boost' | 'skip' | 'volUp' | 'volDown' | 'loud' | 'tuned' | 'voice' | 'wake'
   *   seed   anything every screen shares about this one event (its time
   *          stamp, the song title): the same seed gives the same reaction
   *   dir    for skip: -1 mirrors it
   * It never gives the same reaction twice running for one kind of event.
   */
  function reaction(event, o) {
    o = o || {};
    var pool = reactionsFor(event);
    if (!pool.length) return null;
    var i = hash(event + '|' + (o.seed == null ? '' : o.seed)) % pool.length;
    var last = lastReaction[event];
    if (o.sticky && last && Date.now() - last.at < o.sticky) i = last.i;
    else if (last && last.i === i && pool.length > 1) i = (i + 1) % pool.length;
    lastReaction[event] = { i: i, at: Date.now() };
    return { id: pool[i].id, name: pool[i].name, anim: pool[i].anim, entry: pool[i], flip: event === 'skip' && o.dir < 0 };
  }

  /* ---- The screensaver's provider (see js/screensaver.js) ----------------- */
  var answered = {}, answeredKeys = [];   // what was said for each slot, so it is said the same way again
  var provider = {
    next: function (r) {
      var mood = r.mood;
      if (mood !== 'dance' && mood !== 'idle' && mood !== 'sleep') return { anim: mood };
      if (r.reduced) return { anim: mood === 'dance' && H.danceStyleFor ? H.danceStyleFor(r.genres).anim : mood };
      var q = query({ kind: mood, genres: r.genres, tempo: r.tempo, seed: r.seed });
      var at = slotAt(q, r.index), e = at.slot.e;
      if (!e) return { anim: mood };
      // The screensaver asks again whenever anything changes, not only at the
      // start of a turn, so the answer for a slot is settled the first time.
      var key = [q.kind, q.family, q.tempo, q.energy, q.seed, at.block, at.slot.start].join('|');
      if (answered[key]) e = byIdOr(answered[key], e);
      else {
        if (r.previous && r.previous === e.id) {
          // A new song opening with the move the last one ended on: take the
          // next one in the deal instead, for the whole of this slot. (A
          // screen that joins during that slot does not know, and shows the
          // original pick until the slot ends.)
          for (var i = 1; i < at.plan.length; i++) {
            var other = at.plan[(at.slot.start + i) % at.plan.length].e;
            if (other && other !== e) { e = other; break; }
          }
        }
        answered[key] = e.id;
        answeredKeys.push(key);
        if (answeredKeys.length > 24) delete answered[answeredKeys.shift()];
      }
      var out = result(q, at, e);
      return { anim: out.id, flip: out.flip };
    }
  };
  function byIdOr(id, fallback) { return A.byId[id] || fallback; }

  /* ---- Plugging in --------------------------------------------------------- */
  var EVENT_OF = {
    tuned: function () { return 'tuned'; }, added: function () { return 'added'; },
    boost: function () { return 'boost'; }, skip: function () { return 'skip'; },
    loud: function () { return 'loud'; }, voice: function () { return 'voice'; },
    wake: function () { return 'wake'; },
    volume: function (d) { return d && d.dir > 0 ? 'volUp' : 'volDown'; }
  };
  var originals = null;

  /*
   * install()                     the screensaver takes its moves from here
   * install({ reactions: true })  and so do Homie's reactions to events, on
   *                               every screen: the REACTIONS table in
   *                               js/homie.js keeps its words and timings and
   *                               only the choice of animation changes
   */
  function install(o) {
    o = o || {};
    if (H.setAnimationProvider && o.screensaver !== false) H.setAnimationProvider(provider);
    if (o.reactions && H.REACTIONS && !originals) {
      originals = {};
      Object.keys(EVENT_OF).forEach(function (type) {
        var row = H.REACTIONS[type];
        if (!row) return;
        var was = originals[type] = row.anim;
        row.anim = function (d) {
          d = d || {};
          var p = reaction(EVENT_OF[type](d), {
            seed: [d.by, d.title, d.qid, d.zone, type === 'volume' ? '' : d.volume].join('|'),
            sticky: row.rapid ? 2500 : 0
          });
          return p ? p.id : (typeof was === 'function' ? was(d) : was);
        };
      });
    }
  }
  function uninstall() {
    if (H.setAnimationProvider) H.setAnimationProvider(null);
    if (originals) {
      Object.keys(originals).forEach(function (type) { H.REACTIONS[type].anim = originals[type]; });
      originals = null;
    }
  }

  A.pick = pick;
  A.picker = picker;
  A.reaction = reaction;
  A.provider = provider;
  A.install = install;
  A.uninstall = uninstall;
  A.turnMs = turnMs;
  A.family = family;
  A.BLOCK = BLOCK;
  A._hash = hash;
})(window.Homie = window.Homie || {});
