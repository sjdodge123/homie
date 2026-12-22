/*
 * The big-screen board: now playing, up next and Homie, for a TV or a
 * smart display. Nobody touches it, so it only shows.
 *
 *   H.mountBoard(element, hub, { companion: homie });
 *
 * It reads the same state and uses the same sprites as the panel, and shows
 * whichever speaker its hub connection is tuned in to. After opts.saverMs
 * with nothing happening (0 for never) the screen goes to Homie
 * (screensaver.js). Nobody touches a board, so a new song or something a
 * guest does brings the board back; so does a touch on a display that has
 * touch. The layout
 * is written in em and this file sets the root font size from the size of
 * the element, so one layout fills 1920x1080, 1280x720 and 1024x600.
 */
(function (H) {
  'use strict';

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function setText(node, text) { if (node.textContent !== text) node.textContent = text; }
  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }

  var MAX_ROWS = 5;

  H.mountBoard = function (root, hub, opts) {
    opts = Object.assign({ saverMs: 120000 }, opts || {});
    var store = hub.store;
    var homie = opts.companion || H.createCompanion(hub, { kind: 'board' });
    var keys = {};
    var newQid = null, newTimer = null;

    root.classList.add('hb');
    clear(root);

    var main = el('div', 'hb-main');
    var now = el('div', 'hb-now');
    var nowLabel = el('div', 'hb-label', 'NOW PLAYING');
    var nowRow = el('div', 'hb-now-row');
    var artBox = el('div', 'hb-art');
    var info = el('div', 'hb-info');
    var title = el('div', 'hb-title');
    var artist = el('div', 'hb-artist');
    var source = el('div', 'hb-source');
    var stateChip = el('div', 'hb-state', 'Paused');
    info.appendChild(title); info.appendChild(artist); info.appendChild(source); info.appendChild(stateChip);
    nowRow.appendChild(artBox); nowRow.appendChild(info);
    var progress = el('div', 'hb-progress');
    var bar = el('div', 'hb-bar');
    var fill = el('i');
    bar.appendChild(fill);
    var times = el('div', 'hb-times');
    var tA = el('span'), tB = el('span');
    times.appendChild(tA); times.appendChild(tB);
    // A live stream has no length: a marker takes the place of the bar.
    var liveRow = el('div', 'hb-live');
    var liveOn = el('span');
    liveRow.appendChild(el('b', null, 'LIVE'));
    liveRow.appendChild(liveOn);
    progress.appendChild(bar); progress.appendChild(times); progress.appendChild(liveRow);
    now.appendChild(nowLabel); now.appendChild(nowRow); now.appendChild(progress);

    var next = el('div', 'hb-next');
    next.appendChild(el('div', 'hb-label', 'UP NEXT'));
    var rows = el('div', 'hb-rows');
    next.appendChild(rows);
    main.appendChild(now); main.appendChild(next);

    var foot = el('div', 'hb-foot');
    var canvas = el('canvas');
    var sayBox = el('div', 'hb-say');
    var whoTag = el('div', 'hb-who');
    var whoName = el('b'), whoDid = el('span');
    whoTag.appendChild(whoName); whoTag.appendChild(whoDid);
    var line = el('div', 'hb-line');
    var heard = el('div', 'hb-heard');
    sayBox.appendChild(whoTag); sayBox.appendChild(line); sayBox.appendChild(heard);
    var vol = el('div', 'hb-vol');
    var segs = el('div', 'hb-segs');
    var segEls = [];
    for (var i = 0; i < 20; i++) { var s0 = el('i', 'hb-seg'); segs.appendChild(s0); segEls.push(s0); }
    var volNum = el('div', 'hb-volnum');
    vol.appendChild(segs); vol.appendChild(volNum);
    foot.appendChild(canvas); foot.appendChild(sayBox); foot.appendChild(vol);

    root.appendChild(main); root.appendChild(foot);

    var sprite = homie.attach(canvas, { scale: 5 });
    homie.onChange(function (h) {
      setText(line, h.line);
      whoTag.classList.toggle('is-on', !!h.who);
      if (h.who) { setText(whoName, h.who.name); setText(whoDid, ' ' + h.who.did); }
    });

    /* One unit is 1/160 of the width or 1/90 of the height, whichever is
       smaller. The sprite is scaled by a whole number so its pixels stay
       square. */
    function fit() {
      var w = root.clientWidth, h = root.clientHeight;
      if (!w || !h) return;
      var unit = Math.min(w / 160, h / 90);
      root.style.fontSize = unit + 'px';
      sprite.setScale(Math.max(2, Math.floor(unit * 36 / 40)));
    }

    function changed(name, value) {
      if (keys[name] === value) return false;
      keys[name] = value;
      return true;
    }

    function renderProgress(s) {
      var t = s.track, live = !!t && t.live === true, timed = H.hasLength(t);
      if (changed('mode', live ? 'live' : (timed || !t ? 'timed' : 'open'))) {
        bar.style.display = live || (t && !timed) ? 'none' : '';
        times.style.display = live ? 'none' : '';
        liveRow.style.display = live ? 'flex' : 'none';
      }
      if (!t) { fill.style.width = '0'; setText(tA, ''); setText(tB, ''); return; }
      var p = H.livePosition(s), d = t.duration;
      if (live) { setText(liveOn, 'This song has been on for ' + H.clock(p)); return; }
      fill.style.width = timed ? (Math.round(Math.min(1, p / d) * 1000) / 10) + '%' : '0';
      setText(tA, H.clock(p));
      setText(tB, timed ? '-' + H.clock(d - p) : '');
    }

    function render() {
      var s = store.get();
      var t = s.track;
      root.classList.toggle('is-paused', s.playback === 'paused');
      root.classList.toggle('is-stopped', s.playback === 'stopped');
      root.classList.toggle('is-ducked', s.ducked);
      // Something has been asked for and the speaker is still waking.
      var st = s.starting;
      root.classList.toggle('is-starting', !!st);

      if (changed('track', t ? [t.id, t.image || '', t.title, t.artist, t.album].join('|') : '')) {
        clear(artBox);
        if (t) artBox.appendChild(H.cover(t));
        H.tint(artBox, t);
      }
      var where = s.zone ? ' \u00b7 ' + s.zone.name.toUpperCase() : '';
      setText(nowLabel, (t ? 'NOW PLAYING' : (st ? 'STARTING' : 'NOTHING PLAYING')) + where);
      setText(title, t ? t.title : (st ? (st.title || 'Starting the music') : 'Quiet for now'));
      setText(artist, t ? (t.artist || '') : (st ? 'The speaker is waking up.' : 'Pick something on a panel or a phone.'));
      setText(source, t ? [t.source, t.album].filter(Boolean).join(' \u00b7 ') : '');
      var chip = st ? (t ? 'Starting ' + (st.title || 'the music') : 'Starting') : (s.playback === 'paused' ? 'Paused' : 'Stopped');
      if (changed('chip', chip + '|' + !!st)) {
        clear(stateChip);
        stateChip.appendChild(document.createTextNode(chip));
        if (st) stateChip.appendChild(H.dots());
      }
      stateChip.style.visibility = st || s.playback === 'paused' ? 'visible' : 'hidden';
      renderProgress(s);

      if (changed('rows', s.queue.map(function (q) { return q.qid + ':' + (q.votes || 0); }).join(',') + '|' + newQid)) {
        clear(rows);
        s.queue.slice(0, MAX_ROWS).forEach(function (q) {
          var r = el('div', 'hb-row' + (q.qid === newQid ? ' is-new' : ''));
          r.appendChild(H.cover(q));
          var text = el('div', 'hb-row-text');
          text.appendChild(el('b', null, q.title));
          text.appendChild(el('span', null, [q.artist, q.addedBy ? 'added by ' + q.addedBy : ''].filter(Boolean).join(' \u00b7 ')));
          r.appendChild(text);
          if (q.votes) r.appendChild(el('span', 'hb-row-votes', '\u25b2 ' + q.votes));
          r.appendChild(el('span', 'hb-row-meta', H.lengthLabel(q)));
          rows.appendChild(r);
        });
        if (!s.queue.length) rows.appendChild(el('div', 'hb-more', 'Nothing queued yet.'));
        else if (s.queue.length > MAX_ROWS) rows.appendChild(el('div', 'hb-more', 'and ' + (s.queue.length - MAX_ROWS) + ' more'));
      }

      var v = s.voice;
      setText(heard, v.phase !== 'off' && v.text ? '\u201c' + v.text + '\u201d' : '');

      if (changed('vol', s.volume + '|' + s.outputVolume + '|' + s.ducked)) {
        var on = Math.round(s.outputVolume / 5), set = Math.round(s.volume / 5);
        for (var i = 0; i < 20; i++) {
          var cls = 'hb-seg';
          if (i < on) cls += ' is-on' + (i >= H.LOUD_AT / 5 ? ' is-loud' : '');
          else if (s.ducked && i < set) cls += ' is-ghost';
          segEls[i].className = cls;
        }
        setText(volNum, s.ducked ? 'Music lowered' : 'Volume ' + s.volume);
      }
    }

    var unsubscribe = store.subscribe(function (s, prev) {
      var e = s.event;
      if (e && (!prev.event || prev.event.seq !== e.seq) && (e.type === 'added' || e.type === 'boost')) {
        newQid = e.data.qid;
        clearTimeout(newTimer);
        newTimer = setTimeout(function () { newQid = null; render(); }, 6000);
      }
      render();
    });
    var timer = setInterval(function () { renderProgress(store.get()); }, 1000);
    window.addEventListener('resize', fit);

    fit();
    render();

    var saver = H.mountScreensaver ? H.mountScreensaver(root, hub, {
      companion: homie, idleMs: opts.saverMs, wakeOnEvents: true
    }) : null;
    function stir() { if (saver && !saver.wake()) saver.poke(); }
    root.addEventListener('pointerdown', stir);
    root.addEventListener('wheel', stir);

    return {
      fit: fit,
      companion: homie,
      saver: saver,   // { active(), show(), wake(), poke(), setIdleMs(ms) } or null
      stir: stir,     // call on any input the page sees (keys, a remote)
      destroy: function () {
        unsubscribe();
        if (saver) saver.destroy();
        clearInterval(timer);
        clearTimeout(newTimer);
        window.removeEventListener('resize', fit);
      }
    };
  };
})(window.Homie = window.Homie || {});
