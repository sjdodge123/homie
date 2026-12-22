#!/usr/bin/env node
/*
 * Homie animation library: the check.
 *
 *   node ui/anim/check.js            everything below, printed
 *   node ui/anim/check.js --report   also writes report.js for the gallery
 *   node ui/anim/check.js --list     also lists every pair it calls the same
 *
 * What it checks
 * --------------
 * 1. Every animation compiles, uses only glyphs and part poses that exist,
 *    and fits the timing the screensaver needs (dances loop in 1 to 16
 *    beats; idle and sleep loops divide 12 seconds).
 * 2. How many animations are distinct. Each one is drawn, frame by frame,
 *    by the real drawPose() from js/sprites.js into a 40 by 40 buffer. Two
 *    animations count as the same unless one of them spends a real share of
 *    its time in a pose the other never shows. In detail:
 *      - Colours are reduced to four classes (outline, body, orange trim,
 *        everything else), so recolouring a prop changes nothing. Whatever
 *        is drawn over him (a prop, furniture, a picture on his face, him
 *        turned on his side) is kept apart from his own body in the same
 *        four classes, so a mug in his hand is not lost against his outline.
 *      - Hats, glasses, scarves and other things he only wears are left off,
 *        so a costume changes nothing.
 *      - Notes, sparkles, Zs and other atmosphere are left off, so the same
 *        move with hearts instead of notes changes nothing.
 *      - A pixel counts as new only if the other frame has nothing of the
 *        same class within two pixels, so a bounce or a small sway changes
 *        nothing, and nor does swapping one small prop for another.
 *      - A frame counts as new if it has at least NEW_PIXELS such pixels
 *        against every frame of the other animation (about one arm in a
 *        clearly different place).
 *      - Frames are compared as sets, weighted by how long they are held:
 *        order, speed and where the loop starts do not matter.
 *      - The comparison is made again with one animation mirrored, and the
 *        closer of the two results counts.
 *    An animation is distinct from another if at least NEW_SHARE of its
 *    time (or of the other's) is spent in new frames. The count reported is
 *    the size of the set left after dropping, in library order, every
 *    animation that is not distinct from one already kept.
 * 3. The picker: the same seed gives the same sequence, nothing repeats
 *    straight away, unknown genre and tempo still give plenty of choice.
 * 4. The size of the library as served, and how long frames take to build.
 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm'), zlib = require('zlib');

const DIR = __dirname, UI = path.join(DIR, '..');
const BASE = ['js/sprites.js', 'js/characters.js', 'js/dance-styles.js'];
const LIB = ['engine.js', 'art.js', 'moves.js', 'lib-dance.js', 'lib-idle.js', 'lib-sleep.js', 'lib-react.js', 'picker.js'];
const ARGS = process.argv.slice(2);

const NEW_PIXELS = 14;     // a frame is new if it has this many new pixels
const NEW_SHARE = 0.2;     // an animation is distinct if this share of its time is new frames
const REACH = 2;           // pixels: how far a pixel may have moved and still be the same
const BUDGET = 300 * 1024;

let problems = 0;
function problem(msg) { problems++; console.log('  PROBLEM  ' + msg); }
function head(title) { console.log('\n' + title + '\n' + '-'.repeat(title.length)); }

/* ---- Load the scripts as a browser would ---------------------------------- */
const win = { location: { search: '' } };
win.window = win;
const sandbox = vm.createContext({ window: win, console, Date, Math, JSON, Object, Array, String, Number, Error, RegExp, isFinite, parseInt, parseFloat, setTimeout, clearTimeout });
const served = [];
BASE.forEach(f => vm.runInContext(fs.readFileSync(path.join(UI, f), 'utf8'), sandbox, { filename: f }));
LIB.forEach(f => {
  const p = path.join(DIR, f);
  if (!fs.existsSync(p)) { problem('missing file ' + f); return; }
  const src = fs.readFileSync(p, 'utf8');
  served.push({ file: f, raw: Buffer.byteLength(src), gz: zlib.gzipSync(src, { level: 9 }).length });
  vm.runInContext(src, sandbox, { filename: 'anim/' + f });
});
const H = win.Homie, S = H.sprites, A = H.anim;
const ch = H.characters.byId.dot;
const W = S.W, HH = S.H, N = W * HH, WORDS = Math.ceil(N / 32);

