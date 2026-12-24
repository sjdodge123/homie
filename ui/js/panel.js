/*
 * The 800x480 panel: what a Car Thing shows.
 *
 *   var panel = H.mountPanel(element, hub, { companion: homie });
 *
 * Screens: tune in (pick a speaker), now playing, up next, voice search,
 * idle (nothing playing). Which screen is up is local to this panel, not
 * part of the hub state:
 *   - tune in shows until a speaker is chosen, and again on back from now
 *     playing
 *   - voice search takes over while this panel is the one searching
 *   - the idle screen takes over whenever state.playback is 'stopped'
 *   - otherwise it is now playing or up next, and the panel flips between
 *     the two by itself until somebody touches something.
 *
 * Hardware, as this panel uses it (the key codes live in input.js):
 *   knob turn    volume, on every screen the panel reaches by itself (now
 *                playing, up next, idle). The panel flipping between screens
 *                never changes what the knob does.
 *   knob press   play or pause; on the idle screen, starts choosing
 *   back         leaves search or a list; from now playing, goes out to
 *                the list of speakers
 *
 * The knob becomes a list scroller only after somebody deliberately goes
 * into a list: preset 2 for up next, tapping a row, pressing the knob on the
 * idle screen, opening the speakers, or getting search results. While it
 * is one, the hint line at the bottom says so in a lit strip and the list
 * shows a highlight. Back, or a short spell with no input (opts.listMs),
 * gives the knob back to the volume. The tune-in screen of a panel with no
 * speaker yet is always a list: there the knob has nothing else to do.
 *
 *   fifth button the list of speakers, and back out of it again
 *   preset 1     now playing        preset 3   skip
 *   preset 2     up next            preset 4   search: hold it down and talk,
 *                                              let go when you have said it
 *
 * Search is press-to-talk and nothing else: the microphone is open only
 * while the button is held (the hub client does the recording). A press
 * shorter than a third of a second is taken as a slip and cancels. Where
 * voice cannot be offered (hub.canVoice), the search tab is greyed with the
 * reason and pressing it only makes Homie say why.
 *
 * Nothing on this screen waits for the hub before it answers a press. A
 * touched button lights at once (press.js). Anything that starts music
 * (a pick, play, a song from the queue, the first song for a quiet speaker)
 * is marked as chosen straight away, and while state.starting is set the
 * screen says "Starting ..." where the person is looking, softens the other
 * choices and ignores a second press. When the music begins it goes to now
 * playing; if it never does, Homie says so and the choices come back.
 *
 * Adding a song from a search is the same idea with a longer wait, because
 * the hub answers only when the music system has taken the song. One tap on
 * a result (or the knob on the highlighted one) asks for it; the row says
 * "Adding" from the press until the hub answers, and other presses wait.
 * Taken: over to up next, where the heading says "Adding ..." until the
 * row arrives and is pointed out. Refused, or no answer in time: the results
 * stay up, the row goes back, and a line above them says what happened.
 *
 * A speaker that another app is playing on says so in the list of speakers,
 * and once tuned in a card takes over from now playing, up next and idle:
 * what is playing, what pressing play will do, and two touch buttons,
 * "Other speakers" and "Play from Homie instead" (elsewhere.js). The knob
 * is still the volume, and pressing it plays from Homie, which takes the
 * speaker over. Skip and search work as usual.
 *
 * The board on a television is not offered here: see ui/README.md, "The
 * board on a screen".
 *
 * Which panel this is: a Car Thing the hub keeps a name for (state.me.panel
 * is set) shows that name on the speakers screen, "This is Bar", beside the
 * heading. It is the hub's to give and anyone's to change from the hub's
 * pages; when it changes, Homie says the new one, so the person renaming
 * panels can see which one they have just named. A panel the hub keeps no
 * name for shows nothing extra.
 *
 * After a spell with no input (opts.saverMs, 0 for never) the whole screen
 * goes to Homie (screensaver.js). A press or a touch that wakes it only
 * wakes it. A turn of the knob wakes it and changes the volume, from the
 * first click.
 * The DOM is built once and then patched; nothing re-renders unless the
 * part of the state it shows has changed.
 */
