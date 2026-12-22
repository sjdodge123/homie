/*
 * Homie sprite engine.
 *
 * A character is a small "rig": named parts (legs, body, arms, head, light,
 * eyes, mouth), each with one or more pixel-grid variants. A pose picks one
 * variant per part plus a few pixel offsets. An animation is a short list of
 * poses. Animations are written once, against the shared part vocabulary, so
 * every character in characters.js gets every mood for free.
 *
 * Everything is drawn into a 40x40 canvas that CSS scales up by a whole
 * number with image-rendering: pixelated. The canvas is only redrawn when the
 * frame changes (2 to 6 times a second), never per display frame.
 *
 * See ui/README.md for the format.
 */
(function (H) {
  'use strict';

  var W = 40;        // canvas width in sprite pixels
  var HH = 40;       // canvas height in sprite pixels
  var GROUND = 38;   // row the shadow sits on; feet end on the row above

  /* ---- Effects: small glyphs drawn around the character --------------- */
  /* Colour keys l, y, x, w must exist in every character palette.         */
  var FX = {
    note:   ['..l..', '..ll.', '..l.l', '..l..', 'lll..', 'lll..'],
    note2:  ['.yyyyy', '.y...y', '.y...y', '.y...y', 'yy..yy', 'yy..yy'],
    z:      ['www', '.w.', 'www'],
    Z:      ['wwwww', '...w.', '..w..', '.w...', 'wwwww'],
    spark:  ['..y..', '..y..', 'yy.yy', '..y..', '..y..'],
    sparkS: ['.y.', 'yyy', '.y.'],
    heart:  ['.xx.xx.', 'xxxxxxx', 'xxxxxxx', '.xxxxx.', '..xxx..', '...x...'],
    plus:   ['..l..', '..l..', 'lllll', '..l..', '..l..'],
    wave1:  ['l.', '.l', '.l', 'l.'],
    wave2:  ['l..', '.l.', '..l', '..l', '.l.', 'l..'],
    wave3:  ['l..', '.l.', '..l', '..l', '..l', '..l', '.l.', 'l..'],
    dot1:   ['w'],
    dot:    ['ww', 'ww'],
    dot3:   ['.w.', 'www', '.w.'],
    bang:   ['yy', 'yy', 'yy', 'yy', '..', 'yy'],
    chev:   ['l..', '.l.', '..l', '.l.', 'l..'],
    up:     ['..y..', '.yyy.', 'yyyyy', '..y..', '..y..'],
    hi:     ['l.l.l', 'l.l.l', 'lll.l', 'l.l.l', 'l.l.l'],
    talk:   ['.wwwww.', 'w.....w', 'w.l.l.w', 'w.....w', '.wwwww.', '.w.....'],
    bolt:   ['..yy', '.yy.', 'yyyy', '..yy', '.yy.', 'y...'],
    star:   ['..y..', '.yyy.', 'yyyyy', '.yyy.', 'y...y'],
    snow:   ['w.w', '.w.', 'w.w'],
    batonU: ['..w', '.w.', 'w..'],
    batonH: ['www'],
    batonD: ['w..', '.w.', '..w']
  };

  /* ---- Animations ------------------------------------------------------ */
  /*
   * Pose fields (all optional):
   *   legs   stand | stepL | stepR | sit
   *   armL, armR   down | out | up | ear
   *   eyes   open | blink | happy | wide | squint | sleep, plus left | right | up
   *          (the open eye nudged a pixel that way)
   *   mouth  smile | flat | open | big | wavy
   *   light  off | dim | on
   *   y      body, arms and head move down this many pixels (legs stay put)
   *   hx, hy extra head offset (sway, nod)
   *   x      whole character sideways (shake, dash)
   *   jump   whole character up; the shadow shrinks
   *   fx     [[glyph, x, y, flip], ...] in canvas pixels
   *   t      hold this pose for t ticks (default 1)
   *
   * Animation fields:
   *   ms     tick length in milliseconds
   *   beat   true: tick length follows the tempo instead (two ticks a beat)
   *   base   pose merged under every frame
   *   still  frame shown on its own when reduced motion is on
   *   frames the poses
   *
   * Timing comes from the clock, not from counting ticks: a loop shows the
   * frame that wall-clock time says it should, and a reaction the frame that
   * the time since it started says. Two screens playing the same thing are
   * therefore in step with each other, even if one of them drops a tick.
   */
  var ANIMS = {
    /* Paused, or playing nothing in particular: stands, breathes, blinks. */
    idle: {
      ms: 400, still: 0, base: { light: 'dim', mouth: 'smile' },
      frames: [
        { t: 4 }, { y: 1, t: 4 }, { t: 2 }, { eyes: 'blink' }, { t: 1 },
        { y: 1, t: 4 }, { eyes: 'left', t: 3 }, { y: 1, eyes: 'right', t: 3 },
        { y: 1, t: 2 }, { t: 3 }, { eyes: 'blink' }, {}, { eyes: 'blink' },
        { y: 1, t: 4 }
      ]
    },

    /* Music playing, pop and anything unrecognised: an eight step dance, two
       steps to the beat. The other dance styles are further down. */
    dance: {
      beat: true, still: 4, base: { eyes: 'happy', mouth: 'big', light: 'on' },
      frames: [
        { hx: -1, armL: 'up', armR: 'out', legs: 'stepL', fx: [['note', 2, 13]] },
        { y: 1, armL: 'out', armR: 'out', light: 'dim', mouth: 'smile', fx: [['note', 1, 10]] },
        { hx: 1, armL: 'out', armR: 'up', legs: 'stepR', fx: [['note', 1, 7], ['note2', 33, 13]] },
        { y: 1, armL: 'out', armR: 'out', light: 'dim', mouth: 'smile', fx: [['note2', 33, 10]] },
        { hx: -1, armL: 'up', armR: 'up', legs: 'stepL', fx: [['note2', 33, 7], ['note', 3, 15]] },
        { y: 1, light: 'dim', mouth: 'smile', eyes: 'open', fx: [['note', 2, 12]] },
        { jump: 2, armL: 'up', armR: 'up', fx: [['note', 1, 9], ['sparkS', 34, 9]] },
        { y: 1, armL: 'out', armR: 'out', light: 'dim', mouth: 'smile', fx: [['note', 1, 6]] }
      ]
    },

    /*
     * Dance styles. Each is its own loop, picked from the genre of the song
     * by dance-styles.js. `dance` above is pop and the default. All are
     * beat-driven, so the tempo sets the speed of whichever is showing.
     */

    /* Rock and metal: headbang, one fist up, then both. */
    danceRock: {
      beat: true, still: 0, base: { eyes: 'squint', mouth: 'big', light: 'on' },
      frames: [
        { hy: -1, armR: 'up', fx: [['bolt', 33, 5]] },
        { hy: 3, y: 1, armR: 'up', mouth: 'open', light: 'dim' },
        { hy: -1, armR: 'up', fx: [['bolt', 34, 7]] },
        { hy: 3, y: 1, armR: 'up', mouth: 'open', light: 'dim' },
        { hy: -1, jump: 1, armL: 'up', armR: 'up', fx: [['bolt', 1, 6], ['bolt', 34, 5]] },
        { hy: 3, y: 1, armL: 'up', armR: 'up', mouth: 'open', light: 'dim' },
        { hy: -1, armL: 'up', fx: [['bolt', 1, 7]] },
        { hy: 3, y: 1, armL: 'up', mouth: 'open', light: 'dim' }
      ]
    },

    /* Hip-hop and R&B: a low bounce, leaning side to side, hand by his ear. */
    danceHipHop: {
      beat: true, still: 0, base: { mouth: 'flat', light: 'dim' },
      frames: [
        { y: 2, x: -1, hx: -1, armL: 'out', armR: 'ear', eyes: 'left', light: 'on' },
        { x: -1, armL: 'out', armR: 'ear', eyes: 'left' },
        { y: 2, x: 1, hx: 1, armL: 'ear', armR: 'out', eyes: 'right', light: 'on' },
        { x: 1, armL: 'ear', armR: 'out', eyes: 'right' },
        { y: 2, x: -1, hx: -1, armR: 'up', eyes: 'happy', mouth: 'smile', light: 'on', fx: [['note2', 1, 8]] },
        { x: -1, armR: 'ear', eyes: 'happy', mouth: 'smile' },
        { y: 2, x: 1, hx: 1, armL: 'up', eyes: 'happy', mouth: 'smile', light: 'on', fx: [['note2', 32, 8]] },
        { x: 1, armL: 'ear', eyes: 'happy', mouth: 'smile' }
      ]
    },

    /* Electronic and dance: a fist pump with the light strobing and rings pulsing out. */
    danceElectro: {
      beat: true, still: 0, base: { eyes: 'wide', mouth: 'big', armL: 'out', armR: 'out' },
      frames: [
        { jump: 1, armR: 'up', light: 'on', fx: [['wave1', 34, 18], ['wave1', 4, 18, true]] },
        { light: 'off', mouth: 'smile', fx: [['wave2', 35, 17], ['wave2', 2, 17, true]] },
        { jump: 1, armR: 'up', light: 'on', fx: [['wave3', 37, 16], ['wave3', 0, 16, true]] },
        { light: 'off', mouth: 'smile' },
        { jump: 1, armL: 'up', light: 'on', fx: [['wave1', 34, 18], ['wave1', 4, 18, true]] },
        { light: 'off', mouth: 'smile', fx: [['wave2', 35, 17], ['wave2', 2, 17, true]] },
        { jump: 1, armL: 'up', armR: 'up', eyes: 'happy', light: 'on', fx: [['wave3', 37, 16], ['wave3', 0, 16, true]] },
        { light: 'off', mouth: 'smile' }
      ]
    },

    /* Jazz and blues: eyes shut, a slow sway, a finger snap on two and four. */
    danceJazz: {
      beat: true, still: 2, base: { eyes: 'sleep', mouth: 'smile', light: 'dim' },
      frames: [
        { x: -2, hx: -1, armL: 'out', legs: 'stepR', fx: [['note', 33, 12]] },
        { x: -2, hx: -1, armL: 'out', y: 1, fx: [['note', 34, 9]] },
        { armR: 'out', light: 'on', fx: [['sparkS', 33, 24]] },
        { x: 2, hx: 1, armR: 'out', legs: 'stepL', fx: [['note', 2, 12]] },
        { x: 2, hx: 1, armR: 'out', y: 1, fx: [['note', 1, 9]] },
        { x: 2, hx: 1, armR: 'ear', eyes: 'happy', fx: [['note', 1, 6]] },
        { armL: 'out', light: 'on', fx: [['sparkS', 4, 24]] },
        { x: -2, hx: -1, armL: 'ear', eyes: 'happy' }
      ]
    },

    /* Classical: conducting. The right hand beats down, out and up with a baton. */
    danceClassical: {
      beat: true, still: 2, base: { eyes: 'sleep', mouth: 'smile', armL: 'out', light: 'dim' },
      frames: [
        { armR: 'down', hy: 1, fx: [['batonD', 28, 31]] },
        { armR: 'out', fx: [['batonH', 32, 28]] },
        { armR: 'up', hy: -1, eyes: 'open', light: 'on', fx: [['batonU', 34, 16], ['note', 2, 12]] },
        { armR: 'up', hy: -1, fx: [['batonU', 34, 16], ['note', 1, 9]] },
        { armR: 'out', fx: [['batonH', 32, 28], ['note', 1, 6]] },
        { armR: 'down', hy: 1, fx: [['batonD', 28, 31]] },
        { armR: 'out', armL: 'up', eyes: 'open', light: 'on', fx: [['batonH', 32, 28]] },
        { armR: 'up', armL: 'up', hy: -1, eyes: 'happy', mouth: 'big', light: 'on', fx: [['batonU', 34, 16], ['sparkS', 2, 14]] }
      ]
    },

    /* Country and folk: a toe-tap and a nod, a strumming hand, a little hop to finish. */
    danceCountry: {
      beat: true, still: 0, base: { eyes: 'happy', mouth: 'smile', light: 'dim' },
      frames: [
        { legs: 'stepL', hy: 1, armR: 'out', light: 'on' },
        { },
        { legs: 'stepL', hy: 1, armR: 'out', light: 'on' },
        { hx: -1 },
        { legs: 'stepR', hy: 1, armL: 'out', light: 'on' },
        { },
        { legs: 'stepR', hy: 1, armL: 'out', light: 'on' },
        { jump: 2, armL: 'out', armR: 'out', mouth: 'big', light: 'on', fx: [['sparkS', 4, 22], ['sparkS', 33, 22]] }
      ]
    },

    /* Chill and ambient: a slow float off the ground, at half speed. */
    danceChill: {
      beat: true, still: 1, base: { eyes: 'sleep', mouth: 'smile', armL: 'out', armR: 'out' },
      frames: [
        { jump: 1, light: 'dim', t: 2, fx: [['dot1', 4, 14], ['dot1', 35, 20]] },
        { jump: 2, light: 'on', t: 2, fx: [['dot1', 4, 12], ['dot1', 35, 18], ['sparkS', 32, 6]] },
        { jump: 3, light: 'on', armL: 'down', armR: 'down', t: 2, fx: [['dot1', 4, 10], ['dot1', 35, 16]] },
        { jump: 2, light: 'dim', t: 2, fx: [['dot1', 4, 8], ['dot1', 35, 14], ['sparkS', 3, 4]] }
      ]
    },

    /* Kids' music: star jumps, then a hop to each side. */
    danceKids: {
      beat: true, still: 0, base: { eyes: 'happy', mouth: 'big', light: 'on' },
      frames: [
        { jump: 3, armL: 'up', armR: 'up', fx: [['star', 1, 6], ['star', 34, 10]] },
        { y: 1, eyes: 'wide', light: 'dim' },
        { jump: 3, armL: 'up', armR: 'up', fx: [['star', 2, 10], ['heart', 32, 3]] },
        { y: 1, eyes: 'wide', light: 'dim' },
        { jump: 1, x: -1, armL: 'up', armR: 'out', legs: 'stepL', fx: [['star', 1, 6]] },
        { x: -1, armL: 'out', armR: 'out', light: 'dim' },
        { jump: 1, x: 1, armL: 'out', armR: 'up', legs: 'stepR', fx: [['star', 34, 6]] },
        { x: 1, armL: 'out', armR: 'out', light: 'dim' }
      ]
    },

    /* Holiday music: ringing a hand in the air while snow comes down. */
    danceFestive: {
      beat: true, still: 0, base: { eyes: 'happy', mouth: 'smile', light: 'on' },
      frames: [
        { hx: -1, armR: 'up', fx: [['snow', 3, 2], ['snow', 35, 10], ['snow', 10, 0], ['sparkS', 34, 15]] },
        { armR: 'out', light: 'dim', fx: [['snow', 3, 6], ['snow', 35, 14], ['snow', 10, 3]] },
        { hx: 1, armR: 'up', fx: [['snow', 3, 10], ['snow', 35, 18], ['snow', 28, 0], ['sparkS', 34, 15]] },
        { armR: 'out', light: 'dim', y: 1, fx: [['snow', 3, 14], ['snow', 35, 22], ['snow', 28, 3]] },
        { hx: -1, armL: 'up', fx: [['snow', 3, 18], ['snow', 35, 2], ['snow', 12, 0], ['sparkS', 3, 15]] },
        { armL: 'out', light: 'dim', fx: [['snow', 3, 22], ['snow', 35, 6], ['snow', 12, 3]] },
        { hx: 1, armL: 'up', armR: 'up', mouth: 'big', fx: [['snow', 1, 0], ['snow', 35, 10], ['sparkS', 3, 15], ['sparkS', 34, 15]] },
        { armL: 'out', armR: 'out', light: 'dim', y: 1, fx: [['snow', 1, 4], ['snow', 35, 14]] }
      ]
    },

    /* Nothing playing: sat down, eyes shut, Zs drifting up. */
    sleep: {
      ms: 800, still: 1,
      base: { legs: 'sit', eyes: 'sleep', mouth: 'flat', light: 'off', hy: 1 },
      frames: [
        { y: 3, fx: [['z', 29, 15]] },
        { y: 3, fx: [['z', 30, 12], ['Z', 32, 6]] },
        { y: 2, fx: [['z', 31, 9], ['Z', 33, 3]] },
        { y: 2, fx: [['Z', 34, 1]] }
      ]
    },

    /* Voice search open: hand to ear, wide eyes, sound arriving. */
    listen: {
      ms: 320, still: 2,
      base: { eyes: 'wide', mouth: 'open', armR: 'ear', hx: 1 },
      frames: [
        { light: 'on', fx: [['wave3', 36, 15, true]] },
        { light: 'on', y: 1, fx: [['wave2', 34, 16, true], ['wave3', 36, 15, true]] },
        { light: 'dim', fx: [['wave1', 32, 17, true], ['wave2', 34, 16, true], ['wave3', 36, 15, true]] },
        { light: 'dim', y: 1 }
      ]
    },

    /* Searching: looks up and away while a thought trail grows. */
    think: {
      ms: 380, still: 2, base: { mouth: 'flat' },
      frames: [
        { eyes: 'up', light: 'on', fx: [['dot1', 10, 11]] },
        { eyes: 'up', light: 'dim', fx: [['dot1', 10, 11], ['dot', 7, 7]] },
        { eyes: 'left', light: 'on', fx: [['dot1', 10, 11], ['dot', 7, 7], ['dot3', 2, 2]] },
        { eyes: 'left', light: 'dim', y: 1, fx: [['dot', 7, 7], ['dot3', 2, 2]] }
      ]
    },

    /* Knob turned clockwise. Play flipped for anticlockwise. */
    knob: {
      ms: 130, still: 1,
      frames: [
        { eyes: 'right', hx: 1, light: 'on', fx: [['chev', 32, 17]] },
        { eyes: 'right', hx: 2, armR: 'out', light: 'on', fx: [['chev', 33, 17], ['chev', 36, 17]] },
        { eyes: 'right', hx: 1, armR: 'out', light: 'on', fx: [['chev', 36, 17]] },
        { light: 'dim' }
      ]
    },

    volUp: {
      ms: 150, still: 2,
      frames: [
        { armL: 'out', armR: 'out', eyes: 'wide', light: 'on', fx: [['wave1', 33, 18], ['wave1', 5, 18, true]] },
        { armL: 'up', armR: 'up', eyes: 'wide', mouth: 'big', light: 'on', fx: [['wave2', 34, 17], ['wave2', 3, 17, true]] },
        { jump: 1, armL: 'up', armR: 'up', eyes: 'happy', mouth: 'big', light: 'on', fx: [['wave3', 36, 16], ['wave3', 1, 16, true]] },
        { armL: 'out', armR: 'out', eyes: 'happy', light: 'dim' }
      ]
    },

    volDown: {
      ms: 170, still: 1,
      frames: [
        { y: 1, mouth: 'open', light: 'dim', fx: [['wave2', 34, 17], ['wave2', 3, 17, true]] },
        { y: 1, light: 'dim', fx: [['wave1', 33, 18], ['wave1', 5, 18, true]] },
        { y: 1, eyes: 'blink', light: 'off' },
        { light: 'off' }
      ]
    },

    /* Too loud: hands over ears, squinting, shaking. */
    loud: {
      ms: 110, still: 0,
      base: { armL: 'ear', armR: 'ear', eyes: 'squint', mouth: 'wavy' },
      frames: [
        { x: -1, light: 'on', fx: [['bang', 32, 4], ['wave3', 36, 14], ['wave3', 1, 14, true]] },
        { x: 1, light: 'off', fx: [['bang', 32, 4], ['wave2', 35, 15], ['wave2', 2, 15, true]] },
        { x: -1, light: 'on', fx: [['bang', 32, 3], ['wave3', 36, 14], ['wave3', 1, 14, true]] },
        { x: 1, light: 'off', fx: [['bang', 32, 3], ['wave2', 35, 15], ['wave2', 2, 15, true]] },
        { x: -1, light: 'on', fx: [['bang', 32, 4], ['wave3', 36, 14], ['wave3', 1, 14, true]] },
        { x: 1, light: 'off', fx: [['bang', 32, 4], ['wave2', 35, 15], ['wave2', 2, 15, true]] },
        { x: -1, light: 'on', fx: [['wave3', 36, 14], ['wave3', 1, 14, true]] },
        { x: 1, light: 'off', fx: [['wave2', 35, 15], ['wave2', 2, 15, true]] },
        { x: -1, light: 'on' },
        { x: 1, light: 'off' },
        { eyes: 'wide', mouth: 'flat', armL: 'down', armR: 'down', light: 'dim', t: 3 }
      ]
    },

    /* Skip forward: a dash to the right. Play flipped for skip back. */
    skip: {
      ms: 120, still: 2,
      frames: [
        { eyes: 'right', hx: 1, light: 'on', fx: [['chev', 32, 18]] },
        { eyes: 'right', x: 1, hx: 2, armL: 'out', legs: 'stepL', light: 'on', fx: [['chev', 32, 18], ['chev', 35, 18]] },
        { eyes: 'right', x: 2, hx: 2, armL: 'out', legs: 'stepL', light: 'on', fx: [['chev', 34, 18], ['chev', 37, 18]] },
        { eyes: 'right', x: 1, hx: 1, fx: [['chev', 37, 18]] },
        { light: 'dim' }
      ]
    },

    /* A guest added a song: jumps for joy. */
    cheer: {
      ms: 150, still: 2,
      base: { eyes: 'happy', mouth: 'big', light: 'on' },
      frames: [
        { y: 2, mouth: 'smile' },
        { jump: 3, armL: 'up', armR: 'up', fx: [['spark', 2, 10], ['spark', 33, 8]] },
        { jump: 4, armL: 'up', armR: 'up', fx: [['heart', 32, 2], ['sparkS', 3, 7]] },
        { jump: 2, armL: 'up', armR: 'up', fx: [['heart', 32, 1]] },
        { y: 1, armL: 'out', armR: 'out', mouth: 'smile', fx: [['heart', 32, 0]] },
        { jump: 3, armL: 'up', armR: 'up', fx: [['plus', 2, 6], ['spark', 33, 10]] },
        { jump: 4, armL: 'up', armR: 'up', fx: [['plus', 2, 4], ['sparkS', 34, 8]] },
        { jump: 1, armL: 'up', armR: 'up' },
        { y: 1, armL: 'up', armR: 'out', hx: -1 },
        { armL: 'out', armR: 'up', hx: 1 },
        { armL: 'up', armR: 'out', hx: -1 },
        { mouth: 'smile', light: 'dim' }
      ]
    },

    /* A song was voted up the queue: pumps both arms as arrows rise. */
    boost: {
      ms: 140, still: 3,
      base: { eyes: 'happy', mouth: 'big', light: 'on' },
      frames: [
        { y: 1, eyes: 'open', mouth: 'smile', armL: 'out', armR: 'out', fx: [['up', 2, 21], ['up', 33, 21]] },
        { jump: 1, armL: 'up', armR: 'up', fx: [['up', 2, 16], ['up', 33, 16]] },
        { y: 1, armL: 'out', armR: 'out', fx: [['up', 2, 11], ['up', 33, 11], ['up', 2, 22]] },
        { jump: 2, armL: 'up', armR: 'up', fx: [['up', 2, 6], ['up', 33, 6], ['up', 2, 17], ['up', 33, 22]] },
        { y: 1, armL: 'out', armR: 'out', fx: [['up', 2, 1], ['up', 33, 1], ['up', 2, 12], ['up', 33, 17]] },
        { jump: 2, armL: 'up', armR: 'up', fx: [['up', 2, 7], ['up', 33, 12], ['sparkS', 30, 3]] },
        { y: 1, armL: 'out', armR: 'out', fx: [['up', 2, 2], ['up', 33, 7]] },
        { jump: 1, armL: 'up', armR: 'up', fx: [['up', 33, 2]] },
        { mouth: 'smile', light: 'dim' }
      ]
    },

    /* Somebody tuned in to this speaker: a wave hello. */
    greet: {
      ms: 160, still: 1,
      base: { eyes: 'happy', mouth: 'big', light: 'on' },
      frames: [
        { jump: 1, eyes: 'wide', mouth: 'open' },
        { armR: 'up', hx: 1, fx: [['hi', 33, 6]] },
        { armR: 'out', fx: [['hi', 33, 5]] },
        { armR: 'up', hx: 1, fx: [['hi', 33, 5]] },
        { armR: 'out', fx: [['hi', 33, 5]] },
        { armR: 'up', hx: 1, fx: [['hi', 33, 5]] },
        { armR: 'out', y: 1, fx: [['hi', 33, 6]] },
        { armR: 'up', hx: 1 },
        { mouth: 'smile', light: 'dim' }
      ]
    },

    /* Somebody opened voice search: ears prick up before he settles to listen. */
    hark: {
      ms: 130, still: 2,
      base: { eyes: 'wide', mouth: 'open', light: 'on' },
      frames: [
        { jump: 2, fx: [['talk', 31, 5]] },
        { jump: 1, hx: 1, armR: 'out', fx: [['talk', 31, 4]] },
        { hx: 1, armR: 'ear', fx: [['talk', 31, 4]] },
        { hx: 1, armR: 'ear', y: 1, fx: [['talk', 31, 4]] },
        { hx: 1, armR: 'ear', light: 'dim' }
      ]
    },

    /* Woken from a nap by something starting to play. */
    wake: {
      ms: 170, still: 2,
      frames: [
        { legs: 'sit', y: 3, hy: 1, eyes: 'blink', mouth: 'flat' },
        { legs: 'sit', y: 2, eyes: 'wide', mouth: 'open', light: 'on', fx: [['bang', 32, 5]] },
        { jump: 2, eyes: 'wide', mouth: 'open', armL: 'out', armR: 'out', light: 'on', fx: [['bang', 32, 4]] },
        { light: 'on', t: 2 }
      ]
    },

    /* Something has been asked for and the speaker is still waking: taps
       his foot and looks up while his light comes on a step at a time. */
    warm: {
      ms: 210, still: 3, base: { mouth: 'flat', eyes: 'up' },
      frames: [
        { legs: 'stepL', light: 'off' },
        { light: 'dim', fx: [['dot', 30, 8]] },
        { legs: 'stepL', light: 'dim', fx: [['dot', 30, 8], ['dot', 33, 8]] },
        { light: 'on', fx: [['dot', 30, 8], ['dot', 33, 8], ['dot', 36, 8]] },
        { legs: 'stepL', light: 'on', eyes: 'right', mouth: 'smile', fx: [['sparkS', 33, 4]] },
        { y: 1, light: 'dim', eyes: 'open', mouth: 'smile' }
      ]
    },

    /* What was starting never began: a start, a shake of the head, a shrug. */
    oops: {
      ms: 150, still: 6, base: { mouth: 'wavy', light: 'off' },
      frames: [
        { jump: 1, eyes: 'wide', mouth: 'open', light: 'on', fx: [['bang', 32, 4]] },
        { hx: -1, eyes: 'squint', fx: [['bang', 32, 5]] },
        { hx: 1, eyes: 'squint' },
        { hx: -1, eyes: 'squint' },
        { hx: 1, eyes: 'squint' },
        { eyes: 'squint' },
        { y: 1, armL: 'out', armR: 'out', eyes: 'open', mouth: 'flat', t: 4 },
        { y: 1, eyes: 'blink', mouth: 'flat' },
        { mouth: 'flat', light: 'dim' }
      ]
    }
  };

  /* ---- Drawing --------------------------------------------------------- */

  function blit(ctx, pal, rows, x, y, flip) {
    for (var r = 0; r < rows.length; r++) {
      var row = rows[r], w = row.length;
      for (var c = 0; c < w; c++) {
        var ch = row.charAt(c);
        if (ch === '.') continue;
        var col = pal[ch];
        if (!col) continue;
        ctx.fillStyle = col;
        ctx.fillRect(x + (flip ? w - 1 - c : c), y + r, 1, 1);
      }
    }
  }

  /* A variant is either a list of rows (placed at the part's `at`) or
     { at: [x, y], px: rows } when it needs its own position. */
  function resolve(part, name) {
    var v = part.v[name];
    if (!v) return null;
    if (Array.isArray(v)) return { x: part.at[0], y: part.at[1], px: v };
    return { x: v.at[0], y: v.at[1], px: v.px };
  }

  function mirrorX(x, rows) { return W - x - rows[0].length; }

  function drawPart(ctx, ch, partName, variantName, dx, dy, mirrored) {
    var part = ch.parts[partName];
    if (!part) return;
    var v = resolve(part, variantName) || resolve(part, part.def || Object.keys(part.v)[0]);
    if (!v) return;
    var x = mirrored ? mirrorX(v.x, v.px) : v.x;
    blit(ctx, ch.palette, v.px, x + dx, v.y + dy, mirrored);
  }

  function drawPose(ctx, ch, pose, flipAll) {
    var p = ch.parts;
    var ox = pose.x || 0, jump = pose.jump || 0;
    var by = (pose.y || 0) - jump;
    var hx = ox + (pose.hx || 0), hy = by + (pose.hy || 0);

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, HH);
    if (flipAll) ctx.setTransform(-1, 0, 0, 1, W, 0);

    // Shadow: shrinks as he leaves the ground.
    var sw = Math.max(4, (ch.shadow || 14) - jump * 2);
    ctx.fillStyle = 'rgba(0,0,0,0.38)';
    ctx.fillRect(Math.round(W / 2 - sw / 2) + ox, GROUND, sw, 1);
    ctx.fillRect(Math.round(W / 2 - sw / 2) + ox + 2, GROUND + 1, sw - 4, 1);

    // Legs. stepR is stepL mirrored unless the character draws its own.
    var legs = pose.legs || 'stand';
    if (legs === 'stepR' && !p.legs.v.stepR) drawPart(ctx, ch, 'legs', 'stepL', ox, -jump, true);
    else drawPart(ctx, ch, 'legs', legs, ox, -jump, false);

    drawPart(ctx, ch, 'body', 'base', ox, by, false);
    drawPart(ctx, ch, 'arm', pose.armL || 'down', ox, by, false);
    drawPart(ctx, ch, 'arm', pose.armR || 'down', ox, by, true);

    drawPart(ctx, ch, 'head', 'base', hx, hy, false);
    drawPart(ctx, ch, 'light', pose.light || 'off', hx, hy, false);

    // Eyes: the part is the left eye; the right eye is its mirror image.
    // Looking left, right or up is the open eye nudged one pixel that way.
    var eyes = pose.eyes || 'open';
    var ex = eyes === 'left' ? -1 : eyes === 'right' ? 1 : 0;
    var ey = eyes === 'up' ? -1 : 0;
    var ev = resolve(p.eyes, (ex || ey) ? 'open' : eyes) || resolve(p.eyes, 'open');
    blit(ctx, ch.palette, ev.px, ev.x + hx + ex, ev.y + hy + ey, false);
    blit(ctx, ch.palette, ev.px, mirrorX(ev.x, ev.px) + hx + ex, ev.y + hy + ey, true);

    drawPart(ctx, ch, 'mouth', pose.mouth || 'smile', hx, hy, false);

    var fx = pose.fx;
    if (fx) {
      for (var i = 0; i < fx.length; i++) {
        var g = FX[fx[i][0]];
        if (g) blit(ctx, ch.palette, g, fx[i][1], fx[i][2] - (fx[i][4] ? jump : 0), !!fx[i][3]);
      }
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  function poseOf(anim, index) {
    var f = anim.frames[index];
    if (!anim.base) return f;
    var out = {}, k;
    for (k in anim.base) out[k] = anim.base[k];
    for (k in f) out[k] = f[k];
    return out;
  }

  /* Tick length for an animation. Beat animations take two ticks a beat,
     halving the rate for fast songs so it never gets frantic or costly. */
  function tickMs(anim, bpm) {
    if (!anim.beat) return anim.ms;
    var b = bpm || 110;
    while (b > 150) b = b / 2;
    while (b < 60) b = b * 2;
    return Math.round(60000 / b / 2);
  }

  function ticksOf(anim) {
    if (anim._ticks) return anim._ticks;
    var n = 0;
    for (var i = 0; i < anim.frames.length; i++) n += anim.frames[i].t || 1;
    anim._ticks = n;
    return n;
  }

  function durationMs(name, bpm) {
    var anim = ANIMS[name];
    return ticksOf(anim) * tickMs(anim, bpm);
  }

  /* ---- Reduced motion -------------------------------------------------- */
  var motionOverride = null; // null: follow the system setting
  var mq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  var players = [];

  var motion = {
    reduced: function () {
      if (motionOverride !== null) return motionOverride;
      return !!(mq && mq.matches);
    },
    /* Pass true or false to force it (the demo harness does), null to follow the system. */
    set: function (value) {
      motionOverride = value;
      motion.apply();
    },
    apply: function () {
      var on = motion.reduced();
      document.documentElement.classList.toggle('reduced-motion', on);
      players.forEach(function (p) { p.refresh(); });
    }
  };
  if (mq) {
    var onMq = function () { motion.apply(); };
    if (mq.addEventListener) mq.addEventListener('change', onMq);
    else if (mq.addListener) mq.addListener(onMq);
  }

  /* ---- Player ---------------------------------------------------------- */
  /*
   * create(canvas, { character, scale }) returns a player:
   *   play(name, { bpm, flip, once, onDone, epoch, startAt })
   *       Start an animation. A loop is phased from `epoch` (a Date.now()
   *       value, default 0) and a once-only reaction from `startAt` (default
   *       now), so every screen given the same numbers shows the same frame.
   *   setTempo(bpm, epoch)                      retime a beat animation
   *   setCharacter(idOrObject)
   *   setScale(n)                               CSS size = 40 * n pixels
   *   destroy()
   */
  function create(canvas, opts) {
    opts = opts || {};
    var ctx = canvas.getContext('2d');
    canvas.width = W;
    canvas.height = HH;
    canvas.classList.add('homie-sprite');

    var ch = lookup(opts.character);
    var cur = { name: 'idle', anim: ANIMS.idle, i: 0, bpm: null, flip: false, once: false, onDone: null, origin: 0 };
    var timer = null;

    function lookup(c) {
      if (c && typeof c === 'object') return c;
      return H.characters.byId[c] || H.characters.byId[H.characters.defaultId];
    }

    function draw() { drawPose(ctx, ch, poseOf(cur.anim, cur.i), cur.flip); }
    function show(i) {
      if (i === cur.i && !cur.dirty) return;
      cur.i = i;
      cur.dirty = false;
      draw();
    }

    function finish() {
      var done = cur.onDone;
      cur.onDone = null;
      if (done) done();
    }

    /* Work out from the clock which frame should be showing, draw it if it
       changed, and wake up again at the next frame boundary. */
    function schedule() {
      clearTimeout(timer);
      timer = null;
      var anim = cur.anim, last = anim.frames.length - 1;
      var tick = tickMs(anim, cur.bpm), n = ticksOf(anim);
      var elapsed = Math.max(0, Date.now() - cur.origin);
      if (motion.reduced()) {
        // One readable still per mood; reactions hold theirs, then finish.
        show(Math.min(anim.still || 0, last));
        if (cur.once) timer = setTimeout(finish, Math.max(60, Math.max(900, n * tick) - elapsed));
        return;
      }
      var pos = elapsed / tick; // in ticks
      if (cur.once) {
        if (pos >= n) { show(last); finish(); return; }
      } else {
        pos = pos % n;
      }
      var acc = 0, i = 0, t = 1;
      for (; i <= last; i++) {
        t = anim.frames[i].t || 1;
        if (pos < acc + t) break;
        acc += t;
      }
      if (i > last) i = last;
      show(i);
      timer = setTimeout(schedule, Math.max(16, Math.ceil((acc + t - pos) * tick)));
    }

    var player = {
      canvas: canvas,
      /* name is an animation's name, or an animation itself: the same
         { ms | beat, base, still, frames } object the ANIMS table holds. */
      play: function (name, o) {
        o = o || {};
        var anim = name && typeof name === 'object' ? name : ANIMS[name];
        if (!anim || !anim.frames || !anim.frames.length) return;
        cur = {
          name: typeof name === 'object' ? (name.name || 'custom') : name, anim: anim, i: 0, dirty: true,
          bpm: o.bpm || null, flip: !!o.flip, once: !!o.once, onDone: o.onDone || null,
          origin: o.once ? (o.startAt || Date.now()) : (o.epoch || 0)
        };
        schedule();
      },
      current: function () { return cur.name; },
      setTempo: function (bpm, epoch) {
        cur.bpm = bpm || null;
        if (epoch != null && !cur.once) cur.origin = epoch;
      },
      setCharacter: function (c) { ch = lookup(c); draw(); },
      setScale: function (n) {
        canvas.style.width = (W * n) + 'px';
        canvas.style.height = (HH * n) + 'px';
      },
      refresh: function () { cur.dirty = true; schedule(); },
      destroy: function () {
        clearTimeout(timer);
        var at = players.indexOf(player);
        if (at >= 0) players.splice(at, 1);
      }
    };
    players.push(player);
    if (opts.scale) player.setScale(opts.scale);
    draw();
    return player;
  }

  /* Draw one frame of an animation without a player (posters, tests). */
  function still(canvas, character, name, index) {
    var ch = typeof character === 'object' ? character : H.characters.byId[character];
    canvas.width = W;
    canvas.height = HH;
    canvas.classList.add('homie-sprite');
    var anim = ANIMS[name];
    drawPose(canvas.getContext('2d'), ch, poseOf(anim, index == null ? (anim.still || 0) : index), false);
  }

  /* Tiny one-colour icons in the same grid format, for buttons and hints. */
  var ICONS = {
    play:  ['#.....', '###...', '#####.', '######', '#####.', '###...', '#.....'],
    pause: ['##..##', '##..##', '##..##', '##..##', '##..##', '##..##', '##..##'],
    next:  ['#...#.##', '##..#.##', '###.#.##', '#####.##', '###.#.##', '##..#.##', '#...#.##'],
    prev:  ['##.#...#', '##.#..##', '##.#.###', '##.#####', '##.#.###', '##.#..##', '##.#...#'],
    mic:   ['..###..', '..###..', '..###..', '#.###.#', '#.###.#', '.#####.', '...#...', '..###..'],
    list:  ['#.#####', '.......', '#.#####', '.......', '#.#####', '.......', '#.#####'],
    note:  ['...####', '...#..#', '...#..#', '...#..#', '.###.##', '####.##', '.##....'],
    vol:   ['...#....', '..##..#.', '####.#.#', '####...#', '####.#.#', '..##..#.', '...#....'],
    knob:  ['..####..', '.#....#.', '#..##..#', '#..##..#', '#......#', '#......#', '.#....#.', '..####..'],
    back:  ['...#....', '..#.....', '.#######', '#......#', '.#####.#', '..#....#', '...#####'],
    plus:  ['..##..', '..##..', '######', '######', '..##..', '..##..'],
    phone: ['.#####.', '.#...#.', '.#...#.', '.#...#.', '.#...#.', '.#####.', '.##.##.', '.#####.'],
    down:  ['#######', '.#####.', '..###..', '...#...'],
    up:    ['...#...', '..###..', '.#####.', '#######'],
    speaker: ['.#####.', '.#...#.', '.#.#.#.', '.#...#.', '.#.#.#.', '.##.##.', '.#.#.#.', '.#####.'],
    minus: ['######', '######'],
    search: ['.###...', '#...#..', '#...#..', '#...#..', '.###...', '....##.', '.....##'],
    house: ['...#...', '..###..', '.#####.', '#######', '.#...#.', '.#.#.#.', '.#####.']
  };

  function icon(name, color, scale) {
    var rows = ICONS[name] || ICONS.note;
    var c = document.createElement('canvas');
    c.width = rows[0].length;
    c.height = rows.length;
    c.className = 'homie-icon';
    c.style.width = (c.width * (scale || 3)) + 'px';
    c.style.height = (c.height * (scale || 3)) + 'px';
    c.setAttribute('aria-hidden', 'true');
    blit(c.getContext('2d'), { '#': color || '#ffffff' }, rows, 0, 0, false);
    return c;
  }

  /* Add an animation under a name, so anything that plays by name (the
     companion, the reactions table, an animation provider) can use it. */
  function register(name, anim) {
    if (!name || !anim || !anim.frames || !anim.frames.length) return false;
    ANIMS[name] = anim;
    return true;
  }

  H.sprites = {
    W: W, H: HH, GROUND: GROUND,
    FX: FX, ANIMS: ANIMS, register: register,
    create: create, still: still, drawPose: drawPose, poseOf: poseOf,
    tickMs: tickMs, durationMs: durationMs,
    motion: motion, icon: icon
  };
})(window.Homie = window.Homie || {});
