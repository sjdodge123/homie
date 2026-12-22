/*
 * The gallery page (index.html). Not part of the library: a panel never
 * loads this file.
 *
 * Address-bar switches, for looking things over quickly:
 *   ?strip=5          each tile shows five still frames instead of playing
 *   ?kind=idle        start with a filter set (also genre=, event=, find=)
 *   ?show=dance/sax   start with that animation on the stage
 */
(function () {
  'use strict';
  var H = window.Homie, S = H.sprites, A = H.anim;
  var report = H.animReport || null;
  var $ = function (id) { return document.getElementById(id); };
  var param = function (name) { var m = new RegExp('[?&]' + name + '=([^&]*)').exec(location.search); return m ? decodeURIComponent(m[1].replace(/\+/g, ' ')) : ''; };
  var strip = +param('strip') || 0;
  var characterId = H.characters.defaultId;

  var DOTS = ['calm', 'gentle', 'lively', 'energetic', 'wild'];
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function option(select, value, label) { var o = el('option', '', label == null ? value : label); o.value = value; select.appendChild(o); }
  function mmss(seconds) { seconds = Math.floor(seconds); var m = Math.floor(seconds / 60), r = seconds % 60; return m + ':' + (r < 10 ? '0' : '') + r; }
  function tempoText(e) { return e.tempo ? e.tempo[0] + ' to ' + e.tempo[1] : 'any tempo'; }
  function passText(e, bpm) {
    var ms = A.passMs(e, bpm);
    return (ms / 1000).toFixed(ms < 10000 ? 1 : 0) + ' s' + (e.beat ? ' (' + e.beats + ' beat' + (e.beats === 1 ? '' : 's') + ')' : '');
  }

  /* ---- A looping player for any animation (reactions pause, then replay) -- */
  function start(player, e, o) {
    o = o || {};
    if (e.loop) { player.play(e.id, { bpm: o.bpm || null, epoch: 0, flip: !!o.flip }); return; }
    (function again() {
      if (player._gone) return;
      player.play(e.id, { once: true, flip: !!o.flip, onDone: function () { player._timer = setTimeout(again, 900); } });
    })();
  }
  function stop(player) { player._gone = true; clearTimeout(player._timer); player.destroy(); }

  /* ---- The stage ------------------------------------------------------------ */
  var stage = { players: [], ids: [] };
  function show(ids) {
    ids = ids.filter(function (id) { return A.byId[id]; });
    if (!ids.length) return;
    stage.players.forEach(stop);
    stage.players = []; stage.ids = ids;
    var box = $('stage-box');
    box.textContent = '';
    var scale = ids.length > 1 ? Math.min(+$('size').value, 8) : +$('size').value;
    ids.forEach(function (id) {
      var e = A.byId[id], one = el('div', 'stage-one');
      var c = document.createElement('canvas');
      one.appendChild(c);
      if (scale < 12) { one.appendChild(el('div', 'stage-title', e.name)); one.appendChild(el('div', 'stage-sub', e.id)); }
      box.appendChild(one);
      var p = S.create(c, { character: characterId, scale: scale });
      start(p, e, { bpm: +$('bpm').value || null, flip: $('flip').checked });
      stage.players.push(p);
    });
    var e = A.byId[ids[0]], info = $('info');
    info.textContent = '';
    function row(k, v) { info.appendChild(el('dt', '', k)); var d = el('dd'); if (typeof v === 'string') d.textContent = v; else d.appendChild(v); info.appendChild(d); }
    row('Name', e.name);
    row('Id', el('code', '', e.id));
    row('Kind', e.kind + (e.event ? ', answers "' + e.event + '"' : ''));
    row('Energy', e.energy + ' (' + DOTS[e.energy] + ')');
    if (e.kind === 'dance') { row('Tempo', tempoText(e)); row('Genres', e.genres.length === A.GENRES.length ? 'any' : e.genres.join(', ')); }
    if (e.moods.length) row('Moods', e.moods.join(', '));
    row('One pass', passText(e, +$('bpm').value) + ', ' + e.ticks + ' ticks, ' + e.anim.frames.length + ' frames, ' + (e.loop ? 'loops' : 'plays once'));
    if (report && report.near[e.id]) {
      var near = report.near[e.id], a = el('a', '', A.byId[near[0]] ? A.byId[near[0]].name : near[0]);
      a.href = '#'; a.onclick = function (ev) { ev.preventDefault(); show([near[0]]); };
      var span = el('span');
      span.appendChild(a);
      span.appendChild(document.createTextNode(' (' + near[1] + '% of the time in poses the other never shows' + (report.dropped[e.id] ? '; the check counts this one as a duplicate of ' + report.dropped[e.id] : '') + ')'));
      row('Closest', span);
    }
    Array.prototype.forEach.call(document.querySelectorAll('.tile.is-picked'), function (t) { t.classList.remove('is-picked'); });
    var tile = document.querySelector('.tile[data-id="' + e.id + '"]');
    if (tile) tile.classList.add('is-picked');
  }
  ['bpm', 'flip', 'size'].forEach(function (id) { $(id).addEventListener('change', function () { show(stage.ids); }); });
  $('compare').addEventListener('click', function () {
    var id = stage.ids[0];
    if (report && report.near[id]) show([id, report.near[id][0]]);
  });

  /* ---- Dressing up ----------------------------------------------------------- */
  option($('wear'), '', 'nothing extra');
  Object.keys(A.PROPS).filter(function (k) { return A.WEAR[k]; }).forEach(function (k) { option($('wear'), k); });
  H.characters.list.forEach(function (c) { option($('character'), c.id, c.name + (c.id === 'dot' ? '' : ' (falls back to his basic poses)')); });
  $('character').value = characterId;
  function relook() {
    characterId = $('character').value;
    A.setLook({ character: characterId, wear: $('wear').value });
    show(stage.ids);
    rebuild();
  }
  $('wear').addEventListener('change', relook);
  $('character').addEventListener('change', relook);

  /* ---- The grid --------------------------------------------------------------- */
  var filter = { kind: param('kind'), genre: param('genre'), event: param('event'), energy: '', text: param('find'), dropped: false };
  var live = new Map();
  var watcher = 'IntersectionObserver' in window ? new IntersectionObserver(function (entries) {
    entries.forEach(function (en) {
      var tile = en.target, e = A.byId[tile.getAttribute('data-id')];
      if (en.isIntersecting && !live.has(tile)) {
        var p = S.create(tile.querySelector('canvas'), { character: characterId, scale: 3 });
        start(p, e, {});
        live.set(tile, p);
      } else if (!en.isIntersecting && live.has(tile)) {
        stop(live.get(tile));
        live.delete(tile);
      }
    });
  }, { rootMargin: '120px' }) : null;

  function matches(e) {
    if (filter.kind && e.kind !== filter.kind) return false;
    if (filter.genre && (e.kind !== 'dance' || e.genres.indexOf(filter.genre) < 0)) return false;
    if (filter.event && e.event !== filter.event) return false;
    if (filter.energy !== '' && e.energy !== +filter.energy) return false;
    if (filter.dropped && !(report && report.dropped[e.id])) return false;
    if (filter.text) {
      var hay = (e.id + ' ' + e.name + ' ' + e.genres.join(' ') + ' ' + e.moods.join(' ') + ' ' + JSON.stringify(e.def)).toLowerCase();
      if (filter.text.toLowerCase().split(/\s+/).some(function (w) { return hay.indexOf(w) < 0; })) return false;
    }
    return true;
  }
  function still(canvas, e, index, scale) {
    canvas.width = S.W; canvas.height = S.H;
    canvas.className = 'homie-sprite';
    canvas.style.width = S.W * scale + 'px'; canvas.style.height = S.H * scale + 'px';
    S.drawPose(canvas.getContext('2d'), H.characters.byId[characterId], S.poseOf(e.anim, index), false);
  }
  function tileFor(e) {
    var t = el('div', 'tile k-' + e.kind + (report && report.dropped[e.id] ? ' is-dropped' : ''));
    t.setAttribute('data-id', e.id);
    if (strip) {
      var frames = el('div', 'frames'), n = e.anim.frames.length, ticks = [], acc = 0;
      e.anim.frames.forEach(function (f, i) { for (var k = 0; k < (f.t || 1); k++) ticks.push(i); });
      for (var i = 0; i < strip; i++) {
        var c = document.createElement('canvas');
        still(c, e, ticks[Math.min(ticks.length - 1, Math.floor(i * ticks.length / strip))], 2);
        frames.appendChild(c);
      }
      t.appendChild(frames);
    } else {
      var canvas = document.createElement('canvas');
      canvas.width = S.W; canvas.height = S.H;
      canvas.className = 'homie-sprite';
      canvas.style.width = canvas.style.height = '120px';
      t.appendChild(canvas);
    }
    t.appendChild(el('div', 'name', e.name));
    var meta = el('div', 'meta');
    var bits = [e.kind === 'reaction' ? 'on ' + e.event : e.kind, 'energy ' + e.energy];
    if (e.kind === 'dance') { bits.push(e.tempo ? e.tempo.join('-') : 'any tempo'); bits.push(e.genres.length === A.GENRES.length ? 'any genre' : e.genres.join(' ')); }
    if (e.moods.length) bits.push(e.moods.join(' '));
    bits.push(passText(e));
    meta.textContent = bits.join(' \u00b7 ');
    t.appendChild(meta);
    t.addEventListener('click', function () { show([e.id]); });
    return t;
  }
  function rebuild() {
    var grid = $('grid');
    live.forEach(function (p) { stop(p); });
    live.clear();
    if (watcher) watcher.disconnect();
    grid.textContent = '';
    var shown = A.list.filter(matches);
    shown.forEach(function (e) {
      var t = tileFor(e);
      grid.appendChild(t);
      if (!strip && watcher) watcher.observe(t);
    });
    var text = shown.length + ' of ' + A.list.length + ' animations';
    if (report) text += ' \u00b7 the check counts ' + report.distinct + ' of ' + report.total + ' as distinct';
    $('count').textContent = text;
    if (stage.ids.length) { var tile = document.querySelector('.tile[data-id="' + stage.ids[0] + '"]'); if (tile) tile.classList.add('is-picked'); }
  }

  var kinds = $('f-kind');
  [''].concat(A.KINDS).forEach(function (k) {
    var b = el('button', k === filter.kind ? 'is-on' : '', k || 'all');
    b.type = 'button';
    b.addEventListener('click', function () {
      filter.kind = k;
      Array.prototype.forEach.call(kinds.children, function (c) { c.classList.toggle('is-on', c === b); });
      rebuild();
    });
    kinds.appendChild(b);
  });
  option($('f-genre'), '', 'any'); A.GENRES.forEach(function (g) { option($('f-genre'), g); });
  option($('f-event'), '', 'any'); A.EVENTS.forEach(function (g) { option($('f-event'), g); });
  $('f-genre').value = filter.genre; $('f-event').value = filter.event; $('f-text').value = filter.text;
  $('f-genre').addEventListener('change', function () { filter.genre = this.value; rebuild(); });
  $('f-event').addEventListener('change', function () { filter.event = this.value; rebuild(); });
  $('f-energy').addEventListener('change', function () { filter.energy = this.value; rebuild(); });
  $('f-text').addEventListener('input', function () { filter.text = this.value.trim(); rebuild(); });
  $('f-dropped').addEventListener('change', function () { filter.dropped = this.checked; rebuild(); });
  if (strip) { document.body.classList.add('strips'); document.body.style.setProperty('--strip', (strip * 82 + 20) + 'px'); }

  /* ---- The picker --------------------------------------------------------------- */
  var stepper = null, stepSeed = null, autoTimer = null;
  function context() {
    var genres = $('p-genres').value.trim();
    return {
      kind: $('p-kind').value, genres: genres ? genres.split(/\s*,\s*/) : [],
      tempo: +$('p-tempo').value || null, energy: $('p-energy').value === '' ? null : +$('p-energy').value
    };
  }
  function logLine(text, id, cls) {
    var li = el('li', cls || '');
    li.innerHTML = text;
    if (id) li.addEventListener('click', function () { show([id]); });
    $('log').appendChild(li);
    $('log').scrollTop = $('log').scrollHeight;
  }
  function next() {
    var seed = $('p-seed').value;
    if (!stepper || stepSeed !== seed) { stepper = A.picker({ seed: seed }); stepSeed = seed; }
    var c = context(), p = stepper.next(c);
    $('bpm').value = c.tempo || 110;
    $('flip').checked = p.flip;
    show([p.id]);
    logLine('<b>' + p.name + '</b> &nbsp;' + (p.durationMs / 1000).toFixed(1) + ' s' + (p.flip ? ', mirrored' : '') + (c.kind === 'dance' ? ' &nbsp;(' + (p.family || 'no genre') + ', energy ' + p.energy + ')' : ''), p.id);
    return p;
  }
  $('p-next').addEventListener('click', next);
  $('p-auto').addEventListener('click', function () {
    var on = !this.classList.contains('is-on');
    this.classList.toggle('is-on', on);
    clearTimeout(autoTimer);
    if (!on) return;
    (function go() { var p = next(); autoTimer = setTimeout(go, p.durationMs); })();
  });
  $('p-clear').addEventListener('click', function () { $('log').textContent = ''; $('sum').textContent = ''; stepper = null; });
  $('p-hour').addEventListener('click', function () {
    // An hour of songs three to four minutes long. Each takes the genre text
    // and tempo typed above if there are any; otherwise a third of the songs
    // are given a genre and a tempo and the rest are left blank, as most
    // songs from a streaming service are.
    $('log').textContent = '';
    var typed = context(), seed = $('p-seed').value, clock = 0, song = 0, moves = 0, seen = {}, last = '', repeats = 0;
    var SOME = [[], [], [], [], ['pop'], ['indie rock'], ['house'], ['hip hop'], ['soul'], ['country'], []];
    while (clock < 3600000) {
      var g = typed.genres.length ? typed.genres : SOME[A._hash(seed + 'g' + song) % SOME.length];
      var tempo = typed.tempo || (g.length ? 90 + A._hash(seed + 't' + song) % 60 : null);
      var length = 180000 + A._hash(seed + 'len' + song) % 60000, turn = A.turnMs('dance', tempo);
      logLine('Song ' + (song + 1) + ' at ' + mmss(clock / 1000) + ': ' + (g.length ? g.join(', ') : 'no genre') + ', ' + (tempo ? tempo + ' beats a minute' : 'no tempo'), null, 'song');
      for (var i = 0; i * turn < length;) {
        var p = A.pick({ kind: 'dance', genres: g, tempo: tempo, energy: typed.energy, seed: seed + '/' + song, index: i });
        if (p.id === last) repeats++;
        last = p.id; seen[p.id] = 1; moves++;
        logLine(mmss((clock + i * turn) / 1000) + ' &nbsp;<b>' + p.name + '</b>', p.id);
        i = p.endIndex;
      }
      clock += length; song++;
    }
    $('log').scrollTop = 0;
    $('sum').textContent = song + ' songs, ' + moves + ' moves, ' + Object.keys(seen).length + ' different animations, ' + repeats + ' repeated straight after itself. Click a line to see it.';
  });

  /* ---- Cost ------------------------------------------------------------------------ */
  $('measure').addEventListener('click', function () {
    var c = document.createElement('canvas');
    c.width = S.W; c.height = S.H;
    var ctx = c.getContext('2d'), ch = H.characters.byId[characterId];
    var t0 = performance.now(), frames = 0, worst = 0, worstId = '', build = 0;
    A.list.forEach(function (e) {
      var b0 = performance.now(), anim = A._compile(e, ch, '');
      if (e.def.from) anim = e.anim;
      build += performance.now() - b0;
      var a0 = performance.now(), n = anim.frames.length;
      for (var rep = 0; rep < 6; rep++) for (var i = 0; i < n; i++) S.drawPose(ctx, ch, S.poseOf(anim, i), false);
      var each = (performance.now() - a0) / (n * 6);
      frames += n * 6;
      if (each > worst) { worst = each; worstId = e.id; }
    });
    ctx.getImageData(0, 0, 1, 1);   // make sure the drawing really happened
    var total = performance.now() - t0 - build;
    var text = 'Drawing a frame takes ' + (total / frames).toFixed(3) + ' ms on average here (' + frames + ' frames); the slowest animation averages ' + worst.toFixed(3) + ' ms a frame (' + worstId + '). Building an animation from its recipe, once, takes ' + (build / A.list.length).toFixed(3) + ' ms on average. A panel draws 2 to 6 frames a second.';
    $('cost').textContent = text;
    window.__cost = { frameMs: total / frames, worstMs: worst, worstId: worstId, buildMs: build / A.list.length, frames: frames };
  });

  rebuild();
  var first = param('show') || (A.byId['dance/two-step'] ? 'dance/two-step' : (A.list[0] && A.list[0].id));
  if (first) show(first.split(','));
  window.__gallery = { show: show };
})();
