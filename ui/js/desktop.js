/*
 * The desktop layout: Homie in a laptop or desktop window, about 1024 to
 * 1920 wide, worked with a mouse and a keyboard.
 *
 *   var desk = H.mountDesktop(element, hub, { companion: homie });
 *
 * It does what the 800x480 panel does, laid out for the room a desktop has,
 * so nothing takes turns on the screen:
 *
 *   top       the search box and the microphone
 *   left      every speaker, with the one tuned in to marked, and Homie
 *   middle    now playing; the suggested picks when nothing is playing; the
 *             search results while somebody is searching
 *   right     up next
 *   bottom    previous, play or pause, skip, the track bar and the volume,
 *             always there whatever the middle is showing
 *
 * "Add a Car Thing", beside the name at the top, opens the guided flow that
 * turns a stock Car Thing into a panel over USB (setup.js). opts.setup true
 * opens it straight away; opts.installerBase says where the hub hands out
 * the installer.
 *
 * Same state, same sprites and same companion as the other screens. Views
 * never call the music system: everything goes through the hub object.
 *
 * Keyboard:
 *   space        play or pause
 *   arrow keys   volume (up and right louder, down and left softer)
 *   /            into the search box
 *   Escape       out of search, back to what is playing
 * Space and the arrows are left alone while somebody is typing in the search
 * box. A button that was clicked with the mouse does not keep the keyboard:
 * space after clicking skip still pauses.
 *
 * Search is typed, as on the phone, with the same hub calls: hub.search for
 * the results and hub.enqueue to add one. Where the browser allows a
 * microphone (hub.canVoice) the microphone button is hold-to-talk, as on the
 * panel; where it does not, the button is greyed with the reason on it.
 *
 * Like the other screens it answers a press at once (press.js), says
 * "Starting ..." while a speaker wakes, and follows an add from "Adding" to
 * the row in up next (adding.js).
 */