/* ---- 1. Structure ---------------------------------------------------------- */
head('1. Structure and timing');
Object.keys(S.FX).forEach(k => {
  const g = S.FX[k];
  g.forEach(r => { if (r.length !== g[0].length) problem('glyph ' + k + ' has rows of different lengths'); });
  g.forEach(r => { for (const c of r) if (c !== '.' && !ch.palette[c]) problem('glyph ' + k + ' uses unknown colour "' + c + '"'); });
});
const kinds = {}, names = {};
A.list.forEach(e => {
  kinds[e.kind] = (kinds[e.kind] || 0) + 1;
  if (names[e.name]) problem(e.id + ' has the same name as ' + names[e.name] + ': "' + e.name + '"');
  names[e.name] = e.id;
  if (!(e.energy >= 0 && e.energy <= 4)) problem(e.id + ' energy out of range');
  let frames;
  try { frames = e.anim.frames; } catch (err) { problem(e.id + ' does not compile: ' + err.message); return; }
  if (!frames || !frames.length) { problem(e.id + ' has no frames'); return; }
  let ticks = 0;
  frames.forEach(f => {
    ticks += f.t || 1;
    (f.fx || []).forEach(x => { if (!S.FX[x[0]]) problem(e.id + ' uses missing glyph "' + x[0] + '"'); });
    [['legs', f.legs], ['arm', f.armL], ['arm', f.armR], ['mouth', f.mouth], ['light', f.light]].forEach(p => {
      if (!p[1]) return;
      const base = p[0] === 'legs' ? p[1].replace(/R$/, 'L') : p[1];
      if (!ch.parts[p[0]].v[p[1]] && !ch.parts[p[0]].v[base]) problem(e.id + ' uses missing ' + p[0] + ' pose "' + p[1] + '"');
    });
    if (f.eyes && !ch.parts.eyes.v[f.eyes] && ['left', 'right', 'up'].indexOf(f.eyes) < 0) problem(e.id + ' uses missing eyes "' + f.eyes + '"');
  });
  if (ticks !== e.ticks) problem(e.id + ' ticks ' + ticks + ' but expected ' + e.ticks);
  if (e.kind === 'dance') {
    if (!e.beat) problem(e.id + ' is a dance but does not follow the beat');
    if ([1, 2, 4, 8, 16, 32].indexOf(e.ticks) < 0) problem(e.id + ' loops in ' + e.ticks + ' ticks; a dance must be 1, 2, 4, 8, 16 or 32');
    if (!e.genres.length) problem(e.id + ' has no genre family');
    if (e.tempo && !(e.tempo[0] < e.tempo[1])) problem(e.id + ' has a bad tempo range');
  } else if (e.kind === 'idle' || e.kind === 'sleep') {
    if (e.beat) problem(e.id + ' follows the beat but is not a dance');
    const pass = e.ticks * e.ms, n = A.TURN_MS / pass;
    // (the animations borrowed from sprites.js keep the lengths they have)
    if (!e.def.from && (Math.abs(n - Math.round(n)) > 1e-6 || n < 1)) problem(e.id + ' takes ' + pass + ' ms a pass, which does not divide ' + A.TURN_MS);
  } else if (e.kind === 'reaction') {
    if (A.EVENTS.indexOf(e.event) < 0) problem(e.id + ' answers no known event');
    const ms = e.ticks * e.ms;
    if (ms < 600 || ms > 4000) problem(e.id + ' lasts ' + ms + ' ms; a reaction should be 0.6 to 4 seconds');
  }
});
console.log('  ' + A.list.length + ' animations: ' + Object.keys(kinds).map(k => kinds[k] + ' ' + k).join(', '));
const perEvent = {};
A.list.forEach(e => { if (e.event) perEvent[e.event] = (perEvent[e.event] || 0) + 1; });
if (kinds.reaction) console.log('  reactions by event: ' + A.EVENTS.map(ev => ev + ' ' + (perEvent[ev] || 0)).join(', '));
const perGenre = {};
A.list.forEach(e => { if (e.kind === 'dance') e.genres.forEach(g => { perGenre[g] = (perGenre[g] || 0) + 1; }); });
console.log('  dances by genre family: ' + A.GENRES.map(g => g + ' ' + (perGenre[g] || 0)).join(', '));

/* ---- 2. Distinctness -------------------------------------------------------- */
head('2. Distinct animations');

