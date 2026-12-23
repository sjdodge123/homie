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
 *
 * Like the panel, it answers a press at once: a touched button lights
 * (press.js), and while state.starting is set the now-playing strip says
 * what is on its way and the play and add buttons wait.
 *
 * Adding a song waits on the music system, so its Add button says "Adding"
 * from the press until the hub answers and the other Add buttons wait.
 * Taken: over to up next, where a line at the bottom says "Adding ..." until
 * the row arrives and is marked. Refused, or no answer in time: the results
 * stay up and a line above them says what happened.
 *
 * A speaker that another app is playing on says so in the tune-in sheet, and
 * once tuned in a card takes the place of the controls: what is playing, that
 * what pressing play will do, and one button that does it: Homie takes the
 * speaker over (elsewhere.js). Adding a song and searching work as usual.
 *
 * Where the hub has screens to offer, "Screens" in the header opens a sheet
 * for putting the board on one and taking it off (screens.js).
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
    var ui = {
      sheet: false, screens: false, tab: 'queue', query: '', results: null, searching: false, newQid: null,
      add: null,     // this phone's own add: { key, title, phase, seen }, phase 'asking' | 'landing' | 'late'
      note: ''       // why the last add did not happen, shown above the results
    };
    var keys = {};
    var newTimer = null, searchTimer = null, addTimer = null;
    var LANDING_MS = 8000, LATE_MS = 60000;
    var holds = H.createHolds(store);
    var stopPress = H.pressFeedback(root);
    // A speaker busy with music Homie did not start, and the board on a
    // television. Both files are optional: without them the page is as it was.
    var take = H.createTakeover ? H.createTakeover(hub, { onChange: function () { render(); } }) : null;
    var screens = H.createScreens ? H.createScreens(hub, { companion: homie, onChange: function () { render(); } }) : null;
    function blocked() { return !!take && take.blocked(); }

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
    // Only where the hub has screens to offer.
    var scrBtn = button('hf-screens-btn', 'Put the board on a television or smart display');
    var scrCount = el('i');
    scrBtn.appendChild(el('span', null, 'Screens')); scrBtn.appendChild(scrCount);
    scrBtn.style.display = 'none';
    head.appendChild(zoneBtn); head.appendChild(scrBtn); head.appendChild(me);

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
    // Something has been asked for and the speaker is still waking.
    var startRow = el('div', 'hf-starting'), startWhat = el('span');
    startRow.appendChild(el('em', null, 'Starting'));
    startRow.appendChild(startWhat);
    startRow.appendChild(H.dots());
    info.appendChild(title); info.appendChild(artist); info.appendChild(bar); info.appendChild(liveRow); info.appendChild(startRow);
    now.appendChild(art); now.appendChild(info);

    // Another app has the speaker: this card takes the place of the strip
    // above and the buttons below.
    var other = el('div', 'hf-else');
    var oTop = el('div', 'hf-else-top');
    var oArt = el('div', 'hf-art');
    var oInfo = el('div', 'hf-info');
    var oTitle = el('b'), oSong = el('span');
    oInfo.appendChild(oTitle); oInfo.appendChild(oSong);
    oTop.appendChild(oArt); oTop.appendChild(oInfo);
    var oWhy = el('p');
    var oTake = button('hf-btn hf-else-take');
    oTake.textContent = 'Play from Homie instead';
    var oCost = el('p', 'hf-else-cost');
    [oTop, oWhy, oTake, oCost].forEach(function (n) { other.appendChild(n); });
    // Play, on a speaker another app is using: Homie takes it over.
    oTake.addEventListener('click', function () { if (!waiting()) hub.play(); });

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

    /* ---- Screens sheet: the board on a television ------------------------ */
    var scrSheet = el('div', 'hf-sheet hf-screens');
    var scrNote = el('p');
    var scrList = el('div', 'hf-list');
    var scrFoot = el('p', 'hf-screens-foot', 'It takes about seven seconds. A screen that is busy with something else is left alone: Homie never takes a screen over.');
    var scrClose = button('hf-btn hf-sheet-close'); scrClose.textContent = 'Done';
    scrSheet.appendChild(el('h2', null, 'The board on a screen'));
    [scrNote, scrList, scrFoot, scrClose].forEach(function (n) { scrSheet.appendChild(n); });
    scrBtn.addEventListener('click', function () { ui.screens = !ui.screens; ui.sheet = false; keys.screens = null; render(); });
    scrClose.addEventListener('click', function () { ui.screens = false; render(); });

    [head, stage, now, other, transport, volume, vNote, tabs, body, sheet, scrSheet].forEach(function (n) { root.appendChild(n); });

    homie.attach(canvas, { scale: 3 });
    homie.onChange(function (h) {
      setText(bubble, h.line);
      who.classList.toggle('is-on', !!h.who);
      if (h.who) { setText(whoName, h.who.name); setText(whoDid, ' ' + h.who.did); }
    });

    /* ---- Actions -------------------------------------------------------- */
    zoneBtn.addEventListener('click', function () { ui.sheet = true; ui.screens = false; render(); });
    sheetClose.addEventListener('click', function () { ui.sheet = false; render(); });
    /* A second press while something is starting does not start something
       else, but it is not met with silence either. */
    function waiting() {
      if (!store.get().starting) return false;
      homie.say('Hang on. The speaker is waking up.', 2500, true);
      return true;
    }
    function skip(dir, button) {
      if (waiting()) return;
      if (store.get().playback === 'stopped') { if (dir > 0) hub.play(); return; }
      // Lit until the song changes; Homie dashes now, not when the hub says so.
      holds.hold(button, 2500);
      if (homie.anticipate) homie.anticipate('skip', { dir: dir });
      if (dir > 0) hub.next(); else hub.previous();
    }
    bPrev.addEventListener('click', function () { skip(-1, bPrev); });
    bNext.addEventListener('click', function () { skip(1, bNext); });
    bPlay.addEventListener('click', function () {
      if (waiting()) return;
      if (store.get().playback === 'playing') { holds.hold(bPlay); hub.pause(); }
      else hub.play();
    });
    vDown.addEventListener('click', function () { hub.nudgeVolume(-5); });
    vUp.addEventListener('click', function () { hub.nudgeVolume(5); });
    tQueue.addEventListener('click', function () { ui.tab = 'queue'; render(); });
    tAdd.addEventListener('click', function () { ui.tab = 'add'; render(); input.focus(); });
    input.addEventListener('input', function () {
      if (myVoice(store.get())) hub.voiceCancel();   // typing takes over from a voice search
      ui.query = input.value;
      ui.note = '';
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

    /* ---- Adding a song --------------------------------------------------- */
    /* ui.add follows this phone's own add, from the press ('asking'), through
       the hub taking it ('landing': its row is on the way) to the row being
       marked. 'late' is an add the hub never answered: if the song turns up
       after all, it is still marked. key says which Add button was pressed. */
    function asking() { return !!ui.add && ui.add.phase === 'asking'; }
    function endAdd() { clearTimeout(addTimer); ui.add = null; }
    function addPhase(phase, ms) {
      ui.add.phase = phase;
      clearTimeout(addTimer);
      addTimer = setTimeout(function () { ui.add = null; render(); }, ms);
    }
    function mark(qid) {
      ui.newQid = qid;
      clearTimeout(newTimer);
      newTimer = setTimeout(function () { ui.newQid = null; render(); }, 6000);
    }
    /* send(done) asks the hub and returns what the hub object returned. */
    function add(key, title, send) {
      var s = store.get();
      // One at a time. A second press is not met with silence.
      if (s.adding || asking()) { homie.say(H.ADD_LINES.busy, 2500, true); return; }
      // The first song on a quiet speaker starts it: one at a time there too.
      if (s.playback === 'stopped' && waiting()) return;
      ui.note = '';
      endAdd();
      var mine = ui.add = { key: key, title: title, phase: 'asking', seen: false };
      var sent = send(function (r) { if (ui.add === mine) addAnswered(mine, r); });
      if (sent === null || sent === undefined) {   // it could not be sent at all
        if (ui.add === mine) ui.add = null;
        ui.note = "That didn't go through. Try again.";
      }
      render();
    }
    function addAnswered(mine, r) {
      if (r.ok) {
        ui.note = '';
        ui.tab = 'queue';
        ui.query = '';
        ui.results = null;
        input.value = '';
        // A quiet speaker plays it; otherwise its row is on the way, unless
        // it has already arrived.
        if (r.started || mine.seen) ui.add = null;
        else {
          addPhase('landing', LANDING_MS);
          // Homie keeps saying so until the row is there ("Added ..." replaces it).
          homie.say('Adding ' + mine.title + '\u2026', LANDING_MS, true);
        }
      } else {
        ui.note = r.text || 'Not added.';
        if (r.unanswered) addPhase('late', LATE_MS);
        else ui.add = null;
      }
      render();
      if (r.ok) queueList.scrollTop = queueList.scrollHeight;   // where the new row will be
      else results.scrollTop = 0;                               // where the reason is
    }
    /* The hub says a song of this phone's has joined the queue. It names the
       row when it can; when it cannot, look for the title. */
    function landed(s, data) {
      var qid = data.qid;
      if (qid == null) {
        var want = [data.title, ui.add ? ui.add.title : null];
        for (var i = s.queue.length - 1; i >= 0 && qid == null; i--) {
          if (want.indexOf(s.queue[i].title) >= 0) qid = s.queue[i].qid;
        }
      }
      if (qid != null) mark(qid);
      ui.note = '';                           // "no answer yet" is no longer true
      if (asking()) ui.add.seen = true;       // the answer is still to come
      else endAdd();
    }
    function addButton(key, t, send) {
      var mine = !!ui.add && ui.add.phase !== 'late' && ui.add.key === key;
      var b = button('hf-pill is-solid' + (mine ? ' is-waiting' : ''), 'Add ' + t.title);
      b.appendChild(document.createTextNode(mine ? 'Adding' : 'Add'));
      if (mine) b.appendChild(H.dots());
      b.addEventListener('click', function () { add(key, t.title, send); });
      return b;
    }
    function noteRow() { return el('div', 'hf-note', ui.note); }
    function addKey() { return (ui.add && ui.add.phase !== 'late' ? ui.add.key : '') + '|' + ui.note; }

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
      var st = s.starting;
      if (changed('mode', st ? 'starting' : (live ? 'live' : (timed || !t ? 'timed' : 'open')))) {
        bar.style.display = st || live || (t && !timed) ? 'none' : '';
        liveRow.style.display = live && !st ? 'flex' : 'none';
        startRow.style.display = st ? 'flex' : 'none';
      }
      if (st) { setText(startWhat, t ? (st.title || 'the music') : 'The speaker is waking up'); return; }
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
      var anyBusy = s.zones.some(function (z) { return !!z.elsewhere; });
      setText(sheetNote, 'Pick the speaker you are next to. You will see its queue and can add to it.' + (anyBusy && H.elsewhere ? ' ' + H.elsewhere.LIST_NOTE : ''));
      if (showSheet && changed('sheet', s.zones.map(function (z) { return z.id + z.playback + z.title + z.listeners + (z.elsewhere ? z.elsewhere.app + z.elsewhere.playback + z.elsewhere.title : ''); }).join('|') + '|' + (tuned ? s.zone.id : '') + '|' + s.connected)) {
        clear(sheetList);
        if (!s.zones.length) {
          sheetList.appendChild(el('div', 'hf-empty', s.connected
            ? 'No speakers to show yet. They will appear here when the music system has some.'
            : 'Looking for speakers\u2026'));
        }
        s.zones.forEach(function (z) {
          var here = tuned && s.zone.id === z.id;
          var busyWith = z.elsewhere && H.elsewhere ? H.elsewhere.zoneLine(z) : '';
          var b = button('hf-row hf-zone-row' + (here ? ' is-here' : '') + (busyWith ? ' is-busy' : ''));
          var ic = el('span', 'hf-zone-icon');
          ic.appendChild(S.icon('speaker', busyWith ? '#ffd76a' : (here ? TEAL : INK), 3));
          b.appendChild(ic);
          var text = el('div', 'hf-row-text');
          text.appendChild(el('b', null, z.name));
          var doing = z.playback === 'playing' ? (z.title ? 'Playing ' + z.title : 'Playing') : (z.playback === 'paused' ? 'Paused' : 'Quiet');
          // Another app has it: that is what is heard there, not Homie's queue.
          text.appendChild(el('span', null, busyWith || dots([z.kind, doing])));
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

      // Screens: the board on a television
      renderScreens(s);

      // Another app's music on this speaker: shown, never controlled.
      var theirs = blocked() ? s.elsewhere : null;
      root.classList.toggle('is-elsewhere', !!theirs);
      if (theirs) {
        var ot = theirs.track;
        if (changed('else.art', ot ? [ot.id, ot.image || '', ot.title].join('|') : 'none')) {
          clear(oArt);
          if (ot) oArt.appendChild(H.cover(ot));
          else oArt.appendChild(S.icon('speaker', '#ffd76a', 5));
          H.tint(oArt, ot);
        }
        setText(oTitle, H.elsewhere.headline(s));
        setText(oSong, ot ? dots([ot.title, ot.artist]) : theirs.app + ' does not say what it is playing.');
        setText(oWhy, H.elsewhere.why(s));
        setText(oCost, H.elsewhere.cost(s));
        // Pressed, and the speaker is still waking.
        oTake.classList.toggle('is-waiting', !!s.starting);
        setText(oTake, s.starting ? 'Starting\u2026' : 'Play from Homie instead');
      }

      // Now playing
      var t = s.track;
      root.classList.toggle('is-paused', s.playback === 'paused');
      if (changed('track', t ? [t.id, t.image || '', t.title, t.artist, t.album].join('|') : '')) {
        clear(art);
        if (t) art.appendChild(H.cover(t));
        H.tint(art, t);
      }
      var st = s.starting;
      setText(title, t ? t.title : (st ? (st.title || 'Starting the music') : 'Nothing playing'));
      setText(artist, t ? (t.artist || '') : (st ? '' : 'Press play, or add a song to wake Homie up.'));
      renderProgress(s);
      if (changed('play', s.playback + '|' + !!st)) {
        clear(bPlay);
        bPlay.classList.toggle('is-waiting', !!st);
        if (st) bPlay.appendChild(H.dots());
        else bPlay.appendChild(S.icon(s.playback === 'playing' ? 'pause' : 'play', DARK, 3));
      }
      // Adding to a quiet speaker starts it, so the Add buttons wait too.
      // So do the others while one song is being added.
      results.classList.toggle('is-soft', (!!st && s.playback === 'stopped') || !!s.adding || asking());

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

      // A song this phone added is on its way to this list.
      var landing = ui.add && ui.add.phase !== 'late' && !ui.add.seen ? ui.add.title : '';
      if (ui.tab === 'queue' && changed('queue', s.queue.map(function (q) { return q.qid + ':' + (q.votes || 0); }).join(',') + '|' + ui.newQid + '|' + landing)) {
        var keep = queueList.scrollTop;
        clear(queueList);
        if (!s.queue.length && !landing) queueList.appendChild(el('div', 'hf-empty', 'Nothing queued. Add a song.'));
        var freshRow = null;
        s.queue.forEach(function (q, i) {
          var b = button('hf-boost', 'Boost ' + q.title);
          b.appendChild(S.icon('up', q.votes ? DARK : TEAL, 2));
          b.appendChild(el('span', null, String(q.votes || 0)));
          if (q.votes) b.classList.add('is-voted');
          b.addEventListener('click', function () { hub.boost(i); });
          var r = row(q, dots([q.artist, q.addedBy]), b);
          if (q.qid === ui.newQid) { r.classList.add('is-new'); freshRow = r; }
          queueList.appendChild(r);
        });
        if (landing) {
          var coming = el('div', 'hf-adding');
          coming.appendChild(el('span', null, 'Adding ' + landing));
          coming.appendChild(H.dots());
          queueList.appendChild(coming);
        }
        queueList.scrollTop = keep;
        // A row just marked is usually below the fold: bring it up.
        if (freshRow && changed('queue.shown', ui.newQid)) {
          var bottom = freshRow.offsetTop - queueList.offsetTop + freshRow.offsetHeight;
          if (bottom > queueList.scrollTop + queueList.clientHeight) queueList.scrollTop = bottom - queueList.clientHeight;
          else if (freshRow.offsetTop - queueList.offsetTop < queueList.scrollTop) queueList.scrollTop = freshRow.offsetTop - queueList.offsetTop;
        }
      }
      if (ui.tab !== 'queue') keys.queue = null;

      // Voice search: offered or not, and what it is doing.
      var can = voiceAbility();
      if (changed('can', can.ok)) mic.classList.toggle('is-off', !can.ok);
      var v = myVoice(s);
      mic.classList.toggle('is-live', !!v && v.phase === 'listening');
      if (v && ui.tab === 'add') {
        if (changed('results', 'voice|' + v.phase + '|' + v.text + '|' + v.results.map(function (r) { return r.id; }).join(',') + '|' + addKey())) {
          clear(results);
          if (ui.note && v.phase === 'results') results.appendChild(noteRow());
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
              var b = addButton('voice:' + i, t, function (done) { return hub.voicePick(i, done); });
              results.appendChild(row(t, dots([t.artist, t.album]), b));
            });
          }
        }
      } else if (ui.tab === 'add' && changed('results', ui.searching + '|' + ui.query + '|' + (ui.results ? ui.results.map(function (r) { return r.id; }).join(',') : 'none') + '|' + addKey())) {
        clear(results);
        if (ui.note) results.appendChild(noteRow());
        if (!ui.query.trim()) results.appendChild(el('div', 'hf-empty', can.ok
          ? 'Type what you want to hear, or hold the microphone and say it. Try \u201cdisco\u201d or \u201cslow\u201d.'
          : 'Type what you want to hear. Try \u201cdisco\u201d or \u201cslow\u201d.' + (can.short ? ' Talking to Homie is off here: ' + can.short + '.' : '')));
        else if (ui.searching && !ui.results) results.appendChild(el('div', 'hf-empty', 'Homie is looking\u2026'));
        else if (ui.results && !ui.results.length) results.appendChild(el('div', 'hf-empty', "Homie couldn't find that. Try other words."));
        else if (ui.results) {
          ui.results.forEach(function (t) {
            var b = addButton('song:' + t.id, t, function (done) { return hub.enqueue(t, done); });
            results.appendChild(row(t, dots([t.artist, t.album]), b));
          });
        }
      }
      if (ui.tab !== 'add') keys.results = null;
    }

    /* ---- The board on a screen -------------------------------------------- */
    function renderScreens(s) {
      var offered = !!screens && screens.offered();
      if (changed('screens.offered', offered)) scrBtn.style.display = offered ? '' : 'none';
      if (!offered) { ui.screens = false; scrSheet.classList.remove('is-on'); return; }
      var n = screens.count();
      setText(scrCount, n ? String(n) : '');
      scrBtn.classList.toggle('is-on', n > 0 || ui.screens);
      scrSheet.classList.toggle('is-on', ui.screens);
      if (!ui.screens) return;
      setText(scrNote, 'The board shows what is playing, what is up next and Homie, big enough to read across a room. ' +
        (s.zone ? 'It will follow ' + s.zone.name + '.' : 'Tune in to a speaker first, so it knows which music to show.'));
      if (!changed('screens', screens.key() + '|' + (s.zone ? s.zone.id : ''))) return;
      clear(scrList);
      screens.list().forEach(function (d) {
        var job = screens.job(d.id);
        var st = screens.status(d, s);
        var r = el('div', 'hf-row hf-screen-row' + (d.showing ? ' is-on' : '') + (st.tone ? ' is-' + st.tone : ''));
        var text = el('div', 'hf-row-text');
        text.appendChild(el('b', null, d.name));
        text.appendChild(el('span', null, st.text));
        r.appendChild(text);
        if (job) {
          var wait = el('span', 'hf-pill is-waiting');
          wait.appendChild(document.createTextNode(job.what === 'show' ? 'Putting it up' : 'Taking it off'));
          wait.appendChild(H.dots());
          r.appendChild(wait);
        } else {
          var mine = s.zone ? s.zone.id : null;
          var swap = !!d.showing && !!mine && d.showing.zone !== mine;
          var b = button('hf-pill' + (d.showing ? '' : ' is-solid'), (d.showing ? 'Take the board off ' : 'Show the board on ') + d.name);
          b.textContent = d.showing ? 'Take it off' : 'Show the board';
          b.addEventListener('click', function () {
            if (d.showing) { screens.stop(d.id); return; }
            if (!mine) { homie.say('Tune in to a speaker first, so the board knows which music to show.', 4500); return; }
            screens.show(d.id, mine);
          });
          if (swap) {
            var follow = button('hf-pill', 'Have the board on ' + d.name + ' follow ' + s.zone.name);
            follow.textContent = 'Follow ' + s.zone.name;
            follow.addEventListener('click', function () { screens.show(d.id, mine); });
            var both = el('div', 'hf-screen-acts');
            both.appendChild(follow); both.appendChild(b);
            r.appendChild(both);
          } else r.appendChild(b);
        }
        scrList.appendChild(r);
      });
    }

    var unsubscribe = store.subscribe(function (s, prev) {
      var e = s.event;
      if (e && (!prev.event || prev.event.seq !== e.seq) && (e.type === 'added' || e.type === 'boost')) {
        // This phone's own song: mark its row, by name if the hub gave none.
        if (e.type === 'added' && ui.add && (e.data.by || null) === (s.me.name || null)) landed(s, e.data);
        else if (e.data.qid != null) mark(e.data.qid);
      }
      render();
    });
    var timer = setInterval(function () { renderProgress(store.get()); }, 1000);
    render();

    return {
      companion: homie,
      showSheet: function (on) { ui.sheet = !!on; render(); },
      destroy: function () {
        unsubscribe();
        if (take) take.destroy();
        if (screens) screens.destroy();
        holds.destroy();
        stopPress();
        clearInterval(timer);
        clearTimeout(newTimer);
        clearTimeout(searchTimer);
        clearTimeout(addTimer);
      }
    };
  };
})(window.Homie = window.Homie || {});