(function (H) {
  'use strict';

  var TEAL = '#45e6c8', INK = '#f5f2ff', DARK = '#10231f', GOLD = '#ffd76a', MUTED = '#b3acd0';
  var VOLUME_STEP = 2;   // one press of an arrow key, the same as a click of the panel's knob
  var SLIP_MS = 300;     // a press on the microphone shorter than this was not meant

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function button(cls, label) {
    var b = el('button', cls);
    b.type = 'button';
    if (label) { b.setAttribute('aria-label', label); b.title = label; }
    return b;
  }
  function setText(node, text) { if (node.textContent !== text) node.textContent = text; }
  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }
  function dots(parts) { return parts.filter(Boolean).join(' \u00b7 '); }
  function key(text) { return el('kbd', 'hd-key', text); }

  H.mountDesktop = function (root, hub, opts) {
    opts = opts || {};
    var S = H.sprites;
    var store = hub.store;
    var homie = opts.companion || H.createCompanion(hub, { kind: 'desktop' });
    var ui = {
      query: '',        // what is typed in the search box
      results: null,    // what the hub found for it, or null before it has answered
      searching: false,
      focused: false,   // the search box has the keyboard
      heard: '',        // what a voice search put in the search box
      chosen: null,     // what this screen pressed to start music: { kind: 'pick' | 'queue' | 'play', id }
      tuning: null,     // the speaker just asked for, until the hub says yes or no
      screens: false    // the list of screens the board can go on is open
    };
    var keys = {};      // last drawn value per region
    var searchTimer = null, tuneTimer = null, hotTimer = null;
    var holds = H.createHolds(store);
    var stopPress = H.pressFeedback(root);
    // Before this screen's own subscription, so render() sees what it found.
    var adds = H.createAddFlow(hub, { companion: homie, waiting: waiting, onChange: function () { render(); } });
    // A speaker busy with music Homie did not start (elsewhere.js), and the
    // board on a television (screens.js).
    var take = H.createTakeover(hub, { companion: homie, onChange: function () { render(); } });
    var screens = H.createScreens(hub, { companion: homie, onChange: function () { render(); } });

    root.classList.add('hd');
    clear(root);

    /* ---------------------------------------------------------------- */
    /* Build                                                             */
    /* ---------------------------------------------------------------- */

    /* ---- Top: search, the microphone, which speaker -------------------- */
    var top = el('header', 'hd-top');
    var brand = el('div', 'hd-brand');
    brand.appendChild(S.icon('house', TEAL, 3));
    brand.appendChild(el('b', null, 'Homie'));
    // The way in to turning a stock Car Thing into a panel (setup.js).
    var addBtn = button('hd-add', 'Turn a Spotify Car Thing into a Homie panel');
    addBtn.appendChild(S.icon('plus', TEAL, 2));
    addBtn.appendChild(el('span', null, 'Add a Car Thing'));
    brand.appendChild(addBtn);

    var field = el('div', 'hd-field');
    field.appendChild(S.icon('search', TEAL, 2));
    var input = el('input');
    input.type = 'search';
    input.setAttribute('aria-label', 'Search for a song');
    input.autocomplete = 'off';
    input.spellcheck = false;
    field.appendChild(input);
    var slashKey = key('/');
    slashKey.title = 'Press / to search';
    var leaveBtn = button('hd-leave', 'Leave search');
    leaveBtn.appendChild(key('Esc'));
    field.appendChild(slashKey); field.appendChild(leaveBtn);

    // Hold to talk. Greyed, with the reason, where voice cannot be offered.
    var mic = button('hd-mic');
    mic.appendChild(S.icon('mic', TEAL, 2));
    var micText = el('span');
    var micLabel = el('b'), micSmall = el('small');
    micText.appendChild(micLabel); micText.appendChild(micSmall);
    mic.appendChild(micText);

    var legend = el('div', 'hd-legend');
    [['Space', 'play or pause'], ['\u2191 \u2193', 'volume'], ['/', 'search']].forEach(function (k) {
      var item = el('span');
      item.appendChild(key(k[0]));
      item.appendChild(document.createTextNode(k[1]));
      legend.appendChild(item);
    });
    var tuned = el('div', 'hd-tuned');
    tuned.appendChild(S.icon('speaker', TEAL, 2));
    var tunedName = el('span');
    tuned.appendChild(tunedName);
    // The way in to putting the board on a television. Hidden on a hub
    // that has no screens to offer.
    var scrBtn = button('hd-topbtn', 'Put the board on a television or smart display');
    var scrWord = el('span', null, 'Screens');
    var scrCount = el('i');
    scrBtn.appendChild(scrWord); scrBtn.appendChild(scrCount);
    scrBtn.setAttribute('aria-haspopup', 'dialog');
    [brand, field, mic, legend, scrBtn, tuned].forEach(function (n) { top.appendChild(n); });

    /* ---- The board on a screen: a list that drops from the top bar -------- */
    var pop = el('div', 'hd-pop');
    pop.hidden = true;
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', 'The board on a screen');
    var popHead = el('div', 'hd-head');
    popHead.appendChild(el('h2', null, 'The board on a screen'));
    var popClose = button('hd-pill');
    popClose.appendChild(document.createTextNode('Close '));
    popClose.appendChild(key('Esc'));
    popHead.appendChild(popClose);
    var popNote = el('p', 'hd-pop-note');
    var popList = el('div', 'hd-list hd-screens');
    var popFoot = el('p', 'hd-pop-foot', 'Putting the board up takes about seven seconds. A screen that is busy with something else is left alone: Homie never takes a screen over. A display that is also the speaker playing the music cannot show the board at the same time.');
    [popHead, popNote, popList, popFoot].forEach(function (n) { pop.appendChild(n); });

    /* ---- Left: the speakers, and Homie --------------------------------- */
    var side = el('aside', 'hd-side');
    var zHead = el('div', 'hd-head');
    zHead.appendChild(el('h2', null, 'Speakers'));
    var zMeta = el('span');
    zHead.appendChild(zMeta);
    var zList = el('div', 'hd-list hd-zones');
    var corner = el('div', 'hd-homie');
    var say = el('div', 'hd-say');
    var bubble = el('div', 'hd-bubble');
    bubble.setAttribute('aria-live', 'polite');
    say.appendChild(bubble);
    var who = el('div', 'hd-who');
    var whoName = el('b'), whoDid = el('span');
    who.appendChild(whoName); who.appendChild(whoDid);
    var canvas = el('canvas');
    corner.appendChild(say); corner.appendChild(who); corner.appendChild(canvas);
    side.appendChild(zHead); side.appendChild(zList); side.appendChild(corner);

    /* ---- Middle ----------------------------------------------------------- */
    var main = el('main', 'hd-main');

    // No speaker chosen yet
    var untuned = el('section', 'hd-view hd-untuned');
    untuned.appendChild(el('h2', null, 'Tune in to a speaker'));
    var untunedText = el('p');
    untuned.appendChild(untunedText);

    // Now playing
    var now = el('section', 'hd-view hd-now');
    var nowRow = el('div', 'hd-now-row');
    var art = el('div', 'hd-art');
    var info = el('div', 'hd-info');
    var chips = el('div', 'hd-chips');
    var chipZone = el('span', 'hd-chip is-teal');
    var chipSource = el('span', 'hd-chip');
    var chipLive = el('span', 'hd-chip is-live', 'Live');
    var chipState = el('span', 'hd-chip is-gold');
    [chipZone, chipSource, chipLive, chipState].forEach(function (c) { chips.appendChild(c); });
    var title = el('div', 'hd-title');
    var artist = el('div', 'hd-artist');
    var album = el('div', 'hd-album');
    [chips, title, artist, album].forEach(function (n) { info.appendChild(n); });
    nowRow.appendChild(art); nowRow.appendChild(info);
    now.appendChild(nowRow);

    // Nothing playing: things to start from
    var idle = el('section', 'hd-view hd-idle');
    var iHead = el('div', 'hd-head is-big');
    var iTitle = el('h2');
    var iDots = H.dots();
    iHead.appendChild(iTitle); iHead.appendChild(iDots);
    var picksBox = el('div', 'hd-picks');
    var howto = el('div', 'hd-howto');
    function how(icon, parts) {
      var d = el('div', 'hd-how');
      d.appendChild(S.icon(icon, GOLD, 2));
      var text = el('div');
      parts.forEach(function (p) { text.appendChild(typeof p === 'string' ? document.createTextNode(p) : p); });
      d.appendChild(text);
      howto.appendChild(d);
      return d;
    }
    how('search', ['Press ', key('/'), ' and type a song, an artist or a mood.']);
    var howVoice = how('mic', ['Or hold the microphone button and say it.']);
    how('play', [key('Space'), ' plays and pauses. The arrow keys change the volume.']);
    how('phone', ['Anyone can add songs from their phone.']);
    idle.appendChild(iHead); idle.appendChild(picksBox); idle.appendChild(howto);

    // Search results, typed or spoken
    var search = el('section', 'hd-view hd-search');
    var sHead = el('div', 'hd-head is-big');
    var sTitle = el('h2');
    var sBack = button('hd-pill');
    sBack.appendChild(document.createTextNode('Back to the music '));
    sBack.appendChild(key('Esc'));
    sHead.appendChild(sTitle); sHead.appendChild(sBack);
    var results = el('div', 'hd-list hd-results');
    search.appendChild(sHead); search.appendChild(results);

    // The speaker is busy with music Homie did not start
    var other = el('section', 'hd-view hd-now hd-else');
    var oRow = el('div', 'hd-now-row');
    var oArt = el('div', 'hd-art');
    var oInfo = el('div', 'hd-info');
    var oChips = el('div', 'hd-chips');
    var oChipZone = el('span', 'hd-chip is-teal');
    var oChipNot = el('span', 'hd-chip is-gold', 'Not Homie\u2019s music');
    var oChipState = el('span', 'hd-chip', 'Paused');
    [oChipZone, oChipNot, oChipState].forEach(function (c) { oChips.appendChild(c); });
    var oTitle = el('div', 'hd-title');
    var oSong = el('div', 'hd-artist');
    var oWhy = el('p', 'hd-else-why');
    var oActs = el('div', 'hd-else-acts');
    var oTake = button('hd-pill is-solid');
    oTake.textContent = 'Play from Homie instead';
    var oCost = el('span');
    oActs.appendChild(oTake); oActs.appendChild(oCost);
    var oOr = el('p', 'hd-else-or', 'Or pick another speaker from the list on the left. The volume below still works on this one.');
    [oChips, oTitle, oSong, oWhy, oActs, oOr].forEach(function (n) { oInfo.appendChild(n); });
    oRow.appendChild(oArt); oRow.appendChild(oInfo);
    other.appendChild(oRow);
    oTake.addEventListener('click', function () { playFromHomie(); });

    // The card has been put aside to choose something, and nothing has been
    // started yet. Also shown over a search made while the speaker is busy.
    var over = el('div', 'hd-over');
    over.hidden = true;
    var overText = el('span');
    var overBtn = button('hd-pill');
    over.appendChild(overText); over.appendChild(overBtn);
    overBtn.addEventListener('click', function () { take.disarm(); });

    [untuned, now, idle, search, other].forEach(function (n) { main.appendChild(n); });
    main.appendChild(over);
    var views = { untuned: untuned, now: now, idle: idle, search: search, elsewhere: other };

    /* ---- Right: up next --------------------------------------------------- */
    var queue = el('aside', 'hd-queue');
    var qHead = el('div', 'hd-head');
    qHead.appendChild(el('h2', null, 'Up next'));
    var qMeta = el('span');
    qHead.appendChild(qMeta);
    var qList = el('div', 'hd-list');
    // Shown while another app has the speaker: this list is not what is heard.
    var qNote = el('div', 'hd-queue-note');
    qNote.hidden = true;
    queue.appendChild(qHead); queue.appendChild(qNote); queue.appendChild(qList);

    /* ---- Bottom: the controls --------------------------------------------- */
    var bar = el('footer', 'hd-bar');
    var mini = el('div', 'hd-mini');
    var miniArt = el('div', 'hd-mini-art');
    var miniText = el('div', 'hd-mini-text');
    var miniTitle = el('b'), miniArtist = el('span');
    miniText.appendChild(miniTitle); miniText.appendChild(miniArtist);
    mini.appendChild(miniArt); mini.appendChild(miniText);

    var transport = el('div', 'hd-transport');
    var bPrev = button('hd-btn', 'Previous song'); bPrev.appendChild(S.icon('prev', INK, 3));
    var bPlay = button('hd-btn is-main', 'Play or pause (space)');
    var bNext = button('hd-btn', 'Skip to the next song'); bNext.appendChild(S.icon('next', INK, 3));
    transport.appendChild(bPrev); transport.appendChild(bPlay); transport.appendChild(bNext);

    var track = el('div', 'hd-track');
    var tElapsed = el('span', 'hd-time');
    var tBar = el('div', 'hd-progress'), tFill = el('i');
    tBar.appendChild(tFill);
    var tLeft = el('span', 'hd-time is-left');
    // A live stream has no length: a marker takes the place of the bar.
    var liveRow = el('div', 'hd-live'), liveOn = el('span');
    liveRow.appendChild(el('b', null, 'Live'));
    liveRow.appendChild(liveOn);
    // Something has been asked for and the speaker is still waking.
    var startRow = el('div', 'hd-starting'), startWhat = el('span');
    startRow.appendChild(el('b', null, 'Starting'));
    startRow.appendChild(startWhat);
    startRow.appendChild(H.dots());
    [tElapsed, tBar, tLeft, liveRow, startRow].forEach(function (n) { track.appendChild(n); });

    var vol = el('div', 'hd-vol');
    vol.title = 'Volume (arrow keys)';
    vol.appendChild(S.icon('vol', INK, 3));
    var range = el('input', 'hd-range');
    range.type = 'range';
    range.min = '0'; range.max = '100'; range.step = '1';
    range.setAttribute('aria-label', 'Volume');
    var volNum = el('span', 'hd-volnum');
    var volNote = el('div', 'hd-vol-note');
    vol.appendChild(range); vol.appendChild(volNum); vol.appendChild(volNote);

    [mini, transport, track, vol].forEach(function (n) { bar.appendChild(n); });
    [top, side, main, queue, bar, pop].forEach(function (n) { root.appendChild(n); });

    /* ---- Homie ------------------------------------------------------------- */
    var player = homie.attach(canvas, { scale: 4 });
    homie.onChange(function (h) {
      setText(bubble, h.line);
      who.classList.toggle('is-on', !!h.who);
      if (h.who) { setText(whoName, h.who.name); setText(whoDid, ' ' + h.who.did); }
    });
    /* He is as big as the window has room for. */
    function sizeHomie() {
      var h = root.clientHeight || window.innerHeight;
      var w = root.clientWidth || window.innerWidth;
      player.setScale(h < 720 ? 3 : (h >= 1000 && w >= 1600 ? 5 : 4));
    }
    sizeHomie();
    window.addEventListener('resize', sizeHomie);

    /* ---------------------------------------------------------------- */
    /* What is showing                                                   */
    /* ---------------------------------------------------------------- */
    function voiceAbility() { return hub.canVoice ? hub.canVoice() : { ok: true }; }
    /* Somebody else's voice search lowers the music here too, but only the
       screen that started it shows the search. */
    function myVoice(s) { return s.voice.phase !== 'off' && s.voice.owner === hub.id ? s.voice : null; }
    function inSearch(s) { return ui.focused || !!ui.query.trim() || !!myVoice(s); }
    function viewFor(s) {
      if (!s.zone) return 'untuned';
      if (inSearch(s)) return 'search';
      // Another app has the speaker: say so, until something of Homie's starts.
      if (take.blocked()) return 'elsewhere';
      if (s.playback === 'stopped') return 'idle';
      return 'now';
    }

    /* ---------------------------------------------------------------- */
    /* Actions                                                           */
    /* ---------------------------------------------------------------- */
    /* A second press while something is starting does not start something
       else, but it is not met with silence either. */
    function waiting() {
      if (!store.get().starting) return false;
      homie.say('Hang on. The speaker is waking up.', 2500, true);
      return true;
    }
    /* Each press that starts music is marked before the hub has heard of it.
       The real hub client sets state.starting in the same breath; the mock,
       which starts at once unless told to be slow, is already playing. */
    function start(chosen, send) {
      if (waiting()) return;
      ui.chosen = chosen;
      send();
      if (!store.get().starting) ui.chosen = null;
      render();
    }
    /* Play on a speaker another app is using: Homie takes it over. With
       nothing of Homie's to carry on with, the card steps aside so that
       something can be chosen. */
    function playFromHomie() {
      var s = store.get();
      if (s.playback !== 'stopped' || s.queue.length) { start({ kind: 'play' }, function () { hub.play(); }); return; }
      take.arm();
    }
    function pressPlay() {
      var s = store.get();
      if (!s.zone) return;
      if (take.blocked()) { playFromHomie(); return; }
      if (s.playback === 'playing') {
        if (waiting()) return;
        holds.hold(bPlay);
        hub.pause();
        return;
      }
      start({ kind: 'play' }, function () { hub.play(); });
    }
    function skip(dir) {
      var s = store.get();
      if (!s.zone || waiting() || s.playback === 'stopped') return;
      // Lit until the song changes; Homie dashes now, not when the hub says so.
      holds.hold(dir > 0 ? bNext : bPrev, 2500);
      if (homie.anticipate) homie.anticipate('skip', { dir: dir });
      if (dir > 0) hub.next(); else hub.previous();
    }
    function nudge(dir) {
      if (!store.get().zone) return;
      hub.nudgeVolume(dir * VOLUME_STEP);
    }
    function tune(z) {
      var s = store.get();
      if (s.zone && s.zone.id === z.id) return;
      ui.tuning = z.id;
      clearTimeout(tuneTimer);
      tuneTimer = setTimeout(function () { ui.tuning = null; render(); }, 5000);
      hub.tuneIn(z.id);
      render();
    }

    bPrev.addEventListener('click', function () { skip(-1); });
    bNext.addEventListener('click', function () { skip(1); });
    bPlay.addEventListener('click', pressPlay);

    /* The slider shows the new level at once; the hub client sends it on. */
    var sliding = false;
    range.addEventListener('pointerdown', function () { sliding = true; });
    range.addEventListener('input', function () { hub.setVolume(Number(range.value)); });
    // Let go of the mouse: the arrow keys go back to being this screen's.
    function endSlide() {
      if (!sliding) return;
      sliding = false;
      range.blur();
      render();
    }
    ['change', 'pointerup', 'pointercancel'].forEach(function (ev) { range.addEventListener(ev, endSlide); });
    vol.addEventListener('wheel', function (e) {
      if (!e.deltaY && !e.deltaX) return;
      e.preventDefault();
      // Rolling the wheel away from you, or to the right, is louder.
      nudge((e.deltaY ? -e.deltaY : e.deltaX) > 0 ? 1 : -1);
    }, { passive: false });

    /* ---- Search: typed --------------------------------------------------- */
    function runSearch() {
      clearTimeout(searchTimer);
      var asked = ui.query;
      if (!asked.trim()) return;
      hub.search(asked, function (found) {
        if (asked !== ui.query) return; // they kept typing
        ui.results = found;
        ui.searching = false;
        render();
      });
    }
    function forget() {
      clearTimeout(searchTimer);
      input.value = '';
      ui.query = '';
      ui.heard = '';
      ui.results = null;
      ui.searching = false;
      adds.clearNote();
    }
    /* Out of search, back to what is playing. */
    function leaveSearch() {
      micDown = 0;
      if (myVoice(store.get())) hub.voiceCancel();
      forget();
      input.blur();
      ui.focused = false;
      render();
    }
    input.addEventListener('focus', function () { ui.focused = true; render(); });
    input.addEventListener('blur', function () { ui.focused = false; render(); });
    input.addEventListener('input', function () {
      if (myVoice(store.get())) hub.voiceCancel();   // typing takes over from a voice search
      ui.query = input.value;
      ui.heard = '';
      adds.clearNote();
      clearTimeout(searchTimer);
      if (!ui.query.trim()) { ui.results = null; ui.searching = false; render(); return; }
      ui.searching = true;
      render();
      searchTimer = setTimeout(runSearch, 250);
    });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && ui.searching) runSearch();   // no need to wait for the pause in typing
    });
    leaveBtn.addEventListener('click', leaveSearch);
    sBack.addEventListener('click', leaveSearch);
    // The whole box is the way in, not only the words in it.
    field.addEventListener('mousedown', function (e) {
      if (e.target === input || leaveBtn.contains(e.target) || input.disabled) return;
      e.preventDefault();
      input.focus();
    });

    /* ---- Search: spoken -------------------------------------------------- */
    var micDown = 0;
    var talkedAt = 0;   // when the microphone button last asked the hub to listen
    mic.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      var s = store.get();
      if (!s.zone) return;
      var can = voiceAbility();
      if (!can.ok) { homie.say(noVoice(can).reason); return; }
      if (mic.setPointerCapture && e.pointerId != null) { try { mic.setPointerCapture(e.pointerId); } catch (x) { /* fine */ } }
      if (s.voice.phase === 'listening') return;   // already listening, to this screen or another
      micDown = talkedAt = Date.now();
      forget();
      input.blur();
      hub.voiceStart();
    });
    ['pointerup', 'pointercancel'].forEach(function (ev) {
      mic.addEventListener(ev, function () {
        if (!micDown) return;
        var held = Date.now() - micDown;
        micDown = 0;
        if (held < SLIP_MS) { hub.voiceCancel(); homie.say('Hold the microphone down while you talk.', 3500); }
        else hub.voiceStop();
      });
    });
    mic.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    /* Why there is no voice search: a sentence, and a few words for the
       button. A desktop browser only hands the microphone to a page it
       considers secure, which is the usual reason here, so say that when it
       is the case and the hub itself could listen. */
    function noVoice(can) {
      // 'not set up yet' is the hub having nothing to listen with: https would not help.
      if (window.isSecureContext === false && H.canRecord && !H.canRecord() && can.short !== 'not set up yet') {
        return { reason: 'The browser only lets a page use the microphone on an https address.', short: 'needs an https address' };
      }
      return { reason: can.reason || "Homie can't hear on this screen.", short: can.short || 'not here' };
    }

    /* ---- Add a Car Thing --------------------------------------------------- */
    /* The guided flow covers this screen while it is open and has the
       keyboard to itself. With no USB engine (a browser too old to read it)
       the flow still opens, and says which browser to use instead. */
    var setup = H.mountSetup
      ? H.mountSetup(root, { flasher: opts.flasher || H.flasher, base: opts.installerBase || '/homie/firmware/installer/' })
      : null;
    addBtn.hidden = !setup;
    addBtn.addEventListener('click', function () { if (setup) setup.open(); });

    /* ---- The board on a screen --------------------------------------------- */
    function openScreens(on) {
      ui.screens = !!on && screens.offered();
      keys.screens = null;
      render();
      if (ui.screens) popClose.focus();
    }
    scrBtn.addEventListener('click', function () { openScreens(!ui.screens); });
    popClose.addEventListener('click', function () { openScreens(false); });
    function outsideScreens(e) {
      if (ui.screens && !pop.contains(e.target) && !scrBtn.contains(e.target)) openScreens(false);
    }
    document.addEventListener('pointerdown', outsideScreens);
    function screenRow(d, s) {
      var job = screens.job(d.id);
      var st = screens.status(d, s);
      var r = el('div', 'hd-screen' + (d.showing ? ' is-on' : '') + (st.tone ? ' is-' + st.tone : ''));
      var text = el('div', 'hd-row-text');
      text.appendChild(el('b', null, d.name));
      var line = el('span', null, st.text);
      if (st.tone === 'bad') line.setAttribute('role', 'status');
      text.appendChild(line);
      r.appendChild(text);
      if (job) {
        r.appendChild(waitingPill('hd-pill', job.what === 'show' ? 'Putting it up' : 'Taking it off'));
        return r;
      }
      var mine = s.zone ? s.zone.id : null;
      if (d.showing && mine && d.showing.zone !== mine) {
        var follow = button('hd-pill', 'Have the board on ' + d.name + ' follow ' + s.zone.name);
        follow.textContent = 'Follow ' + s.zone.name;
        follow.addEventListener('click', function () { screens.show(d.id, mine); });
        r.appendChild(follow);
      }
      var b = button('hd-pill' + (d.showing ? '' : ' is-solid'), (d.showing ? 'Take the board off ' : 'Show the board on ') + d.name);
      b.textContent = d.showing ? 'Take it off' : 'Show the board';
      b.addEventListener('click', function () {
        if (d.showing) { screens.stop(d.id); return; }
        if (!mine) { homie.say('Tune in to a speaker first, so the board knows which music to show.', 4500); return; }
        screens.show(d.id, mine);
      });
      r.appendChild(b);
      return r;
    }
    function renderScreens(s) {
      var offered = screens.offered();
      var n = screens.count();
      scrBtn.hidden = !offered;
      if (!offered && ui.screens) ui.screens = false;
      scrBtn.classList.toggle('is-on', n > 0 || ui.screens);
      setText(scrCount, n ? String(n) : '');
      scrBtn.title = n ? 'The board is on ' + n + (n === 1 ? ' screen' : ' screens') : 'Put the board on a television or smart display';
      scrBtn.setAttribute('aria-expanded', ui.screens ? 'true' : 'false');
      pop.hidden = !ui.screens;
      if (!ui.screens) return;
      setText(popNote, 'The board shows what is playing, what is up next and Homie, big enough to read across a room. ' +
        (s.zone ? 'It will follow ' + s.zone.name + ', the speaker you are tuned in to.' : 'Tune in to a speaker first, so it knows which music to show.'));
      if (!changed('screens', screens.key() + '|' + (s.zone ? s.zone.id : ''))) return;
      // Keep the keyboard where it was when the rows are drawn again.
      var had = document.activeElement && popList.contains(document.activeElement)
        ? Array.prototype.indexOf.call(popList.querySelectorAll('button'), document.activeElement) : -1;
      clear(popList);
      screens.list().forEach(function (d) { popList.appendChild(screenRow(d, s)); });
      if (had >= 0) {
        var again = popList.querySelectorAll('button');
        (again[Math.min(had, again.length - 1)] || popClose).focus();
      }
    }

    /* ---- Keyboard --------------------------------------------------------- */
    function onKey(e) {
      if (setup && setup.isOpen()) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (ui.screens && e.key === 'Escape') { e.preventDefault(); openScreens(false); scrBtn.focus(); return; }
      var t = e.target;
      var typing = t === input || (t && t.isContentEditable) ||
        (t && (t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || (t.tagName === 'INPUT' && t !== range)));
      var s = store.get();
      if (e.key === 'Escape') {
        if (inSearch(s) || t === input) { e.preventDefault(); leaveSearch(); }
        else if (t && t.blur && root.contains(t)) t.blur();
        return;
      }
      if (typing) return;   // space and the arrows belong to whoever is typing
      if (e.key === '/') {
        if (!s.zone) return;
        e.preventDefault();
        input.focus();
        input.select();
      } else if (e.key === ' ' || e.code === 'Space') {
        // A button reached with the Tab key keeps its own space bar.
        if (t && (t.tagName === 'BUTTON' || t.tagName === 'A')) return;
        e.preventDefault();
        if (e.repeat) return;
        H.flash(bPlay);
        pressPlay();
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
        e.preventDefault();
        nudge(1);
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
        e.preventDefault();
        nudge(-1);
      }
    }
    document.addEventListener('keydown', onKey);
    /* A button clicked with the mouse gives the keyboard back, so space is
       play or pause again and not "that button once more". A click made
       from the keyboard (detail 0) keeps its focus. */
    function giveBackKeys(e) {
      if (!e.detail) return;
      var a = document.activeElement;
      if (a && a.tagName === 'BUTTON' && root.contains(a)) a.blur();
    }
    root.addEventListener('click', giveBackKeys);

    /* ---------------------------------------------------------------- */
    /* Render                                                            */
    /* ---------------------------------------------------------------- */
    function changed(name, value) {
      if (keys[name] === value) return false;
      keys[name] = value;
      return true;
    }

    /* A list row: cover, two lines of words, then whatever goes on the right. */
    function row(t, sub, extras) {
      var r = el('div', 'hd-row');
      r.appendChild(H.cover(t));
      var text = el('div', 'hd-row-text');
      var name = el('b', null, t.title);
      name.title = t.title || '';
      text.appendChild(name);
      text.appendChild(el('span', null, sub));
      r.appendChild(text);
      (extras || []).forEach(function (x) { if (x) r.appendChild(x); });
      return r;
    }
    function keepInView(list, node) {
      if (!node) return;
      var topY = node.offsetTop - list.offsetTop, bottomY = topY + node.offsetHeight;
      if (topY < list.scrollTop) list.scrollTop = topY;
      else if (bottomY > list.scrollTop + list.clientHeight) list.scrollTop = bottomY - list.clientHeight;
    }
    function waitingPill(cls, word) {
      var p = el('span', cls + ' is-waiting');
      p.appendChild(document.createTextNode(word));
      p.appendChild(H.dots());
      return p;
    }

    /* Which of a list of things is the one starting: the one this screen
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

    function renderTop(s, view) {
      var isTuned = !!s.zone;
      var can = voiceAbility();
      var v = myVoice(s);
      var live = !!v && v.phase === 'listening';
      setText(tunedName, !s.connected ? 'Looking for the hub\u2026' : (isTuned ? s.zone.name : 'Not tuned in'));
      tuned.classList.toggle('is-off', !isTuned || !s.connected);
      tuned.title = isTuned ? 'Tuned in to ' + s.zone.name : 'Pick a speaker from the list';

      if (changed('field', isTuned + '|' + can.ok)) {
        input.disabled = !isTuned;
        input.placeholder = isTuned ? 'Search for a song, an artist or a mood' : 'Tune in to a speaker to search';
      }
      field.classList.toggle('is-on', view === 'search');
      slashKey.hidden = view === 'search' || !isTuned;
      leaveBtn.hidden = view !== 'search';

      var off = can.ok ? null : noVoice(can);
      if (changed('mic', isTuned + '|' + (off ? off.short : 'yes') + '|' + live)) {
        mic.classList.toggle('is-unavailable', !can.ok || !isTuned);
        mic.classList.toggle('is-live', live);
        setText(micLabel, live ? 'Listening' : (can.ok ? 'Hold to talk' : 'Voice search is off'));
        setText(micSmall, live ? 'let go when you have said it' : (off ? off.short : 'and say what you want to hear'));
        var why = off ? off.reason : 'Hold this down and say a song, an artist or a mood';
        mic.title = why;
        mic.setAttribute('aria-label', why);
        mic.setAttribute('aria-disabled', can.ok && isTuned ? 'false' : 'true');
        howVoice.style.display = can.ok ? '' : 'none';
      }
    }

    function renderZones(s) {
      var here = s.zone ? s.zone.id : '';
      if (ui.tuning && ui.tuning === here) { ui.tuning = null; clearTimeout(tuneTimer); }
      var zKey = s.zones.map(function (z) { return z.id + z.name + z.playback + z.title + z.listeners + H.elsewhere.zoneLine(z); }).join('|');
      if (!changed('zones', zKey + '|' + here + '|' + s.connected + '|' + ui.tuning)) return;
      var keep = zList.scrollTop;
      clear(zList);
      setText(zMeta, s.zones.length ? String(s.zones.length) : '');
      if (!s.zones.length) {
        zList.appendChild(el('div', 'hd-empty', s.connected
          ? 'No speakers to show yet. They will appear here when the music system has some.'
          : 'Looking for speakers\u2026'));
      }
      var hereRow = null;
      s.zones.forEach(function (z) {
        var isHere = here === z.id;
        var asked = ui.tuning === z.id;
        var busyWith = H.elsewhere.zoneLine(z);
        var b = button('hd-zone' + (isHere ? ' is-here' : '') + (asked ? ' is-asked' : '') + (busyWith ? ' is-busy' : ''));
        b.appendChild(S.icon('speaker', busyWith ? GOLD : (isHere ? TEAL : MUTED), 3));
        var text = el('div', 'hd-row-text');
        text.appendChild(el('b', null, z.name));
        var doing = z.playback === 'playing' ? (z.title ? 'Playing ' + z.title : 'Playing')
          : (z.playback === 'paused' ? (z.title ? 'Paused on ' + z.title : 'Paused') : 'Quiet');
        // Another app has it: that is what is heard there, not Homie's queue.
        if (busyWith) doing = busyWith;
        // The row this screen is on has its marker to fit in as well.
        text.appendChild(el('span', null, isHere || busyWith ? doing : dots([z.kind, doing])));
        b.appendChild(text);
        if (asked) b.appendChild(waitingPill('hd-pill', 'Tuning in'));
        else b.appendChild(el('span', 'hd-pill' + (isHere ? ' is-solid' : ''), isHere ? 'Tuned in' : 'Tune in'));
        b.title = dots([z.name, z.kind, doing, z.listeners ? z.listeners + ' tuned in' : '']) +
          (busyWith ? '. ' + H.elsewhere.LIST_NOTE : '');
        if (isHere) { b.setAttribute('aria-current', 'true'); hereRow = b; }
        b.addEventListener('click', function () { tune(z); });
        zList.appendChild(b);
      });
      if (s.zones.some(function (z) { return !!z.elsewhere; })) zList.appendChild(el('div', 'hd-zones-note', H.elsewhere.LIST_NOTE));
      zList.scrollTop = keep;
      // The speaker this screen is on should not be hidden down the list.
      if (hereRow && changed('zones.shown', here)) keepInView(zList, hereRow);
    }

    function renderNow(s) {
      var t = s.track;
      if (!t) return;
      // Redrawn whenever anything about the song changes, not only its id,
      // so the screen can never show one song while Homie talks about another.
      if (changed('now.art', [t.id, t.image || '', t.title, t.artist, t.album].join('|'))) {
        clear(art);
        art.appendChild(H.cover(t));
        H.tint(art, t);
      }
      setText(title, t.title || '');
      title.title = t.title || '';
      setText(artist, t.artist || '');
      setText(album, t.album || '');
      setText(chipZone, s.zone ? s.zone.name : '');
      setText(chipSource, t.source || '');
      chipSource.style.display = t.source ? '' : 'none';
      chipLive.style.display = t.live === true ? '' : 'none';
      var paused = s.playback === 'paused', st = !!s.starting;
      chipState.style.display = paused || st ? '' : 'none';
      setText(chipState, st ? 'Starting' : 'Paused');
    }

    /* Another app's music on this speaker: shown, never controlled. */
    function renderElsewhere(s) {
      var e = s.elsewhere;
      if (!e) return;
      var t = e.track;
      if (changed('else.art', t ? [t.id, t.image || '', t.title, t.artist].join('|') : 'none:' + e.app)) {
        clear(oArt);
        if (t) oArt.appendChild(H.cover(t));
        else oArt.appendChild(S.icon('speaker', GOLD, 8));
        oArt.classList.toggle('is-blank', !t);
        H.tint(oArt, t);
      }
      setText(oChipZone, s.zone ? s.zone.name : '');
      oChipState.style.display = e.playback === 'paused' ? '' : 'none';
      setText(oTitle, H.elsewhere.headline(s));
      setText(oSong, t ? dots([t.title, t.artist]) : e.app + ' does not say what it is playing.');
      setText(oWhy, H.elsewhere.why(s));
      setText(oCost, H.elsewhere.cost(s));
      // Pressed, and the speaker is still waking.
      oTake.classList.toggle('is-waiting', !!s.starting);
      setText(oTake, s.starting ? 'Starting\u2026' : 'Play from Homie instead');
    }
    /* The strip over the middle while the card is put aside, or while
       somebody searches on a busy speaker. */
    function renderOver(s, view) {
      var e = take.busy();
      var show = !!e && (take.armed() || view === 'search');
      over.hidden = !show;
      main.classList.toggle('has-over', show);
      if (!show) return;
      over.classList.toggle('is-armed', take.armed());
      setText(overText, take.armed()
        ? e.app + ' is still on ' + s.zone.name + '. Pressing play, or starting anything else here, stops it.'
        : e.app + ' is playing on ' + s.zone.name + '. Playing something from Homie here stops it.');
      overBtn.hidden = !take.armed();
      setText(overBtn, 'Leave it alone');
    }

    function renderIdle(s) {
      var st = s.starting;
      setText(iTitle, st ? 'Starting ' + (st.title || 'the music') : 'Pick something for ' + (s.zone ? s.zone.name : 'this speaker'));
      iDots.style.display = st ? '' : 'none';
      idle.classList.toggle('is-starting', !!st);
      if (changed('idle.picks', s.picks.map(function (p) { return p.id + p.title; }).join(',') + '|' + (s.queue[0] ? s.queue[0].title : ''))) {
        clear(picksBox);
        if (!s.picks.length) {
          picksBox.appendChild(el('div', 'hd-empty', s.queue.length
            ? 'Nothing lined up to pick from. Press play to start with ' + s.queue[0].title + ', or search for a song.'
            : 'Nothing lined up yet. Search for a song to get things going.'));
        }
        s.picks.forEach(function (p) {
          var b = button('hd-pick');
          b.appendChild(H.art(p.id + p.title));
          var text = el('div');
          text.appendChild(el('b', null, p.title));
          text.appendChild(el('span', null, p.note || ''));
          var badge = el('em', null, 'Starting');
          badge.appendChild(H.dots());
          text.appendChild(badge);
          b.appendChild(text);
          b.addEventListener('click', function () {
            start({ kind: 'pick', id: p.id }, function () { hub.playPick(p.id); });
          });
          picksBox.appendChild(b);
        });
        keys['idle.sel'] = null;
      }
      if (changed('idle.sel', startKey(s))) {
        var going = startingIndex(s, s.picks, 'pick', function (p) { return p.id; });
        for (var i = 0; i < picksBox.children.length; i++) {
          var tile = picksBox.children[i];
          if (!tile.classList.contains('hd-pick')) continue;
          tile.classList.toggle('is-starting', i === going);
          tile.classList.toggle('is-soft', !!st && i !== going);
        }
      }
    }

    /* ---- Up next ----------------------------------------------------------- */
    function renderQueue(s) {
      var st = s.starting;
      // A song this screen added is on its way to this list. On a quiet
      // speaker it is played instead, and "Starting ..." says so.
      var landing = s.zone && s.playback !== 'stopped' && !st ? adds.landing() : '';
      var ids = s.queue.map(function (t) { return t.qid + ':' + (t.votes || 0); }).join(',');
      var total = s.queue.reduce(function (n, t) { return n + (t.duration || 0); }, 0);
      setText(qMeta, !s.zone ? '' : dots([
        s.queue.length + (s.queue.length === 1 ? ' song' : ' songs'),
        total ? Math.round(total / 60) + ' min' : ''
      ]));
      var theirs = take.busy();
      qNote.hidden = !theirs;
      if (theirs) setText(qNote, 'Homie\u2019s own list for this speaker. ' + theirs.app + ' is what is playing.');
      if (!changed('queue', ids + '|' + adds.newQid() + '|' + landing + '|' + startKey(s) + '|' + (s.zone ? s.zone.id : ''))) return;
      var keep = qList.scrollTop;
      clear(qList);
      if (!s.queue.length && !landing) {
        qList.appendChild(el('div', 'hd-empty', s.zone
          ? 'Nothing queued yet. Search for a song to add one.'
          : 'Up next shows here once you have tuned in to a speaker.'));
      }
      var going = startingIndex(s, s.queue, 'queue', function (t) { return t.qid; });
      var fresh = null, goingRow = null;
      s.queue.forEach(function (t, i) {
        var act;
        if (i === going) act = waitingPill('hd-pill hd-act', 'Starting');
        else {
          act = button('hd-pill hd-act', 'Play ' + t.title + ' now');
          act.textContent = 'Play now';
          act.addEventListener('click', function () {
            start({ kind: 'queue', id: t.qid }, function () { hub.playQueueItem(i); });
          });
        }
        var r = row(t, dots([t.artist, t.addedBy ? 'added by ' + t.addedBy : '']), [
          t.votes ? el('span', 'hd-votes', '\u25b2 ' + t.votes) : null,
          el('span', 'hd-row-meta', H.lengthLabel(t)),
          act
        ]);
        if (t.qid === adds.newQid()) { r.classList.add('is-new'); fresh = r; }
        if (i === going) { r.classList.add('is-starting'); goingRow = r; }
        else if (st) r.classList.add('is-soft');
        qList.appendChild(r);
      });
      var coming = null;
      if (landing) {
        coming = el('div', 'hd-adding');
        coming.appendChild(el('span', null, 'Adding ' + landing));
        coming.appendChild(H.dots());
        qList.appendChild(coming);
      }
      qList.scrollTop = keep;
      // A row just added is usually below the fold: bring it up. So is the
      // line that says one is on its way.
      if (goingRow) keepInView(qList, goingRow);
      else if (fresh && changed('queue.shown', adds.newQid())) keepInView(qList, fresh);
      else if (coming && changed('queue.coming', landing)) keepInView(qList, coming);
      if (!landing) keys['queue.coming'] = null;
    }

    /* ---- Search results ---------------------------------------------------- */
    function addButton(k, t, send) {
      var mine = adds.key() === k;
      var b = button('hd-pill is-solid' + (mine ? ' is-waiting' : ''), 'Add ' + t.title + ' to up next');
      b.appendChild(document.createTextNode(mine ? 'Adding' : 'Add'));
      if (mine) b.appendChild(H.dots());
      b.addEventListener('click', function () { adds.add(k, t.title, send); });
      return b;
    }
    function resultRow(t, k, send) {
      return row(t, dots([t.artist, t.album]), [el('span', 'hd-row-meta', H.lengthLabel(t)), addButton(k, t, send)]);
    }
    function hint(text, strong) {
      var d = el('div', 'hd-empty');
      if (strong) d.appendChild(el('b', null, strong + ' '));
      d.appendChild(document.createTextNode(text));
      return d;
    }
    function renderSearch(s) {
      var can = voiceAbility();
      var v = myVoice(s);
      var note = adds.note();
      // Adding to a quiet speaker starts it, so the Add buttons wait too.
      // So do the others while one song is being added.
      results.classList.toggle('is-soft', (!!s.starting && s.playback === 'stopped') || !!s.adding || adds.asking());

      if (v) {
        if (v.phase === 'results' && input.value !== v.text && !ui.query) {
          input.value = v.text;   // what Homie heard, to check and correct
          ui.heard = v.text;
        }
        setText(sTitle, v.phase === 'listening' ? 'Homie is listening'
          : v.phase === 'thinking' ? 'Homie is working out what he heard\u2026'
          : v.phase === 'error' ? (v.reason === 'unavailable' ? 'Voice search is not set up yet' : "Homie didn't catch that")
          : 'Homie heard \u201c' + v.text + '\u201d');
        var vKey = 'voice|' + v.phase + '|' + (v.reason || '') + '|' + v.text + '|' + v.results.map(function (r) { return r.id; }).join(',') +
          '|' + (v.phase === 'listening' ? s.volume + '>' + s.outputVolume : '') + '|' + adds.key() + '|' + note;
        if (!changed('results', vKey)) return;
        clear(results);
        if (note && v.phase === 'results') results.appendChild(el('div', 'hd-note', note));
        if (v.phase === 'listening') {
          var low = el('div', 'hd-lowered');
          low.appendChild(el('b', null, 'Music lowered so Homie can hear'));
          low.appendChild(el('span', null, 'Volume ' + s.volume + ' is down to ' + s.outputVolume + '. It comes back when he stops listening.'));
          results.appendChild(low);
          results.appendChild(hint('Let go when you have said it. Escape cancels.', 'Keep holding and talk.'));
        } else if (v.phase === 'thinking') {
          results.appendChild(hint('Looking through the music\u2026'));
        } else if (v.phase === 'error') {
          results.appendChild(v.reason === 'unavailable'
            ? hint('Type what you want instead.', "Homie can't hear yet.")
            : hint('Hold the microphone and try again, or type it.', v.text || "Homie didn't catch that."));
        } else if (!v.results.length) {
          results.appendChild(hint('If that is not what you said, hold the microphone and say it again, or type it.',
            'Nothing matched \u201c' + v.text + '\u201d.'));
        } else {
          v.results.forEach(function (t, i) {
            results.appendChild(resultRow(t, 'voice:' + i, function (done) { return hub.voicePick(i, done); }));
          });
        }
        results.scrollTop = 0;
        return;
      }

      var q = ui.query.trim();
      setText(sTitle, q ? 'Songs for \u201c' + q + '\u201d' : 'Search');
      var rKey = ui.searching + '|' + ui.query + '|' + (ui.results ? ui.results.map(function (r) { return r.id; }).join(',') : 'none') +
        '|' + adds.key() + '|' + note + '|' + can.ok;
      if (!changed('results', rKey)) return;
      var keep = results.scrollTop;
      clear(results);
      if (note) results.appendChild(el('div', 'hd-note', note));
      if (!q) {
        results.appendChild(hint(can.ok
          ? 'Type what you want to hear, or hold the microphone button and say it. Try \u201cdisco\u201d or \u201cslow\u201d.'
          : 'Type what you want to hear. Try \u201cdisco\u201d or \u201cslow\u201d. Talking to Homie is off here: ' + noVoice(can).short + '.'));
      } else if (ui.searching && !ui.results) results.appendChild(hint('Homie is looking\u2026'));
      else if (ui.results && !ui.results.length) results.appendChild(hint("Homie couldn't find that. Try other words."));
      else if (ui.results) {
        ui.results.forEach(function (t) {
          results.appendChild(resultRow(t, 'song:' + t.id, function (done) { return hub.enqueue(t, done); }));
        });
      }
      // The reason an add failed is at the top; otherwise stay where they were.
      results.scrollTop = note ? 0 : keep;
    }

    /* ---- The bottom bar ---------------------------------------------------- */
    function renderProgress(s) {
      // Homie's own song is not what is heard while another app has the speaker.
      var t = take.blocked() ? null : s.track, st = s.starting;
      var live = !!t && t.live === true;
      var timed = H.hasLength(t);
      var mode = st ? 'starting' : (!t ? 'none' : (live ? 'live' : (timed ? 'timed' : 'open')));
      if (changed('track.mode', mode)) {
        tBar.style.display = mode === 'timed' || mode === 'open' || mode === 'none' ? '' : 'none';
        tElapsed.style.display = tLeft.style.display = mode === 'timed' || mode === 'open' || mode === 'none' ? '' : 'none';
        liveRow.style.display = mode === 'live' ? 'flex' : 'none';
        startRow.style.display = mode === 'starting' ? 'flex' : 'none';
        track.classList.toggle('is-off', mode === 'none');
      }
      // What is on its way takes the place of the bar until it begins.
      if (st) { setText(startWhat, st.title || (t ? 'the music' : 'The speaker is waking up')); return; }
      if (!t) { setText(tElapsed, ''); setText(tLeft, ''); if (changed('track.bar', '0%')) tFill.style.width = '0%'; return; }
      var p = H.livePosition(s);
      if (live) { setText(liveOn, 'This song has been on for ' + H.clock(p)); return; }
      var w = timed ? Math.round(Math.min(1, p / t.duration) * 1000) / 10 + '%' : '0%';
      if (changed('track.bar', w)) tFill.style.width = w;
      setText(tElapsed, H.clock(p));
      setText(tLeft, timed ? '-' + H.clock(t.duration - p) : '');
    }

    function renderBar(s) {
      var st = s.starting;
      // While the card about another app is up, the corner names what is
      // really playing. The buttons still work: play takes the speaker over.
      var theirs = take.blocked() ? s.elsewhere : null;
      var t = theirs ? theirs.track : s.track;
      bar.classList.toggle('is-elsewhere', !!theirs);
      if (changed('mini.art', t ? [t.id, t.image || '', t.title, t.artist, t.album].join('|') : '')) {
        clear(miniArt);
        if (t) miniArt.appendChild(H.cover(t));
        H.tint(miniArt, t);
      }
      setText(miniTitle, t ? t.title : (theirs ? theirs.app : (st ? (st.title || 'Starting the music') : (s.zone ? 'Nothing playing' : 'No speaker yet'))));
      miniTitle.title = t ? t.title : '';
      setText(miniArtist, theirs ? dots([t ? theirs.app : '', 'not Homie\u2019s music']) : (t ? (t.artist || '') : (st || !s.zone ? '' : 'Pick something to start')));
      bar.classList.toggle('is-paused', !theirs && s.playback === 'paused');
      bar.classList.toggle('is-off', !s.zone);
      if (changed('play', s.playback + '|' + !!st)) {
        clear(bPlay);
        bPlay.classList.toggle('is-waiting', !!st);
        if (st) bPlay.appendChild(H.dots());
        else bPlay.appendChild(S.icon(s.playback === 'playing' ? 'pause' : 'play', DARK, 3));
        var word = st ? 'Starting' : (s.playback === 'playing' ? 'Pause (space)' : 'Play (space)');
        keys['play.word'] = word;
        keys['play.theirs'] = null;
        bPlay.title = word;
        bPlay.setAttribute('aria-label', word);
      }
      if (changed('play.theirs', theirs ? theirs.app : '')) {
        var why = theirs ? 'Play from Homie instead (space). This stops ' + theirs.app + ' here.' : (keys['play.word'] || 'Play or pause (space)');
        bPlay.title = why;
        bPlay.setAttribute('aria-label', why);
      }
      var stopped = s.playback === 'stopped';
      bPrev.classList.toggle('is-dim', stopped);
      bNext.classList.toggle('is-dim', stopped);
      renderProgress(s);

      // Volume
      if (changed('vol', s.volume + '|' + s.outputVolume + '|' + s.ducked)) {
        if (!sliding && Number(range.value) !== s.volume) range.value = String(s.volume);
        range.style.setProperty('--v', s.volume + '%');
        setText(volNum, String(s.volume));
        vol.classList.toggle('is-loud', !s.ducked && s.volume >= H.LOUD_AT);
        vol.classList.toggle('is-ducked', s.ducked);
        setText(volNote, s.ducked ? 'Music lowered to ' + s.outputVolume + ' while Homie listens' + (s.voice.by ? ' to ' + s.voice.by : '') : '');
        if (keys['vol.seen']) {
          vol.classList.add('is-hot');
          clearTimeout(hotTimer);
          hotTimer = setTimeout(function () { vol.classList.remove('is-hot'); }, 1200);
        }
        keys['vol.seen'] = true;
      }
    }

    function render() {
      var s = store.get();
      // A voice search of this screen's has closed: its words leave the box.
      if (ui.heard && !myVoice(s)) {
        if (input.value === ui.heard && !ui.query) input.value = '';
        ui.heard = '';
      }
      var view = viewFor(s);
      if (changed('view', view)) {
        Object.keys(views).forEach(function (k) { views[k].classList.toggle('is-on', k === view); });
        if (view !== 'search') keys.results = null;
      }
      root.classList.toggle('is-offline', !s.connected);
      setText(untunedText, s.zones.length
        ? 'Pick the speaker you want to look after from the list on the left. You will see what it is playing and what is up next, and can add to it.'
        : (s.connected ? 'No speakers to show yet. They will appear on the left when the music system has some.' : 'Looking for speakers\u2026'));

      renderTop(s, view);
      renderZones(s);
      if (view === 'now') renderNow(s);
      else if (view === 'idle') renderIdle(s);
      else if (view === 'search') renderSearch(s);
      else if (view === 'elsewhere') renderElsewhere(s);
      renderOver(s, view);
      renderScreens(s);
      renderQueue(s);
      renderBar(s);
    }

    /* ---------------------------------------------------------------- */
    /* Wire up                                                           */
    /* ---------------------------------------------------------------- */
    var unsubscribe = store.subscribe(function (s, prev) {
      // What was starting has begun, or has given up.
      if (prev.starting && !s.starting) ui.chosen = null;
      render();
    });
    /* The hub, or the hub client, said no to something; Homie says why.
       If it was a speaker, stop saying "Tuning in". If it came just after
       the microphone button (the browser would not give the microphone,
       say), the search closes in the same breath, which would wipe the
       reason off the screen: say it so that it stays. */
    var stopNotice = hub.onNotice ? hub.onNotice(function (notice) {
      if (notice && notice.text && (!notice.kind || notice.kind === 'refused') && Date.now() - talkedAt < 8000) {
        homie.say(notice.text, 6000);
      }
      if (!ui.tuning) return;
      ui.tuning = null;
      clearTimeout(tuneTimer);
      render();
    }) : null;
    var timer = setInterval(function () { renderProgress(store.get()); }, 1000);
    render();
    if (setup && opts.setup) setup.open();   // desktop.html?setup=1

    return {
      companion: homie,
      setup: setup,   // { open(), close(), isOpen(), state() } or null
      view: function () { return viewFor(store.get()); },
      focusSearch: function () { input.focus(); },
      leaveSearch: leaveSearch,
      destroy: function () {
        unsubscribe();
        if (typeof stopNotice === 'function') stopNotice();
        if (setup) setup.destroy();
        adds.destroy();
        take.destroy();
        screens.destroy();
        document.removeEventListener('pointerdown', outsideScreens);
        holds.destroy();
        stopPress();
        clearInterval(timer);
        [searchTimer, tuneTimer, hotTimer].forEach(clearTimeout);
        document.removeEventListener('keydown', onKey);
        root.removeEventListener('click', giveBackKeys);
        window.removeEventListener('resize', sizeHomie);
      }
    };
  };
})(window.Homie = window.Homie || {});