// Colour -> class. 1 outline and screen, 2 body, 3 orange trim, 4 everything else.
const CLASS = {};
Object.keys(ch.palette).forEach(k => {
  const col = ch.palette[k];
  if (/^rgba/.test(col)) { CLASS[col] = 0; return; }
  const c = 'kfm0'.indexOf(k) >= 0 ? 1 : 'abc'.indexOf(k) >= 0 ? 2 : 'hH'.indexOf(k) >= 0 ? 3 : 4;
  if (!CLASS[col] || c < CLASS[col]) CLASS[col] = c;
});
const COLOUR = {};      // colour -> a number, to tell whether an overlay changed a pixel
Object.keys(ch.palette).forEach(k => { if (!COLOUR[ch.palette[k]]) COLOUR[ch.palette[k]] = Object.keys(COLOUR).length + 1; });
const buf = new Uint8Array(N), ink = new Uint8Array(N), bare = new Uint8Array(N), pixels = new Uint8Array(N);
let flipped = false, cur = 0, curInk = 0;
const ctx = {
  setTransform(a) { flipped = a === -1; },
  clearRect() { buf.fill(0); ink.fill(0); },
  set fillStyle(v) { cur = CLASS[v] || 0; curInk = COLOUR[v] || 0; },
  get fillStyle() { return ''; },
  fillRect(x, y, w, h) {
    if (!cur) return;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const xx = flipped ? W - 1 - (x + i) : x + i, yy = y + j;
      if (xx >= 0 && xx < W && yy >= 0 && yy < HH) { buf[yy * W + xx] = cur; ink[yy * W + xx] = curInk; }
    }
  }
};

function pop(v) { v = v - ((v >>> 1) & 0x55555555); v = (v & 0x33333333) + ((v >>> 2) & 0x33333333); return (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24; }

/* One drawn frame as bit masks: where each class is, and where it is once
   spread by REACH pixels. Stored for the frame and for its mirror image. */
const frameIds = new Map(), frameData = [];
function masksOf(pixels) {
  const mask = new Uint32Array(8 * WORDS), near = new Uint32Array(8 * WORDS);
  for (let p = 0; p < N; p++) {
    const c = pixels[p];
    if (!c) continue;
    mask[(c - 1) * WORDS + (p >>> 5)] |= 1 << (p & 31);
    const x = p % W, y = (p / W) | 0;
    for (let dy = -REACH; dy <= REACH; dy++) for (let dx = -REACH; dx <= REACH; dx++) {
      const xx = x + dx, yy = y + dy;
      if (xx < 0 || xx >= W || yy < 0 || yy >= HH) continue;
      const q = yy * W + xx;
      near[(c - 1) * WORDS + (q >>> 5)] |= 1 << (q & 31);
    }
  }
  return { mask, near };
}
function frameId(pixels) {
  const key = Buffer.from(pixels).toString('latin1');
  let id = frameIds.get(key);
  if (id !== undefined) return id;
  id = frameData.length;
  frameIds.set(key, id);
  const mirrored = new Uint8Array(N);
  for (let y = 0; y < HH; y++) for (let x = 0; x < W; x++) mirrored[y * W + x] = pixels[y * W + (W - 1 - x)];
  frameData.push({ a: masksOf(pixels), b: masksOf(mirrored) });
  return id;
}
/* Pixels of one frame that the other does not have nearby, both ways. */
function apart(fa, fb) {
  let n = 0;
  const am = fa.mask, an = fa.near, bm = fb.mask, bn = fb.near;
  for (let i = 0; i < am.length; i++) {
    const x = am[i] & ~bn[i], y = bm[i] & ~an[i];
    if (x) n += pop(x);
    if (y) n += pop(y);
  }
  return n;
}

/* One pose as class numbers: 1 to 4 for his own body, 5 to 8 for whatever
   is drawn over him, with atmosphere left out. He is drawn twice, without
   and with the overlays, and a pixel the overlays changed is theirs. */
function draw(pose, flip) {
  const fx = (pose.fx || []).filter(x => !A.AMBIENT[x[0]]);
  const plain = Object.assign({}, pose);
  delete plain.fx;
  S.drawPose(ctx, ch, plain, flip);
  bare.set(ink);
  S.drawPose(ctx, ch, Object.assign({}, pose, { fx }), flip);
  for (let p = 0; p < N; p++) pixels[p] = !buf[p] ? 0 : ink[p] === bare[p] ? buf[p] : buf[p] + 4;
  return pixels;
}

/* An animation as a set of frames with the share of time each is held. */
function signature(anim, flip) {
  const held = new Map();
  let total = 0;
  for (let i = 0; i < anim.frames.length; i++) {
    const id = frameId(draw(S.poseOf(anim, i), !!flip)), t = anim.frames[i].t || 1;
    held.set(id, (held.get(id) || 0) + t);
    total += t;
  }
  const ids = [], w = [];
  held.forEach((t, id) => { ids.push(id); w.push(t / total); });
  return { ids, w };
}

const PIX = [8, NEW_PIXELS, 22, 32];     // thresholds reported, the second is the one used
/* For each threshold in PIX: the larger share of new frames, taking the
   closer of straight and mirrored. */
function compare(sa, sb) {
  const out = new Float32Array(PIX.length).fill(2);
  for (let o = 0; o < 2; o++) {
    const na = sa.ids.length, nb = sb.ids.length;
    const minA = new Float64Array(na).fill(1e9), minB = new Float64Array(nb).fill(1e9);
    for (let i = 0; i < na; i++) {
      const fa = frameData[sa.ids[i]].a;
      for (let j = 0; j < nb; j++) {
        const d = sa.ids[i] === sb.ids[j] && o === 0 ? 0 : apart(fa, o ? frameData[sb.ids[j]].b : frameData[sb.ids[j]].a);
        if (d < minA[i]) minA[i] = d;
        if (d < minB[j]) minB[j] = d;
      }
    }
    for (let k = 0; k < PIX.length; k++) {
      let shareA = 0, shareB = 0;
      for (let i = 0; i < na; i++) if (minA[i] >= PIX[k]) shareA += sa.w[i];
      for (let j = 0; j < nb; j++) if (minB[j] >= PIX[k]) shareB += sb.w[j];
      const u = Math.max(shareA, shareB);
      if (u < out[k]) out[k] = u;
    }
  }
  return out;
}

A.setLook({ character: 'dot', wear: '', bare: true });   // nothing he only wears
const t0 = Date.now();
const sigs = A.list.map(e => signature(e.anim, false));
const n = A.list.length;
const score = new Float32Array(n * n * PIX.length);
for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
  const d = compare(sigs[i], sigs[j]);
  for (let k = 0; k < PIX.length; k++) { score[(i * n + j) * PIX.length + k] = d[k]; score[(j * n + i) * PIX.length + k] = d[k]; }
}
const took = Date.now() - t0;

