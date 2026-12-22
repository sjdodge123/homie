/*
 * Homie animation library: the engine.
 *
 * Nothing here draws. An animation in this library is a small, authored
 * recipe (a body move, an arm move, a face, things in his hands, effects)
 * and this file turns a recipe into an ordinary sprites.js animation,
 * { ms | beat, frames: [pose, ...] }, when it is first played. The existing
 * player and drawPose() do the rest, so the same Homie, the same parts and
 * the same timing rules apply everywhere he already appears.
 *
 * What a recipe can say that a plain sprites.js pose cannot (see README.md):
 *   L, R     something held in his left or right hand
 *   B        something held in both hands, in front of his body
 *   hat      something worn on his head
 *   face     a picture on his face screen in place of his eyes and mouth
 *   eyeR     a different right eye (a wink)
 *   at       glyphs that follow him: [glyph, x, y, flip, anchor], where anchor is
 *            'b' body, 'h' head, 'l' legs (sideways and jumps), 'x' sideways only
 *   rot      the whole of him turned by quarter turns (lying down, cartwheels);
 *            rx, ry then nudge him, and ry can sink him below the floor
 *   hide     he is not there at all (walked off, ducked down)
 * A recipe may also write aL, aR, e and m for armL, armR, eyes and mouth.
 * All of it compiles down to the `fx` list of a pose, so sprites.js needs no
 * changes: props and overlays are glyphs added to Homie.sprites.FX.
 *
 * Load after js/sprites.js and js/characters.js:
 *   anim/engine.js, anim/art.js, anim/moves.js, anim/lib-*.js, anim/picker.js
 */
