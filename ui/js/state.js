/*
 * Homie state.
 *
 * Every view (panel, phone, board) reads one small state object from a store
 * and never talks to the music system directly. The store is fed either by
 * hub-client.js (the real hub, over a WebSocket) or by mock-hub.js (a
 * pretend one); both keep this same object up to date and offer the same
 * commands (listed at the top of mock-hub.js). open-hub.js picks.
 *
 * Each speaker (or speaker group) has its own queue. A screen tunes in to one
 * speaker, and its state object then describes that speaker. Every screen
 * tuned in to the same speaker holds the same values and receives the same
 * events, which is what keeps their Homies in step.
 *
 * The state object
 * ----------------
 *   connected    boolean. False while the hub cannot be reached.
 *   me           this screen: { id, name, label, panel }. name is the
 *                person's name on a phone, null on a shared panel or board.
 *                label is what the screen is called. For a Car Thing the
 *                hub keeps a name for, label is that name and changes when
 *                somebody renames it; panel is then its id in panels below,
 *                and null on every other screen.
 *   panels       every Car Thing the hub has met, connected now or not, in
 *                order of name:
 *                  { id, name, named, connected, zone, firstSeen, lastSeen }
 *                named is false while the name is one the hub made up
 *                ("Panel 2"). zone is the id of the speaker it is tuned in
 *                to, or null. firstSeen and lastSeen are Date.now() values;
 *                lastSeen is when it last connected or went away. Changed
 *                with hub.renamePanel and hub.forgetPanel.
 *   zone         the speaker this screen is tuned in to, { id, name, kind },
 *                or null before it has tuned in.
 *   zones        every speaker on offer:
 *                  { id, name, kind, playback, title, listeners, elsewhere }
 *                title is what is playing there; listeners is how many
 *                screens are tuned in. elsewhere is null, or
 *                { app, playback, title } while the speaker is busy with
 *                music Homie did not start (see elsewhere below); playback
 *                and title then still describe Homie's own queue there.
 *   displays     screens the board can be shown on, [] on a hub that does
 *                not cast:
 *                  { id, name, model, kind, showing, problem }
 *                showing is { zone, url } while the board is up there (zone
 *                is the speaker's id, or null), else null. problem is a
 *                sentence when the hub has given up on a screen that keeps
 *                closing the board, else ''. hub.showBoard and hub.stopBoard
 *                put it up and take it down (see mock-hub.js).
 *
 *   Everything below describes the tuned-in speaker.
 *
 *   playback     'playing' | 'paused' | 'stopped'. Stopped means nothing is
 *                loaded: Homie naps and the panel shows the idle screen.
 *   track        the song playing now, or null when stopped:
 *                  { id, title, artist, album, source, duration, bpm, genres }
 *                duration is in seconds, 0 when it is not known. bpm may
 *                be missing. album and source may be ''.
 *                Optional extras:
 *                  live     true for a live stream such as a radio station.
 *                           duration is then 0, and position / positionAt
 *                           count from when the current song came on: a
 *                           screen can say how long it has been on, never
 *                           how long is left. Each song on a station has
 *                           its own id.
 *                  image    the artwork's address (see H.cover). From the
 *                           real hub it is a path on the hub itself, such
 *                           as /homie/art/..., not a full web address.
 *                  palette  colours taken from it, each [r, g, b]:
 *                           { background_dark, background_light, primary,
 *                             accent, on_dark, on_light }
 *                genres is optional: a list of free-text strings, whatever
 *                the hub knows, most specific first (track, then album, then
 *                artist), for example ['indie rock', 'rock']. It may be
 *                missing or empty; that is normal, not an error. Homie picks
 *                his dance from it (dance-styles.js). The hub sends only the
 *                text and never a dance style.
 *   position     seconds into the track when it was last sampled.
 *   positionAt   Date.now() at that sample. Views work out the live position
 *                themselves (H.livePosition), so the hub does not have to
 *                send an update every second. Homie's dance is phased from
 *                the same two numbers, so every screen dances in step.
 *   elsewhere    null, or what the speaker is playing that Homie did not
 *                start: somebody cast to it from another app, or asked the
 *                speaker itself.
 *                  { app, appId, kind, playback, track, position,
 *                    positionAt, can, via }
 *                app is a name to show ('Spotify'); kind is 'app', 'input'
 *                (a socket on the device) or 'source'; playback is 'playing'
 *                or 'paused'; track is shaped like any other, or null when
 *                the app does not say; can is { pause, skip }; via is a
 *                group's id when the speaker is only following that group.
 *                Nothing is controlled through it. While it is set,
 *                playback, track and queue still describe Homie's own queue,
 *                which is not what is being heard. Starting anything from
 *                Homie takes the speaker over, and the other app cannot be
 *                handed it back: a screen asks before it does that
 *                (elsewhere.js).
 *   starting     { title, by, at } while something has been asked for and
 *                has not begun yet, else null. A speaker can take several
 *                seconds to wake, and in that time playback and track still
 *                say what was true before the press. title may be ''; by is
 *                the name of whoever pressed, or null; at is Date.now() when
 *                they did. The real hub client sets it the moment this
 *                screen's own press is made, before the hub has answered,
 *                so a view only has to draw it. It ends with the music
 *                beginning, or with a 'stalled' event.
 *   adding       { title, at } while this screen has asked for a song to be
 *                added and has not been answered yet, else null. It is this
 *                screen's own business, not the speaker's: the hub client
 *                (or the mock) sets it on the press and clears it when the
 *                hub replies, says no, or has not answered in time. Only one
 *                add is in flight per screen. A view draws "Adding ..." from
 *                it; the outcome comes to whoever called enqueue() or
 *                voicePick() (see mock-hub.js).
 *   bpm          tempo Homie dances to, or null to use his default.
 *   volume       0 to 100. The level people have set.
 *   outputVolume 0 to 100. What the speaker is doing right now. Lower than
 *                volume while ducked.
 *   ducked       boolean. True while the music is lowered for voice search.
 *   queue        upcoming songs, next first. Track fields plus:
 *                  qid      unique id for this place in the queue
 *                  addedBy  a guest's name, or null
 *                  votes    how many times it has been boosted
 *   picks        things to start from when nothing is playing:
 *                  { id, title, note }
 *   voice        press-to-talk search:
 *                  phase    'off' | 'listening' | 'thinking' | 'results' | 'error'
 *                  text     what was heard. From the real hub it is empty
 *                           until the results arrive, and in phase 'error'
 *                           it is a sentence saying what went wrong
 *                  results  tracks found (phase 'results')
 *                  owner    id of the screen that started it. Only that screen
 *                           shows the search; the others just see Homie listen.
 *                  by       the name of whoever started it, or null
 *                  reason   optional, with phase 'error': 'unavailable' when
 *                           voice search is not set up at all, as opposed to
 *                           nothing having been heard
 *   event        the most recent thing that happened, for Homie to react to:
 *                  { seq, type, at, data }
 *                seq goes up by one each time, so a view can tell a new event
 *                from one it has already shown. at is Date.now() when it
 *                happened. data.by is the name of the guest who did it, or
 *                null. Types and their data:
 *                  'tuned'   { by, zone }        somebody tuned in
 *                  'added'   { title, by, qid }  a song joined the queue. qid is
 *                                                null when it was played at once
 *                                                instead (a quiet speaker), or
 *                                                when the hub could not tell
 *                                                which row it became
 *                  'boost'   { title, by, qid }  a queued song was voted up
 *                  'skip'    { dir: 1 | -1, by }
 *                  'volume'  { dir: 1 | -1, volume, by }
 *                  'loud'    { volume, by }      turned up past the loud mark
 *                  'voice'   { by }              voice search opened
 *                  'wake'    { by }              playing started from stopped
 *                  'play', 'pause'  { by }
 *                  'stalled' { title, by }       what was starting never began
 *                  'unplayable' { title }        a song was passed over: it would not play
 *                What Homie does for each is one table: REACTIONS in
 *                homie.js.
 *
 * What is not in here: which screen a panel is showing, its list cursor and
 * whether it is auto-cycling. Those belong to each panel (see panel.js),
 * because several panels can share one speaker but not one screen.
 */