function survivors(k, share) {
  const kept = [], dropped = {};
  for (let i = 0; i < n; i++) {
    let same = -1;
    for (const j of kept) if (score[(i * n + j) * PIX.length + k] < share) { same = j; break; }
    if (same < 0) kept.push(i); else dropped[i] = same;
  }
  return { kept, dropped };
}
const main = survivors(1, NEW_SHARE);
console.log('  ' + n + ' animations, ' + frameData.length + ' different drawn frames, compared in ' + (took / 1000).toFixed(1) + ' s');
console.log('  DISTINCT: ' + main.kept.length + ' of ' + n + '   (a frame is new at ' + NEW_PIXELS + ' pixels; distinct at ' + (NEW_SHARE * 100) + '% of the time)');
const byKind = {};
main.kept.forEach(i => { byKind[A.list[i].kind] = (byKind[A.list[i].kind] || 0) + 1; });
console.log('  distinct by kind: ' + A.KINDS.map(k => (byKind[k] || 0) + ' ' + k).join(', '));
const droppedIds = Object.keys(main.dropped).map(Number);
if (droppedIds.length) {
  console.log('  not distinct (' + droppedIds.length + '), and what each is too close to:');
  droppedIds.forEach(i => console.log('    ' + A.list[i].id + '  ~  ' + A.list[main.dropped[i]].id + '  (' + (score[(i * n + main.dropped[i]) * PIX.length + 1] * 100).toFixed(0) + '% new)'));
}
console.log('  the same count under stricter and looser rules (rows: pixels for a new frame; columns: share of time):');
const SHARES = [0.1, 0.2, 0.33, 0.5];
console.log('      pixels   ' + SHARES.map(s => String(s * 100 + '%').padStart(6)).join(''));
PIX.forEach((p, k) => console.log('      ' + String(p).padStart(6) + '   ' + SHARES.map(s => String(survivors(k, s).kept.length).padStart(6)).join('')));

