/*
 * Following one screen's own add, from the press to the row in up next.
 *
 *   var adds = H.createAddFlow(hub, {
 *     companion: homie,          // says "Hang on..." and "Adding ..."
 *     waiting: function () {},   // optional: true when a quiet speaker is
 *                                // already starting something (and says so)
 *     onAnswer: function (r) {}, // optional: the hub answered, r as below
 *     onChange: render           // something here changed by itself (a timer)
 *   });
 *
 *   adds.add(key, title, send)   one press. key names the button that was
 *                                pressed; send(done) asks the hub (enqueue or
 *                                voicePick) and returns what the hub returned
 *   adds.key()       the button that is waiting for the hub's answer, or ''
 *   adds.asking()    true from the press until the hub answers
 *   adds.landing()   the title of a song on its way to up next (asked for
 *                    or taken, its row not there yet), or ''
 *   adds.note()      why the last add did not happen, or ''
 *   adds.clearNote()
 *   adds.newQid()    a queue row to point out (just added or boosted), or null
 *   adds.stamp()     a string that changes whenever any of the above does
 *   adds.destroy()
 *
 * It is the behaviour in ui/README.md, "Adding a song says what happened":
 * one add at a time; the hub's answer ({ ok, started } or { ok: false, text,
 * unanswered }) moves it on; the 'added' event names the row, or the row is
 * looked for by title; an add that was never answered is still pointed out
 * if it turns up within a minute. The words come from H.ADD_LINES and from
 * the hub. The panel and the phone each carry their own copy of this, written
 * first; the desktop page uses this one.
 */
(function (H) {
  'use strict';

  var LANDING_MS = 8000;   // how long "Adding ..." waits for the row
  var LATE_MS = 60000;     // how long an unanswered add is still watched for
  var MARK_MS = 6000;      // how long a new row stays pointed out

  H.createAddFlow = function (hub, opts) {
    opts = opts || {};
    var store = hub.store;
    var homie = opts.companion || null;
    var mine = null;       // { key, title, phase: 'asking' | 'landing' | 'late', seen }
    var note = '';
    var newQid = null;
    var addTimer = null, markTimer = null;

    function changed() { if (opts.onChange) opts.onChange(); }
    function say(text, ms) { if (homie) homie.say(text, ms, true); }
    function asking() { return !!mine && mine.phase === 'asking'; }
    function end() { clearTimeout(addTimer); mine = null; }
    function phase(name, ms) {
      mine.phase = name;
      clearTimeout(addTimer);
      addTimer = setTimeout(function () { mine = null; changed(); }, ms);
    }
    function mark(qid) {
      newQid = qid;
      clearTimeout(markTimer);
      markTimer = setTimeout(function () { newQid = null; changed(); }, MARK_MS);
    }

    function answered(asked, r) {
      if (r.ok) {
        note = '';
        // A quiet speaker plays it; otherwise its row is on the way, unless
        // it has already arrived.
        if (r.started || asked.seen) mine = null;
        else {
          phase('landing', LANDING_MS);
          // Homie keeps saying so until the row is there ("Added ..." replaces it).
          say('Adding ' + asked.title + '\u2026', LANDING_MS);
        }
      } else {
        note = r.text || 'Not added.';
        if (r.unanswered) phase('late', LATE_MS);
        else mine = null;
      }
      if (opts.onAnswer) opts.onAnswer(r);
      changed();
    }

    /* The hub says a song of this screen's has joined the queue. It names
       the row when it can; when it cannot, look for the title. */
    function landed(s, data) {
      var qid = data.qid;
      if (qid == null) {
        var want = [data.title, mine ? mine.title : null];
        for (var i = s.queue.length - 1; i >= 0 && qid == null; i--) {
          if (want.indexOf(s.queue[i].title) >= 0) qid = s.queue[i].qid;
        }
      }
      if (qid != null) mark(qid);
      note = '';                         // "no answer yet" is no longer true
      if (asking()) mine.seen = true;    // the answer is still to come
      else end();
    }

    // Before the view's own subscription, so the view draws what this found.
    var unsubscribe = store.subscribe(function (s, prev) {
      var e = s.event;
      if (!e || (prev.event && prev.event.seq === e.seq)) return;
      if (e.type !== 'added' && e.type !== 'boost') return;
      if (e.type === 'added' && mine && (e.data.by || null) === (s.me.name || null)) landed(s, e.data);
      else if (e.data.qid != null) mark(e.data.qid);
    });

    return {
      add: function (key, title, send) {
        var s = store.get();
        // One at a time. A second press is not met with silence.
        if (s.adding || asking()) { say(H.ADD_LINES.busy, 2500); return; }
        // The first song on a quiet speaker starts it: one at a time there too.
        if (s.playback === 'stopped' && opts.waiting && opts.waiting()) return;
        note = '';
        end();
        var asked = mine = { key: key, title: title, phase: 'asking', seen: false };
        var sent = send(function (r) { if (mine === asked) answered(asked, r); });
        if (sent === null || sent === undefined) {   // it could not be sent at all
          if (mine === asked) mine = null;
          note = "That didn't go through. Try again.";
        }
        changed();
      },
      key: function () { return asking() ? mine.key : ''; },
      asking: asking,
      landing: function () { return mine && mine.phase !== 'late' && !mine.seen ? mine.title : ''; },
      note: function () { return note; },
      clearNote: function () { note = ''; },
      newQid: function () { return newQid; },
      stamp: function () {
        return (mine ? mine.key + ':' + mine.phase + ':' + mine.seen : '') + '|' + note + '|' + newQid;
      },
      destroy: function () {
        unsubscribe();
        clearTimeout(addTimer);
        clearTimeout(markTimer);
      }
    };
  };
})(window.Homie = window.Homie || {});
