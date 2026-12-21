/*
 * The microphone, for press-to-talk search.
 *
 *   var rec = H.createRecorder();
 *   rec.prepare(ready, failed);   button down: ask for the microphone now, so
 *                                 it is open by the time the hub says "listening"
 *   rec.start(onCap);             begin recording (needs prepare to have finished)
 *   rec.stop(done);               done(blob, milliseconds), or done(null, 0)
 *   rec.cancel();                 throw it away
 *
 * The microphone is held only between prepare and stop or cancel, and is
 * released straight afterwards. Recordings are small on purpose: Opus in
 * WebM at about 24 kbit/s, mono, because a panel's link to the hub can be
 * Bluetooth. A recording is cut off after maxMs (onCap is called so the
 * caller can finish as if the button had been let go).
 *
 * This file only records. Sending the recording to the hub is the hub
 * client's job (hub-client.js).
 *
 * H.canRecord() says whether this browser can do it at all. It cannot on a
 * page the browser does not consider secure (a phone on plain http), where
 * navigator.mediaDevices is missing.
 */
(function (H) {
  'use strict';

  var TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];

  /* The panel's microphones are quiet: ask the browser to lift and clean
     the signal. */
  var CONSTRAINTS = {
    audio: { channelCount: 1, autoGainControl: true, noiseSuppression: true, echoCancellation: true }
  };

  function available() {
    return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder);
  }
  function pickType() {
    if (!MediaRecorder.isTypeSupported) return '';
    for (var i = 0; i < TYPES.length; i++) if (MediaRecorder.isTypeSupported(TYPES[i])) return TYPES[i];
    return '';
  }
  function mono() { return window.performance && performance.now ? performance.now() : Date.now(); }
  function closeStream(s) {
    if (s) s.getTracks().forEach(function (t) { try { t.stop(); } catch (e) { /* already stopped */ } });
  }

  H.canRecord = available;

  H.createRecorder = function (opts) {
    opts = Object.assign({ bitsPerSecond: 24000, maxMs: 15000 }, opts || {});
    var stream = null, rec = null, token = 0, startedAt = 0, capTimer = null;

    function release() { closeStream(stream); stream = null; }

    return {
      available: available,

      prepare: function (ready, failed) {
        this.cancel();
        var mine = ++token;
        if (!available()) { failed('none'); return; }
        var asked;
        try { asked = navigator.mediaDevices.getUserMedia(CONSTRAINTS); } catch (e) { failed('error'); return; }
        asked.then(function (s) {
          if (mine !== token) { closeStream(s); return; }   // let go before it opened
          stream = s;
          ready();
        }, function (err) {
          if (mine === token) failed(err && err.name === 'NotAllowedError' ? 'denied' : 'error');
        });
      },
      ready: function () { return !!stream; },
      recording: function () { return !!rec; },

      start: function (onCap) {
        if (!stream || rec) return false;
        var type = pickType();
        var o = { audioBitsPerSecond: opts.bitsPerSecond };
        if (type) o.mimeType = type;
        var r;
        try { r = new MediaRecorder(stream, o); }
        catch (e) {
          try { r = new MediaRecorder(stream); } catch (e2) { return false; }
        }
        var chunks = [];
        r.homieChunks = chunks;
        r.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
        try { r.start(); } catch (e3) { return false; }
        rec = r;
        startedAt = mono();
        clearTimeout(capTimer);
        capTimer = setTimeout(function () { if (rec === r && onCap) onCap(); }, opts.maxMs);
        return true;
      },

      stop: function (done) {
        clearTimeout(capTimer);
        token++;
        var r = rec;
        rec = null;
        if (!r) { release(); done(null, 0); return; }
        var ms = Math.round(mono() - startedAt);
        r.onstop = function () {
          release();
          var chunks = r.homieChunks;
          done(chunks.length ? new Blob(chunks, { type: r.mimeType || 'audio/webm' }) : null, ms);
        };
        try { r.stop(); } catch (e) { release(); done(null, 0); }
      },

      cancel: function () {
        clearTimeout(capTimer);
        token++;
        var r = rec;
        rec = null;
        if (r) {
          r.ondataavailable = null;
          r.onstop = null;
          try { r.stop(); } catch (e) { /* not started */ }
        }
        release();
      }
    };
  };
})(window.Homie = window.Homie || {});