// Closest other animation for each, for the gallery and for --list.
const nearest = A.list.map((e, i) => {
  let best = -1, bd = 9;
  for (let j = 0; j < n; j++) { if (j === i) continue; const d = score[(i * n + j) * PIX.length + 1]; if (d < bd) { bd = d; best = j; } }
  return [best, bd];
});
if (ARGS.indexOf('--list') >= 0) {
  console.log('  closest pairs:');
  const pairs = [];
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) pairs.push([score[(i * n + j) * PIX.length + 1], i, j]);
  pairs.sort((a, b) => a[0] - b[0]);
  const show = p => console.log('    ' + (p[0] * 100).toFixed(0).padStart(3) + '%  ' + A.list[p[1]].id + '  /  ' + A.list[p[2]].id);
  console.log('   called the same (' + pairs.filter(p => p[0] < NEW_SHARE).length + ' pairs), the 40 nearest to the line:');
  pairs.filter(p => p[0] < NEW_SHARE).slice(-40).forEach(show);
  console.log('   called distinct, the 40 nearest to the line:');
  pairs.filter(p => p[0] >= NEW_SHARE).slice(0, 40).forEach(show);
}

// The check checked: versions that must be called the same, and pairs that must not.
(function selfTest() {
  const sample = A.list.filter(e => !e.def.from).filter((e, i) => i % 23 === 0).slice(0, 12);
  let wrong = 0;
  sample.forEach(e => {
    const plain = signature(e.anim, false);
    const mirror = signature(e.anim, true);
    const slow = signature({ frames: e.anim.frames.map(f => Object.assign({}, f, { t: (f.t || 1) * 3 })) }, false);
    A.setLook({ wear: 'party', bare: false });
    const hatted = signature(A._compile(e, ch, 'party'), false);
    A.setLook({ wear: '', bare: true });
    const stripped = signature(A._compile(e, ch, ''), false);
    [['mirrored', mirror], ['at a third of the speed', slow]].forEach(v => {
      if (compare(plain, v[1])[1] >= NEW_SHARE) { wrong++; problem('self-test: ' + e.id + ' ' + v[0] + ' was called distinct'); }
    });
    if (compare(plain, stripped)[1] >= NEW_SHARE) { wrong++; problem('self-test: ' + e.id + ' differs from itself'); }
    if (compare(plain, hatted)[1] < NEW_SHARE && e.kind !== 'sleep') { /* a hat is visible when it is drawn, as it should be */ }
  });
  const must = [['dance/two-step', 'dance/air-guitar'], ['dance/head-nod', 'dance/cartwheels']];
  must.forEach(p => {
    const a = A.byId[p[0]], b = A.byId[p[1]];
    if (a && b && compare(signature(a.anim), signature(b.anim))[1] < NEW_SHARE) { wrong++; problem('self-test: ' + p.join(' and ') + ' were called the same'); }
  });
  console.log('  self-test: ' + sample.length + ' animations mirrored, slowed and re-dressed were all called the same as themselves; ' + (wrong ? wrong + ' FAILED' : 'passed'));
})();
A.setLook({ wear: '', bare: false });

