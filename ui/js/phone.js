/*
 * The phone layout: Homie in portrait, about 390 wide. A phone is a
 * first-class Homie screen and sometimes the only one (a Bluetooth speaker
 * by the playground, the phone's own speaker by a campfire).
 *
 *   H.mountPhone(element, hub, { companion: homie });
 *
 * Same state, same sprites and same companion as the panel. All touch: tune
 * in to a speaker, see what is playing, play, pause, skip, change the
 * volume, boost songs in the queue, and search for a song to add, by typing
 * or, where the browser allows a microphone (hub.canVoice), by holding the
 * microphone button and saying it. Whatever
 * this phone does is stamped with its owner's name (state.me.name), so every
 * other screen on that speaker sees who did it.
 */
(function (H) {
  'use strict';

  var TEAL = '#45e6c8', INK = '#f5f2ff', DARK = '#10231f';

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function button(cls, label) {
    var b = el('button', cls);
    b.type = 'button';
    if (label) b.setAttribute('aria-label', label);
    return b;
  }
  function setText(node, text) { if (node.textContent !== text) node.textContent = text; }
  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }

  H.mountPhone = function (root, hub, opts) {
    opts = opts || {};
    var S = H.sprites;
    var store = hub.store;
    var homie = opts.companion || H.createCompanion(hub, { kind: 'phone' });
    var ui = { sheet: false, tab: 'queue', query: '', results: null, searching: false, newQid: null, awaitAdd: false };
    var keys = {};
    var newTimer = null, searchTimer = null;

    root.classList.add('hf');
    clear(root);

    /* ---- Header: which speaker, and who you are ------------------------ */
    var head = el('div', 'hf-head');
    var zoneBtn = button('hf-zone', 'Change speaker');
    zoneBtn.appendChild(S.icon('speaker', TEAL, 2));
    var zoneName = el('span');
    zoneBtn.appendChild(zoneName);
    zoneBtn.appendChild(S.icon('down', TEAL, 2));
    var me = el('span', 'hf-me');
    head.appendChild(zoneBtn); head.appendChild(me);

    /* ---- Homie -------------------------------------------------------- */
    var stage = el('div', 'hf-stage');
    var canvas = el('canvas');
    var say = el('div', 'hf-say');
    var who = el('div', 'hf-who');
    var whoName = el('b'), whoDid = el('span');
    who.appendChild(whoName); who.appendChild(whoDid);
    var bubble = el('div', 'hf-bubble');
    bubble.setAttribute('aria-live', 'polite');
    say.appendChild(who); say.appendChild(bubble);
    stage.appendChild(canvas); stage.appendChild(say);

    /* ---- Now playing --------------------------------------------------- */
    var now = el('div', 'hf-now');
    var art = el('div', 'hf-art');
    var info = el('div', 'hf-info');
    var title = el('b'), artist = el('span');
    var bar = el('div', 'hf-bar'), fill = el('i');
    bar.appendChild(fill);
    // A live stream has no length: a marker takes the place of the bar.
    var liveRow = el('div', 'hf-live'), liveOn = el('i');
    liveRow.appendChild(el('em', null, 'Live'));
    liveRow.appendChild(liveOn);
    info.appendChild(title); info.appendChild(artist); info.appendChild(bar); info.appendChild(liveRow);
    now.appendChild(art); now.appendChild(info);

    var transport = el('div', 'hf-transport');
    var bPrev = button('hf-btn', 'Previous song'); bPrev.appendChild(S.icon('prev', INK, 3));
    var bPlay = button('hf-btn is-main', 'Play or pause');
    var bNext = button('hf-btn', 'Skip'); bNext.appendChild(S.icon('next', INK, 3));
    transport.appendChild(bPrev); transport.appendChild(bPlay); transport.appendChild(bNext);

    var volume = el('div', 'hf-volume');
    var vDown = button('hf-btn hf-vol-btn', 'Quieter'); vDown.appendChild(S.icon('minus', INK, 3));
    var segs = el('div', 'hf-segs');
    var segEls = [];
    for (var i = 0; i < 20; i++) { var sg = el('i'); segs.appendChild(sg); segEls.push(sg); }
    var vUp = button('hf-btn hf-vol-btn', 'Louder'); vUp.appendChild(S.icon('plus', INK, 3));
    var vNote = el('div', 'hf-vol-note');
    volume.appendChild(vDown); volume.appendChild(segs); volume.appendChild(vUp);

    /* ---- Up next, and add a song --------------------------------------- */
    var tabs = el('div', 'hf-tabs');
    var tQueue = button('hf-tab'); tQueue.textContent = 'Up next';
    var tAdd = button('hf-tab'); tAdd.textContent = 'Add a song';
    tabs.appendChild(tQueue); tabs.appendChild(tAdd);

    var body = el('div', 'hf-body');
    var queueList = el('div', 'hf-list');
    var addPane = el('div', 'hf-add');
    var field = el('div', 'hf-field');
    field.appendChild(S.icon('search', TEAL, 2));
    var input = el('input');
    input.type = 'search';
    input.placeholder = 'A song, an artist or a mood';
    input.setAttribute('aria-label', 'Search for a song');
    input.autocomplete = 'off';
    field.appendChild(input);
    // Hold to talk. Hidden where voice search cannot be offered; typing
    // always works.
    var mic = button('hf-mic', 'Hold and say what you want to hear');
    mic.appendChild(S.icon('mic', TEAL, 3));
    field.appendChild(mic);
    var micDown = 0;
    function voiceAbility() { return hub.canVoice ? hub.canVoice() : { ok: true }; }
    function myVoice(s) { return s.voice.phase !== 'off' && s.voice.owner === hub.id ? s.voice : null; }
    mic.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      if (mic.setPointerCapture && e.pointerId != null) { try { mic.setPointerCapture(e.pointerId); } catch (x) { /* fine */ } }
      if (!store.get().zone || store.get().voice.phase === 'listening') return;
      micDown = Date.now();
      input.blur();
      input.value = '';
      ui.query = '';
      ui.results = null;
      hub.voiceStart();
    });
    ['pointerup', 'pointercancel'].forEach(function (ev) {
      mic.addEventListener(ev, function () {
        if (!micDown) return;
        var held = Date.now() - micDown;
        micDown = 0;
        if (held < 300) { hub.voiceCancel(); homie.say('Hold the microphone down while you talk.', 3500); }
        else hub.voiceStop();
      });
    });
    mic.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    var results = el('div', 'hf-list');
    addPane.appendChild(field); addPane.appendChild(results);
    body.appendChild(queueList); body.appendChild(addPane);

    /* ---- Tune-in sheet ------------------------------------------------- */
    var sheet = el('div', 'hf-sheet');
    var sheetTitle = el('h2', null, 'Tune in to a speaker');
    var sheetNote = el('p', null, 'Pick the speaker you are next to. You will see its queue and can add to it.');
    var sheetList = el('div', 'hf-list');
    var sheetClose = button('hf-btn hf-sheet-close'); sheetClose.textContent = 'Stay where I am';
    sheet.appendChild(sheetTitle); sheet.appendChild(sheetNote); sheet.appendChild(sheetList); sheet.appendChild(sheetClose);

    [head, stage, now, transport, volume, vNote, tabs, body, sheet].forEach(function (n) { root.appendChild(n); });

    homie.attach(canvas, { scale: 3 });
    homie.onChange(function (h) {
      setText(bubble, h.line);
      who.classList.toggle('is-on', !!h.who);
      if (h.who) { setText(whoName, h.who.name); setText(whoDid, ' ' + h.who.did); }
    });

    /* ---- Actions -------------------------------------------------------- */
    zoneBtn.addEventListener('click', function () { ui.sheet = true; render(); });
    sheetClose.addEventListener('click', function () { ui.sheet = false; render(); });
    bPrev.addEventListener('click', function () { hub.previous(); });
    bNext.addEventListener('click', function () { if (store.get().playback === 'stopped') hub.play(); else hub.next(); });
    bPlay.addEventListener('click', function () { hub.toggle(); });
    vDown.addEventListener('click', function () { hub.nudgeVolume(-5); });
    vUp.addEventListener('click', function () { hub.nudgeVolume(5); });
    tQueue.addEventListener('click', function () { ui.tab = 'queue'; render(); });
    tAdd.addEventListener('click', function () { ui.tab = 'add'; render(); input.focus(); });
    input.addEventListener('input', function () {
      if (myVoice(store.get())) hub.voiceCancel();   // typing takes over from a voice search
      ui.query = input.value;
      clearTimeout(searchTimer);
      if (!ui.query.trim()) { ui.results = null; ui.searching = false; render(); return; }
      ui.searching = true;
      render();
      searchTimer = setTimeout(function () {
        var asked = ui.query;
        hub.search(asked, function (found) {
          if (asked !== ui.query) return; // they kept typing
          ui.results = found;
          ui.searching = false;
          render();
        });
      }, 250);
    });

    function addSong(track) {
      var item = hub.enqueue(track);
      if (!item) return;
      ui.tab = 'queue';
      // The mock answers at once with the new row; the real hub's row
      // arrives a moment later with its 'added' event.
      ui.newQid = item.qid;
      ui.awaitAdd = !item.qid;
      ui.query = '';
      ui.results = null;
      input.value = '';
      clearTimeout(newTimer);
      newTimer = setTimeout(function () { ui.newQid = null; render(); }, 6000);
      render();
      queueList.scrollTop = queueList.scrollHeight;
    }

    /* ---- Render ---------------------------------------------------------- */
    function changed(name, value) {
      if (keys[name] === value) return false;
      keys[name] = value;
      return true;
    }

    function dots(parts) { return parts.filter(Boolean).join(' \u00b7 '); }

    function row(t, sub, action) {
      var r = el('div', 'hf-row');
      r.appendChild(H.cover(t));
      var text = el('div', 'hf-row-text');
      text.appendChild(el('b', null, t.title));
      text.appendChild(el('span', null, sub));
      r.appendChild(text);
      if (action) r.appendChild(action);
      return r;
    }

    function renderProgress(s) {
      var t = s.track, live = !!t && t.live === true;
      var timed = H.hasLength(t);
      if (changed('mode', live ? 'live' : (timed || !t ? 'timed' : 'open'))) {
        bar.style.display = live || (t && !timed) ? 'none' : '';
        liveRow.style.display = live ? 'flex' : 'none';
      }
      if (live) setText(liveOn, 'on for ' + H.clock(H.livePosition(s)));
      fill.style.width = timed ? (Math.round(Math.min(1, H.livePosition(s) / t.duration) * 1000) / 10) + '%' : '0';
    }

    function render() {
      var s = store.get();
      var tuned = !!s.zone;
      var showSheet = !tuned || ui.sheet;

      setText(zoneName, tuned ? s.zone.name : 'Not tuned in');
      setText(me, s.me && s.me.name ? s.me.name : '');

      // Tune-in sheet
      sheet.classList.toggle('is-on', showSheet);
      sheetClose.classList.toggle('is-off', !tuned);
      if (showSheet && changed('sheet', s.zones.map(function (z) { return z.id + z.playback + z.title + z.listeners; }).join('|') + '|' + (tuned ? s.zone.id : '') + '|' + s.connected)) {
        clear(sheetList);
        if (!s.zones.length) {
          sheetList.appendChild(el('div', 'hf-empty', s.connected
            ? 'No speakers to show yet. They will appear here when the music system has some.'
            : 'Looking for speakers\u2026'));
        }
        s.zones.forEach(function (z) {
          var here = tuned && s.zone.id === z.id;
          var b = button('hf-row hf-zone-row' + (here ? ' is-here' : ''));
          var ic = el('span', 'hf-zone-icon');
          ic.appendChild(S.icon('speaker', here ? TEAL : INK, 3));
          b.appendChild(ic);
          var text = el('div', 'hf-row-text');
          text.appendChild(el('b', null, z.name));
          var doing = z.playback === 'playing' ? (z.title ? 'Playing ' + z.title : 'Playing') : (z.playback === 'paused' ? 'Paused' : 'Quiet');
          text.appendChild(el('span', null, dots([z.kind, doing])));
          b.appendChild(text);
          b.appendChild(el('span', 'hf-pill', here ? 'Here' : 'Tune in'));
          b.addEventListener('click', function () {
            ui.sheet = false;
            if (!here) hub.tuneIn(z.id);
            render();
          });
          sheetList.appendChild(b);
        });
      }
      if (!showSheet) keys.sheet = null;

      // Now playing
      var t = s.track;
      root.classList.toggle('is-paused', s.playback === 'paused');
      if (changed('track', t ? [t.id, t.image || '', t.title, t.artist, t.album].join('|') : '')) {
        clear(art);
        if (t) art.appendChild(H.cover(t));
        H.tint(art, t);
      }
      setText(title, t ? t.title : 'Nothing playing');
      setText(artist, t ? (t.artist || '') : 'Press play, or add a song to wake Homie up.');
      renderProgress(s);
      if (changed('play', s.playback)) {
        clear(bPlay);
        bPlay.appendChild(S.icon(s.playback === 'playing' ? 'pause' : 'play', DARK, 3));
      }

      // Volume
      if (changed('vol', s.volume + '|' + s.outputVolume + '|' + s.ducked)) {
        var on = Math.round(s.outputVolume / 5), set = Math.round(s.volume / 5);
        for (var i = 0; i < 20; i++) {
          var cls = '';
          if (i < on) cls = 'is-on' + (i >= H.LOUD_AT / 5 ? ' is-loud' : '');
          else if (s.ducked && i < set) cls = 'is-ghost';
          segEls[i].className = cls;
        }
        vNote.classList.toggle('is-on', s.ducked);
        setText(vNote, s.ducked ? 'Music lowered while Homie listens' + (s.voice.by ? ' to ' + s.voice.by : '') : '');
      }

      // Tabs
      tQueue.classList.toggle('is-on', ui.tab === 'queue');
      tAdd.classList.toggle('is-on', ui.tab === 'add');
      queueList.style.display = ui.tab === 'queue' ? '' : 'none';
      addPane.style.display = ui.tab === 'add' ? '' : 'none';
      setText(tQueue, 'Up next (' + s.queue.length + ')');

      if (ui.tab === 'queue' && changed('queue', s.queue.map(function (q) { return q.qid + ':' + (q.votes || 0); }).join(',') + '|' + ui.newQid)) {
        var keep = queueList.scrollTop;
        clear(queueList);
        if (!s.queue.length) queueList.appendChild(el('div', 'hf-empty', 'Nothing queued. Add a song.'));
        s.queue.forEach(function (q, i) {
          var b = button('hf-boost', 'Boost ' + q.title);
          b.appendChild(S.icon('up', q.votes ? DARK : TEAL, 2));
          b.appendChild(el('span', null, String(q.votes || 0)));
          if (q.votes) b.classList.add('is-voted');
          b.addEventListener('click', function () { hub.boost(i); });
          var r = row(q, dots([q.artist, q.addedBy]), b);
          if (q.qid === ui.newQid) r.classList.add('is-new');
          queueList.appendChild(r);
        });
        queueList.scrollTop = keep;
      }
      if (ui.tab !== 'queue') keys.queue = null;

      // Voice search: offered or not, and what it is doing.
      var can = voiceAbility();
      if (changed('can', can.ok)) mic.classList.toggle('is-off', !can.ok);
      var v = myVoice(s);
      mic.classList.toggle('is-live', !!v && v.phase === 'listening');
      if (v && ui.tab === 'add') {
        if (changed('results', 'voice|' + v.phase + '|' + v.text + '|' + v.results.map(function (r) { return r.id; }).join(','))) {
          clear(results);
          if (v.phase === 'results' && input.value !== v.text) input.value = v.text;   // what Homie heard, to check and correct
          if (v.phase === 'listening') results.appendChild(el('div', 'hf-empty', 'Homie is listening. Keep holding, and let go when you have said it.'));
          else if (v.phase === 'thinking') results.appendChild(el('div', 'hf-empty', 'Homie is working out what he heard\u2026'));
          else if (v.phase === 'error') {
            results.appendChild(el('div', 'hf-empty', v.reason === 'unavailable' ? "Homie can't hear yet. Type what you want instead."
              : (v.text || "Homie didn't catch that.") + ' Hold the microphone and try again, or type it.'));
          } else if (!v.results.length) {
            results.appendChild(el('div', 'hf-empty', 'Nothing matched \u201c' + v.text + '\u201d. If that is not what you said, hold the microphone and say it again, or type it.'));
          } else {
            v.results.forEach(function (t, i) {
              var b = button('hf-pill is-solid', 'Add ' + t.title);
              b.textContent = 'Add';
              b.addEventListener('click', function () {
                var item = hub.voicePick(i);
                if (!item) return;
                ui.tab = 'queue';
                ui.newQid = item.qid;
                ui.awaitAdd = !item.qid;
                input.value = '';
                render();
              });
              results.appendChild(row(t, dots([t.artist, t.album]), b));
            });
          }
        }
      } else if (ui.tab === 'add' && changed('results', ui.searching + '|' + ui.query + '|' + (ui.results ? ui.results.map(function (r) { return r.id; }).join(',') : 'none'))) {
        clear(results);
        if (!ui.query.trim()) results.appendChild(el('div', 'hf-empty', can.ok
          ? 'Type what you want to hear, or hold the microphone and say it. Try \u201cdisco\u201d or \u201cslow\u201d.'
          : 'Type what you want to hear. Try \u201cdisco\u201d or \u201cslow\u201d.' + (can.short ? ' Talking to Homie is off here: ' + can.short + '.' : '')));
        else if (ui.searching && !ui.results) results.appendChild(el('div', 'hf-empty', 'Homie is looking\u2026'));
        else if (ui.results && !ui.results.length) results.appendChild(el('div', 'hf-empty', "Homie couldn't find that. Try other words."));
        else if (ui.results) {
          ui.results.forEach(function (t) {
            var b = button('hf-pill is-solid', 'Add ' + t.title);
            b.textContent = 'Add';
            b.addEventListener('click', function () { addSong(t); });
            results.appendChild(row(t, dots([t.artist, t.album]), b));
          });
        }
      }
      if (ui.tab !== 'add') keys.results = null;
    }

    var unsubscribe = store.subscribe(function (s, prev) {
      var e = s.event;
      var mine = false;
      if (e && (!prev.event || prev.event.seq !== e.seq) && (e.type === 'added' || e.type === 'boost')) {
        ui.newQid = e.data.qid;
        mine = e.type === 'added' && ui.awaitAdd;
        if (mine) ui.awaitAdd = false;
        clearTimeout(newTimer);
        newTimer = setTimeout(function () { ui.newQid = null; render(); }, 6000);
      }
      render();
      if (mine) queueList.scrollTop = queueList.scrollHeight; // show the song this phone just added
    });
    var timer = setInterval(function () { renderProgress(store.get()); }, 1000);
    render();

    return {
      companion: homie,
      showSheet: function (on) { ui.sheet = !!on; render(); },
      destroy: function () {
        unsubscribe();
        clearInterval(timer);
        clearTimeout(newTimer);
        clearTimeout(searchTimer);
      }
    };
  };
})(window.Homie = window.Homie || {});
