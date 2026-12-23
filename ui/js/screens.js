/*
 * The board on a screen: putting Homie's board (board.html) on a television
 * or smart display, and taking it off again.
 *
 * The hub lists the screens it can reach in state.displays and does the work
 * (hub.showBoard, hub.stopBoard; see mock-hub.js and hub/PROTOCOL.md). Both
 * are slow: a real screen took about seven seconds. The hub never takes a
 * screen over, so one that is busy with another app is refused with a
 * sentence to show. This file follows each request from the press to the
 * answer and has Homie say how it went; each page draws its own list.
 *
 *   var screens = H.createScreens(hub, { companion: homie, onChange: render });
 *   screens.offered()         true when this hub has screens to show
 *   screens.list()            state.displays
 *   screens.show(id, zoneId)  put the board up, following that speaker (or
 *                             this screen's own). false when that screen
 *                             already has a request in flight.
 *   screens.stop(id)          take it off
 *   screens.job(id)           null, or { what: 'show' | 'stop', at, name }
 *                             while the hub has not answered
 *   screens.note(id)          '' or why the last request for it did not work
 *   screens.status(d, state)  one line about a screen, for under its name:
 *                             { text, tone } with tone 'busy' | 'on' | 'bad' | ''
 *   screens.count()           how many screens have the board up
 *
 * onChange is called when any of that changes, and once a second while a
 * request is in flight, so a page can show how long it has been.
 */
(function (H) {
  'use strict';

  var USUAL_S = 7;        // what a real screen took
  var SLOW_S = 14;        // past this, say it is taking longer than usual
  var NOTE_MS = 30000;    // how long a refusal stays under a screen's name

  H.createScreens = function (hub, opts) {
    opts = opts || {};
    var store = hub.store;
    var homie = opts.companion || null;
    var jobs = {}, notes = {};
    var ticker = null;

    function list() { return store.get().displays || []; }
    function find(id) { return list().filter(function (d) { return d.id === id; })[0] || null; }
    function changed() { if (opts.onChange) opts.onChange(); }
    function anyJob() { return Object.keys(jobs)[0] || null; }
    function lib(id, fallback) { return homie && homie.lib ? homie.lib(id, fallback) : fallback; }

    /* Homie looks busy for as long as any request is in flight. */
    function showWork() {
      if (!homie || !homie.work) return;
      var id = anyJob();
      if (!id) { homie.work(null); return; }
      var j = jobs[id];
      homie.work(j.what === 'show'
        ? { anim: lib('idle/hang-picture', 'think'), line: 'Putting the board on ' + j.name + '\u2026' }
        : { anim: lib('idle/carry-box', 'think'), line: 'Taking the board off ' + j.name + '\u2026' });
    }
    function tick() {
      clearInterval(ticker);
      ticker = anyJob() ? setInterval(changed, 1000) : null;
    }
    function begin(id, what) {
      if (jobs[id]) {
        if (homie) homie.say(H.BOARD_LINES.busy, 2500, true);
        return null;
      }
      var d = find(id);
      var job = jobs[id] = { what: what, at: Date.now(), name: d ? d.name : 'that screen' };
      delete notes[id];
      showWork();
      tick();
      changed();
      return job;
    }
    function end(id, job, result) {
      if (jobs[id] !== job) return;
      delete jobs[id];
      showWork();
      tick();
      if (result.ok) {
        if (homie) homie.react(job.what === 'show' ? 'boardUp' : 'boardDown', { name: job.name, stopped: result.stopped });
      } else {
        var text = result.text || (job.what === 'show' ? 'That screen would not take the board.' : 'That screen did not close the board.');
        var note = notes[id] = { text: text, timer: null };
        note.timer = setTimeout(function () { if (notes[id] === note) { delete notes[id]; changed(); } }, NOTE_MS);
        if (homie) homie.react('boardNo', { line: text });
      }
      changed();
    }

    return {
      offered: function () { return typeof hub.showBoard === 'function' && list().length > 0; },
      list: list,
      show: function (id, zoneId) {
        var job = begin(id, 'show');
        if (!job) return false;
        hub.showBoard(id, zoneId || null, function (r) { end(id, job, r || { ok: false }); });
        return true;
      },
      stop: function (id) {
        var job = begin(id, 'stop');
        if (!job) return false;
        hub.stopBoard(id, function (r) { end(id, job, r || { ok: false }); });
        return true;
      },
      job: function (id) { return jobs[id] || null; },
      note: function (id) { return notes[id] ? notes[id].text : ''; },
      count: function () { return list().filter(function (d) { return !!d.showing; }).length; },
      status: function (d, s) {
        var j = jobs[d.id];
        if (j) {
          var secs = Math.floor((Date.now() - j.at) / 1000);
          if (j.what === 'stop') return { tone: 'busy', text: 'Taking the board off\u2026' };
          return {
            tone: 'busy',
            text: secs >= SLOW_S ? 'Still waiting for the screen. It is taking longer than usual\u2026'
              : 'Putting the board up. About ' + Math.max(1, USUAL_S - secs) + ' second' + (USUAL_S - secs > 1 ? 's' : '') + ' to go\u2026'
          };
        }
        if (notes[d.id]) return { tone: 'bad', text: notes[d.id].text };
        if (d.showing) {
          var z = d.showing.zone ? (s.zones || []).filter(function (x) { return x.id === d.showing.zone; })[0] : null;
          return { tone: 'on', text: 'Showing the board' + (z ? ' for ' + z.name : '') };
        }
        if (d.problem) return { tone: 'bad', text: d.problem };
        return { tone: '', text: d.model || 'Screen' };
      },
      key: function () {
        // Everything a list of screens is drawn from, for "has it changed".
        return list().map(function (d) {
          var j = jobs[d.id];
          return d.id + ':' + (d.showing ? 'on' + (d.showing.zone || '') : 'off') + ':' + d.problem + ':' +
            (j ? j.what + Math.floor((Date.now() - j.at) / 1000) : '') + ':' + (notes[d.id] ? notes[d.id].text : '');
        }).join('|');
      },
      destroy: function () {
        clearInterval(ticker);
        Object.keys(notes).forEach(function (id) { clearTimeout(notes[id].timer); });
        if (homie && homie.work && anyJob()) homie.work(null);
        jobs = {};
        notes = {};
      }
    };
  };
})(window.Homie = window.Homie || {});