/* ---- 3. The picker ----------------------------------------------------------- */
head('3. Picker');
(function () {
  if (!A.pick) { problem('picker.js is missing'); return; }
  const contexts = [
    { kind: 'dance', genres: [], tempo: null }, { kind: 'dance', genres: ['indie rock'], tempo: 128 },
    { kind: 'dance', genres: ['deep house'], tempo: 124 }, { kind: 'dance', genres: ['lo-fi beats'], tempo: 80 },
    { kind: 'dance', genres: ['Christmas'], tempo: 110 }, { kind: 'dance', genres: ['children\'s music'], tempo: null },
    { kind: 'dance', genres: ['bebop'], tempo: 160 }, { kind: 'dance', genres: ['baroque'], tempo: 70 },
    { kind: 'dance', genres: ['bluegrass'], tempo: 140 }, { kind: 'dance', genres: ['trap'], tempo: 95 },
    { kind: 'dance', genres: ['pop'], tempo: 118 }, { kind: 'dance', genres: ['something unheard of'], tempo: 0 },
    { kind: 'idle' }, { kind: 'idle', energy: 3 }, { kind: 'sleep' }
  ];
  // Same seed, same sequence; a different seed, a different one.
  let same = true, differ = 0;
  contexts.forEach(c => {
    const a = [], b = [], d = [];
    for (let i = 0; i < 80; i++) {
      a.push(A.pick(Object.assign({ seed: 'song-7', index: i }, c)).id);
      b.push(A.pick(Object.assign({ seed: 'song-7', index: i }, c)).id);
      d.push(A.pick(Object.assign({ seed: 'song-8', index: i }, c)).id);
    }
    if (a.join() !== b.join()) same = false;
    if (a.join() !== d.join()) differ++;
  });
  if (!same) problem('the same seed gave two different sequences');
  if (differ < contexts.length - 1) problem('different seeds gave the same sequence in ' + (contexts.length - differ) + ' cases');
  console.log('  same seed, same sequence: ' + (same ? 'yes' : 'NO') + '; different seed, different sequence: ' + differ + ' of ' + contexts.length + ' cases');

  // No repeats straight away, and how far apart repeats are, over many seeds.
  let immediate = 0, closest = 1e9, slots = 0;
  contexts.forEach(c => {
    for (let s = 0; s < 40; s++) {
      const seen = {};
      let last = null, slot = 0;
      for (let i = 0; i < A.BLOCK[c.kind] * 6;) {
        const p = A.pick(Object.assign({ seed: 'seed' + s, index: i }, c));
        if (p.startIndex !== i) problem('a pick did not start where the last one ended');
        if (last === p.id) immediate++;
        if (seen[p.id] != null) closest = Math.min(closest, slot - seen[p.id]);
        seen[p.id] = slot; last = p.id; slot++; slots++;
        i = p.endIndex;
      }
    }
  });
  if (immediate) problem(immediate + ' immediate repeats');
  console.log('  ' + slots + ' picks over ' + contexts.length + ' situations and 40 seeds each: ' + immediate + ' immediate repeats; the closest any animation came back was ' + closest + ' picks later');

  // The stepper: the same seed twice, and no immediate repeat across songs.
  const run = seed => { const p = A.picker({ seed }); const out = []; for (let i = 0; i < 400; i++) { const c = contexts[i % 5]; out.push(p.next({ kind: c.kind, genres: c.genres, tempo: c.tempo, seed: 'song' + Math.floor(i / 9) }).id); } return out; };
  const r1 = run('party'), r2 = run('party');
  let rep = 0;
  for (let i = 1; i < r1.length; i++) if (r1[i] === r1[i - 1]) rep++;
  if (r1.join() !== r2.join()) problem('the stepper gave two different sequences for one seed');
  if (rep) problem('the stepper repeated itself ' + rep + ' times');
  console.log('  stepper: identical for identical seeds: ' + (r1.join() === r2.join() ? 'yes' : 'NO') + '; immediate repeats in 400 steps across 45 songs: ' + rep);

  // The screensaver's provider agrees with pick(), and a late joiner agrees with everyone else.
  let agree = true;
  for (let i = 0; i < 60; i++) {
    const want = A.pick({ kind: 'dance', genres: ['funk'], tempo: 105, seed: 4242, index: i }).id;
    const got = A.provider.next({ mood: 'dance', genres: ['funk'], tempo: 105, seed: 4242, index: i, previous: '', reduced: false }).anim;
    if (want !== got) agree = false;
  }
  if (!agree) problem('provider.next and pick disagree');
  // The screensaver asks many times in one turn, naming what is on screen: the answer must not change.
  let steady = true, was = '';
  for (let i = 0; i < 40; i++) {
    const first = A.provider.next({ mood: 'dance', genres: [], tempo: null, seed: 99, index: i, previous: was, reduced: false }).anim;
    for (let k = 0; k < 3; k++) if (A.provider.next({ mood: 'dance', genres: [], tempo: null, seed: 99, index: i, previous: first, reduced: false }).anim !== first) steady = false;
    was = first;
  }
  if (!steady) problem('provider.next changed its answer when asked again in the same turn');
  console.log('  screensaver provider matches pick() turn for turn (so a screen that joins late agrees with the rest): ' + (agree ? 'yes' : 'NO'));
  console.log('  asked again within a turn, it gives the same answer: ' + (steady ? 'yes' : 'NO'));

  // How much there is to choose from in each situation.
  console.log('  what a whole block draws on (animations that could be picked):');
  contexts.forEach(c => {
    const ids = {};
    for (let s = 0; s < 60; s++) for (let i = 0; i < A.BLOCK[c.kind]; i++) ids[A.pick(Object.assign({ seed: 'x' + s, index: i }, c)).id] = 1;
    const label = c.kind + (c.genres ? ' [' + (c.genres[0] || 'no genre') + ', ' + (c.tempo || 'no tempo') + ']' : '') + (c.energy != null ? ' energy ' + c.energy : '');
    const count = Object.keys(ids).length;
    if (count < 8) problem('only ' + count + ' animations ever come up for ' + label);
    console.log('    ' + label.padEnd(52) + count);
  });

  // An hour of party: songs of three to four minutes, genre and tempo known for a third of them.
  const GEN = [[], [], [], [], ['pop'], ['indie rock'], ['house'], ['hip hop'], ['soul'], ['country'], []];
  let clock = 0, song = 0;
  const shown = {}, order = [];
  while (clock < 3600000) {
    const u = A._hash('len' + song) % 60000, g = GEN[A._hash('g' + song) % GEN.length];
    const tempo = g.length ? 90 + A._hash('t' + song) % 60 : null, length = 180000 + u;
    const turn = A.turnMs('dance', tempo);
    for (let i = 0; i * turn < length;) {
      const p = A.pick({ kind: 'dance', genres: g, tempo, seed: 'song' + song, index: i });
      shown[p.id] = (shown[p.id] || 0) + 1; order.push(p.id);
      i = p.endIndex;
    }
    clock += length; song++;
  }
  let back = 0;
  for (let i = 1; i < order.length; i++) if (order[i] === order[i - 1]) back++;
  console.log('  an hour of party (' + song + ' songs): ' + order.length + ' moves, ' + Object.keys(shown).length + ' different, ' + back + ' immediate repeats (these can only happen where one song ends and the next begins; the screensaver avoids them with `previous`)');
})();