(function (H) {
  'use strict';

  var TEAL = '#45e6c8', INK = '#f5f2ff', DARK = '#10231f', GOLD = '#ffd76a', MUTED = '#b3acd0';

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function setText(node, text) { if (node.textContent !== text) node.textContent = text; }
  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }

  H.mountPanel = function (root, hub, opts) {
    opts = Object.assign({ cycleMs: 8000, resumeMs: 30000, listMs: 10000, saverMs: 120000, input: true }, opts || {});
    var S = H.sprites;
    var store = hub.store;
    var homie = opts.companion || H.createCompanion(hub);

    var ui = {
      screen: 'now',     // 'now' | 'queue' | 'zones' (voice and idle are decided by state)
      cycling: true,
      listFor: null,     // 'queue' | 'idle' while the knob scrolls that screen's list
      cursor: 0,         // highlighted row in up next
      resultCursor: 0,   // highlighted search result
      pickCursor: 0,     // highlighted tile on the idle screen
      zoneCursor: 0,     // highlighted speaker on the tune-in screen
      newQid: null,      // a just-added queue row to point out
      add: null,         // this panel's own add: { index, title, phase, seen } (see chooseResult)
      note: '',          // why the last add did not happen, shown above the results
      chosen: null,      // what this panel pressed to start music: { kind: 'pick' | 'queue' | 'play', id }
      goNow: null,       // set while a song from the queue starts: what was playing when it was pressed
      holdStart: 0,      // when preset 4 went down
      wokeAt: 0,         // when the screensaver was last woken
      wokeByTurn: false, // and whether a turn of the knob did it
      swallowUp: 0,      // the preset whose press woke it; its release is ignored
      rearm: false       // an input happened: restart the list timer
    };
    var uiListeners = [];
    var keys = {};       // last rendered value per region
    var cycleTimer = null, resumeTimer = null, hotTimer = null, newTimer = null, howTimer = null, meterTimer = null;
    var listTimer = null, popTimer = null, addTimer = null;
    var holds = H.createHolds(store);
    var stopPress = H.pressFeedback(root);
    // A speaker busy with music Homie did not start. The file is optional:
    // without it the panel is as it was.
    var take = H.createTakeover ? H.createTakeover(hub, { onChange: function () { render(); } }) : null;

    /* ---------------------------------------------------------------- */
    /* Build                                                             */
    /* ---------------------------------------------------------------- */
    root.classList.add('hp');
    clear(root);

    // Top bar
    var top = el('div', 'hp-top');
    var TABS = [
      { n: 1, label: 'Now playing', icon: 'note' },
      { n: 2, label: 'Up next', icon: 'list' },
      { n: 3, label: 'Skip', icon: 'next' },
      { n: 4, label: 'Search', icon: 'mic', small: 'hold and talk' }
    ];
    var tabs = TABS.map(function (t) {
      var b = el('button', 'hp-tab');
      b.type = 'button';
      b.appendChild(el('span', 'hp-key', String(t.n)));
      b.appendChild(S.icon(t.icon, INK, 2));
      var label = el('span', null, t.label);
      if (t.small) label.appendChild(el('small', null, t.small));
      b.appendChild(label);
      b.addEventListener('pointerdown', function (e) {
        if (b.setPointerCapture && e.pointerId != null) { try { b.setPointerCapture(e.pointerId); } catch (x) { /* fine */ } }
        onInput({ type: 'preset', n: t.n, phase: 'down' });
      });
      var up = function () { onInput({ type: 'preset', n: t.n, phase: 'up' }); };
      b.addEventListener('pointerup', up);
      b.addEventListener('pointercancel', up);
      top.appendChild(b);
      return b;
    });
    var talkSmall = tabs[3].querySelector('small');
    function voiceAbility() { return hub.canVoice ? hub.canVoice() : { ok: true }; }
    var cycleBar = el('i', 'hp-cycle');
    top.appendChild(cycleBar);
    root.appendChild(top);

    var main = el('div', 'hp-main');
    root.appendChild(main);

    // --- Now playing
    var now = el('section', 'hp-screen hp-now');
    var nowTop = el('div', 'hp-now-top');
    var artBox = el('div', 'hp-art');
    var info = el('div', 'hp-now-info');
    var chips = el('div');
    chips.className = 'hp-chips';
    var chipZone = el('button', 'hp-chip is-teal hp-chip-zone');
    chipZone.type = 'button';
    chipZone.appendChild(S.icon('speaker', TEAL, 2));
    var chipZoneName = el('span');
    chipZone.appendChild(chipZoneName);
    var chipSource = el('span', 'hp-chip');
    var chipState = el('span', 'hp-chip is-gold', 'Paused');
    chips.appendChild(chipZone);
    chips.appendChild(chipSource);
    chips.appendChild(chipState);
    chipZone.addEventListener('click', function () { touched(); openZones(); render(); });
    var title = el('div', 'hp-title');
    var artist = el('div', 'hp-artist');
    var album = el('div', 'hp-album');
    info.appendChild(chips); info.appendChild(title); info.appendChild(artist); info.appendChild(album);
    nowTop.appendChild(artBox); nowTop.appendChild(info);
    var progress = el('div', 'hp-progress');
    var bar = el('div', 'hp-bar');
    var barFill = el('i');
    bar.appendChild(barFill);
    var times = el('div', 'hp-times');
    var tElapsed = el('span'), tLeft = el('span');
    times.appendChild(tElapsed); times.appendChild(tLeft);
    // A live stream has no length: a marker and how long the song has been
    // on take the place of the bar.
    var liveRow = el('div', 'hp-live');
    var liveOn = el('span');
    liveRow.appendChild(el('b', null, 'Live'));
    liveRow.appendChild(liveOn);
    // Something else has been asked for and is on its way.
    var startRow = el('div', 'hp-starting');
    var startWhat = el('span');
    startRow.appendChild(el('b', null, 'Starting'));
    startRow.appendChild(startWhat);
    startRow.appendChild(H.dots());
    progress.appendChild(bar); progress.appendChild(times); progress.appendChild(liveRow); progress.appendChild(startRow);
    var transport = el('div', 'hp-transport');
    var bPrev = el('button', 'hp-btn'); bPrev.type = 'button'; bPrev.setAttribute('aria-label', 'Previous song');
    bPrev.appendChild(S.icon('prev', INK, 3));
    var bPlay = el('button', 'hp-btn is-main'); bPlay.type = 'button';
    var bNext = el('button', 'hp-btn'); bNext.type = 'button'; bNext.setAttribute('aria-label', 'Skip to the next song');
    bNext.appendChild(S.icon('next', INK, 3));
    var peek = el('button', 'hp-upnext-peek'); peek.type = 'button';
    var peekLabel = el('span', null, 'Up next');
    var peekTitle = el('b');
    peek.appendChild(peekLabel); peek.appendChild(peekTitle);
    transport.appendChild(bPrev); transport.appendChild(bPlay); transport.appendChild(bNext); transport.appendChild(peek);
    now.appendChild(nowTop); now.appendChild(progress); now.appendChild(transport);
    main.appendChild(now);

    bPrev.addEventListener('click', function () { touched(); skip(-1); });
    bNext.addEventListener('click', function () { touched(); skip(1); });
    bPlay.addEventListener('click', function () { touched(); pressPlay(); render(); });
    peek.addEventListener('click', function () { touched(); ui.screen = 'queue'; render(); });

    // --- Up next
    var queue = el('section', 'hp-screen hp-queue');
    var qHead = el('div', 'hp-head');
    var qTitle = el('h2', null, 'Up next');
    var qMeta = el('span');
    var qDots = H.dots();
    qHead.appendChild(qTitle); qHead.appendChild(qDots); qHead.appendChild(qMeta);
    var qList = el('div', 'hp-list');
    queue.appendChild(qHead); queue.appendChild(qList);
    main.appendChild(queue);

    // --- Voice search
    var voice = el('section', 'hp-screen hp-voice');
    var search = el('div', 'hp-search');
    search.appendChild(S.icon('mic', TEAL, 3));
    var searchText = el('div', 'hp-search-text');
    search.appendChild(searchText);
    // Why the song just asked for was not added. Empty and hidden otherwise.
    var voiceNote = el('div', 'hp-voice-note');
    voiceNote.setAttribute('role', 'status');
    var voiceBody = el('div', 'hp-voice-body');
    voice.appendChild(search); voice.appendChild(voiceNote); voice.appendChild(voiceBody);
    main.appendChild(voice);

    // --- Idle
    var idle = el('section', 'hp-screen hp-idle');
    var iHead = el('div', 'hp-head');
    iHead.appendChild(el('h2', null, 'Pick something to start'));
    var iDots = H.dots();
    iHead.appendChild(iDots);
    var picksBox = el('div', 'hp-picks');
    var howto = el('div', 'hp-howto');
    var HOW = [
      { icon: 'knob', text: 'Press the knob, turn it to choose, press again to play.' },
      { icon: 'mic', text: 'Hold button 4 and say a song or an artist.' },
      { icon: 'phone', text: 'Anyone can add songs from their phone.' }
    ];
    var hows = HOW.map(function (h) {
      var d = el('div', 'hp-how');
      d.appendChild(S.icon(h.icon, GOLD, 2));
      d.appendChild(el('div', null, h.text));
      howto.appendChild(d);
      return d;
    });
    idle.appendChild(iHead); idle.appendChild(picksBox); idle.appendChild(howto);
    main.appendChild(idle);

    // --- Tune in: choose a speaker
    var zonesScr = el('section', 'hp-screen hp-zones');
    var zHead = el('div', 'hp-head');
    zHead.appendChild(el('h2', null, 'Tune in to a speaker'));
    // This panel's own name, when the hub keeps one for it.
    var zMe = el('div', 'hp-me');
    zMe.appendChild(document.createTextNode('This is '));
    var zMeName = el('b');
    zMe.appendChild(zMeName);
    zMe.style.display = 'none';
    zHead.appendChild(zMe);
    var zMeta = el('span');
    zHead.appendChild(zMeta);
    var zList = el('div', 'hp-list');
    zonesScr.appendChild(zHead); zonesScr.appendChild(zList);
    main.appendChild(zonesScr);

    // --- The speaker is busy with music Homie did not start
    var other = el('section', 'hp-screen hp-else');
    var oTop = el('div', 'hp-else-top');
    var oArt = el('div', 'hp-art');
    var oInfo = el('div', 'hp-now-info');
    var oChips = el('div', 'hp-chips');
    var oChipZone = el('span', 'hp-chip is-teal');
    var oChipNot = el('span', 'hp-chip is-gold', 'Not Homie\u2019s music');
    oChips.appendChild(oChipZone); oChips.appendChild(oChipNot);
    var oTitle = el('div', 'hp-else-title');
    var oSong = el('div', 'hp-artist');
    oInfo.appendChild(oChips); oInfo.appendChild(oTitle); oInfo.appendChild(oSong);
    oTop.appendChild(oArt); oTop.appendChild(oInfo);
    var oWhy = el('div', 'hp-else-why');
    var oActs = el('div', 'hp-else-acts');
    var oZones = el('button', 'hp-else-btn'); oZones.type = 'button';
    oZones.appendChild(S.icon('speaker', INK, 3));
    oZones.appendChild(el('span', null, 'Other speakers'));
    var oTake = el('button', 'hp-else-btn is-take'); oTake.type = 'button';
    oTake.appendChild(el('span', null, 'Play from Homie instead'));
    oActs.appendChild(oZones); oActs.appendChild(oTake);
    var oCost = el('div', 'hp-else-cost');
    other.appendChild(oTop); other.appendChild(oWhy); other.appendChild(oActs); other.appendChild(oCost);
    main.appendChild(other);
    oZones.addEventListener('click', function () { touched(); openZones(); render(); });
    oTake.addEventListener('click', function () { touched(); playFromHomie(); render(); });

    // --- Homie's corner
    var side = el('aside', 'hp-side');
    var bubble = el('div', 'hp-bubble');
    bubble.setAttribute('aria-live', 'polite');
    var whoTag = el('div', 'hp-who');
    var whoName = el('b'), whoDid = el('span');
    whoTag.appendChild(whoName); whoTag.appendChild(whoDid);
    var spriteCanvas = el('canvas');
    side.appendChild(bubble); side.appendChild(whoTag); side.appendChild(spriteCanvas);
    main.appendChild(side);
    homie.attach(spriteCanvas, { scale: 5 });
    homie.onChange(function (h) {
      setText(bubble, h.line);
      whoTag.classList.toggle('is-on', !!h.who);
      if (h.who) { setText(whoName, h.who.name); setText(whoDid, ' ' + h.who.did); }
    });

    // --- Bottom bar
    var bottom = el('div', 'hp-bottom');
    var hint = el('div', 'hp-hint');
    hint.appendChild(S.icon('knob', MUTED, 3));
    var hintText = el('span');
    var hintLead = el('b'), hintRest = el('span');
    hintText.appendChild(hintLead); hintText.appendChild(hintRest);
    hint.appendChild(hintText);
    var vol = el('div', 'hp-vol');
    vol.appendChild(S.icon('vol', INK, 3));
    var segs = el('div', 'hp-segs');
    var segEls = [];
    for (var i = 0; i < 20; i++) { var sg = el('i', 'hp-seg'); segs.appendChild(sg); segEls.push(sg); }
    var volNum = el('div', 'hp-volnum');
    vol.appendChild(segs); vol.appendChild(volNum);
    bottom.appendChild(hint); bottom.appendChild(vol);
    root.appendChild(bottom);

    var screens = { now: now, queue: queue, voice: voice, idle: idle, zones: zonesScr, elsewhere: other };

    /* ---------------------------------------------------------------- */
    /* Which screen                                                      */
    /* ---------------------------------------------------------------- */
    function activeScreen(s) {
      if (!s.zone || ui.screen === 'zones') return 'zones';
      // Somebody else's search lowers the music here too, but only the
      // screen that started it shows the search.
      if (s.voice.phase !== 'off' && s.voice.owner === hub.id) return 'voice';
      // Another app has the speaker: say so, until something of Homie's starts.
      if (take && take.blocked()) return 'elsewhere';
      if (s.playback === 'stopped') return 'idle';
      return ui.screen;
    }
    function openZones() {
      var s = store.get();
      ui.screen = 'zones';
      ui.zoneCursor = 0;
      s.zones.forEach(function (z, i) { if (s.zone && z.id === s.zone.id) ui.zoneCursor = i; });
    }

    /* ---------------------------------------------------------------- */
    /* Auto-cycle between now playing and up next                        */
    /* ---------------------------------------------------------------- */
    function restartBar() {
      cycleBar.classList.remove('is-running');
      void cycleBar.offsetWidth; // restart the CSS transition
      root.style.setProperty('--cycle-ms', opts.cycleMs + 'ms');
      cycleBar.classList.add('is-running');
    }
    function scheduleFlip() {
      clearTimeout(cycleTimer);
      if (!ui.cycling) return;
      restartBar();
      cycleTimer = setTimeout(function () {
        var scr = activeScreen(store.get());
        if (scr === 'now' || scr === 'queue') {
          ui.screen = scr === 'now' ? 'queue' : 'now';
          ui.listFor = null;
          render();
        }
        scheduleFlip();
      }, opts.cycleMs);
    }
    function setCycling(on) {
      clearTimeout(resumeTimer);
      ui.cycling = !!on;
      if (on) scheduleFlip();
      else { clearTimeout(cycleTimer); cycleBar.classList.remove('is-running'); }
      root.classList.toggle('is-cycling', ui.cycling);
      notifyUi();
    }
    /* Any touch, turn or press: stop cycling, start again after a quiet spell. */
    function touched() {
      ui.rearm = true;   // render() restarts the list timer once it knows the screen
      if (ui.cycling) setCycling(false);
      clearTimeout(resumeTimer);
      if (opts.resumeMs > 0) resumeTimer = setTimeout(function () { setCycling(true); }, opts.resumeMs);
    }
    function notifyUi() {
      var snap = { screen: activeScreen(store.get()), cycling: ui.cycling };
      uiListeners.forEach(function (fn) { fn(snap); });
    }

    /* ---------------------------------------------------------------- */
    /* Input                                                             */
    /* ---------------------------------------------------------------- */
    function moveCursor(key, dir, length) {
      if (!length) return;
      ui[key] = Math.max(0, Math.min(length - 1, ui[key] + dir));
    }

    /* What the knob is doing right now: 'volume', 'list', or 'none' (voice
       search before there are results). */
    function knobMode(s, scr) {
      if (scr === 'zones') return 'list';
      if (scr === 'voice') return s.voice.phase === 'results' && s.voice.results.length ? 'list' : 'none';
      return ui.listFor === scr ? 'list' : 'volume';
    }
    /* Somebody has gone into the list on this screen on purpose. */
    function enterList(scr) { ui.listFor = scr; }
    /* No input for a spell: the knob goes back to the volume, and a list
       that was opened on top of the music (speakers, search results) closes. */
    function armList() {
      clearTimeout(listTimer);
      var s = store.get();
      var scr = activeScreen(s);
      if (knobMode(s, scr) !== 'list' || (scr === 'zones' && !s.zone) || !(opts.listMs > 0)) return;
      var modal = scr === 'zones' || scr === 'voice';
      listTimer = setTimeout(function () {
        var now = store.get();
        var at = activeScreen(now);
        // Not while a song from these results is still being added.
        if (at === 'voice' && now.adding) { ui.rearm = true; render(); return; }
        if (at === 'zones') { if (now.zone) ui.screen = 'now'; }
        else if (at === 'voice') { if (now.voice.phase === 'results') hub.voiceCancel(); }
        ui.listFor = null;
        render();
      }, modal ? opts.listMs * 2 : opts.listMs);
    }

    /* A press or a touch that wakes the screensaver only wakes it: it is
       swallowed, along with the rest of the same gesture (the release of
       the same button). Nobody should skip a song or start one by reaching
       for a dark screen.

       A turn of the knob is the exception. Turning it up or down is what
       somebody walking past a sleeping panel wants, and it does nothing
       they cannot see and undo, so it wakes the screen and counts, from the
       first click. Only when the knob is the volume: a list is not scrolled
       by a turn nobody could see the start of. */
    function wokeSaver(a) {
      if (!saver) return false;
      var turn = a.type === 'turn';
      if (saver.wake()) {
        ui.wokeAt = Date.now();
        ui.wokeByTurn = turn;
        ui.swallowUp = a.type === 'preset' && a.phase === 'down' ? a.n : 0;
        return !(turn && knobIsVolume());
      }
      if (a.type === 'preset' && a.phase === 'up' && ui.swallowUp === a.n) { ui.swallowUp = 0; return true; }
      if (Date.now() - ui.wokeAt < 350) {
        // The rest of the spin that woke it carries on being the volume.
        // Anything else this soon is still the gesture that woke it.
        if (!(turn && ui.wokeByTurn && knobIsVolume())) return true;
      }
      saver.poke();
      return false;
    }
    function knobIsVolume() {
      var s = store.get();
      return knobMode(s, activeScreen(s)) === 'volume';
    }

    function onInput(a) {
      if (wokeSaver(a)) return;
      var s = store.get();
      var scr = activeScreen(s);
      var mode = knobMode(s, scr);
      if (!(a.type === 'preset' && a.phase === 'up')) touched();

      if (a.type === 'turn') {
        if (mode === 'volume') {
          hub.nudgeVolume(a.dir * 2);
          popVolume();
        } else {
          if (scr === 'queue') moveCursor('cursor', a.dir, s.queue.length);
          else if (scr === 'zones') moveCursor('zoneCursor', a.dir, s.zones.length);
          else if (scr === 'idle') moveCursor('pickCursor', a.dir, s.picks.length);
          else if (scr === 'voice' && mode === 'list') moveCursor('resultCursor', a.dir, s.voice.results.length);
          homie.react('knob', { dir: a.dir });
        }
      } else if (a.type === 'press') {
        if (scr === 'zones') chooseZone(ui.zoneCursor);
        // Play, on a speaker another app is using: Homie takes it over.
        else if (scr === 'elsewhere') { H.flash(oTake); playFromHomie(); }
        else if (scr === 'voice') {
          if (s.voice.phase === 'results') chooseResult(ui.resultCursor);
          else if (s.voice.phase === 'listening') hub.voiceStop();
        } else if (scr === 'idle') {
          if (s.starting) waitALittle();
          else if (mode === 'list') choosePick(ui.pickCursor);
          else if (s.picks.length) { ui.pickCursor = 0; enterList('idle'); }
          else pressPlay();
        } else if (mode === 'list') chooseQueue(ui.cursor);
        else { H.flash(bPlay); pressPlay(); }
      } else if (a.type === 'back') {
        if (scr === 'voice') hub.voiceCancel();
        else if (scr === 'zones') { if (s.zone) ui.screen = 'now'; }
        else if (mode === 'list') ui.listFor = null;       // the knob is the volume again
        else if (take && take.armed()) take.disarm();       // back to the card about the other music
        else if (scr === 'queue') ui.screen = 'now';
        else openZones();
      } else if (a.type === 'menu') {
        // The fifth button: speakers. Also a second way out, in case the
        // back button's key never reaches the page.
        if (scr === 'voice') hub.voiceCancel();
        if (scr === 'zones') { if (s.zone) ui.screen = 'now'; }
        else openZones();
      } else if (a.type === 'preset' && s.zone) {
        if (a.n === 4) presetTalk(a.phase, s);
        else if (a.phase === 'down') {
          H.flash(tabs[a.n - 1]);   // the button under the finger is off the screen: light its label
          if (a.n === 1 || a.n === 2) {
            if (scr === 'voice') hub.voiceCancel();
            ui.screen = a.n === 1 ? 'now' : 'queue';
            // Asking for up next by its button is going into the list.
            if (a.n === 2) { if (ui.listFor !== 'queue') ui.cursor = 0; enterList('queue'); }
            else ui.listFor = null;
          } else if (a.n === 3) skip(1);
        }
      }
      render();
    }

    /* The first click of the knob has to be seen, whatever screen is up: for
       a moment the whole bottom bar becomes the volume readout. */
    function popVolume() {
      bottom.classList.add('is-vol');
      clearTimeout(popTimer);
      popTimer = setTimeout(function () { bottom.classList.remove('is-vol'); }, 1500);
    }

    /* Preset 4 is press-to-talk: it listens for as long as it is held. */
    var SLIP_MS = 300;   // shorter than this was not meant as a search
    function presetTalk(phase, s) {
      if (phase === 'down') {
        var can = voiceAbility();
        if (!can.ok) { homie.say(can.reason); return; }
        if (s.voice.phase === 'listening') return;   // already listening, to this panel or another screen
        if (ui.screen === 'zones') ui.screen = 'now';
        ui.holdStart = Date.now();
        ui.resultCursor = 0;
        hub.voiceStart(opts.voiceOptions ? opts.voiceOptions() : undefined);
      } else if (ui.holdStart) {
        var held = Date.now() - ui.holdStart;
        ui.holdStart = 0;
        if (held < SLIP_MS) { hub.voiceCancel(); homie.say('Hold search down while you talk.', 3500); }
        else hub.voiceStop();
      }
    }

    /* ---- Presses that start music ------------------------------------- */
    /* Each marks what was pressed before the hub has heard of it. The real
       hub client sets state.starting in the same breath, so the screen is
       already saying "Starting ..." when the call returns; the mock, which
       starts at once unless told to be slow, is already playing. */
    function playKey(s) { return s.playback + '|' + (s.track ? s.track.id : ''); }
    /* A second press while something is starting does not start something
       else, but it is not met with silence either. */
    function waitALittle() { homie.say('Hang on. The speaker is waking up.', 2500, true); }

    /* With nothing of Homie's to carry on with, the card steps aside so
       that something can be chosen. */
    function playFromHomie() {
      var s = store.get();
      if (s.starting) { waitALittle(); return; }
      if (s.playback === 'stopped' && !s.queue.length) { if (take) take.arm(); return; }
      ui.chosen = { kind: 'play' };
      hub.play();
      if (!store.get().starting) ui.chosen = null;
    }
    function pressPlay() {
      var s = store.get();
      if (s.starting) { waitALittle(); return; }
      if (s.playback === 'playing') { holds.hold(bPlay); hub.pause(); return; }
      ui.chosen = { kind: 'play' };
      hub.play();
      if (!store.get().starting) ui.chosen = null;
    }
    function skip(dir) {
      var s = store.get();
      if (s.starting) { waitALittle(); return; }
      if (s.playback === 'stopped') return;
      // Lit until the song changes; Homie dashes now, not when the hub says so.
      holds.hold(dir > 0 ? bNext : bPrev, 2500);
      if (dir > 0) holds.hold(tabs[2], 2500);
      if (homie.anticipate) homie.anticipate('skip', { dir: dir });
      if (dir > 0) hub.next(); else hub.previous();
    }
    function chooseQueue(index) {
      var s = store.get();
      var t = s.queue[index];
      if (!t) return;
      if (s.starting) { waitALittle(); return; }
      ui.chosen = { kind: 'queue', id: t.qid };
      hub.playQueueItem(index);
      if (store.get().starting) {
        // Stay on the row that was pressed until the song begins. The
        // knob goes back to the volume meanwhile.
        ui.cursor = index;
        ui.listFor = null;
        ui.goNow = playKey(s);
        return;
      }
      ui.chosen = null;
      ui.cursor = 0;
      ui.listFor = null;
      ui.screen = 'now';
    }
    function chooseZone(index) {
      var s = store.get();
      var z = s.zones[index];
      if (!z) return;
      ui.screen = 'now';
      ui.cursor = 0;
      if (!s.zone || s.zone.id !== z.id) hub.tuneIn(z.id);
    }
    function choosePick(index) {
      var s = store.get();
      var p = s.picks[index];
      if (!p) return;
      if (s.starting) { waitALittle(); return; }
      ui.chosen = { kind: 'pick', id: p.id };
      ui.pickCursor = index;
      ui.screen = 'now';   // where to be once it is playing
      ui.listFor = null;
      hub.playPick(p.id);
      if (!store.get().starting) ui.chosen = null;
    }
    /* ---- Adding a song from the search results ------------------------- */
    /* ui.add follows this panel's own add:
         'asking'   from the press until the hub answers. The row says Adding.
         'landing'  the hub took it; the row has not shown up in up next yet
         'late'     the hub never answered. If the song turns up after all,
                    it is still pointed out.
       seen is set when the 'added' event for it has arrived. */
    var LANDING_MS = 8000, LATE_MS = 60000;
    function asking() { return !!ui.add && ui.add.phase === 'asking'; }
    function endAdd() { clearTimeout(addTimer); ui.add = null; }
    function addPhase(phase, ms) {
      ui.add.phase = phase;
      clearTimeout(addTimer);
      addTimer = setTimeout(function () { ui.add = null; render(); }, ms);
    }
    function chooseResult(index) {
      var s = store.get();
      var t = s.voice.results[index];
      if (!t) return;
      // One at a time. A second press is not met with silence.
      if (s.adding || asking()) { homie.say(H.ADD_LINES.busy, 2500, true); return; }
      if (s.starting) { waitALittle(); return; }
      ui.resultCursor = index;
      ui.note = '';
      endAdd();
      var mine = ui.add = { index: index, title: t.title, phase: 'asking', seen: false, from: ui.screen };
      var sent = hub.voicePick(index, function (r) { if (ui.add === mine) addAnswered(mine, r); });
      if (sent === null || sent === undefined) {   // it could not be sent at all
        if (ui.add === mine) ui.add = null;
        ui.note = "That didn't go through. Try again.";
        return;
      }
      // Where to be when the search closes, which the hub does a moment
      // before it answers. On a quiet speaker the song is played, not queued.
      ui.screen = s.playback === 'stopped' ? 'now' : 'queue';
      ui.listFor = null;
    }
    function addAnswered(mine, r) {
      if (r.ok) {
        ui.note = '';
        ui.listFor = null;
        if (r.started) {
          // A quiet speaker plays it: now playing, by way of "Starting ...".
          ui.add = null;
          ui.screen = 'now';
        } else {
          ui.screen = 'queue';
          if (mine.seen) ui.add = null;        // its row is already there, and marked
          else {
            addPhase('landing', LANDING_MS);
            // Homie keeps saying so until the row is there ("Added ..." replaces it).
            homie.say('Adding ' + mine.title + '\u2026', LANDING_MS, true);
          }
        }
      } else {
        ui.note = r.text || 'Not added.';
        if (ui.screen === 'queue' || ui.screen === 'now') ui.screen = mine.from;   // back to where the search was opened
        if (r.unanswered) addPhase('late', LATE_MS);
        else ui.add = null;
      }
      render();
    }
    /* The hub says a song of this panel's has joined the queue. It names the
       row when it can; when it cannot, look for the title. */
    function landed(s, data) {
      var qid = data.qid;
      if (qid == null) {
        var want = [data.title, ui.add ? ui.add.title : null];
        for (var i = s.queue.length - 1; i >= 0 && qid == null; i--) {
          if (want.indexOf(s.queue[i].title) >= 0) qid = s.queue[i].qid;
        }
      }
      if (qid != null) pointOut(qid);
      ui.note = '';                           // "no answer yet" is no longer true
      if (asking()) ui.add.seen = true;       // the answer is still to come
      else endAdd();
    }
    function pointOut(qid) {
      ui.newQid = qid;
      store.get().queue.forEach(function (t, i) { if (t.qid === qid) ui.cursor = i; });
      clearTimeout(newTimer);
      newTimer = setTimeout(function () { ui.newQid = null; render(); }, 6000);
    }

    /* ---------------------------------------------------------------- */
    /* Render                                                            */
    /* ---------------------------------------------------------------- */
    function changed(name, value) {
      if (keys[name] === value) return false;
      keys[name] = value;
      return true;
    }

    function dots(parts) { return parts.filter(Boolean).join(' \u00b7 '); }

    function trackRow(t, o) {
      var b = el('button', 'hp-row');
      b.type = 'button';
      // Lists use the generated covers: one real picture on screen at a
      // time (now playing) is all a slow panel should have to decode.
      b.appendChild(H.cover(t, { photo: false }));
      var text = el('div', 'hp-row-text');
      text.appendChild(el('b', null, t.title));
      text.appendChild(el('span', null, dots([t.artist, t.addedBy ? 'added by ' + t.addedBy : ''])));
      b.appendChild(text);
      if (t.votes) b.appendChild(el('span', 'hp-row-votes', '\u25b2 ' + t.votes));
      b.appendChild(el('span', 'hp-row-meta', H.lengthLabel(t)));
      b.appendChild(el('span', 'hp-row-act', o.action));
      return b;
    }

    function keepInView(list, index) {
      var row = list.children[index];
      if (!row) return;
      var topY = row.offsetTop - list.offsetTop, bottomY = topY + row.offsetHeight;
      if (topY < list.scrollTop) list.scrollTop = topY;
      else if (bottomY > list.scrollTop + list.clientHeight) list.scrollTop = bottomY - list.clientHeight;
    }

    function renderNow(s) {
      var t = s.track;
      if (!t) return;
      // Redrawn whenever anything about the song changes, not only its id,
      // so the screen can never show one song while Homie talks about another.
      if (changed('now.art', [t.id, t.image || '', t.title, t.artist, t.album].join('|'))) {
        clear(artBox);
        artBox.appendChild(H.cover(t));
        H.tint(artBox, t);
      }
      setText(title, t.title || '');
      setText(artist, t.artist || '');
      setText(album, t.album || '');
      setText(chipZoneName, s.zone ? s.zone.name : '');
      setText(chipSource, t.source || '');
      chipSource.style.display = t.source ? '' : 'none';
      var paused = s.playback === 'paused';
      var st = !!s.starting;
      if (changed('now.paused', paused + '|' + st)) {
        now.classList.toggle('hp-paused', paused);
        chipState.style.display = paused || st ? '' : 'none';
        setText(chipState, st ? 'Starting' : 'Paused');
        clear(bPlay);
        bPlay.classList.toggle('is-waiting', st);
        if (st) {
          bPlay.appendChild(el('span', null, 'Starting'));
          bPlay.appendChild(H.dots());
        } else {
          bPlay.appendChild(S.icon(paused ? 'play' : 'pause', DARK, 3));
          bPlay.appendChild(el('span', null, paused ? 'Play' : 'Pause'));
        }
      }
      var next = s.queue[0];
      setText(peekTitle, next ? next.title : 'Nothing queued');
      renderProgress(s);
    }

    function renderProgress(s) {
      if (!s.track) return;
      var t = s.track, p = H.livePosition(s), d = t.duration;
      var timed = H.hasLength(t);
      var st = s.starting;
      var mode = st ? 'starting' : (timed ? 'timed' : (t.live ? 'live' : 'open'));
      if (changed('now.mode', mode)) {
        bar.style.display = timed && !st ? '' : 'none';
        times.style.display = t.live || st ? 'none' : '';
        liveRow.style.display = t.live && !st ? 'flex' : 'none';
        startRow.style.display = st ? 'flex' : 'none';
      }
      // What is on its way takes the place of the bar until it begins.
      if (st) { setText(startWhat, st.title || 'the music'); return; }
      if (t.live) { setText(liveOn, 'This song has been on for ' + H.clock(p)); return; }
      var w = timed ? Math.round(Math.min(1, p / d) * 1000) / 10 + '%' : '0%';
      if (changed('now.bar', w)) barFill.style.width = w;
      setText(tElapsed, H.clock(p));
      setText(tLeft, timed ? '-' + H.clock(d - p) : '');
    }

    /* A list row, marked as the one that is starting (with its own label),
       softened because another is, or neither. */
    function markRow(row, starting, soft, label, restLabel) {
      row.classList.toggle('is-starting', starting);
      row.classList.toggle('is-soft', soft);
      var act = row.querySelector('.hp-row-act');
      if (!act) return;
      if (starting) {
        if (act.firstChild && act.firstChild.nodeValue === label) return;
        clear(act);
        act.appendChild(document.createTextNode(label));
        act.appendChild(H.dots());
      } else setText(act, restLabel);
    }
    /* Which of a list of things is the one starting: the one this panel
       pressed, or, when another screen started it, the one with its name. */
    function startingIndex(s, list, kind, idOf) {
      var st = s.starting, found = -1;
      if (!st) return -1;
      list.forEach(function (item, i) {
        if (found >= 0) return;
        if (ui.chosen ? (ui.chosen.kind === kind && ui.chosen.id === idOf(item)) : (!!st.title && item.title === st.title)) found = i;
      });
      return found;
    }
    function startKey(s) {
      var st = s.starting;
      return st ? st.title + '|' + (ui.chosen ? ui.chosen.kind + ':' + ui.chosen.id : '') : '';
    }
    function startTitle(s) { return 'Starting ' + (s.starting.title || 'the music'); }

    function renderQueue(s) {
      var ids = s.queue.map(function (t) { return t.qid + ':' + (t.votes || 0); }).join(',');
      if (changed('queue.rows', ids)) {
        clear(qList);
        if (!s.queue.length) {
          qList.appendChild(el('div', 'hp-empty', voiceAbility().ok
            ? 'Nothing queued yet. Add a song from a phone, or hold search and ask for one.'
            : 'Nothing queued yet. Add a song from a phone.'));
        }
        s.queue.forEach(function (t, i) {
          var row = trackRow(t, { action: 'Play now' });
          row.addEventListener('click', function (e) {
            touched();
            var wasList = ui.listFor === 'queue';
            if (wasList && ui.cursor === i && e.target.classList.contains('hp-row-act')) chooseQueue(i);
            else { ui.cursor = i; enterList('queue'); }   // touching a row is going into the list
            render();
          });
          qList.appendChild(row);
        });
        var total = s.queue.reduce(function (n, t) { return n + (t.duration || 0); }, 0);
        setText(qMeta, (s.zone ? s.zone.name + ' \u00b7 ' : '') + s.queue.length + (s.queue.length === 1 ? ' song' : ' songs') + ' \u00b7 ' + Math.round(total / 60) + ' min');
        keys['queue.sel'] = null;
      }
      if (ui.cursor >= s.queue.length) ui.cursor = Math.max(0, s.queue.length - 1);
      // The highlight only shows while the knob is scrolling this list.
      var listing = ui.listFor === 'queue';
      var st = s.starting;
      // A song this panel added is on its way to this list.
      var landing = !st && !!ui.add && ui.add.phase !== 'late' && !ui.add.seen;
      setText(qTitle, st ? startTitle(s) : (landing ? 'Adding ' + ui.add.title : 'Up next'));
      qDots.style.display = st || landing ? '' : 'none';
      queue.classList.toggle('is-starting', !!st || landing);
      if (changed('queue.sel', (listing ? ui.cursor : 'off') + '|' + ui.newQid + '|' + startKey(s))) {
        var going = startingIndex(s, s.queue, 'queue', function (t) { return t.qid; });
        var fresh = -1;
        for (var i = 0; i < qList.children.length; i++) {
          var c = qList.children[i];
          if (!c.classList.contains('hp-row')) continue;
          c.classList.toggle('is-sel', listing && !st && i === ui.cursor);
          var isNew = !!ui.newQid && !!s.queue[i] && s.queue[i].qid === ui.newQid;
          if (isNew) fresh = i;
          c.classList.toggle('is-new', isNew);
          markRow(c, i === going, !!st && i !== going, 'Starting', 'Play now');
        }
        if (listing) keepInView(qList, ui.cursor);
        else if (going >= 0) keepInView(qList, going);
        else if (fresh >= 0) keepInView(qList, fresh);   // a row just added is usually below the fold
      }
    }

    function renderVoice(s) {
      var v = s.voice;
      var listening = v.phase === 'listening';
      search.classList.toggle('is-live', listening);
      if (changed('voice.text', v.phase + '|' + (v.reason || '') + '|' + v.text)) {
        clear(searchText);
        // In the error phase voice.text is the hub's sentence about what
        // went wrong, not something that was heard; it goes in the body.
        var heard = v.phase !== 'error' ? v.text : '';
        if (heard) {
          searchText.className = 'hp-search-text';
          // Say plainly that this is what Homie heard, so a mishearing shows.
          if (v.phase === 'results' || v.phase === 'thinking') searchText.appendChild(el('small', null, 'Homie heard'));
          searchText.appendChild(document.createTextNode(heard));
        } else {
          searchText.className = 'hp-search-text is-placeholder';
          searchText.appendChild(document.createTextNode(
            v.phase === 'thinking' ? 'Working out what you said\u2026'
            : v.phase !== 'error' ? 'Say a song, an artist or a mood'
            : (v.reason === 'unavailable' ? 'Voice search is not set up yet' : "Homie didn't catch that")));
        }
        if (listening) searchText.appendChild(el('i', 'hp-caret'));
      }

      var bodyKey = v.phase + '|' + (v.reason || '') + '|' + (v.phase === 'error' || v.phase === 'results' ? v.text : '') + '|' + v.results.map(function (t) { return t.id; }).join(',') + '|' + (listening ? s.volume + '>' + s.outputVolume : '');
      if (changed('voice.body', bodyKey)) {
        clear(voiceBody);
        clearInterval(meterTimer);
        if (listening) {
          var low = el('div', 'hp-lowered');
          var bars = el('div', 'hp-lowered-bars');
          for (var i = 0; i < 8; i++) {
            var bEl = el('i', (i + 1) * 12.5 > s.outputVolume + 6 ? 'is-gone' : '');
            bEl.style.height = (6 + i * 4) + 'px';
            bars.appendChild(bEl);
          }
          var words = el('div');
          words.appendChild(el('b', null, 'Music lowered so Homie can hear'));
          words.appendChild(el('span', null, 'Volume ' + s.volume + ' is down to ' + s.outputVolume + '. It comes back when he stops listening.'));
          low.appendChild(bars); low.appendChild(words);
          voiceBody.appendChild(low);

          var meter = el('div', 'hp-meter');
          var cells = [];
          for (var m = 0; m < 24; m++) { var c = el('i'); meter.appendChild(c); cells.push(c); }
          voiceBody.appendChild(meter);
          var beat = 0;
          var draw = function () {
            beat++;
            for (var k = 0; k < cells.length; k++) {
              var h = S.motion.reduced() ? 10 : 6 + 4 * Math.round(4 * Math.abs(Math.sin(beat * 0.9 + k * 0.7) * Math.cos(beat * 0.37 + k)));
              cells[k].style.height = h + 'px';
            }
          };
          draw();
          meterTimer = setInterval(draw, 220);

          var tip = el('div', 'hp-voice-tip');
          tip.appendChild(el('b', null, 'Keep holding and talk.'));
          tip.appendChild(document.createTextNode(' Let go when you have said it. Back cancels.'));
          voiceBody.appendChild(tip);
        } else if (v.phase === 'thinking') {
          voiceBody.appendChild(el('div', 'hp-voice-tip', 'Looking through the music\u2026'));
        } else if (v.phase === 'error' && v.reason === 'unavailable') {
          var off = el('div', 'hp-voice-tip');
          off.appendChild(el('b', null, "Homie can't hear yet."));
          off.appendChild(document.createTextNode(' Voice search still needs setting up. Until then, anyone can add songs from their phone.'));
          voiceBody.appendChild(off);
        } else if (v.phase === 'error') {
          var err = el('div', 'hp-voice-tip');
          if (v.text) err.appendChild(el('b', null, v.text + ' '));
          err.appendChild(document.createTextNode('Hold the search button down and say a song, an artist or a mood. Press back to leave.'));
          voiceBody.appendChild(err);
        } else if (v.phase === 'results') {
          if (!v.results.length) {
            var none = el('div', 'hp-voice-tip');
            none.appendChild(el('b', null, v.text ? 'Nothing matched \u201c' + v.text + '\u201d.' : 'Nothing matched.'));
            none.appendChild(document.createTextNode(' If that is not what you said, hold search and say it again. Back leaves.'));
            voiceBody.appendChild(none);
          } else {
            var list = el('div', 'hp-list');
            v.results.forEach(function (t, i) {
              var row = trackRow(t, { action: 'Add to queue' });
              // One tap adds it: there is nothing else a result is for.
              row.addEventListener('click', function () {
                touched();
                chooseResult(i);
                render();
              });
              list.appendChild(row);
            });
            voiceBody.appendChild(list);
          }
        }
        keys['voice.sel'] = null;
      }
      var picked = ui.add && ui.add.phase !== 'late' ? ui.add.index : -1;
      if (v.phase === 'results' && v.results.length && changed('voice.sel', ui.resultCursor + '|' + picked)) {
        var rl = voiceBody.querySelector('.hp-list');
        for (var r = 0; r < rl.children.length; r++) {
          rl.children[r].classList.toggle('is-sel', r === ui.resultCursor);
          // The one just pressed says so until the hub has answered.
          markRow(rl.children[r], r === picked, picked >= 0 && r !== picked, 'Adding', 'Add to queue');
        }
        keepInView(rl, ui.resultCursor);
      }
      var note = v.phase === 'results' ? ui.note : '';
      if (changed('voice.note', note)) {
        setText(voiceNote, note);
        voice.classList.toggle('has-note', !!note);
      }
    }

    function renderZones(s) {
      var key = s.zones.map(function (z) {
        return z.id + z.playback + z.title + z.listeners + (z.elsewhere ? z.elsewhere.app + z.elsewhere.playback + z.elsewhere.title : '');
      }).join('|') + '|' + (s.zone ? s.zone.id : '');
      if (changed('zones.rows', key + '|' + s.connected)) {
        clear(zList);
        if (!s.zones.length) {
          zList.appendChild(el('div', 'hp-empty', s.connected
            ? 'No speakers to show yet. Homie will list them here when the music system has some.'
            : 'Looking for speakers\u2026'));
        }
        s.zones.forEach(function (z, i) {
          var here = s.zone && s.zone.id === z.id;
          var busyWith = z.elsewhere && H.elsewhere ? H.elsewhere.zoneLine(z) : '';
          var b = el('button', 'hp-row hp-zone' + (here ? ' is-here' : '') + (busyWith ? ' is-busy' : ''));
          b.type = 'button';
          var ic = el('span', 'hp-zone-icon');
          ic.appendChild(S.icon('speaker', busyWith ? GOLD : (here ? TEAL : INK), 4));
          b.appendChild(ic);
          var text = el('div', 'hp-row-text');
          text.appendChild(el('b', null, z.name));
          var doing = z.playback === 'playing' ? (z.title ? 'Playing ' + z.title : 'Playing')
            : (z.playback === 'paused' ? (z.title ? 'Paused on ' + z.title : 'Paused') : 'Quiet');
          // Another app has it: that is what is heard there, not Homie's queue.
          text.appendChild(el('span', null, busyWith || dots([z.kind, doing])));
          b.appendChild(text);
          b.appendChild(el('span', 'hp-row-meta', here ? 'You are here' : (busyWith ? 'In use' : (z.listeners ? z.listeners + ' tuned in' : ''))));
          b.appendChild(el('span', 'hp-row-act', here ? 'Go back' : (busyWith ? 'Look' : 'Tune in')));
          b.addEventListener('click', function (e) {
            touched();
            if (ui.zoneCursor === i && e.target.classList.contains('hp-row-act')) chooseZone(i);
            else ui.zoneCursor = i;
            render();
          });
          zList.appendChild(b);
        });
        keys['zones.sel'] = null;
      }
      var mine = s.me.panel ? s.me.label : '';
      if (changed('zones.me', mine)) {
        setText(zMeName, mine);
        zMe.style.display = mine ? '' : 'none';
        keys['zones.sel'] = null;
      }
      if (ui.zoneCursor >= s.zones.length) ui.zoneCursor = Math.max(0, s.zones.length - 1);
      if (changed('zones.sel', ui.zoneCursor)) {
        for (var i = 0; i < zList.children.length; i++) zList.children[i].classList.toggle('is-sel', i === ui.zoneCursor);
        keepInView(zList, ui.zoneCursor);
        // Four rows fit. With more, say where the highlight is, because the
        // list scrolls without a scroll bar.
        var n = s.zones.length;
        // The count gives way to the panel's name: with four or fewer the
        // rows are all in view and can be counted.
        setText(zMeta, n > 4 ? (ui.zoneCursor + 1) + ' of ' + n : (mine ? '' : (n === 1 ? '1 speaker' : n + ' speakers')));
        zMeta.style.display = zMeta.textContent ? '' : 'none';
      }
    }

    /* Another app's music on this speaker: shown, never controlled. */
    function renderElsewhere(s) {
      var e = s.elsewhere;
      if (!e) return;
      var t = e.track;
      if (changed('else.art', t ? [t.id, t.image || '', t.title].join('|') : 'none')) {
        clear(oArt);
        if (t) oArt.appendChild(H.cover(t));
        else oArt.appendChild(S.icon('speaker', GOLD, 8));
        oArt.classList.toggle('is-blank', !t);
        H.tint(oArt, t);
      }
      setText(oChipZone, s.zone ? s.zone.name : '');
      setText(oTitle, e.app + (e.playback === 'paused' ? ' is paused here' : ' is playing here'));
      setText(oSong, t ? dots([t.title, t.artist]) : e.app + ' does not say what it is playing.');
      setText(oWhy, H.elsewhere.why(s));
      setText(oCost, H.elsewhere.cost(s));
      // Pressed, and the speaker is still waking.
      setText(oTake.firstChild, s.starting ? 'Starting\u2026' : 'Play from Homie instead');
    }

    function renderIdle(s) {
      var st = s.starting;
      setText(iHead.firstChild, st ? startTitle(s) : 'Pick something for ' + (s.zone ? s.zone.name : 'this speaker'));
      iDots.style.display = st ? '' : 'none';
      idle.classList.toggle('is-starting', !!st);
      if (changed('idle.picks', s.picks.map(function (p) { return p.id; }).join(','))) {
        clear(picksBox);
        if (!s.picks.length) {
          picksBox.appendChild(el('div', 'hp-empty', 'Nothing lined up yet. Press the knob to play, or add a song from a phone.'));
        }
        s.picks.forEach(function (p, i) {
          var b = el('button', 'hp-pick');
          b.type = 'button';
          b.appendChild(H.art(p.id + p.title));
          var text = el('div');
          text.appendChild(el('b', null, p.title));
          text.appendChild(el('span', null, p.note || ''));
          var badge = el('em', null, 'Starting');
          badge.appendChild(H.dots());
          text.appendChild(badge);
          b.appendChild(text);
          b.addEventListener('click', function () { touched(); ui.pickCursor = i; choosePick(i); render(); });
          picksBox.appendChild(b);
        });
        keys['idle.sel'] = null;
      }
      if (ui.pickCursor >= s.picks.length) ui.pickCursor = Math.max(0, s.picks.length - 1);
      var choosing = ui.listFor === 'idle' && !st;
      if (changed('idle.sel', (choosing ? ui.pickCursor : 'off') + '|' + startKey(s))) {
        var going = startingIndex(s, s.picks, 'pick', function (p) { return p.id; });
        for (var i = 0; i < picksBox.children.length; i++) {
          var tile = picksBox.children[i];
          if (!tile.classList.contains('hp-pick')) continue;
          tile.classList.toggle('is-sel', choosing && i === ui.pickCursor);
          tile.classList.toggle('is-starting', i === going);
          tile.classList.toggle('is-soft', !!st && i !== going);
        }
        if (choosing) keepInView(picksBox, ui.pickCursor);
        else if (going >= 0) keepInView(picksBox, going);
      }
    }

    function renderVolume(s) {
      var key = s.volume + '|' + s.outputVolume + '|' + s.ducked;
      if (!changed('vol', key)) return;
      var on = Math.round(s.outputVolume / 5), set = Math.round(s.volume / 5);
      for (var i = 0; i < 20; i++) {
        var cls = 'hp-seg';
        if (i < on) cls += ' is-on' + (i >= H.LOUD_AT / 5 ? ' is-loud' : '');
        else if (s.ducked && i < set) cls += ' is-ghost';
        if (segEls[i].className !== cls) segEls[i].className = cls;
      }
      vol.classList.toggle('is-ducked', s.ducked);
      vol.classList.toggle('is-loud', !s.ducked && s.volume >= H.LOUD_AT);
      setText(volNum, s.ducked ? 'Music lowered ' + s.volume + ' \u2192 ' + s.outputVolume : String(s.volume));
      if (keys['vol.seen']) {
        vol.classList.add('is-hot');
        clearTimeout(hotTimer);
        hotTimer = setTimeout(function () { vol.classList.remove('is-hot'); }, 1200);
      }
      keys['vol.seen'] = true;
    }

    /* What the hint line says. A pair is [lead, rest]: the lead is shown in
       a lit strip, and is only used while the knob is scrolling a list that
       somebody went into on purpose. */
    var HINTS = {
      now: 'Turn for volume \u00b7 press to pause \u00b7 back for speakers',
      nowPaused: 'Turn for volume \u00b7 press to play \u00b7 back for speakers',
      queue: 'Turn for volume \u00b7 press 2 to scroll this list',
      queueList: ['Knob scrolls the list', 'press to play \u00b7 back for volume'],
      idle: 'Turn for volume \u00b7 press to choose something',
      idleEmpty: 'Turn for volume \u00b7 press to play',
      idleList: ['Knob is choosing', 'press to play \u00b7 back for volume'],
      zones: ['Knob is choosing', 'press to tune in \u00b7 back to leave'],
      zonesFirst: 'Turn to choose \u00b7 press to tune in',
      listening: 'Say a song, an artist or a mood',
      thinking: 'Back to cancel',
      results: ['Knob is choosing', 'press to add \u00b7 back to cancel'],
      adding: 'Adding it to up next \u00b7 hang on',
      resultsNone: 'Hold search to try again \u00b7 back to leave',
      error: 'Hold search to try again \u00b7 back to leave',
      unavailable: 'Back to leave',
      starting: 'The speaker is waking up \u00b7 turn for volume',
      elsewhere: 'Turn for volume \u00b7 press to play from Homie',
      zonesBusy: ['Knob is choosing', 'in use \u00b7 a press only looks'],
      armed: ['Play stops the other music', 'back to leave it']
    };
    function hintKeyFor(s, scr) {
      if (scr === 'voice') {
        var v = s.voice;
        if (v.phase === 'error') return v.reason === 'unavailable' ? 'unavailable' : 'error';
        if (v.phase === 'results') return s.adding ? 'adding' : (v.results.length ? 'results' : 'resultsNone');
        return v.phase;
      }
      if (scr === 'zones') {
        var at = s.zones[ui.zoneCursor];
        if (at && at.elsewhere && !(s.zone && s.zone.id === at.id)) return 'zonesBusy';
        return s.zone ? 'zones' : 'zonesFirst';
      }
      if (scr === 'elsewhere') return 'elsewhere';
      if (s.starting && ui.listFor !== scr) return 'starting';
      if (take && take.armed() && !ui.listFor) return 'armed';
      if (scr === 'queue') return ui.listFor === 'queue' ? 'queueList' : 'queue';
      if (scr === 'idle') return ui.listFor === 'idle' ? 'idleList' : (s.picks.length ? 'idle' : 'idleEmpty');
      return s.playback === 'paused' ? 'nowPaused' : 'now';
    }

    function render() {
      var s = store.get();
      var scr = activeScreen(s);
      if (s.voice.phase !== 'results') ui.note = '';

      if (changed('screen', scr)) {
        Object.keys(screens).forEach(function (k) { screens[k].classList.toggle('is-on', k === scr); });
        clearInterval(howTimer);
        if (scr === 'idle') {
          var lit = 0;
          var light = function () { hows.forEach(function (h, i) { h.classList.toggle('is-lit', i === lit); }); lit = (lit + 1) % hows.length; };
          light();
          howTimer = setInterval(light, 4000);
        }
        if (scr !== 'voice') { clearInterval(meterTimer); keys['voice.body'] = null; }
        notifyUi();
      }

      tabs[0].classList.toggle('is-on', scr === 'now');
      tabs[1].classList.toggle('is-on', scr === 'queue');
      tabs[3].classList.toggle('is-on', scr === 'voice');
      tabs[3].classList.toggle('is-hot', scr === 'voice' && s.voice.phase === 'listening');
      top.classList.toggle('is-off', !s.zone);
      var can = voiceAbility();
      if (changed('voice.can', can.ok ? 'yes' : can.short)) {
        tabs[3].classList.toggle('is-unavailable', !can.ok);
        setText(talkSmall, can.ok ? 'hold and talk' : (can.short || 'not here'));
        hows[1].style.display = can.ok ? '' : 'none';   // the "hold button 4" tip
      }

      if (scr === 'now') renderNow(s);
      else if (scr === 'queue') renderQueue(s);
      else if (scr === 'voice') renderVoice(s);
      else if (scr === 'zones') renderZones(s);
      else if (scr === 'elsewhere') renderElsewhere(s);
      else renderIdle(s);

      renderVolume(s);
      // Leaving a screen by any route ends its list mode.
      if (ui.listFor && ui.listFor !== scr) ui.listFor = null;

      var h = HINTS[hintKeyFor(s, scr)] || '';
      var listHint = typeof h !== 'string';
      setText(hintLead, listHint ? h[0] : '');
      setText(hintRest, listHint ? h[1] : h);
      hint.classList.toggle('is-list', listHint);
      root.classList.toggle('is-listing', listHint);
      if (listHint) bottom.classList.remove('is-vol');   // the strip must be seen at once

      // Every input restarts the wait before the knob goes back to the volume.
      if (ui.rearm) { ui.rearm = false; armList(); }
    }

    /* ---------------------------------------------------------------- */
    /* Wire up                                                           */
    /* ---------------------------------------------------------------- */
    var unsubscribe = store.subscribe(function (s, prev) {
      // A song this panel did not add: point it out if the list is showing.
      var e = s.event;
      // Results have just arrived for this panel's search: the wait before
      // they close by themselves starts now, not when the button was let go.
      if (s.voice.phase === 'results' && prev.voice.phase !== 'results' && s.voice.owner === hub.id) ui.rearm = true;
      var fresh = !!e && (!prev.event || prev.event.seq !== e.seq);
      // Somebody has given this panel another name. Say it, on whatever
      // screen is up, so they can see which panel it was. Not when the name
      // only arrives because the hub has just been found again.
      if (s.me.panel && prev.me.panel === s.me.panel && s.connected && prev.connected && s.me.label !== prev.me.label) {
        if (saver && saver.active()) saver.wake();
        homie.say('This panel is now called ' + s.me.label + '.', 8000);
      }
      // What was starting has begun, or has given up.
      if (prev.starting && !s.starting) {
        if (ui.goNow !== null) {
          // A song from the queue: over to now playing once it is on. If it
          // never began, the list stays up to choose from again.
          var began = !(fresh && e.type === 'stalled') && playKey(s) !== ui.goNow;
          if (began) { ui.screen = 'now'; ui.cursor = 0; ui.listFor = null; }
          ui.goNow = null;
        }
        ui.chosen = null;
      }
      if (fresh) {
        if (e.type === 'added' && ui.add && (e.data.by || null) === (s.me.name || null)) {
          landed(s, e.data);
        } else if ((e.type === 'added' && e.data.by) || e.type === 'boost') {
          ui.newQid = e.data.qid;
          clearTimeout(newTimer);
          newTimer = setTimeout(function () { ui.newQid = null; render(); }, 6000);
        }
      }
      render();
    });
    var progressTimer = setInterval(function () {
      var s = store.get();
      if (activeScreen(s) === 'now') renderProgress(s);
    }, 1000);
    var stopInput = opts.input ? H.createInput(onInput, { wheelTarget: root }) : null;
    // The screensaver. Not while this panel is in the middle of a search.
    var saver = H.mountScreensaver ? H.mountScreensaver(root, hub, {
      companion: homie, idleMs: opts.saverMs,
      busy: function () { var v = store.get().voice; return v.phase !== 'off' && v.owner === hub.id; }
    }) : null;
    // Touches that are not button presses (dragging a list) count as activity too.
    root.addEventListener('pointerdown', function () { if (saver) saver.poke(); });
    // A long press on a touch screen must not open the browser's menu.
    root.addEventListener('contextmenu', function (e) { e.preventDefault(); });

    render();
    setCycling(true);

    return {
      /* For the demo harness and for tests. */
      input: onInput,
      show: function (screen) {
        touched();
        if (screen === 'zones') openZones();
        else ui.screen = screen === 'queue' ? 'queue' : 'now';
        render();
      },
      setCycling: setCycling,
      setCycleMs: function (ms) { opts.cycleMs = ms; if (ui.cycling) scheduleFlip(); },
      onUi: function (fn) { uiListeners.push(fn); notifyUi(); },
      screen: function () { return activeScreen(store.get()); },
      companion: homie,
      saver: saver,   // { active(), show(), wake(), poke(), setIdleMs(ms) } or null
      destroy: function () {
        unsubscribe();
        if (take) take.destroy();
        if (saver) saver.destroy();
        holds.destroy();
        stopPress();
        [cycleTimer, resumeTimer, hotTimer, newTimer, listTimer, popTimer, addTimer].forEach(clearTimeout);
        [howTimer, meterTimer, progressTimer].forEach(clearInterval);
        if (stopInput) stopInput();
      }
    };
  };
})(window.Homie = window.Homie || {});
