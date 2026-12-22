/*
 * Homie animation library: the moves.
 *
 * A move is a short list of poses for one part of him: what his legs and
 * body do, what his arms do, what his face does, or what is in the air
 * around him. An animation names one move for each (or writes its own) and
 * the engine lays them over each other tick by tick. Each move loops at its
 * own length, so a two-tick bounce under an eight-tick arm phrase just
 * works.
 *
 * Dances use two ticks to the beat. Keep the length of a move a power of two
 * (1, 2, 4, 8, 16) so that whatever it is combined with still fits a 16-beat
 * screensaver turn.
 *
 * aL, aR, e and m are short for armL, armR, eyes and mouth.
 *
 * In an animation, name moves in a string: "bounce", "sway stepTouch" (one
 * after the other), "pump*2 clap*2" (repeated).
 */
(function (H) {
  'use strict';
  var A = H.anim, M = A.MOVES;

  function add(map) { for (var k in map) if (Object.prototype.hasOwnProperty.call(map, k)) M[k] = map[k]; }

  /* ---- Helpers, also handy when writing an animation by hand ------------- */

  /* A glyph drifting: n ticks, starting at (x, y), moving (dx, dy) a tick. */
  function drift(g, x, y, dx, dy, n, flip) {
    var f = [];
    for (var i = 0; i < n; i++) f.push({ fx: [[g, x + dx * i, y + dy * i, !!flip]] });
    return f;
  }
  /* Lay several effect tracks over each other. */
  function zip() {
    var n = 1, i, t, out = [];
    for (t = 0; t < arguments.length; t++) n = A._lcm(n, arguments[t].length);
    for (i = 0; i < n; i++) {
      var fx = [];
      for (t = 0; t < arguments.length; t++) {
        var p = arguments[t][i % arguments[t].length];
        if (p.fx) fx = fx.concat(p.fx);
      }
      out.push({ fx: fx });
    }
    return out;
  }
  /* Walking from x = from to x = to in n steps (he steps off the edge of the
     canvas at about 30 either way). */
  function walk(from, to, n, extra) {
    var f = [];
    for (var i = 0; i < n; i++) {
      var p = { x: Math.round(from + (to - from) * (i + 1) / n), legs: i % 2 ? 'stepR' : 'stepL' };
      if (i % 2) p.y = 1;
      if (extra) for (var k in extra) p[k] = extra[k];
      f.push(p);
    }
    return f;
  }
  /* The same pose n times with something changing: rep(4, function (i) {...}) */
  function rep(n, fn) { var f = []; for (var i = 0; i < n; i++) f.push(fn(i)); return f; }
  /* One list after another. */
  function seq() { var f = []; for (var i = 0; i < arguments.length; i++) f = f.concat(arguments[i]); return f; }
  /* Every pose of a list with the same extra fields. */
  function withAll(list, extra) {
    return list.map(function (p) { var q = {}, k; for (k in p) q[k] = p[k]; for (k in extra) q[k] = extra[k]; return q; });
  }
  A.drift = drift; A.zip = zip; A.walk = walk; A.rep = rep; A.seq = seq; A.withAll = withAll;

  /* ---- Legs and body ------------------------------------------------------ */
  add({
    still:      [{}],
    bounce:     [{ y: 1 }, {}],
    deep:       [{ y: 2, legs: 'squat' }, {}],
    bob:        [{ hy: 1 }, {}],
    nod:        [{ hy: 2, y: 1 }, { hy: -1 }],
    headbang:   [{ hy: -1 }, { hy: 3, y: 1 }],
    sway:       [{ x: -1, hx: -1 }, {}, { x: 1, hx: 1 }, {}],
    swayBig:    [{ x: -2, hx: -1, legs: 'stepR' }, { x: -1 }, { x: 2, hx: 1, legs: 'stepL' }, { x: 1 }],
    lean:       [{ x: -1, hx: -2, t: 2 }, { x: 1, hx: 2, t: 2 }],
    rock:       [{ x: -1, hx: -2, legs: 'stepR' }, { x: 1, hx: 2, legs: 'stepL' }],
    march:      [{ legs: 'stepL' }, {}, { legs: 'stepR' }, {}],
    knees:      [{ legs: 'kneeL', jump: 1 }, {}, { legs: 'kneeR', jump: 1 }, {}],
    stomp:      [{ legs: 'kneeL' }, { y: 1 }, { legs: 'kneeR' }, { y: 1 }],
    stepTouch:  [{ x: -2, legs: 'stepL' }, { x: -2, y: 1 }, { x: 2, legs: 'stepR' }, { x: 2, y: 1 }],
    slide:      [{ x: -3, legs: 'outL' }, { x: -3, y: 1 }, { x: 3, legs: 'outR' }, { x: 3, y: 1 }],
    taps:       [{ legs: 'outL' }, {}, { legs: 'outR' }, {}],
    heelToe:    [{ legs: 'outL' }, { legs: 'stepL' }, { legs: 'outR' }, { legs: 'stepR' }],
    kicks:      [{ legs: 'kickL', x: 1 }, { y: 1 }, { legs: 'kickR', x: -1 }, { y: 1 }],
    cancan:     [{ legs: 'kneeL' }, { legs: 'kickL', jump: 1 }, { legs: 'kneeR' }, { legs: 'kickR', jump: 1 }],
    hop:        [{ jump: 2 }, {}],
    hopBig:     [{ jump: 4, legs: 'dangle' }, { y: 1 }],
    pogo:       [{ jump: 3, legs: 'dangle' }, { jump: 6, legs: 'dangle' }, { jump: 3, legs: 'dangle' }, { y: 2, legs: 'squat' }],
    leap:       [{ y: 2, legs: 'squat' }, { jump: 5, legs: 'dangle' }, { jump: 8, legs: 'wide' }, { jump: 4, legs: 'dangle' }],
    wideBounce: [{ legs: 'wide', y: 1 }, { legs: 'wide' }],
    squats:     [{ legs: 'squat', y: 2 }, { legs: 'wide' }],
    jacks:      [{ legs: 'wide', jump: 1 }, {}],
    twist:      [{ hx: -1, x: 1, legs: 'stepL' }, { hx: 1, x: -1, legs: 'stepR' }],
    shuffle:    [{ x: -1, legs: 'stepL' }, { x: 1, legs: 'stepR' }],
    runMan:     [{ legs: 'kneeL', y: 1 }, { legs: 'outL', x: -1 }, { legs: 'kneeR', y: 1 }, { legs: 'outR', x: 1 }],
    tiptoe:     [{ legs: 'toes', y: -1 }, {}],
    onToes:     [{ legs: 'toes', y: -1 }],
    float:      [{ jump: 1, legs: 'dangle', t: 2 }, { jump: 2, legs: 'dangle', t: 2 }, { jump: 3, legs: 'dangle', t: 2 }, { jump: 2, legs: 'dangle', t: 2 }],
    hover:      [{ jump: 5, legs: 'dangle' }, { jump: 6, legs: 'dangle' }],
    spinJump:   [{ y: 1 }, { jump: 3, face: 'back' }, { jump: 4, legs: 'dangle' }, {}],
    turnRound:  [{ t: 2 }, { face: 'back', x: 1, t: 2 }, { face: 'back', x: -1, t: 2 }, { t: 2 }],
    sit:        [{ legs: 'sit', y: 3 }],
    sitBob:     [{ legs: 'sit', y: 3 }, { legs: 'sit', y: 4 }],
    sitSway:    [{ legs: 'sit', y: 3, hx: -1, t: 2 }, { legs: 'sit', y: 3, hx: 1, t: 2 }],
    floor:      [{ legs: 'splay', y: 5 }],
    floorBob:   [{ legs: 'splay', y: 5 }, { legs: 'splay', y: 5, hy: 1 }],
    splits:     [{ legs: 'split', y: 5 }],
    wideStand:  [{ legs: 'wide' }],
    lunge:      [{ legs: 'outL', x: 1, y: 1 }, { legs: 'outL', x: 1 }],
    lungeSwap:  [{ legs: 'outL', x: 1, y: 1, t: 2 }, { legs: 'outR', x: -1, y: 1, t: 2 }],
    oneLeg:     [{ legs: 'kneeL' }],
    balance:    [{ legs: 'kneeL', hx: -1, t: 2 }, { legs: 'kneeL', hx: 1, t: 2 }],
    breathe:    [{ t: 4 }, { y: 1, t: 4 }],
    breatheSit: [{ legs: 'sit', y: 3, t: 4 }, { legs: 'sit', y: 4, t: 4 }],
    shiver:     [{ x: -1 }, { x: 1 }],
    lie:        [{ rot: 1 }],
    lieBreathe: [{ rot: 1, t: 4 }, { rot: 1, ry: 1, t: 4 }],
    handstand:  [{ rot: 2, aL:'up', aR:'up' }],
    cartwheel:[{aL:'up',aR:'up',x:-6},{rot:1,aL:'up',aR:'up',x:-2,jump:2},{rot:2,aL:'up',aR:'up',x:2},{rot:3,aL:'up',aR:'up',x:6,jump:2}],
    headspin:   [{ rot: 2, aL:'out', aR:'out', legs: 'wide' }, { rot: 2, aL:'out', aR:'out', legs: 'wide', face: 'back' }],
    moonwalk:[{x:5,legs:'outL'},{x:3,legs:'toes',y:-1},{x:1,legs:'outR'},{x:-1,legs:'toes',y:-1},{x:-3,legs:'outL'},{x:-5,legs:'toes',y:-1},{x:-2,legs:'stepR'},{x:2,legs:'stepL'}],
    grapevine:[{x:-2,legs:'outL'},{x:-4,legs:'stepR'},{x:-5,legs:'outL'},{x:-5,y:1},{x:-3,legs:'outR'},{x:0,legs:'stepL'},{x:2,legs:'outR'},{x:2,y:1}],
    boxStep:[{x:-2,legs:'stepL'},{x:-2,jump:1},{x:2,legs:'stepR',jump:1},{x:2},{x:2,legs:'stepR'},{x:2,y:1},{x:-2,legs:'stepL',y:1},{x:-2}],
    chacha:[{x:-1,legs:'stepL'},{x:1,legs:'stepR'},{x:-1,legs:'stepL'},{y:1},{x:1,legs:'stepR'},{x:-1,legs:'stepL'},{x:1,legs:'stepR'},{y:1}],
    charleston:[{legs:'kickL',x:1},{legs:'stepL'},{legs:'outR',x:-1},{},{legs:'kickR',x:-1},{legs:'stepR'},{legs:'outL',x:1},{}],
    skip:       [{ legs: 'kneeL', jump: 2 }, { legs: 'stepL' }, { legs: 'kneeR', jump: 2 }, { legs: 'stepR' }],
    gallop:     [{ legs: 'kneeL', jump: 2, x: -1 }, { legs: 'outR', x: 1 }],
    waltz:[{x:-2,y:1,legs:'outL',t:2},{x:-1,legs:'toes',y:-1},{x:0,legs:'toes',y:-1},{x:2,y:1,legs:'outR',t:2},{x:1,legs:'toes',y:-1},{x:0,legs:'toes',y:-1}],
    plie:       [{ legs: 'squat', y: 2, t: 2 }, { legs: 'wide', t: 2 }, { legs: 'toes', y: -1, t: 2 }, { legs: 'wide', t: 2 }],
    bodyRoll:   [{ hx: -1, hy: -1 }, { hx: 1, y: 1 }, { hx: 1, hy: 1, y: 2, legs: 'squat' }, { hx: -1, y: 1 }]
  });

  /* ---- Arms --------------------------------------------------------------- */
  add({
    armsDown:   [{ aL:'down', aR:'down' }],
    armsOut:    [{ aL:'out', aR:'out' }],
    armsUp:     [{ aL:'up', aR:'up' }],
    armsHigh:   [{ aL:'high', aR:'high' }],
    armsHip:    [{ aL:'hip', aR:'hip' }],
    armsLow:    [{ aL:'low', aR:'low' }],
    armsFwd:    [{ aL:'fwd', aR:'fwd' }],
    armsFlex:   [{ aL:'flex', aR:'flex' }],
    armsEar:    [{ aL:'ear', aR:'ear' }],
    armsBack:   [{ aL:'none', aR:'none' }],
    pump:       [{ aL:'up', aR:'up' }, { aL:'out', aR:'out' }],
    pumpR:      [{ aR:'high' }, { aR:'flex' }],
    pumpL:      [{ aL:'high' }, { aL:'flex' }],
    pumpAlt:    [{ aL:'high', aR:'flex' }, { aL:'flex', aR:'flex' }, { aL:'flex', aR:'high' }, { aL:'flex', aR:'flex' }],
    roof:       [{ aL:'high', aR:'high' }, { aL:'flex', aR:'flex' }],
    reach:      [{ aL:'high', aR:'high' }, { aL:'up', aR:'up' }],
    alt:        [{ aL:'up', aR:'low' }, { aL:'out', aR:'out' }, { aL:'low', aR:'up' }, { aL:'out', aR:'out' }],
    seesaw:     [{ aL:'up', aR:'low' }, { aL:'low', aR:'up' }],
    waveR:      [{ aR:'up' }, { aR:'high' }],
    waveBoth:   [{ aL:'up', aR:'high' }, { aL:'high', aR:'up' }],
    clap:       [{ aL:'mid', aR:'mid', at: [['sparkS', 19, 25, 0, 'b']] }, { aL:'fwd', aR:'fwd' }],
    clapOut:    [{ aL:'mid', aR:'mid', at: [['sparkS', 19, 25, 0, 'b']] }, { aL:'out', aR:'out' }],
    disco:      [{ aR:'high', aL:'hip' }, { aR:'high', aL:'hip' }, { aR:'low', aL:'hip' }, { aR:'low', aL:'hip' }],
    discoSwap:  [{ aR:'high', aL:'low' }, { aR:'out', aL:'out' }, { aR:'low', aL:'high' }, { aR:'out', aL:'out' }],
    robot:      [{ aL:'flex', aR:'flexDn' }, { aL:'flexDn', aR:'flex' }],
    robotSlow:[{aL:'flex',aR:'flexDn',t:2},{aL:'flex',aR:'flex',t:2},{aL:'flexDn',aR:'flex',t:2},{aL:'flexDn',aR:'flexDn',t:2}],
    chicken:    [{ aL:'hip', aR:'hip' }, { aL:'low', aR:'low' }],
    flap:       [{ aL:'up', aR:'up' }, { aL:'low', aR:'low' }],
    shimmy:     [{ aL:'out', aR:'out', hx: -1 }, { aL:'out', aR:'out', hx: 1 }],
    swing:      [{ aL:'low', aR:'fwd' }, { aL:'fwd', aR:'low' }],
    floss:      [{ aL:'low', aR:'fwd', x: 1 }, { aL:'low', aR:'low' }, { aL:'fwd', aR:'low', x: -1 }, { aL:'low', aR:'low' }],
    windmillR:  [{ aR:'high' }, { aR:'out' }, { aR:'low' }, { aR:'down' }],
    circles:    [{ aL:'high', aR:'high' }, { aL:'out', aR:'out' }, { aL:'low', aR:'low' }, { aL:'out', aR:'out' }],
    snapR:      [{ aR:'out' }, { aR:'out', at: [['sparkS', 31, 24, 0, 'b']] }],
    snaps:[{aL:'low',aR:'out'},{aL:'low',aR:'out',at:[['sparkS',31,24,0,'b']]},{aL:'out',aR:'low'},{aL:'out',aR:'low',at:[['sparkS',6,24,0,'b']]}],
    sprinkler:  [{ aL:'ear', aR:'out' }, { aL:'ear', aR:'up' }, { aL:'ear', aR:'out' }, { aL:'ear', aR:'low' }],
    punches:    [{ aL:'fwd', aR:'out' }, { aL:'fwd', aR:'fwd' }, { aL:'out', aR:'fwd' }, { aL:'fwd', aR:'fwd' }],
    climb:      [{ aL:'high', aR:'flex' }, { aL:'flex', aR:'high' }],
    vogue:      [{ aL:'flex', aR:'ear' }, { aL:'ear', aR:'flex' }, { aL:'high', aR:'hip' }, { aL:'hip', aR:'high' }],
    routine8:[{aR:'out'},{aR:'out',aL:'out'},{aR:'mid',aL:'out'},{aR:'mid',aL:'mid'},{aR:'ear',aL:'mid'},{aR:'ear',aL:'ear'},{aR:'hip',aL:'ear'},{aR:'hip',aL:'hip'}],
    jazzHands:  [{ aL:'up', aR:'up', at: [['sparkS', 4, 16, 0, 'b'], ['sparkS', 33, 16, 0, 'b']] }, { aL:'out', aR:'out' }],
    pointUp:    [{ aR:'high', aL:'hip' }],
    pointAlt:   [{ aR:'high', aL:'low' }, { aR:'high', aL:'low' }, { aL:'high', aR:'low' }, { aL:'high', aR:'low' }],
    lassoR:     [{ aR:'high', R: ['lasso', -2, 0] }, { aR:'high', R: ['lasso', 1, 0] }],
    rowing:     [{ aL:'fwd', aR:'fwd' }, { aL:'mid', aR:'mid' }, { aL:'out', aR:'out' }, { aL:'mid', aR:'mid' }],
    swim:       [{ aL:'high', aR:'low' }, { aL:'out', aR:'fwd' }, { aL:'low', aR:'high' }, { aL:'fwd', aR:'out' }],
    hula:       [{ aL:'out', aR:'flexDn' }, { aL:'low', aR:'out' }, { aL:'flexDn', aR:'out' }, { aL:'out', aR:'low' }],
    wavesArm:   [{ aL:'low', aR:'up' }, { aL:'out', aR:'out' }, { aL:'up', aR:'low' }, { aL:'out', aR:'out' }],
    cheer:      [{ aL:'high', aR:'high' }, { aL:'hip', aR:'hip' }],
    yay:        [{ aL:'up', aR:'up' }, { aL:'high', aR:'high' }],
    shrug:      [{ aL:'flex', aR:'flex', hy: 1 }, { aL:'low', aR:'low' }],
    earR:       [{ aR:'ear' }],
    oneUp:      [{ aR:'up' }],
    strum:      [{ aL:'ear', aR:'fwd' }, { aL:'ear', aR:'mid' }],
    sticks:     [{ aL:'flex', aR:'low', L: 'stick', R: 'stickD' }, { aL:'low', aR:'flex', L: 'stickD', R: 'stick' }],
    keysPlay:   [{ aL:'fwd', aR:'low' }, { aL:'low', aR:'fwd' }],
    shake2:     [{ aL:'up', aR:'out' }, { aL:'out', aR:'up' }]
  });

  /* ---- Faces -------------------------------------------------------------- */
  add({
    happy:    [{ e:'happy', m:'big', light: 'on' }, { e:'happy', m:'smile', light: 'dim' }],
    joy:      [{ e:'happy', m:'big', light: 'on' }],
    grin:     [{ e:'open', m:'big', light: 'on' }, { e:'open', m:'smile', light: 'dim' }],
    cool:     [{ e:'half', m:'smirk', light: 'on' }, { e:'half', m:'smirk', light: 'dim' }],
    grit:     [{ e:'squint', m:'teeth', light: 'on' }, { e:'squint', m:'open', light: 'dim' }],
    fierce:   [{ e:'angry', m:'teeth', light: 'on' }, { e:'angry', m:'flat', light: 'dim' }],
    bliss:    [{ e:'sleep', m:'smile', light: 'on' }, { e:'sleep', m:'smile', light: 'dim' }],
    wow:      [{ e:'wide', m:'open', light: 'on' }, { e:'wide', m:'big', light: 'dim' }],
    sing:[{e:'happy',m:'yawn',light:'on'},{e:'happy',m:'open',light:'dim'},{e:'sleep',m:'yawn',light:'on'},{e:'happy',m:'smile',light:'dim'}],
    focus:    [{ e:'down', m:'flat', light: 'dim' }],
    calm:     [{ e:'open', m:'smile', light: 'dim' }],
    sleepy:   [{ e:'half', m:'flat', light: 'dim' }],
    asleep:   [{ e:'sleep', m:'flat', light: 'off' }],
    lookLR:   [{ e:'left', t: 2 }, { e:'right', t: 2 }],
    blinks:   [{ t: 6 }, { e:'blink' }, {}],
    strobe:   [{ light: 'on', e:'wide', m:'big' }, { light: 'off', e:'wide', m:'smile' }],
    eq:       [{ face: 'eq1', light: 'on' }, { face: 'eq2', light: 'dim' }, { face: 'eq3', light: 'on' }, { face: 'eq2', light: 'dim' }],
    love:     [{ e:'heart', m:'smile', light: 'on' }, { e:'heart', m:'big', light: 'dim' }],
    starry:   [{ e:'star', m:'big', light: 'on' }, { e:'star', m:'open', light: 'dim' }],
    cheeky:   [{ e:'happy', m:'tongue', light: 'on' }, { e:'open', eyeR: 'blink', m:'tongue', light: 'dim' }],
    whistle:  [{ e:'up', m:'oo', light: 'dim' }, { e:'up', m:'tiny', light: 'dim' }],
    winks:    [{ e:'open', m:'smile', light: 'dim', t: 3 }, { e:'open', eyeR: 'blink', m:'smirk', light: 'on' }],
    visor:    [{ face: 'visor', light: 'on' }, { face: 'visor2', light: 'off' }]
  });

  /* ---- In the air around him ---------------------------------------------- */
  var notesL = seq(drift('note', 3, 14, 0, -2, 4), drift('note2', 1, 16, 0, -3, 4));
  var notesR = seq(drift('note2', 32, 12, 0, -2, 4), drift('note', 34, 15, 0, -3, 4));
  add({
    notesL:   notesL,
    notesR:   notesR,
    notes:    zip(notesL, seq(notesR.slice(2), notesR.slice(0, 2))),
    hearts:   zip(drift('heart', 1, 14, 0, -2, 8), seq(rep(3, function () { return {}; }), drift('heart', 32, 12, 0, -3, 5))),
    sparkles:[{fx:[['spark',2,10],['sparkS',34,6]]},{fx:[['sparkS',3,11],['spark',33,5]]},{fx:[['sparkS',34,16]]},{fx:[['spark',33,15],['sparkS',4,4]]}],
    twinkle:  [{ fx: [['sparkS', 3, 6]], t: 2 }, { fx: [['sparkS', 34, 12]], t: 2 }, { fx: [['sparkS', 6, 18]], t: 2 }, { fx: [['sparkS', 32, 3]], t: 2 }],
    starsUp:  zip(drift('star', 1, 16, 0, -3, 4), drift('star', 34, 20, 0, -4, 4)),
    bolts:    [{ fx: [['bolt', 2, 5]] }, { fx: [] }, { fx: [['bolt', 34, 4]] }, { fx: [] }],
    rings:[{fx:[['wave1',34,18],['wave1',4,18,true]]},{fx:[['wave2',35,17],['wave2',2,17,true]]},{fx:[['wave3',37,16],['wave3',0,16,true]]},{fx:[]}],
    snowfall:zip(drift('snow',3,0,0,4,8),seq(drift('snow',35,16,0,4,4),drift('snow',33,0,0,4,4)),seq(drift('snow',10,2,0,2,4),drift('snow',28,0,0,2,4))),
    zs:[{fx:[['z',29,15]],t:2},{fx:[['z',30,12],['Z',32,6]],t:2},{fx:[['z',31,9],['Z',33,3]],t:2},{fx:[['Z',34,1]],t:2}],
    confetti:[{fx:[['conf1',2,-8]]},{fx:[['conf1',2,-3],['conf2',2,-12]]},{fx:[['conf1',2,2],['conf2',2,-7]]},{fx:[['conf1',2,7],['conf2',2,-2],['conf3',2,-11]]},{fx:[['conf2',2,3],['conf3',2,-6]]},{fx:[['conf2',2,8],['conf3',2,-1]]},{fx:[['conf3',2,4]]},{fx:[['conf3',2,9]]}],
    lasers:   [{ fx: [['laserA', 0, 0], ['laserB', 32, 0, true]] }, { fx: [] }, { fx: [['laserB', 3, 0], ['laserA', 29, 0, true]] }, { fx: [] }],
    bubbles:  zip(seq(drift('bub2', 3, 20, 0, -3, 4), drift('bub3', 2, 8, 0, -3, 4)), seq(drift('bub1', 35, 12, 0, -2, 4), drift('bub2', 34, 22, 0, -3, 4))),
    dust:     [{ fx: [['puff1', 8, 34], ['puff1', 28, 34]] }, { fx: [] }],
    raining:  [{ fx: [['rain', 1, 0], ['rain', 30, 2], ['rain', 14, 4]] }, { fx: [['rain', 2, 4], ['rain', 31, 6], ['rain', 15, 0]] }],
    fireworks:[{fx:[['fw1',5,8]]},{fx:[['fw2',3,6]]},{fx:[['fw3',2,5],['fw1',31,4]]},{fx:[['fw2',29,2]]},{fx:[['fw3',28,1]]},{fx:[['fw1',8,2]]},{fx:[['fw2',6,0]]},{fx:[]}],
    speakers: [{ fx: [['speaker', 0, 30], ['speaker', 34, 30], ['wave1', 7, 31], ['wave1', 31, 31, true]] }, { fx: [['speaker', 0, 29], ['speaker', 34, 29]] }],
    discoBall:[{fx:[['disco',16,0],['sparkS',10,3]]},{fx:[['disco',16,0],['sparkS',27,5]]},{fx:[['disco',16,0],['sparkS',12,7]]},{fx:[['disco',16,0],['sparkS',25,1]]}],
    sweatDrops: [{ fx: [['tear', 9, 12]] }, { fx: [['tear', 8, 15], ['tear', 31, 11]] }, { fx: [['tear', 32, 14]] }, { fx: [] }],
    nightSky: [{ fx: [['moon', 33, 2], ['stars1', 0, 0]], t: 4 }, { fx: [['moon', 33, 2], ['stars2', 0, 0]], t: 4 }],
    campfire: [{ fx: [['fireA', 33, 33]] }, { fx: [['fireB', 33, 33]] }]
  });
})(window.Homie = window.Homie || {});