(function (H) {
  'use strict';

  H.LOUD_AT = 85; // volume at or above this gets the "too loud" reaction

  /* What a screen is told when a song it asked for was not added. Said by
     the hub client and by the mock, so both use the same words. */
  H.ADD_LINES = {
    refused: 'Not added. ',   // followed by the hub's own sentence about why
    unanswered: 'No answer yet. It may still be added, so check up next before trying again.',
    busy: 'Hang on. That one is being added.'
  };
  /* The same for putting the board on a screen. */
  H.BOARD_LINES = {
    unanswered: 'No answer from the hub. Look at the screen before trying again.',
    lost: "That didn't go through. Try again.",
    busy: 'Hang on. Homie is still working on that screen.'
  };

  H.emptyState = function () {
    return {
      connected: true,
      me: { id: '', name: null, label: '', panel: null },
      panels: [],
      zone: null,
      zones: [],
      displays: [],
      elsewhere: null,
      playback: 'stopped',
      track: null,
      position: 0,
      positionAt: Date.now(),
      starting: null,
      adding: null,
      bpm: null,
      volume: 40,
      outputVolume: 40,
      ducked: false,
      queue: [],
      picks: [],
      voice: { phase: 'off', text: '', results: [], owner: null, by: null },
      event: null
    };
  };

  /* A minimal store: get, set (shallow merge) and subscribe. */
  H.createStore = function (initial) {
    var state = initial || H.emptyState();
    var subs = [];
    return {
      get: function () { return state; },
      set: function (patch) {
        var prev = state;
        state = Object.assign({}, state, patch);
        subs.slice().forEach(function (fn) { fn(state, prev); });
      },
      subscribe: function (fn) {
        subs.push(fn);
        return function () {
          var i = subs.indexOf(fn);
          if (i >= 0) subs.splice(i, 1);
        };
      }
    };
  };

  /* Seconds into the current track right now. */
  H.livePosition = function (s) {
    if (!s.track) return 0;
    var p = s.position;
    if (s.playback === 'playing') p += (Date.now() - s.positionAt) / 1000;
    // A live stream, or a length nobody knows: it just keeps counting.
    return Math.max(0, H.hasLength(s.track) ? Math.min(s.track.duration, p) : p);
  };

  /* True when there is a length to draw a progress bar against. */
  H.hasLength = function (track) {
    return !!track && track.live !== true && track.duration > 0;
  };
  /* What to put where a song's length goes in a list. */
  H.lengthLabel = function (track) {
    if (track && track.live === true) return 'Live';
    return H.hasLength(track) ? H.clock(track.duration) : '';
  };

  /* 3:07, or '' for a length nobody knows. */
  H.clock = function (seconds) {
    if (!isFinite(seconds) || seconds === null) return '';
    seconds = Math.max(0, Math.floor(seconds));
    var m = Math.floor(seconds / 60), s = seconds % 60;
    return m + ':' + (s < 10 ? '0' : '') + s;
  };
})(window.Homie = window.Homie || {});