(function (H) {
  'use strict';

  var S = H.sprites, C = H.characters;
  var W = S.W, GROUND = S.GROUND;
  var FX = S.FX;

  var TURN_TICKS = 32;     // a screensaver turn while music plays: 16 beats, two ticks a beat
  var TURN_MS = 12000;     // and when it is quiet
  var REF_BPM = 110;       // the tempo sprites.js assumes when none is known
  var CACHE_MAX = 14;      // compiled animations kept in memory at once

  var KINDS = ['dance', 'idle', 'sleep', 'reaction'];
  var GENRES = ['pop', 'rock', 'hip-hop', 'electronic', 'jazz', 'classical', 'country', 'chill', 'kids', 'holiday'];
  var EVENTS = ['added', 'boost', 'skip', 'volUp', 'volDown', 'loud', 'tuned', 'voice', 'wake'];

  var MOVES = {};          // name -> list of poses (moves.js fills it)
  var PROPS = {};          // name -> { g: [x, y] grip point, b: [x, y] place when held in both hands }
  var FRONT = {};          // arm variants drawn over the head: name -> true
  var WEAR = {};           // glyphs he only wears: left off when `bare` is set
  var AMBIENT = {};        // glyphs that are only atmosphere (notes, sparkles): the check ignores them
  var FALLBACK = {};       // part -> { newVariant: oldVariant } for characters without the extra art
  var list = [], byId = {};

  /* ---- Small helpers ----------------------------------------------------- */
  function gcd(a, b) { while (b) { var t = a % b; a = b; b = t; } return a; }
  function lcm(a, b) { return a / gcd(a, b) * b; }
  function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }

  /* ---- Extra art --------------------------------------------------------- */

  /* Add glyphs to the shared effects table. */
  function glyphs(map) { for (var k in map) if (has(map, k)) FX[k] = map[k]; }

  /* Add props: { name: { px: rows, g: [gx, gy], b: [x, y] } }. g is the pixel
     of the glyph that sits on his hand (or on the top of his head for a hat). */
  function props(map) {
    for (var k in map) {
      if (!has(map, k)) continue;
      FX[k] = map[k].px;
      PROPS[k] = map[k];
    }
  }

  /* Colours the props use, added to every character that lacks them. */
  function palette(colours) {
    C.list.forEach(function (ch) {
      for (var k in colours) if (has(colours, k) && !ch.palette[k]) ch.palette[k] = colours[k];
    });
  }

  /* Add part variants to one character: { arm: { flex: rows | { at, px } }, ... }.
     front lists the arm variants that must be drawn over his head. */
  function extend(id, parts, front, fallback) {
    var ch = C.byId[id];
    if (!ch) return;
    for (var p in parts) {
      if (!has(parts, p) || !ch.parts[p]) continue;
      for (var v in parts[p]) if (has(parts[p], v)) ch.parts[p].v[v] = parts[p][v];
    }
    (front || []).forEach(function (n) { FRONT[n] = true; });
    if (fallback) FALLBACK = fallback;
    ch._animExt = true;
    delete ch._anchors;
  }

  /* ---- Where things attach, worked out from the character's own art ------ */
  function variant(ch, part, name) {
    var P = ch.parts[part], v = P.v[name];
    if (!v && FALLBACK[part] && FALLBACK[part][name]) { name = FALLBACK[part][name]; v = P.v[name]; }
    if (!v) { name = P.def || Object.keys(P.v)[0]; v = P.v[name]; }
    if (Array.isArray(v)) return { name: name, x: P.at[0], y: P.at[1], px: v };
    return { name: name, x: v.at[0], y: v.at[1], px: v.px };
  }

  function anchors(ch) {
    if (ch._anchors) return ch._anchors;
    var head = variant(ch, 'head', 'base');
    var x0 = 99, y0 = 99, x1 = -1, y1 = -1;
    head.px.forEach(function (row, r) {
      for (var c = 0; c < row.length; c++) {
        if (row.charAt(c) !== 'f') continue;
        if (c < x0) x0 = c; if (c > x1) x1 = c;
        if (r < y0) y0 = r; if (r > y1) y1 = r;
      }
    });
    var eye = variant(ch, 'eyes', 'open');
    ch._anchors = {
      top: [head.x + head.px[0].length / 2, head.y],
      screen: [head.x + x0, head.y + y0, x1 - x0 + 1, y1 - y0 + 1],
      eye: [eye.x, eye.y, eye.px[0].length],
      hands: {}
    };
    return ch._anchors;
  }

  /* The hand pixel of an arm variant: the first pixel that is neither
     outline (k) nor sleeve (a). */
  function hand(ch, name) {
    var a = anchors(ch);
    if (a.hands[name]) return a.hands[name];
    var v = variant(ch, 'arm', name), at = null, low = null;
    for (var r = 0; r < v.px.length && !at; r++) {
      for (var c = 0; c < v.px[r].length; c++) {
        var q = v.px[r].charAt(c);
        if (q === '.') continue;
        if (q !== 'k' && q !== 'a') { at = [v.x + c, v.y + r]; break; }
        if (q === 'a') low = [v.x + c, v.y + r];
      }
    }
    a.hands[name] = at || low || [v.x, v.y];
    return a.hands[name];
  }

  /* ---- Whole-body turns --------------------------------------------------- */
  /* drawPose cannot rotate him, so a turned pose is drawn here once, into a
     glyph, and the pose then hides the real Homie and shows the glyph. */
  var baked = {}, bakedCount = 0;

  function stamp(grid, rows, x, y, flip) {
    for (var r = 0; r < rows.length; r++) {
      var row = rows[r], w = row.length, yy = y + r;
      if (yy < 0 || yy >= grid.length) continue;
      for (var c = 0; c < w; c++) {
        var q = row.charAt(c);
        if (q === '.') continue;
        var xx = x + (flip ? w - 1 - c : c);
        if (xx >= 0 && xx < W) grid[yy][xx] = q;
      }
    }
  }
  function part(grid, ch, name, v, dx, dy, mirrored) {
    var p = variant(ch, name, v);
    stamp(grid, p.px, (mirrored ? W - p.x - p.px[0].length : p.x) + dx, p.y + dy, mirrored);
  }

  /* Draw a finished pose (and the overlays that belong to him) into rows of
     text, in the same order drawPose uses. No offsets, no shadow. */
  function raster(ch, q, overlays) {
    var grid = [], r, c;
    for (r = 0; r < S.H; r++) { grid.push([]); for (c = 0; c < W; c++) grid[r].push('.'); }
    var by = q.y || 0, hx = q.hx || 0, hy = by + (q.hy || 0);
    var legs = q.legs || 'stand';
    if (/R$/.test(legs) && !ch.parts.legs.v[legs]) part(grid, ch, 'legs', legs.replace(/R$/, 'L'), 0, 0, true);
    else part(grid, ch, 'legs', legs, 0, 0, false);
    part(grid, ch, 'body', 'base', 0, by, false);
    part(grid, ch, 'arm', q.armL || 'down', 0, by, false);
    part(grid, ch, 'arm', q.armR || 'down', 0, by, true);
    part(grid, ch, 'head', 'base', hx, hy, false);
    part(grid, ch, 'light', q.light || 'off', hx, hy, false);
    var eyes = q.eyes || 'open';
    var ex = eyes === 'left' ? -1 : eyes === 'right' ? 1 : 0, ey = eyes === 'up' ? -1 : 0;
    var e = variant(ch, 'eyes', (ex || ey) ? 'open' : eyes);
    stamp(grid, e.px, e.x + hx + ex, e.y + hy + ey, false);
    stamp(grid, e.px, W - e.x - e.px[0].length + hx + ex, e.y + hy + ey, true);
    part(grid, ch, 'mouth', q.mouth || 'smile', hx, hy, false);
    for (var i = 0; i < overlays.length; i++) {
      var o = overlays[i];
      if (FX[o[0]]) stamp(grid, FX[o[0]], o[1], o[2], !!o[3]);
    }
    return grid;
  }

  /* Turn a grid by quarter turns clockwise, crop it, and keep it as a glyph.
     Returns { name, w, h }. */
  function bake(ch, q, overlays, turns) {
    var key = ch.id + '|' + turns + '|' + JSON.stringify(q) + JSON.stringify(overlays);
    if (baked[key]) return baked[key];
    var g = raster(ch, q, overlays), r, c, t;
    for (t = 0; t < turns; t++) {
      var n = [], h = g.length, w = g[0].length;
      for (r = 0; r < w; r++) { n.push([]); for (c = 0; c < h; c++) n[r].push(g[h - 1 - c][r]); }
      g = n;
    }
    var x0 = 99, x1 = -1, y0 = 99, y1 = -1;
    for (r = 0; r < g.length; r++) for (c = 0; c < g[r].length; c++) {
      if (g[r][c] === '.') continue;
      if (c < x0) x0 = c; if (c > x1) x1 = c;
      if (r < y0) y0 = r; if (r > y1) y1 = r;
    }
    var rows = [];
    for (r = y0; r <= y1; r++) rows.push(g[r].slice(x0, x1 + 1).join(''));
    var name = '_b' + (bakedCount++);
    FX[name] = rows;
    baked[key] = { name: name, w: x1 - x0 + 1, h: y1 - y0 + 1 };
    return baked[key];
  }

  /* ---- Recipe -> sprites.js animation ------------------------------------ */

  /* A track is a list of poses, or the names of moves from MOVES separated
     by spaces ("bounce sway*2"). Returns one pose per tick. */
  function track(spec) {
    if (!spec) return null;
    var frames = [];
    if (typeof spec === 'string') {
      spec.split(' ').forEach(function (tok) {
        if (!tok) return;
        var m = tok.split('*'), mv = MOVES[m[0]], n = +m[1] || 1;
        if (!mv) throw new Error('Homie.anim: no move called "' + m[0] + '"');
        for (var r = 0; r < n; r++) for (var i = 0; i < mv.length; i++) frames.push(mv[i]);
      });
    } else frames = spec;
    var ticks = [];
    for (var f = 0; f < frames.length; f++) for (var k = 0; k < (frames[f].t || 1); k++) ticks.push(frames[f]);
    return ticks;
  }

  var TRACKS = ['body', 'arms', 'face', 'fx', 'more', 'frames'];

  function tracksOf(def) {
    if (def._tracks) return def._tracks;
    var out = [], n = 1;
    TRACKS.forEach(function (k) {
      var t = track(def[k]);
      if (t && t.length) { out.push(t); n = lcm(n, t.length); }
    });
    def._tracks = { list: out, ticks: def.len || n };
    return def._tracks;
  }

  /* Short names a recipe may use for the four fields written most often. */
  var SHORT = { aL: 'armL', aR: 'armR', e: 'eyes', m: 'mouth' };

  function merge(out, p) {
    for (var key in p) {
      if (!has(p, key) || key === 't') continue;
      var k = SHORT[key] || key;
      if ((k === 'fx' || k === 'at') && out[k] && p[key]) out[k] = out[k].concat(p[key]);
      else out[k] = p[key];
    }
  }

  var PASS = ['legs', 'eyes', 'mouth', 'light', 'y', 'hx', 'hy', 'x', 'jump'];

  function held(fx, spec, hx, hy, left) {
    if (!spec) return;
    var name = typeof spec === 'string' ? spec : spec[0];
    var P = PROPS[name], g = FX[name];
    if (!g) return;
    var gx = P && P.g ? P.g[0] : 0, gy = P && P.g ? P.g[1] : 0;
    var dx = typeof spec === 'string' ? 0 : (spec[1] || 0), dy = typeof spec === 'string' ? 0 : (spec[2] || 0);
    var flip = left;
    if (typeof spec !== 'string' && spec[3]) flip = !flip;
    if (flip) gx = g[0].length - 1 - gx;
    fx.push([name, hx - gx + (left ? -dx : dx), hy - gy + dy, flip]);
  }

  /* One merged recipe pose -> one plain sprites.js pose. */
  function finish(p, ch, wear) {
    var q = {}, i, k;
    for (i = 0; i < PASS.length; i++) { k = PASS[i]; if (p[k]) q[k] = p[k]; }
    var A = anchors(ch);
    var ox = p.x || 0, jump = p.jump || 0, by = (p.y || 0) - jump;
    var hx = ox + (p.hx || 0), hy = by + (p.hy || 0);
    var turned = p.rot || 0;
    // While he is being turned, overlays are placed without the offsets:
    // they are baked into the glyph with him and the glyph is moved instead.
    var bx = turned ? 0 : ox, bby = turned ? (p.y || 0) : by;
    var bhx = turned ? (p.hx || 0) : hx, bhy = turned ? (p.y || 0) + (p.hy || 0) : hy;
    var his = [];   // overlays that are part of him
    var fx = [];    // everything else

    if (p.back) for (i = 0; i < p.back.length; i++) fx.push(p.back[i]);

    if (p.face && FX['F_' + p.face]) his.push(['F_' + p.face, A.screen[0] + bhx, A.screen[1] + bhy]);
    if (p.eyeR && FX['E_' + p.eyeR]) his.push(['E_' + p.eyeR, W - A.eye[0] - A.eye[2] + bhx, A.eye[1] + bhy, true]);

    var hat = p.hat === 0 ? null : (p.hat || wear);
    if (hat && current.bare && WEAR[hat]) hat = null;
    if (hat && FX[hat]) {
      var hp = PROPS[hat] || {};
      his.push([hat, Math.round(A.top[0]) - (hp.g ? hp.g[0] : 0) + bhx, A.top[1] - (hp.g ? hp.g[1] : 0) + bhy]);
    }

    var aL = variant(ch, 'arm', p.armL || 'down'), aR = variant(ch, 'arm', p.armR || 'down');
    if (FRONT[aL.name]) { q.armL = 'none'; his.push(['A_' + aL.name, aL.x + bx, aL.y + bby]); }
    else if (p.armL) q.armL = aL.name;
    if (FRONT[aR.name]) { q.armR = 'none'; his.push(['A_' + aR.name, W - aR.x - aR.px[0].length + bx, aR.y + bby, true]); }
    else if (p.armR) q.armR = aR.name;

    if (p.B) {
      var bn = typeof p.B === 'string' ? p.B : p.B[0], bp = PROPS[bn] || {};
      var bat = bp.b || [16, 27];
      his.push([bn, bat[0] + bx + (typeof p.B === 'string' ? 0 : p.B[1] || 0), bat[1] + bby + (typeof p.B === 'string' ? 0 : p.B[2] || 0), typeof p.B !== 'string' && !!p.B[3]]);
    }
    var hl = hand(ch, aL.name), hr = hand(ch, aR.name);
    held(his, p.L, hl[0] + bx, hl[1] + bby, true);
    held(his, p.R, W - 1 - hr[0] + bx, hr[1] + bby, false);

    if (p.at) {
      for (i = 0; i < p.at.length; i++) {
        var a = p.at[i], an = a[4];
        if (current.bare && WEAR[a[0]]) continue;
        if (an === 'h') his.push([a[0], a[1] + bhx, a[2] + bhy, a[3]]);
        else if (an === 'b') his.push([a[0], a[1] + bx, a[2] + bby, a[3]]);
        else if (an === 'l') his.push([a[0], a[1] + bx, a[2] - (turned ? 0 : jump), a[3]]);
        else if (an === 'x') fx.push([a[0], a[1] + ox, a[2], a[3]]);
        else fx.push([a[0], a[1], a[2], a[3]]);
      }
    }

    if (p.hide) {
      q.x = 99;
      his = [];
    } else if (turned) {
      delete q.x; delete q.jump;
      var b = bake(ch, q, his, turned);
      var gx = Math.round(W / 2 - b.w / 2) + ox + (p.rx || 0);
      var gy = GROUND - b.h - jump + (p.ry || 0);
      q = { x: 99 };
      var sw = Math.max(4, Math.min(b.w, 20) - jump * 2);
      // rot: 4 is a full turn: he looks the same, but as a glyph he can be
      // slid below the floor (ry), which a pose cannot do.
      if ((p.ry || 0) < 3) fx.push(['_shadow' + (sw > 12 ? 'L' : 'S'), Math.round(W / 2 - (sw > 12 ? 9 : 5)) + ox + (p.rx || 0), GROUND]);
      fx.push([b.name, gx, gy]);
      his = [];
    }
    for (i = 0; i < his.length; i++) fx.push(his[i]);
    if (p.fx) for (i = 0; i < p.fx.length; i++) fx.push(p.fx[i]);
    if (fx.length) q.fx = fx;
    return q;
  }

  /* Build the sprites.js animation for an entry. */
  function compile(entry, ch, wear) {
    var def = entry.def, T = tracksOf(def), n = T.ticks;
    var frames = [], lastKey = null, still = 0, stillTick = def.still || 0;
    for (var i = 0; i < n; i++) {
      var p = {};
      if (def.base) merge(p, def.base);
      for (var t = 0; t < T.list.length; t++) merge(p, T.list[t][i % T.list[t].length]);
      var q = finish(p, ch, wear);
      var key = JSON.stringify(q);
      if (key === lastKey) frames[frames.length - 1].t = (frames[frames.length - 1].t || 1) + 1;
      else { frames.push(q); lastKey = key; }
      if (i === stillTick) still = frames.length - 1;
    }
    var anim = { name: entry.id, still: still, frames: frames, _ticks: n };
    if (entry.beat) anim.beat = true; else anim.ms = entry.ms;
    return anim;
  }

  /* ---- The compiled-animation cache --------------------------------------- */
  var cache = {}, order = [];
  var current = { character: null, wear: '', bare: false };

  function character() { return C.byId[current.character] || C.byId[C.defaultId]; }

  function compiled(entry) {
    var ch = character();
    var key = entry.id + '|' + ch.id + '|' + current.wear + (current.bare ? '|bare' : '');
    var hit = cache[key];
    if (hit) return hit;
    hit = cache[key] = compile(entry, ch, current.wear);
    order.push(key);
    if (order.length > CACHE_MAX) delete cache[order.shift()];
    return hit;
  }

  /* ---- Defining animations ------------------------------------------------ */
  /*
   * add(kind, slug, name, energy, tempo, tags, def)
   *   kind     'dance' | 'idle' | 'sleep' | 'reaction'
   *   slug     short stable id; the full id is kind + '/' + slug
   *   name     plain English, lower case: "air guitar"
   *   energy   0 calm, 1 gentle, 2 lively, 3 energetic, 4 wild
   *   tempo    [low, high] beats a minute it suits, or null for any
   *   tags     words separated by spaces: genre families (or "any"), moods,
   *            and for a reaction the event it answers, written "on:added"
   *   def      the recipe (see README.md), or { from: 'danceRock' } to reuse
   *            an animation that is already in sprites.js
   */
  function add(kind, slug, name, energy, tempo, tags, def) {
    var id = (kind === 'reaction' ? 'react' : kind) + '/' + slug;
    if (byId[id]) throw new Error('Homie.anim: "' + id + '" is defined twice');
    var e = {
      id: id, kind: kind, name: name, energy: energy, tempo: tempo || null,
      genres: [], moods: [], event: null, def: def,
      loop: kind !== 'reaction', noflip: !!def.noflip, turns: def.turns || 1, wide: false
    };
    String(tags || '').split(' ').forEach(function (t) {
      if (!t) return;
      if (t === 'any') e.genres = GENRES.slice();
      else if (t.indexOf('on:') === 0) e.event = t.slice(3);
      else if (GENRES.indexOf(t) >= 0) { if (e.genres.indexOf(t) < 0) e.genres.push(t); }
      else e.moods.push(t);
    });

    var anim;
    if (def.from) {
      anim = S.ANIMS[def.from];
      if (!anim) throw new Error('Homie.anim: sprites.js has no "' + def.from + '"');
      e.beat = !!anim.beat; e.ms = anim.ms || 0;
      e.ticks = 0;
      for (var i = 0; i < anim.frames.length; i++) e.ticks += anim.frames[i].t || 1;
    } else {
      e.beat = !!def.beat; e.ms = def.ms || 0;
      e.ticks = tracksOf(def).ticks;
      anim = { name: id, _ticks: e.ticks };
      if (e.beat) anim.beat = true; else anim.ms = e.ms;
      Object.defineProperty(anim, 'frames', { enumerable: true, get: function () { return compiled(e).frames; } });
      Object.defineProperty(anim, 'still', { enumerable: true, get: function () { return compiled(e).still; } });
    }
    e.anim = anim;
    // One pass, at the tempo sprites.js assumes when it is told none.
    e.passMs = e.ticks * (e.beat ? S.tickMs({ beat: true }, REF_BPM) : e.ms);
    e.beats = e.beat ? e.ticks / 2 : 0;

    list.push(e);
    byId[id] = e;
    if (S.register) S.register(id, anim); else S.ANIMS[id] = anim;
    return e;
  }

  /* How long one pass takes at a given tempo, in milliseconds. */
  function passMs(entry, bpm) {
    return entry.ticks * (entry.beat ? S.tickMs({ beat: true }, bpm || REF_BPM) : entry.ms);
  }

  H.anim = {
    KINDS: KINDS, GENRES: GENRES, EVENTS: EVENTS,
    TURN_TICKS: TURN_TICKS, TURN_MS: TURN_MS, REF_BPM: REF_BPM,
    MOVES: MOVES, PROPS: PROPS,
    list: list, byId: byId,
    add: add,
    glyphs: glyphs, props: props, palette: palette, extend: extend,
    /* Name the glyphs that are only costume: wearables(['party', 'shades', ...]). */
    wearables: function (names) { names.forEach(function (n) { WEAR[n] = true; }); },
    WEAR: WEAR,
    /* Name the glyphs that are only atmosphere: ambient(['note', 'spark', ...]). */
    ambient: function (names) { names.forEach(function (n) { AMBIENT[n] = true; }); },
    AMBIENT: AMBIENT,
    passMs: passMs,
    /* The sprites.js animation for an id, ready for player.play(). */
    get: function (id) { return byId[id] ? byId[id].anim : null; },
    /* Compile for another character, or dress him: setLook({ character, wear }).
       wear is the name of a hat prop, or '' for none. */
    setLook: function (o) {
      o = o || {};
      if (has(o, 'character')) current.character = o.character;
      if (has(o, 'wear')) current.wear = o.wear || '';
      if (has(o, 'bare')) current.bare = !!o.bare;   // no hats or other things he only wears (the check uses this)
    },
    look: function () { return { character: character().id, wear: current.wear }; },
    _compile: compile, _anchors: anchors, _hand: hand, _lcm: lcm
  };
})(window.Homie = window.Homie || {});
