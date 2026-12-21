/*
 * Homie state.
 *
 * Every view (panel, phone, board) reads one small state object from a store
 * and never talks to the music system directly. Today the store is fed by
 * mock-hub.js; a real hub connection only has to keep this same object up to
 * date and offer the same commands (listed at the top of mock-hub.js).
 *
 * Each speaker (or speaker group) has its own queue. A screen tunes in to one
 * speaker, and its state object then describes that speaker. Every screen
 * tuned in to the same speaker holds the same values and receives the same
 * events, which is what keeps their Homies in step.
 *
 * The state object
 * ----------------
 *   connected    boolean. False while the hub cannot be reached.
 *   me           this screen: { id, name, label }. name is the person's name
 *                on a phone, null on a shared panel or board.
 *   zone         the speaker this screen is tuned in to, { id, name, kind },
 *                or null before it has tuned in.
 *   zones        every speaker on offer:
 *                  { id, name, kind, playback, title, listeners }
 *                title is what is playing there; listeners is how many
 *                screens are tuned in.
 *
 *   Everything below describes the tuned-in speaker.
 *
 *   playback     'playing' | 'paused' | 'stopped'. Stopped means nothing is
 *                loaded: Homie naps and the panel shows the idle screen.
 *   track        the song playing now, or null when stopped:
 *                  { id, title, artist, album, source, duration, bpm, genres }
 *                duration is in seconds. bpm may be missing.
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
 *                  text     what has been heard so far
 *                  results  tracks found (phase 'results')
 *                  owner    id of the screen that started it. Only that screen
 *                           shows the search; the others just see Homie listen.
 *                  by       the name of whoever started it, or null
 *   event        the most recent thing that happened, for Homie to react to:
 *                  { seq, type, at, data }
 *                seq goes up by one each time, so a view can tell a new event
 *                from one it has already shown. at is Date.now() when it
 *                happened. data.by is the name of the guest who did it, or
 *                null. Types and their data:
 *                  'tuned'   { by, zone }        somebody tuned in
 *                  'added'   { title, by, qid }  a song joined the queue
 *                  'boost'   { title, by, qid }  a queued song was voted up
 *                  'skip'    { dir: 1 | -1, by }
 *                  'volume'  { dir: 1 | -1, volume, by }
 *                  'loud'    { volume, by }      turned up past the loud mark
 *                  'voice'   { by }              voice search opened
 *                  'wake'    { by }              playing started from stopped
 *                  'play', 'pause'  { by }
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

  H.emptyState = function () {
    return {
      connected: true,
      me: { id: '', name: null, label: '' },
      zone: null,
      zones: [],
      playback: 'stopped',
      track: null,
      position: 0,
      positionAt: Date.now(),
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
    return Math.max(0, Math.min(s.track.duration || 0, p));
  };

  H.clock = function (seconds) {
    seconds = Math.max(0, Math.floor(seconds));
    var m = Math.floor(seconds / 60), s = seconds % 60;
    return m + ':' + (s < 10 ? '0' : '') + s;
  };
})(window.Homie = window.Homie || {});