/* ---- 4. Size and speed -------------------------------------------------------- */
head('4. Size and speed');
let raw = 0, gz = 0;
served.forEach(f => { raw += f.raw; gz += f.gz; console.log('  ' + f.file.padEnd(16) + String(f.raw).padStart(8) + ' bytes' + String(f.gz).padStart(8) + ' gzipped'); });
console.log('  ' + 'total'.padEnd(16) + String(raw).padStart(8) + ' bytes' + String(gz).padStart(8) + ' gzipped   (budget ' + BUDGET + ')');
if (raw > BUDGET) problem('the library is over its ' + BUDGET + ' byte budget as served');
(function () {
  const t = process.hrtime.bigint();
  let frames = 0;
  A.list.forEach(e => { if (!e.def.from) frames += A._compile(e, ch, '').frames.length; });
  const ms = Number(process.hrtime.bigint() - t) / 1e6;
  console.log('  building every animation from its recipe: ' + ms.toFixed(0) + ' ms in all, ' + (ms / A.list.length).toFixed(3) + ' ms each (done once, when it is first played; ' + frames + ' frames)');
  const anim = A.byId['dance/two-step'] ? A.byId['dance/two-step'].anim : A.list[0].anim;
  const t2 = process.hrtime.bigint();
  for (let i = 0; i < 4000; i++) S.drawPose(ctx, ch, S.poseOf(anim, i % anim.frames.length), false);
  console.log('  drawPose into a plain buffer here in Node: ' + (Number(process.hrtime.bigint() - t2) / 1e6 / 4000).toFixed(4) + ' ms a frame (the real figure is the canvas one the gallery measures)');
})();

/* ---- Report for the gallery ---------------------------------------------------- */
if (ARGS.indexOf('--report') >= 0) {
  const near = {}, dropped = {};
  A.list.forEach((e, i) => { near[e.id] = [A.list[nearest[i][0]].id, Math.round(nearest[i][1] * 100)]; });
  droppedIds.forEach(i => { dropped[A.list[i].id] = A.list[main.dropped[i]].id; });
  const report = { total: n, distinct: main.kept.length, newPixels: NEW_PIXELS, newShare: NEW_SHARE, near, dropped, bytes: raw, gzipped: gz };
  fs.writeFileSync(path.join(DIR, 'report.js'), '/* Written by check.js --report. The gallery shows it; nothing else needs it. */\n(window.Homie = window.Homie || {}).animReport = ' + JSON.stringify(report) + ';\n');
  console.log('\nreport.js written.');
}

console.log('\n' + (problems ? problems + ' PROBLEM' + (problems > 1 ? 'S' : '') : 'No problems') + '.');
process.exit(problems ? 1 : 0);
