/*
 * Homie animation library: dances.
 *
 * Every dance follows the beat (two ticks to the beat) and loops in 2, 4, 8
 * or 16 beats, so it always fits a 16-beat screensaver turn. See README.md
 * for the recipe format; the moves named in strings are in moves.js.
 *
 *   D(id, name, energy 0-4, [tempo low, high] or null, tags, recipe)
 *
 * In a recipe aL, aR, e and m are short for armL, armR, eyes and mouth.
 */
(function (H) {
  'use strict';
  var A = H.anim, seq = A.seq;

  function D(slug, name, energy, tempo, tags, def) {
    def.beat = true;
    return A.add('dance', slug, name, energy, tempo, tags, def);
  }
  /* The same steps going the other way. */
  function X(frames) {
    return frames.map(function (p) {
      var q = {}, k;
      for (k in p) q[k] = p[k];
      if (q.x) q.x = -q.x;
      if (q.hx) q.hx = -q.hx;
      if (q.legs && /[LR]$/.test(q.legs)) q.legs = q.legs.replace(/[LR]$/, function (c) { return c === 'L' ? 'R' : 'L'; });
      var a = q.aL; q.aL = q.aR; q.aR = a;
      if (!q.aL) delete q.aL;
      if (!q.aR) delete q.aR;
      return q;
    });
  }
  var CLAP = [['sparkS', 19, 25, 0, 'b']];
  var SLOW = [50, 105], MID = [80, 135], UP = [100, 160], FAST = [120, 210];

  /* ---- The ten dances already in sprites.js ------------------------------ */
  D('eight-step', 'eight-step with his arms up', 3, MID, 'any', { from: 'dance' });
  D('headbang', 'headbangs with a fist up', 4, FAST, 'rock', { from: 'danceRock' });
  D('low-bounce', 'low bounce, leaning side to side', 2, [70, 120], 'hip-hop', { from: 'danceHipHop' });
  D('strobe-pump', 'fist pump with his light strobing', 4, FAST, 'electronic', { from: 'danceElectro' });
  D('snap-sway', 'slow sway with a finger snap', 1, [60, 130], 'jazz', { from: 'danceJazz' });
  D('conduct', 'conducts with a baton', 1, [50, 140], 'classical', { from: 'danceClassical' });
  D('toe-tap', 'toe-tap, a nod and a little hop', 2, MID, 'country', { from: 'danceCountry' });
  D('float', 'floats off the ground', 0, SLOW, 'chill', { from: 'danceChill' });
  D('star-jumps', 'star jumps', 4, UP, 'kids', { from: 'danceKids' });
  D('ring-bell', 'rings a hand in the falling snow', 2, MID, 'holiday', { from: 'danceFestive' });

  /* ---- Anything goes ------------------------------------------------------ */
  D('two-step', 'two-step', 2, MID, 'any', { body: 'stepTouch', arms: 'swing', face: 'happy' });
  D('side-sway','sways with a streamer held overhead',1,SLOW,'any',{body:'swayBig',base:{aL:'high',aR:'high'},more:[{at:[['hoopB',9,9,0,'b']],t:2},{at:[['hoopB',9,11,0,'b']],t:2}],face:'calm'});
  D('bounce-clap', 'bounces and claps', 2, MID, 'any', { body: 'bounce', arms: 'clap', face: 'happy' });
  D('hands-up-hop', 'hops with both hands pumping', 3, UP, 'any', { body: 'hop', arms: 'pump', face: 'joy', fx: 'sparkles' });
  D('head-nod','nods along, sat on a speaker',0,null,'any',{body:'bob',base:{legs:'sit',y:3,jump:8,aR:'ear',aL:'low',fx:[['speaker',17,30]]},face:'bliss'});
  D('eyes-shut-sway','sways with his eyes shut, a balloon in his hand',0,SLOW,'any',{body:[{x:-1,hx:-1,t:4},{x:1,hx:1,t:4}],base:{aR:'flex',R:'balloonB'},face:'bliss'});
  D('slow-turn', 'turns slowly on the spot', 1, SLOW, 'any', { body: 'turnRound', base: { aL:'out', aR:'out' }, face: 'bliss' });
  D('equaliser', 'shows the music on his face', 1, null, 'any', { body: 'bob', base: { aL:'none', aR:'none' }, face: 'eq' });
  D('sing','sings into a microphone',2,[70,150],'any',{body:'sway',arms:[{aR:'face',R:['mic',0,2],aL:'out',t:2},{aR:'face',R:['mic',0,2],aL:'up',t:2}],face:'sing',fx:'notesL'});
  D('whistle','whistles along, hands behind his back',1,[60,130],'any',{body:'lean',base:{aL:'none',aR:'none'},face:'whistle',fx:'notesR'});
  D('toe-taps', 'taps a toe out to each side', 1, MID, 'any', { body: 'taps', base: { aL:'hip', aR:'hip' }, face: 'happy' });
  D('head-tilt','tick-tock head tilt',1,MID,'any',{body:[{hx:-2,x:-1,t:2},{hx:2,x:1,t:2}],base:{aL:'low',aR:'low'},face:'grin'});
  D('record-shuffle','shuffles with a record in each hand',2,MID,'any',{body:'stepTouch',arms:'shake2',base:{L:'record',R:'record'},face:'cool'});
  D('rowboat','rows a little boat in time',2,MID,'any',{body:[{legs:'sit',y:3,hx:1},{legs:'sit',y:3,hx:-1,x:-1}],arms:'rowing',base:{fx:[['tramp',11,35]]},more:[{at:[['broomH',-2,29,0,'b']]},{at:[['broomH',-4,31,0,'b']]},{at:[['broomH',-2,33,0,'b']]},{at:[['broomH',0,31,0,'b']]}],face:'grin'});
  D('record-spin','spins a record on one finger',1,null,'any',{body:'bounce',arms:[{aR:'high',R:['record',0,-3]},{aR:'high',R:['record',0,-3,true]}],base:{aL:'hip',e:'up',m:'big'}});
  D('crowd-wave', 'waves both arms to the crowd', 2, MID, 'any', { body: 'bounce', arms: 'waveBoth', face: 'joy' });
  D('big-circles', 'swings his arms in big circles', 2, MID, 'any', { body: 'bounce', arms: 'circles', face: 'happy' });
  D('sit-bop','sits this one out, still bopping',0,null,'any',{body:'sitBob',arms:[{aL:'low',aR:'low',t:2},{aL:'out',aR:'low',t:2}],face:'happy',fx:'notesL'});
  D('peace','throws peace signs',2,MID,'any',{body:'bounce',arms:[{aL:'up',aR:'flex',t:2},{aL:'flex',aR:'up',t:2}],base:{L:'horns',R:'horns'},face:'cheeky'});
  D('thumbs-up','bops with a thumbs up',1,null,'any',{body:'bob',arms:[{aR:'out',R:'thumb',t:2},{aR:'flex',R:'thumb',t:2}],base:{aL:'hip'},face:'winks'});
  D('umbrella-twirl','twirls an open umbrella on his shoulder',1,MID,'any',{body:'sway',arms:[{aR:'up',R:['brolly',-3,3],t:2},{aR:'up',R:['brolly',-2,2,true],t:2}],base:{aL:'hip'},face:'happy'});
  D('heel-clicks','jumps and clicks his heels',3,UP,'any',{body:[{jump:4,legs:'kickL',x:-1},{y:1},{jump:4,legs:'kickR',x:1},{y:1}],base:{aL:'out',aR:'out'},face:'joy'});
  D('bow','takes a deep bow',1,null,'any',{frames:[{aL:'out',aR:'out',t:3},{aL:'mid',aR:'out',y:1,hy:2,e:'sleep',t:1},{aL:'mid',aR:'out',y:3,hy:4,legs:'squat',e:'sleep',t:3},{aL:'mid',aR:'out',y:1,hy:2,e:'sleep'},{aL:'up',aR:'up',e:'happy',m:'big',t:4},{aL:'out',aR:'mid',y:3,hy:4,legs:'squat',e:'sleep',t:3},{e:'happy'}]});
  D('hot-foot','hot-foots it over the coals',3,UP,'any',{body:[{legs:'kneeL',jump:3,x:-1},{legs:'kneeR',jump:1,x:1},{legs:'kneeR',jump:3,x:1},{legs:'kneeL',jump:1,x:-1}],base:{aL:'out',aR:'out'},more:[{fx:[['fireA',9,33],['fireB',18,33],['fireA',27,33]]},{fx:[['fireB',9,33],['fireA',18,33],['fireB',27,33]]}],face:'wow'});
  D('air-dj','scratches an invisible record',2,MID,'any',{body:'bob',arms:[{aL:'ear',aR:'out'},{aL:'ear',aR:'flexDn'},{aL:'ear',aR:'out'},{aL:'ear',aR:'out',hx:-1}],face:'cool'});
  D('conga-drum','plays a tall drum between his knees',2,MID,'any',{body:[{legs:'wide',y:1},{legs:'wide'}],arms:[{aL:'low',aR:'up'},{aL:'up',aR:'low'}],base:{fx:[['hay',16,32],['drum',15,28]]},face:'happy'});
  D('on-his-toes', 'bounces on his toes', 2, UP, 'any', { body: 'tiptoe', base: { aL:'low', aR:'low' }, face: 'happy' });
  D('point-to-sky', 'points to the sky, one side then the other', 3, UP, 'any', { body: 'stepTouch', arms: 'pointAlt', face: 'joy' });

  /* ---- Pop and party ------------------------------------------------------ */
  D('raise-the-roof', 'raises the roof', 3, UP, 'pop hip-hop electronic', { body: 'bounce', arms: 'roof', face: 'happy' });
  D('disco-point', 'disco point, up and across', 3, [95, 135], 'pop electronic jazz', { body: 'sway', arms: 'disco', face: 'cool' });
  D('disco-ball', 'steps under a disco ball', 2, [95, 135], 'pop electronic', { body: 'stepTouch', arms: 'discoSwap', face: 'happy', fx: 'discoBall' });
  D('the-robot','does the robot',2,[80,130],'pop electronic hip-hop',{body:[{hx:-2,legs:'wide',t:2},{legs:'wide',y:1,t:2},{hx:2,legs:'wide',t:2},{legs:'wide',y:1,t:2}],arms:'robotSlow',base:{e:'dot',m:'flat',light:'on'}});
  D('elbow-flap', 'flaps his elbows like a chicken', 3, UP, 'kids pop country silly', { body: 'deep', arms: 'chicken', face: 'cheeky' });
  D('twist','does the twist',3,[110,170],'pop rock jazz',{body:'twist',arms:[{aL:'fwd',aR:'low',y:1},{aL:'low',aR:'fwd'}],face:'happy'});
  D('running-man', 'running man', 3, [100, 140], 'hip-hop pop electronic', { body: 'runMan', arms: 'swing', face: 'grin' });
  D('moonwalk', 'glides backwards across the floor', 2, [90, 130], 'pop', { body: 'moonwalk', base: { aL:'low', aR:'low' }, face: 'cool' });
  D('floss', 'flosses', 3, UP, 'kids pop hip-hop silly', { arms: 'floss', face: 'cheeky' });
  D('sprinkler', 'does the sprinkler', 2, [95, 135], 'pop silly', { body: 'bounce', arms: 'sprinkler', face: 'grin' });
  D('vogue','strikes poses',2,[100,130],'pop electronic',{body:'lean',arms:[{aL:'flex',aR:'ear',t:2},{aL:'ear',aR:'flex',t:2},{aL:'high',aR:'hip',t:2},{aL:'hip',aR:'high',t:2}],face:'cool'});
  D('eight-count', 'eight-count arm routine', 2, [95, 125], 'pop', { body: 'bounce', arms: 'routine8', face: 'happy' });
  D('the-swim','does the swim, then holds his nose and sinks',2,UP,'pop silly',{arms:'swim',body:[{t:8},{y:1,t:2},{y:3,legs:'sit',t:2},{y:5,legs:'splay',t:2},{y:2,t:2}],more:[{t:8},{aL:'face',aR:'high',m:'oo',t:6},{t:2}],face:'happy',fx:'bubbles'});
  D('hula','hula sway in a grass skirt',1,[60,110],'pop chill',{body:'sway',arms:[{aL:'out',aR:'flexDn',t:2},{aL:'low',aR:'out',t:2},{aL:'flexDn',aR:'out',t:2},{aL:'out',aR:'low',t:2}],base:{at:[['skirt',13,30,0,'b'],['lei',15,25,0,'b']]},face:'bliss'});
  D('hula-hoop','keeps a hula hoop going',2,[90,140],'kids pop',{body:'twist',base:{aL:'up',aR:'up'},more:[{at:[['hoop',8,27,0,'b']]},{at:[['hoop',10,28,0,'b']]}],face:'grin'});
  D('spin-jump', 'jumps and spins', 3, UP, 'pop kids', { body: 'spinJump', arms: 'pump', face: 'joy' });
  D('cartwheels','cartwheels',4,UP,'kids pop',{body:[{aL:'up',aR:'up',x:-6},{rot:1,aL:'up',aR:'up',x:-2,jump:2},{rot:2,aL:'up',aR:'up',x:2},{rot:3,aL:'up',aR:'up',x:6,jump:2},{aL:'up',aR:'up',x:6},{rot:3,aL:'up',aR:'up',x:2,jump:2},{rot:2,aL:'up',aR:'up',x:-2},{rot:1,aL:'up',aR:'up',x:-6,jump:2}],face:'joy'});
  D('splits','jumps into the splits',4,UP,'pop rock',{body:[{y:2,legs:'squat'},{jump:5,legs:'wide'},{jump:6,y:3,legs:'split'},{legs:'split',y:5,t:3},{legs:'squat',y:2},{}],arms:[{aL:'low',aR:'low'},{aL:'up',aR:'up',t:2},{aL:'high',aR:'high',t:3},{aL:'out',aR:'out',t:2}],face:'joy',fx:'sparkles'});
  D('pom-poms','cheers with pom-poms and a high kick',4,UP,'pop kids',{body:[{jump:4,legs:'kickL'},{y:1},{jump:4,legs:'kickR'},{y:1}],arms:[{aL:'up',aR:'out'},{aL:'mid',aR:'mid'},{aL:'out',aR:'up'},{aL:'mid',aR:'mid'}],base:{L:'pom',R:'pom'},face:'joy'});
  D('conga','conga line of one',2,[100,140],'pop',{body:[{x:-2,legs:'stepL'},{x:-1,legs:'stepR'},{x:0,legs:'stepL'},{x:1,legs:'kickR',jump:1},{x:2,legs:'stepR'},{x:1,legs:'stepL'},{x:0,legs:'stepR'},{x:-1,legs:'kickL',jump:1}],base:{aL:'fwd',aR:'fwd'},face:'joy'});
  (function () {
    var under = [{x:-9,legs:'squat',y:4,hy:1},{x:-6,legs:'squat',y:5,hy:2},{x:-3,legs:'squat',y:6,hy:3},{x:0,legs:'squat',y:6,hy:3},{x:3,legs:'squat',y:6,hy:3},{x:6,legs:'squat',y:5,hy:2},{x:9,legs:'squat',y:3},{x:9,jump:2,aL:'up',aR:'up',e:'happy',m:'big'}];
    D('limbo','limbos under the bar',2,[90,140],'pop kids silly',{body:seq(under,X(under)),base:{aL:'out',aR:'out',fx:[['limbo',0,17]]},face:'grit'});
  })();
  D('selfie','poses for selfies',1,[80,130],'pop',{frames:[{aR:'high',R:'phone',aL:'hip',hx:1,e:'happy',t:3},{aR:'high',R:'phone',aL:'hip',hx:1,e:'happy',fx:[['spark',31,6]]},{aR:'high',R:'phone',aL:'up',L:'horns',hx:1,eyeR:'blink',m:'tongue',t:3},{aR:'high',R:'phone',aL:'up',L:'horns',hx:1,eyeR:'blink',m:'tongue',fx:[['spark',31,6]]}]});
  D('heart-face','shows a beating heart on his face',1,[70,125],'pop kids',{noflip:true,body:'sway',arms:[{aL:'mid',aR:'mid',face:'heart',t:2},{aL:'out',aR:'out',face:'heart',y:1,t:1},{aL:'mid',aR:'mid',e:'happy',m:'big',t:1}],base:{light:'on'}});
  D('blow-kisses','blows kisses',1,[60,125],'pop holiday chill',{frames:[{aR:'face',e:'sleep',m:'oo',t:2},{aR:'out',e:'happy',fx:[['heart',31,20]]},{aR:'out',e:'happy',fx:[['heart',33,15]]},{aL:'face',e:'sleep',m:'oo',t:2},{aL:'out',e:'happy',fx:[['heart',2,20]]},{aL:'out',e:'happy',fx:[['heart',0,15]]}],body:'sway'});
  (function () {
    var go = [{x:-6,legs:'stepL'},{x:-4,legs:'stepR',hx:1},{x:-2,legs:'stepL'},{x:0,legs:'stepR',hx:1},{x:2,legs:'stepL'},{x:4,legs:'stepR',hx:1},{x:6,legs:'outR',hx:2,aR:'high',t:2}];
    D('strut','struts up and down the catwalk',2,[95,130],'pop',{body:seq(go,X(go)),base:{aL:'hip',aR:'hip',at:[['shades',14,16,0,'h']],m:'smirk',light:'on'}});
  })();
  D('sharp-arms','snaps through sharp arm shapes',3,[100,140],'pop electronic',{body:'stepTouch',arms:[{aL:'flex',aR:'out'},{aL:'out',aR:'flex'},{aL:'flexDn',aR:'high'},{aL:'high',aR:'flexDn'}],face:'fierce'});
  D('hip-shake','hands on hips, shaking them',1,[85,130],'pop',{body:[{x:-2,hx:1},{x:2,hx:-1}],base:{aL:'hip',aR:'hip'},face:'winks'});
  D('shadow-boxing','shadow boxes in big red gloves',3,UP,'pop hip-hop electronic rock',{body:'shuffle',arms:[{aL:'fwd',aR:'out'},{aL:'fwd',aR:'fwd'},{aL:'out',aR:'fwd'},{aL:'up',aR:'fwd'}],base:{L:'ball',R:'ball',at:[['band',13,13,0,'h']]},face:'fierce',fx:'sweatDrops'});
  D('aerobics','leads an aerobics class',3,[110,160],'pop electronic',{body:'squats',arms:'pumpAlt',base:{at:[['band',13,13,0,'h']]},face:'grin'});
  D('salsa','salsa steps',3,[130,220],'pop jazz',{body:[{x:-2,legs:'outL'},{y:1},{legs:'stepR'},{y:1,hx:1},{x:2,legs:'outR'},{y:1},{legs:'stepL'},{y:1,hx:-1}],arms:[{aL:'fwd',aR:'flex'},{aL:'flex',aR:'fwd'}],face:'joy'});
  D('skank','easy reggae skank',1,[60,100],'pop chill',{body:[{legs:'kneeL',hy:-1,hx:-1,t:2},{y:1,t:2},{legs:'kneeR',hy:-1,hx:1,t:2},{y:1,t:2}],arms:[{aL:'fwd',aR:'low',t:2},{aL:'low',aR:'low',t:2},{aL:'low',aR:'fwd',t:2},{aL:'low',aR:'low',t:2}],face:'bliss'});
  D('cha-cha', 'cha-cha-cha', 2, [100, 140], 'pop jazz', { body: 'chacha', arms: [{ aL:'hip', aR:'out' }, { aL:'out', aR:'hip' }], face: 'happy' });
  D('maracas', 'shakes maracas', 3, [95, 150], 'pop jazz kids', { body: 'bounce', arms: 'shake2', base: { L: 'maraca', R: 'maraca' }, face: 'joy' });
  D('tambourine','shakes a tambourine',2,[95,150],'pop country rock',{body:'stepTouch',arms:[{aR:'high',R:'tamb',aL:'hip'},{aR:'up',R:'tamb',aL:'hip'}],face:'happy'});
  D('puddles','splashes in puddles under an umbrella',2,[90,140],'jazz pop chill',{body:[{jump:3,legs:'dangle'},{y:1,legs:'wide',fx:[['tear',8,33],['tear',31,33],['tear',5,35],['tear',34,35]]}],base:{hat:'brolly',aR:'ear',fx:[['puddle',15,37]]},face:'joy',fx:'raining'});
  D('skateboard','rolls about on a skateboard',2,[85,150],'rock hip-hop pop',{body:[{x:-6,hx:-1},{x:-3},{x:0,jump:5,legs:'kneeL'},{x:3,jump:6,legs:'wide'},{x:6,hx:1},{x:3},{x:0,y:1},{x:-3}],base:{jump:2,legs:'wide',aL:'out',aR:'out',at:[['board',12,38,0,'l']]},face:'grin'});
  D('weights','lifts a barbell on the beat',2,[80,130],'rock electronic hip-hop',{frames:[{aL:'low',aR:'low',B:['barbell',0,6],legs:'squat',y:2,t:2},{aL:'flex',aR:'flex',B:['barbell',0,-6],legs:'wide',t:2},{aL:'high',aR:'high',B:['barbell',0,-14],legs:'wide',m:'teeth',t:3},{aL:'flex',aR:'flex',B:['barbell',0,-6],legs:'wide'}],base:{e:'squint',m:'flat'},fx:'sweatDrops'});

  /* ---- Rock and metal ----------------------------------------------------- */
  D('pogo', 'pogos on the spot', 4, [140, 210], 'rock', { body: 'pogo', face: 'grit' });
  D('mosh','moshes about',4,FAST,'rock',{body:[{x:-3,hx:-1,y:1},{x:2,jump:2},{x:3,hx:1,y:1},{x:-2,jump:2}],arms:[{aL:'flex',aR:'low'},{aL:'hip',aR:'flex'},{aL:'low',aR:'flex'},{aL:'flex',aR:'hip'}],face:'fierce'});
  D('horns-up','headbangs with the horns up',4,FAST,'rock',{body:'headbang',base:{aR:'high',R:'horns',aL:'low',legs:'wide'},face:'grit',fx:'bolts'});
  D('air-guitar','plays air guitar on a broom',3,[95,180],'rock',{body:'lunge',arms:'strum',base:{at:[['broomH',6,27,0,'b']]},face:'grit',fx:'bolts'});
  D('guitar-solo','guitar solo on his knees',4,FAST,'rock',{body:[{legs:'squat',y:2,hy:-1,hx:1},{legs:'squat',y:3,hy:-2,hx:1}],arms:'strum',base:{B:'guitar'},face:'grit',fx:'bolts'});
  D('windmill-strum','windmills his strumming arm',3,[95,160],'rock',{arms:[{aL:'ear',aR:'high'},{aL:'ear',aR:'out'},{aL:'ear',aR:'fwd',y:1},{aL:'ear',aR:'low'}],base:{B:'guitar',legs:'wide'},face:'fierce'});
  D('air-drums', 'air drums', 3, [95, 180], 'rock pop', { body: 'bounce', arms: 'sticks', face: 'grit' });
  D('drum-kit','plays the drum kit',3,[90,180],'rock jazz pop',{body:'bob',arms:[{aL:'out',aR:'low',L:'stickD',R:'stickD'},{aL:'low',aR:'out',L:'stickD',R:'stickD'},{aL:'low',aR:'low',L:'stickD',R:'stickD'},{aL:'up',aR:'up',L:'stick',R:'stick'}],base:{at:[['drumkit',9,31]]},face:'grit'});
  D('mic-stand','croons at a mic stand',2,[60,130],'jazz rock pop',{body:'lean',base:{aL:'fwd',aR:'fwd',at:[['micstand',18,21]]},face:'sing',fx:'notesR'});
  D('lighter','sways with a lighter held high',1,[50,100],'rock pop chill',{body:[{x:-2,hx:-1,t:4},{x:2,hx:1,t:4}],arms:[{aR:'high',R:'flame',t:4},{aR:'up',R:'flame',t:4}],face:'bliss'});
  D('flag','waves a flag',2,[70,150],'rock pop',{body:'march',arms:[{aR:'high',R:'flag',aL:'hip',t:2},{aR:'up',R:['flag',0,0,true],aL:'hip',t:2}],face:'joy'});
  D('stage-dive','stage dives',4,FAST,'rock',{frames:[{x:-10,legs:'stepL'},{x:-6,legs:'stepR'},{x:-3,y:2,legs:'squat'},{rot:1,jump:8,x:0,aL:'up',aR:'up'},{rot:1,jump:10,x:5,aL:'up',aR:'up'},{rot:1,jump:7,x:10,aL:'up',aR:'up'},{rot:1,jump:3,x:16,aL:'up',aR:'up'},{hide:1}],face:'joy'});
  D('guitar-smash','smashes his guitar',4,FAST,'rock',{frames:[{aL:'high',aR:'high',at:[['guitar',12,2,0,'b']],hy:-1,t:2},{aL:'low',aR:'low',y:2,legs:'squat',at:[['guitar',12,24,0,'b']],fx:[['bolt',4,30],['bolt',33,30],['crack',18,34]]},{aL:'low',aR:'low',y:1,at:[['guitar',12,24,0,'b']]}],face:'fierce'});
  D('scissor-kick','scissor-kick jump with his guitar',4,FAST,'rock',{body:[{y:2,legs:'squat'},{jump:6,legs:'kickL'},{jump:9,legs:'split',y:3},{jump:4,legs:'kickR'}],arms:'strum',base:{B:'guitar'},face:'joy',fx:'bolts'});
  D('knee-slide','slides across the stage on his knees',4,FAST,'rock',{body:[{x:-8,legs:'split',y:5,hy:-1},{x:-4,legs:'split',y:5,hy:-1},{x:0,legs:'split',y:5,hy:-2},{x:4,legs:'split',y:5,hy:-2},{x:8,legs:'split',y:5,hy:-1},{x:8,legs:'split',y:5},{x:0,jump:2},{x:-8,jump:1}],base:{aL:'high',aR:'high'},face:'grit',fx:'dust'});
  D('power-stance','fist in the air, stamping',3,[90,150],'rock',{body:[{legs:'wide',y:1},{legs:'wide'},{legs:'wide',y:1},{legs:'kneeL'}],base:{aR:'high',aL:'hip'},face:'fierce'});
  D('windmill-headbang','whips his head round in circles',4,FAST,'rock',{body:[{hx:-3,hy:1},{hy:3,y:1},{hx:3,hy:1},{hy:-2}],base:{aL:'low',aR:'low',legs:'wide'},face:'grit'});
  D('punk-kicks', 'punk kicks and punches', 4, [140, 210], 'rock', { body: 'kicks', arms: 'punches', base: { hat: 'mohawk' }, face: 'fierce' });
  D('duck-walk','hops along on one leg with his guitar',3,[110,180],'rock',{body:[{legs:'kneeL',x:-5,jump:2},{legs:'kneeL',x:-3,y:1},{legs:'kneeL',x:-1,jump:2},{legs:'kneeL',x:1,y:1},{legs:'kneeL',x:3,jump:2},{legs:'kneeL',x:5,y:1},{x:2,jump:1},{x:-2}],arms:'strum',base:{B:'guitar'},face:'grin'});
  D('emo-sway','arms crossed, head down, barely swaying',0,[60,110],'rock chill',{body:[{x:-1,t:4},{x:1,t:4}],base:{aL:'mid',aR:'mid',hy:2,e:'sad',m:'flat',light:'off'}});
  D('shoegaze','stares at his shoes and strums',0,[60,120],'rock chill',{body:[{t:4},{hx:1,t:4}],arms:[{aL:'ear',aR:'fwd',t:2},{aL:'ear',aR:'mid',t:2}],base:{B:'guitarA',hy:2,e:'down',m:'flat',light:'dim'}});
  D('hand-jive','hand jive',2,[110,170],'rock pop',{body:'bounce',arms:[{aL:'low',aR:'low',t:2},{aL:'mid',aR:'mid',at:CLAP},{aL:'mid',aR:'mid'},{aL:'flex',aR:'fwd',t:2},{aL:'fwd',aR:'flex',t:2}],face:'happy'});
  D('stomp-clap','stomp, stomp, clap',2,[80,130],'country rock pop',{body:[{legs:'kneeL'},{y:1},{legs:'kneeR'},{y:1},{},{},{jump:1},{}],arms:[{aL:'low',aR:'low',t:4},{aL:'out',aR:'out',t:2},{aL:'mid',aR:'mid',at:[['spark',17,22,0,'b']]},{aL:'out',aR:'out'}],face:'grit',fx:[{fx:[]},{fx:[['puff1',10,35]]},{fx:[]},{fx:[['puff1',27,35]]},{fx:[],t:4}]});

  /* ---- Hip-hop and R&B ---------------------------------------------------- */
  D('body-roll', 'body roll', 2, [80, 120], 'hip-hop pop electronic', { body: 'bodyRoll', base: { aL:'low', aR:'low' }, face: 'cool' });
  D('handstand','walks on his hands',3,[90,140],'hip-hop kids pop',{body:[{rot:2,aL:'up',aR:'up',legs:'wide',x:-2},{rot:2,aL:'up',aR:'high',legs:'stepL',x:-1},{rot:2,aL:'up',aR:'up',legs:'wide',x:2},{rot:2,aL:'high',aR:'up',legs:'stepR',x:1}],base:{e:'happy',m:'big',light:'on'}});
  D('headspin','spins on his head',4,[95,140],'hip-hop',{body:[{rot:2,aL:'out',aR:'out',legs:'wide'},{rot:2,aL:'out',aR:'out',legs:'kickL',face:'back'},{rot:2,aL:'out',aR:'out',legs:'wide'},{rot:2,aL:'out',aR:'out',legs:'kickR',face:'back'}],base:{e:'squint',m:'teeth'}});
  D('the-worm','does the worm',4,[95,140],'hip-hop silly',{body:[{rot:1,rx:-2},{rot:1,ry:-3},{rot:1,rx:2},{rot:1,ry:-2}],base:{aL:'up',aR:'up',e:'happy',m:'big',light:'on'}});
  D('freeze','holds a one-handed freeze',3,[85,130],'hip-hop',{body:[{rot:3,aL:'up',aR:'hip',legs:'kickR',t:3},{rot:3,aL:'up',aR:'hip',legs:'kickR',ry:-1},{rot:3,aL:'up',aR:'out',legs:'wide',t:3},{rot:3,aL:'up',aR:'out',legs:'wide',ry:-1}],base:{e:'half',m:'smirk',light:'on'}});
  D('floor-spin','spins on the floor',4,[95,140],'hip-hop',{frames:[{rot:1,legs:'wide',aL:'up',aR:'out'},{rot:2,legs:'wide',aL:'out',aR:'out'},{rot:3,legs:'wide',aL:'out',aR:'up'},{rot:2,legs:'kickL',aL:'out',aR:'out',face:'back'}],base:{e:'squint',m:'teeth'}});
  D('top-rock','top-rocks, crossing and opening',3,[90,130],'hip-hop',{body:[{legs:'outL',x:1,y:1},{jump:1},{legs:'outR',x:-1,y:1},{jump:1}],arms:[{aL:'mid',aR:'mid'},{aL:'out',aR:'out'}],face:'cool'});
  D('floor-work','drops to the floor for footwork',3,[90,135],'hip-hop',{frames:[{legs:'kickL',y:5,x:-3,hx:-1},{legs:'squat',y:5,x:0},{legs:'kickR',y:5,x:3,hx:1},{legs:'squat',y:5,x:0}],base:{aL:'flexDn',aR:'flexDn'},face:'grit'});
  D('chest-pop','pops his chest with a stomp',4,[80,125],'hip-hop',{frames:[{aL:'flexDn',aR:'flexDn',legs:'wide',hy:-2},{aL:'low',aR:'low',legs:'squat',y:2,hy:1},{aL:'flexDn',aR:'flexDn',legs:'wide',hy:-2,x:1},{aL:'fwd',aR:'fwd',legs:'kneeL',y:1}],face:'fierce',fx:'dust'});
  D('arm-wave','sends a wave through his arms',2,[80,125],'hip-hop electronic',{arms:[{aL:'high',aR:'flexDn'},{aL:'up',aR:'low'},{aL:'out',aR:'out',hx:-1},{aL:'low',aR:'up',hx:1},{aL:'flexDn',aR:'high'},{aL:'low',aR:'up'},{aL:'out',aR:'out',hx:1},{aL:'up',aR:'low',hx:-1}],face:'cool'});
  D('pop-lock','pops and locks',3,[85,125],'hip-hop',{body:[{y:1,hx:-1},{y:1,hx:-1},{hx:1,jump:1},{hx:1}],arms:[{aL:'flex',aR:'hip'},{aL:'flexDn',aR:'hip'},{aL:'hip',aR:'flexDn'},{aL:'hip',aR:'flex'}],face:'cool'});
  D('boombox','bounces with a boombox on his shoulder',2,[80,120],'hip-hop',{body:'deep',base:{aL:'ear',aR:'hip',hat:'cap',at:[['boombox',0,15,0,'b']]},face:'cool',fx:'notesR'});
  D('dab','dabs left, then right',2,[80,130],'hip-hop kids silly',{body:[{hx:-1,hy:1,x:-1,t:2},{t:2},{hx:1,hy:1,x:1,t:2},{t:2}],arms:[{aL:'high',aR:'face',t:2},{aL:'down',aR:'down',t:2},{aL:'face',aR:'high',t:2},{aL:'down',aR:'down',t:2}],face:'cool'});
  D('b-boy-stance','arms folded, nodding',1,[75,115],'hip-hop',{body:'nod',base:{aL:'mid',aR:'mid',legs:'wide',e:'half',m:'smirk',light:'dim'}});
  D('shrug-groove', 'shrugs to the beat', 2, [85, 125], 'pop hip-hop', { body: 'bounce', arms: 'shrug', face: 'cheeky' });
  D('hands-in-the-air','waves his hands in the air',3,[90,140],'hip-hop pop electronic',{body:[{x:-2,hx:-1},{x:-1},{x:2,hx:1},{x:1}],base:{aL:'high',aR:'high'},face:'joy'});
  D('rap','raps into the mic, chopping the air',3,[80,125],'hip-hop',{body:'deep',arms:[{aR:'face',R:['mic',0,2],aL:'out'},{aR:'face',R:['mic',0,2],aL:'low'}],base:{hat:'cap'},face:[{e:'half',m:'open',light:'on'},{e:'half',m:'flat',light:'dim'}]});
  D('beatbox','beatboxes behind his hands',2,[80,125],'hip-hop',{body:'bob',base:{aL:'face',aR:'face',e:'squint'},more:[{hx:-1},{},{hx:1},{}],fx:'rings'});
  D('spray-tag','sprays a tag in the air',1,[80,120],'hip-hop',{frames:[{aR:'up',R:'spray',t:2},{aR:'up',R:'spray',fx:[['smudge',34,12]],t:2},{aR:'high',R:'spray',fx:[['smudge',34,12]]},{aR:'high',R:'spray',fx:[['smudge',34,12],['smudge',35,5]],t:2},{aR:'flex',R:'spray',hx:-1,e:'happy',fx:[['smudge',34,12],['smudge',35,5],['sparkS',31,9]]}],base:{aL:'hip',e:'right',m:'smirk'}});
  D('ball-spin','spins a basketball on one finger',1,[75,120],'hip-hop',{body:'bob',arms:[{aR:'high',R:['pumpkin',-1,-2]},{aR:'high',R:['pumpkin',-1,-2,true]}],base:{aL:'hip'},face:'cool'});
  D('dribble','dribbles to the beat',2,[80,130],'hip-hop',{body:'deep',arms:[{aR:'flexDn',fx:[['bball',30,34]]},{aR:'out',fx:[['bball',30,30]]}],base:{aL:'hip',hat:'cap'},face:'cool'});
  D('mic-drop','drops the mic',2,[80,130],'hip-hop pop',{frames:[{aR:'out',R:'mic',t:4},{aR:'out',fx:[['mic',29,29]]},{aR:'out',fx:[['mic',29,33]]},{aL:'out',aR:'out',fx:[['mic',29,34]],t:2},{aL:'mid',aR:'mid',fx:[['mic',29,34]],hy:-1,t:8}],base:{e:'half',m:'smirk',light:'dim'}});
  D('funk-strut','funky strut on the spot',3,[95,130],'jazz pop hip-hop',{body:[{legs:'kneeL',hx:1,hy:-1},{y:1},{legs:'kneeR',hx:-1,hy:-1},{y:1}],arms:[{aR:'out',aL:'hip'},{aR:'hip',aL:'hip'},{aL:'out',aR:'hip'},{aL:'hip',aR:'hip'}],face:'cool'});

  /* ---- Electronic and dance ----------------------------------------------- */
  D('dj-scratch','scratches on the decks',3,[85,135],'electronic hip-hop',{body:'bob',arms:[{aL:'ear',aR:'out'},{aL:'ear',aR:'low'},{aL:'ear',aR:'out'},{aL:'ear',aR:'out'}],base:{at:[['decks',9,29]]},face:'cool'});
  D('dj-drop','hands up behind the decks',4,FAST,'electronic',{body:'hop',arms:'roof',base:{at:[['decks',9,29]]},face:'strobe',fx:'rings'});
  D('synth','tweaks a synth, one ear cup held',2,[100,140],'electronic',{body:'bob',arms:[{aL:'ear',aR:'low',t:2},{aL:'ear',aR:'fwd',t:2}],base:{at:[['synth',9,30]]},face:'eq'});
  D('keytar', 'plays the keytar', 3, [100, 150], 'electronic pop rock', { body: 'lunge', arms: 'keysPlay', base: { B: 'keys' }, face: 'cool', fx: 'notesL' });
  D('glowsticks', 'waves two glowsticks', 3, FAST, 'electronic', { body: 'bounce', arms: 'alt', base: { L: 'glowC', R: 'glowP' }, face: 'strobe' });
  D('rave-shuffle', 'rave shuffle under the lasers', 4, FAST, 'electronic', { body: 'runMan', arms: 'pumpAlt', face: 'strobe', fx: 'lasers' });
  D('box-arms','stacks invisible boxes',3,[120,170],'electronic',{body:'bounce',arms:[{aL:'flex',aR:'flex'},{aL:'out',aR:'out'},{aL:'flexDn',aR:'flexDn'},{aL:'out',aR:'out'}],face:'grin'});
  D('festival-jump', 'jumps with the crowd under the lasers', 4, FAST, 'electronic', { body: 'hopBig', arms: 'reach', face: 'strobe', fx: 'lasers' });
  D('trance-arms','raises his arms slowly, eyes shut',1,[110,150],'electronic chill',{body:'float',arms:[{aL:'low',aR:'low',t:2},{aL:'out',aR:'out',t:2},{aL:'up',aR:'up',t:2},{aL:'high',aR:'high',t:2}],face:'bliss',fx:'twinkle'});
  D('visor-robot', 'robot walk with a scanning visor', 2, [100, 140], 'electronic', { body: 'march', arms: 'robot', face: 'visor' });
  D('speaker-stack','pumps a fist between two speaker stacks',3,[100,170],'electronic rock hip-hop',{body:'bounce',arms:'pumpR',base:{aL:'hip'},face:'grit',fx:'speakers'});
  D('poi','spins glowing poi',2,[100,150],'electronic chill',{body:'sway',arms:[{aL:'up',aR:'low',at:[['bub4',3,14,0,'b'],['bub4',27,29,0,'b']]},{aL:'out',aR:'out',at:[['bub4',2,22,0,'b'],['bub4',31,22,0,'b']]},{aL:'low',aR:'up',at:[['bub4',6,29,0,'b'],['bub4',29,14,0,'b']]},{aL:'out',aR:'out',at:[['bub4',5,25,0,'b'],['bub4',28,25,0,'b']]}],face:'bliss'});
  D('strobe-freeze','freezes in a new pose on every flash',3,[115,170],'electronic',{frames:[{aL:'high',aR:'low',legs:'wide',light:'on',t:2},{aL:'hip',aR:'flex',legs:'outL',x:-2,light:'off',t:2},{aL:'flexDn',aR:'high',legs:'kneeR',light:'on',t:2},{aL:'out',aR:'ear',legs:'outR',x:2,light:'off',t:2}],base:{e:'wide',m:'flat'}});

  /* ---- Jazz, blues, soul and funk ------------------------------------------ */
  D('charleston', 'charleston', 3, FAST, 'jazz', { body: 'charleston', arms: 'seesaw', face: 'grin' });
  D('box-step', 'box step', 1, [70, 130], 'jazz classical pop', { body: 'boxStep', base: { aL:'hip', aR:'hip' }, face: 'calm' });
  D('jazz-hands', 'jazz hands and kicks', 3, UP, 'jazz pop', { body: 'kicks', arms: 'jazzHands', face: 'joy' });
  D('shimmy', 'shoulder shimmy', 2, UP, 'jazz pop', { body: 'deep', arms: 'shimmy', face: 'cheeky' });
  D('sax','plays the saxophone',2,[70,140],'jazz',{body:[{hx:-1,hy:1,y:1,t:2},{hx:1,hy:-1,t:2}],base:{aL:'fwd',aR:'fwd',at:[['sax',19,20,0,'h']],m:'none',e:'sleep',light:'dim'},fx:'notesR'});
  D('trumpet','plays the trumpet',3,[90,170],'jazz pop',{body:'bounce',base:{aL:'hip',aR:'face',at:[['trumpet',21,19,0,'h']],m:'none',e:'squint'},more:[{hy:-1,light:'on'},{light:'dim'}],fx:'notesR'});
  D('bongos','plays the bongos',2,[85,140],'jazz pop chill',{body:[{legs:'squat',y:2},{legs:'squat',y:3}],arms:[{aL:'low',aR:'fwd'},{aL:'fwd',aR:'low'}],base:{at:[['bongos',14,33]],hat:'beret'},face:'bliss'});
  D('tap-dance','tap dances on a little stage',3,[100,180],'jazz pop',{body:'heelToe',arms:[{aR:'out',R:'cane',aL:'low'},{aR:'low',R:'cane',aL:'out'}],base:{hat:'tophat',jump:3,fx:[['tramp',11,35],['lid',12,36]]},face:'grin'});
  D('soft-shoe','soft-shoe shuffle with a tip of the hat',1,[70,120],'jazz',{body:'slide',base:{aL:'low'},arms:[{aR:'low',hat:'fedora',t:6},{aR:'ear',hat:0,at:[['fedora',15,4,0,'h']],t:2}],face:'cool'});
  D('swing-dance','rock step and twirl',3,FAST,'jazz',{body:[{x:-2,legs:'stepL'},{x:-2,y:1},{x:0,face:'back',jump:1},{x:2,legs:'stepR'},{x:2,y:1},{x:2,legs:'kickR'},{x:0,face:'back',jump:1},{x:-2}],base:{aL:'out',aR:'high'},face:'joy'});
  D('cool-snaps','clicks his fingers in shades',1,[70,120],'jazz hip-hop',{body:'lean',arms:'snaps',base:{at:[['shades',14,16,0,'h']],m:'smirk',light:'dim'}});
  D('soul-clap', 'side-steps and claps', 2, [95, 135], 'jazz pop', { body: 'slide', arms: 'clapOut', face: 'happy' });
  (function () {
    var half = [{aL:'hip',aR:'out',x:-2,t:2},{aL:'hip',aR:'hip',face:'back'},{aL:'hip',aR:'hip',x:2},{aL:'hip',aR:'high',x:2,jump:1,e:'happy',m:'big',t:2},{aL:'hip',aR:'out',x:2,t:2}];
    D('spin-point', 'spins round and points', 2, [95, 135], 'jazz pop', { frames: seq(half, X(half)) });
  })();
  D('praise-clap','reaches for the sky and claps',2,[90,140],'jazz',{frames:[{aL:'high',aR:'high',hx:-1,x:-1},{aL:'mid',aR:'mid',at:CLAP,y:1},{aL:'high',aR:'high',hx:1,x:1},{aL:'mid',aR:'mid',at:CLAP,y:1}],face:'joy'});
  D('brushes','swishes brushes on a snare',1,[60,120],'jazz chill',{body:'bob',arms:[{aL:'fwd',L:'stickD',aR:'low',R:'stickD',t:2},{aL:'low',L:'stickD',aR:'fwd',R:'stickD',t:2}],base:{at:[['drum',15,31]]},face:'bliss'});
  D('piano-vamp','vamps on the piano, clicking his fingers',2,[80,150],'jazz',{body:'bob',arms:[{aL:'fwd',aR:'out'},{aL:'low',aR:'out',at:[['sparkS',31,24]]}],base:{at:[['piano',9,29]],hat:'fedora'},face:'cool',fx:'notesL'});

  /* ---- Classical ---------------------------------------------------------- */
  D('grand-conductor','conducts a thundering finale',3,[100,180],'classical',{body:[{hy:-1,jump:1},{y:1,hy:2}],arms:[{aL:'high',aR:'high',at:[['batonU',34,9,0,'b']]},{aL:'low',aR:'low',at:[['batonD',31,34,0,'b']]},{aL:'out',aR:'high',at:[['batonU',34,9,0,'b']]},{aL:'out',aR:'out',at:[['batonH',32,28,0,'b']]}],base:{at:[['bowtie',18,24,0,'b']]},face:'fierce',fx:[{fx:[['page',3,4]]},{fx:[['page',2,9]]},{fx:[['page',4,14],['page',33,2]]},{fx:[['page',34,8]]}]});
  D('waltz', 'waltzes with an invisible partner', 1, [70, 200], 'classical', { body: 'waltz', base: { aL:'out', aR:'flex' }, face: 'bliss' });
  D('pirouette','pirouettes in a tutu',2,[70,150],'classical',{body:[{legs:'toes',y:-1},{legs:'toes',y:-1,face:'back',x:1},{legs:'toes',y:-1},{legs:'toes',y:-1,face:'back',x:-1}],base:{aL:'high',aR:'high',at:[['tutu',12,30,0,'b']]},face:'bliss',fx:'twinkle'});
  D('plie','practises pliés at the barre',1,[55,120],'classical',{body:'plie',arms:[{aL:'low',t:2},{aL:'out',t:2},{aL:'high',t:2},{aL:'out',t:2}],base:{aR:'out',at:[['tutu',12,30,0,'b']],fx:[['band',28,27]]},face:'calm'});
  D('grand-jete','leaps into mid-air splits',3,[80,150],'classical',{body:[{y:2,legs:'squat',x:-4},{jump:7,y:3,legs:'split',x:-2},{jump:10,y:3,legs:'split',x:1},{jump:7,y:3,legs:'split',x:4},{y:1,x:5},{x:5},{x:0,legs:'stepL'},{x:-4,legs:'stepR'}],arms:[{aL:'low',aR:'low'},{aL:'out',aR:'up',t:3},{aL:'out',aR:'out',t:4}],base:{at:[['tutu',12,30,0,'b']]},face:'joy'});
  D('swan-arms','swan arms, sinking to the floor',1,[55,115],'classical',{body:[{legs:'toes',y:-1,t:4},{t:2},{legs:'squat',y:2,t:2},{legs:'sit',y:4,t:2},{legs:'splay',y:5,hy:1,t:4},{legs:'squat',y:2,t:2}],arms:[{aL:'high',aR:'high',t:2},{aL:'up',aR:'up',t:2},{aL:'out',aR:'out',t:2},{aL:'low',aR:'low',t:2}],base:{at:[['tutu',12,30,0,'b']]},face:'bliss'});
  D('can-can','can-can kicks with a ruffled skirt',4,[110,170],'classical kids pop',{body:'cancan',arms:[{aL:'hip',aR:'hip',at:[['hoop',9,29,0,'b']]},{aL:'low',aR:'low',at:[['hoop',9,26,0,'b']]}],face:'joy'});
  D('march','marches on the spot',2,[90,130],'classical kids holiday',{body:'knees',arms:'swing',base:{e:'open',m:'flat',light:'dim'}});
  D('drum-major','leads the parade with a baton',3,[90,130],'classical kids',{body:'march',arms:[{aR:'high',aL:'hip',at:[['batonU',33,10,0,'b']]},{aR:'flex',aL:'hip',at:[['batonH',31,20,0,'b']]}],more:[{x:-3,t:4},{x:0,t:4},{x:3,t:4},{x:0,t:4}],face:'grin'});
  D('snare-march','marches with a snare drum',2,[90,130],'classical kids holiday',{body:'march',arms:[{aL:'fwd',aR:'out',R:'stick'},{aL:'out',aR:'fwd',L:'stick'}],base:{at:[['drum',15,29,0,'b']]},face:'grin'});
  D('piano','plays the piano with feeling',1,[55,125],'classical jazz chill pop',{body:[{hx:-1,t:2},{hy:1,t:2},{hx:1,t:2},{hy:1,t:2}],arms:[{aL:'fwd',aR:'low'},{aL:'low',aR:'fwd'},{aL:'fwd',aR:'fwd'},{aL:'low',aR:'low'}],base:{at:[['piano',9,29]]},face:'bliss',fx:'notesR'});
  D('piano-flourish','hammers the piano, arms flying',3,[100,170],'classical rock',{body:[{y:1},{hy:-1}],arms:[{aL:'high',aR:'low'},{aL:'low',aR:'low'},{aL:'low',aR:'high'},{aL:'low',aR:'low'}],base:{at:[['piano',9,29]]},face:'fierce',fx:'bolts'});
  D('violin','plays the violin',2,[60,140],'classical',{body:'lean',base:{B:'violin',aL:'ear',e:'sleep',m:'smile'},arms:[{aR:'face',at:[['bow',9,18,true,'b']],t:2},{aR:'mid',at:[['bow',12,21,true,'b']],t:2}],fx:'notesR'});
  D('flute','plays the flute',1,[60,130],'classical country chill',{body:'sway',base:{aL:'face',aR:'ear',at:[['flute',20,20,0,'h']],m:'none',e:'sleep',light:'dim'},fx:'notesR'});
  D('triangle','waits, then dings a triangle',1,[60,140],'classical kids silly',{base:{aL:'out',L:'triangle',m:'flat'},arms:[{aR:'low',R:'stick',t:6},{aR:'fwd',R:'stick',e:'left'},{aR:'out',R:'stick',e:'happy',m:'big',at:[['spark',2,24,0,'b']]}],body:'bob'});
  D('cymbals','crashes the cymbals',2,[60,140],'classical rock',{base:{L:'cymbal',R:'cymbal'},arms:[{aL:'out',aR:'out',t:3},{aL:'mid',aR:'mid',at:[['spark',17,22,0,'b']]},{aL:'up',aR:'up',t:3},{aL:'out',aR:'out'}],body:[{t:3},{y:1},{t:4}],face:'wow'});
  D('kettle-drums','thunders on the kettle drums',3,[70,150],'classical',{frames:[{aL:'high',aR:'high',L:'stick',R:'stick',hy:-1,t:2},{aL:'low',aR:'low',L:'stickD',R:'stickD',y:1,fx:[['bolt',2,22],['bolt',34,22]]},{aL:'low',aR:'low',L:'stickD',R:'stickD'},{aL:'high',aR:'low',L:'stick',R:'stickD'},{aL:'low',aR:'high',L:'stickD',R:'stick'},{aL:'high',aR:'low',L:'stick',R:'stickD'},{aL:'low',aR:'high',L:'stickD',R:'stick'}],base:{at:[['bongos',3,33],['bongos',26,33]]},face:'fierce'});
  D('opera','sings opera, hand on heart',2,[55,130],'classical',{body:'lean',arms:[{aL:'mid',aR:'up',t:2},{aL:'mid',aR:'high',t:2}],face:[{e:'sleep',m:'yawn',light:'on',t:3},{e:'happy',m:'open',light:'dim'}],fx:'notesL'});
  D('ribbon','twirls a ribbon on tiptoe',2,[70,140],'classical pop',{body:'onToes',arms:[{aR:'high',R:'ribbon',aL:'out'},{aR:'up',R:['ribbon',0,0,true],aL:'out'},{aR:'out',R:'ribbon',aL:'low'},{aR:'up',R:['ribbon',0,0,true],aL:'low'}],more:[{x:-1,t:2},{x:1,t:2}],face:'happy'});
  D('fans','dances with two fans',1,[60,120],'classical jazz chill',{body:'lean',arms:[{aL:'up',aR:'low',t:2},{aL:'face',aR:'out',t:2},{aL:'low',aR:'up',t:2},{aL:'out',aR:'face',t:2}],base:{L:'fan',R:'fan'},face:'bliss'});
  D('tango','tangos with a rose in his teeth',2,[100,140],'classical jazz pop',{body:[{x:-1,legs:'outL',t:2},{x:-3,legs:'stepR',t:2},{x:-5,legs:'outL',t:2},{x:-5,hx:2,hy:-1,t:2},{x:-3,legs:'outR',t:2},{x:0,legs:'stepL',t:2},{x:3,legs:'outR',t:2},{x:3,hx:-2,hy:-1,t:2}],base:{aL:'out',aR:'mid',at:[['rose',20,17,0,'h']],e:'half',m:'none',light:'dim'}});
  D('flamenco','flamenco stamps, one arm curled high',3,[100,180],'classical pop',{body:'stomp',arms:[{aL:'high',aR:'hip',t:4},{aL:'hip',aR:'high',t:4}],face:'fierce'});
  D('minuet','bows and steps a minuet',1,[60,130],'classical',{frames:[{aR:'mid',aL:'out',y:2,hy:2,legs:'outL',t:3},{},{x:-2,legs:'toes',y:-1,aL:'low',aR:'low',t:2},{x:-2,t:2},{aL:'mid',aR:'out',y:2,hy:2,legs:'outR',t:3},{},{x:2,legs:'toes',y:-1,aL:'low',aR:'low',t:2},{x:2,t:2}],face:'calm'});
  (function () {
    var go = [{x:-5,legs:'toes',y:-1},{x:-4,legs:'stepL'},{x:-2,legs:'toes',y:-1},{x:-1,legs:'stepR'},{x:1,legs:'toes',y:-1},{x:2,legs:'stepL'},{x:4,legs:'toes',y:-1,e:'right'},{x:5,y:1,e:'left'}];
    D('tiptoe','tiptoes to the plucked strings',1,[70,140],'classical kids silly',{body:seq(go,X(go)),base:{aL:'fwd',aR:'fwd',m:'tiny'}});
  })();
  D('squat-kicks','squat kicks with folded arms',4,[110,180],'classical country',{body:[{legs:'kickL',y:3},{legs:'squat',y:3,jump:1},{legs:'kickR',y:3},{legs:'squat',y:3,jump:1}],base:{aL:'mid',aR:'mid'},face:'grit'});

  /* ---- Country and folk ---------------------------------------------------- */
  D('grapevine','grapevine with a clap',2,[90,140],'country pop',{body:'grapevine',arms:[{aL:'hip',aR:'hip',t:3},{aL:'mid',aR:'mid',at:CLAP}],face:'happy'});
  D('line-dance','line dance, thumbs in his belt',2,[95,140],'country',{body:'heelToe*2 slide*2',base:{aL:'hip',aR:'hip',hat:'cowboy',at:[['belt',15,30,0,'b']]},face:'happy'});
  D('do-si-do','do-si-dos round a partner who is not there',2,[100,150],'country',{body:[{x:-3,legs:'stepL'},{x:-5,legs:'stepR'},{x:-3,face:'back',legs:'stepL'},{x:0,face:'back',legs:'stepR'},{x:3,face:'back',legs:'stepL'},{x:5,legs:'stepR'},{x:3,legs:'stepL'},{x:0,legs:'stepR'}],base:{aL:'mid',aR:'mid'},face:'happy'});
  D('hoedown','hoedown knees-up',3,[110,170],'country',{body:[{legs:'kneeL',jump:2,x:-1},{y:1},{legs:'kneeR',jump:2,x:1},{y:1}],arms:[{aL:'flex',aR:'hip'},{aL:'hip',aR:'hip'},{aL:'hip',aR:'flex'},{aL:'hip',aR:'hip'}],base:{hat:'cowboy'},face:'joy'});
  D('lasso', 'twirls a lasso', 2, [90, 150], 'country', { body: 'bounce', arms: 'lassoR', base: { aL:'hip', hat: 'cowboy' }, face: 'grin' });
  D('giddy-up','gallops on an invisible horse',3,[110,170],'country kids',{body:'gallop',arms:[{aL:'fwd',aR:'fwd'},{aL:'mid',aR:'mid'}],base:{hat:'cowboy'},face:'joy',fx:'dust'});
  D('hat-tip','two-steps and tips his hat',1,[80,125],'country',{body:'sway',base:{aL:'hip'},arms:[{aR:'down',hat:'cowboy',t:6},{aR:'ear',hat:0,at:[['cowboy',15,4,0,'h']],t:2}],face:'winks'});
  D('yee-haw','throws his hat in the air',4,[110,170],'country',{body:[{y:2,legs:'squat'},{jump:4,legs:'wide'},{jump:6,legs:'wide'},{jump:3},{y:1},{},{y:1},{}],arms:[{aL:'low',aR:'low'},{aL:'high',aR:'high',t:3},{aL:'up',aR:'up',t:2},{aL:'ear',aR:'ear',t:2}],more:[{hat:'cowboy'},{hat:0,fx:[['cowboy',15,0]]},{hat:0,fx:[['cowboy',16,-4]]},{hat:0},{hat:0,fx:[['cowboy',15,-2]]},{hat:0,fx:[['cowboy',15,3]]},{hat:'cowboy',t:2}],face:'joy'});
  D('elbow-swing','swings round by the elbow',3,[100,160],'country',{body:[{x:-3,legs:'stepL'},{x:-1,legs:'stepR',face:'back'},{x:2,legs:'stepL',face:'back'},{x:3,legs:'stepR'},{x:3,legs:'stepL'},{x:1,legs:'stepR',face:'back'},{x:-2,legs:'stepL',face:'back'},{x:-3,legs:'stepR'}],arms:[{aR:'flex',aL:'hip',t:4},{aL:'flex',aR:'hip',t:4}],face:'joy'});
  D('hay-bale','stomps on a hay bale',3,[100,160],'country',{body:'stomp',arms:'cheer',base:{jump:5,hat:'cowboy',fx:[['hay',15,33]]},face:'joy'});
  D('spoons','plays the spoons on his knee',2,[100,160],'country',{body:[{legs:'kneeL'},{legs:'kneeL',y:1}],arms:[{aL:'low',L:'spoon',aR:'fwd',R:'spoon'},{aL:'fwd',L:'spoon',aR:'fwd',R:'spoon'}],face:'grin'});
  D('heave-ho','hauls on a rope, heave-ho',2,[70,120],'country',{body:[{x:2,hx:1,legs:'outL',t:2},{x:-2,hx:-2,y:1,legs:'outL',t:2}],arms:[{aL:'out',aR:'mid',t:2},{aL:'mid',aR:'fwd',t:2}],base:{fx:[['limbo',-22,28]]},face:'grit'});
  D('irish-jig','jigs with his arms pinned to his sides',4,FAST,'country holiday',{body:[{legs:'kickL',jump:1},{legs:'kneeL'},{legs:'kickR',jump:1},{legs:'kneeR'},{legs:'outL',jump:2},{},{legs:'outR',jump:2},{}],face:'grin'});
  D('hankies', 'waves two hankies and skips', 2, [90, 140], 'country', { body: 'skip', arms: 'seesaw', base: { L: 'cloth', R: 'cloth' }, face: 'happy' });
  D('acoustic','strums an acoustic guitar by the campfire',1,[60,125],'country chill pop rock',{body:'sitSway',arms:[{aL:'ear',aR:'fwd',t:2},{aL:'ear',aR:'mid',t:2}],base:{B:'guitarA'},face:'bliss',fx:'campfire'});
  D('banjo', 'picks a banjo, heel and toe', 3, [100, 170], 'country', { body: 'heelToe', arms: 'strum', base: { B: 'banjo', hat: 'cowboy' }, face: 'grin' });
  D('fiddle','fiddles a reel, knees flying',4,[110,180],'country',{body:'skip',base:{B:'violin',aL:'ear'},arms:[{aR:'face',at:[['bow',9,18,true,'b']]},{aR:'mid',at:[['bow',12,21,true,'b']]}],face:'grin'});
  D('harmonica','blows a harmonica',2,[70,130],'country jazz',{body:'rock',base:{aL:'face',aR:'face',at:[['harmonica',17,19,0,'h']],e:'sleep'},fx:'notesL'});
  D('accordion','squeezes an accordion',2,[90,150],'country pop',{body:'swayBig',arms:[{aL:'fwd',aR:'fwd',B:'accA',t:2},{aL:'out',aR:'out',B:'accB',t:2}],face:'happy',fx:'notesR'});

  /* ---- Chill and ambient ---------------------------------------------------- */
  D('lotus-float','meditates in mid-air',0,SLOW,'chill',{body:[{legs:'splay',y:5,jump:6,t:4},{legs:'splay',y:5,jump:7,t:4}],base:{aL:'low',aR:'low'},face:'bliss',fx:'twinkle'});
  D('tai-chi','flows through tai chi',0,SLOW,'chill classical',{body:[{legs:'outL',x:1,y:1,t:4},{legs:'wide',t:4},{legs:'outR',x:-1,y:1,t:4},{legs:'wide',t:4}],arms:[{aL:'out',aR:'fwd',t:4},{aL:'up',aR:'low',t:4},{aL:'fwd',aR:'out',t:4},{aL:'low',aR:'up',t:4}],face:'bliss'});
  D('candle-sway','sways with a candle',0,SLOW,'chill holiday classical',{body:[{x:-1,hx:-1,t:4},{x:1,hx:1,t:4}],base:{aL:'fwd',aR:'flex',R:'candle'},face:'bliss',fx:'twinkle'});
  D('tea-groove','nods along between sips of tea',0,SLOW,'chill jazz',{body:'bob',arms:[{aR:'fwd',R:'cup',t:12},{aR:'face',R:['cup',0,2],e:'sleep',t:4}],base:{aL:'hip'},face:'calm'});
  D('lava-lamp','sits watching a lava lamp',0,SLOW,'chill',{body:'breatheSit',base:{aL:'low',aR:'low',e:'right',m:'smile',light:'dim'},more:[{fx:[['lava',33,32]],t:4},{fx:[['lava2',33,32]],t:4}]});
  D('cloud-ride','drifts by on a little cloud',0,SLOW,'chill',{body:[{x:-4,jump:4,t:4},{x:-1,jump:5,t:4},{x:3,jump:4,t:4},{x:0,jump:5,t:4}],base:{legs:'sit',y:3,aL:'low',aR:'low',at:[['cloud2',12,37,0,'l']]},face:'bliss'});
  D('bubble-blow','blows bubbles and sways',1,[55,115],'chill kids',{body:'sway',base:{aR:'face',R:['bwand',1,1],aL:'hip',m:'oo'},fx:'bubbles'});
  D('record-hug','slow-dances with a record',0,SLOW,'chill jazz',{body:[{x:-2,t:4},{hx:1,t:4},{x:2,t:4},{hx:-1,t:4}],base:{aL:'fwd',aR:'fwd',B:'record'},face:'love'});
  D('stargaze','lies back under the stars',0,SLOW,'chill',{body:[{rot:3,t:4},{rot:3,ry:1,t:4}],base:{aL:'up',aR:'low',e:'up',m:'smile',light:'dim'},fx:'nightSky'});
  D('rain-sway','sways under an umbrella in the rain',0,SLOW,'chill jazz',{body:[{x:-1,hx:-1,t:4},{x:1,hx:1,t:4}],base:{hat:'brolly',aR:'ear'},face:'calm',fx:'raining'});
  D('back-float','floats on his back',0,SLOW,'chill',{body:[{rot:1,jump:3,t:4},{rot:1,jump:4,t:4}],base:{aL:'out',aR:'out',e:'sleep',m:'smile',light:'dim'},fx:'twinkle'});
  D('yoga-tree','holds a tree pose on a cloud',0,SLOW,'chill',{body:'balance',base:{aL:'high',aR:'high',jump:4,at:[['cloud2',12,37,0,'l']]},face:'bliss'});
  D('campfire','toasts a marshmallow by the campfire',0,SLOW,'chill country',{body:'breatheSit',base:{aR:'out',R:'marsh',aL:'low',e:'right',m:'smile'},fx:'campfire'});

  /* ---- Kids ---------------------------------------------------------------- */
  D('jumping-jacks','jumping jacks with pom-poms',3,UP,'kids pop electronic',{body:'jacks',arms:[{aL:'high',aR:'high'},{aL:'low',aR:'low'}],base:{L:'pom',R:'pom'},face:'grin'});
  D('skip','skips along',2,[90,140],'kids country',{body:'skip',arms:'swing',more:[{x:-4,t:2},{x:-2,t:2},{x:2,t:2},{x:4,t:2},{x:2,t:2},{x:-2,t:2}],len:16,face:'happy'});
  D('head-knees-toes','touches his head, hips, knees and toes',2,[90,140],'kids',{frames:[{aL:'ear',aR:'ear',hy:-1,t:2},{aL:'hip',aR:'hip',t:2},{aL:'low',aR:'low',y:2,legs:'squat',t:2},{aL:'low',aR:'low',y:5,legs:'sit',hy:1,t:2}],face:'happy'});
  D('peekaboo','plays peekaboo',2,[80,140],'kids',{frames:[{aL:'eyes',aR:'eyes',m:'flat',t:3},{aL:'out',aR:'out',e:'wide',m:'big',jump:2,light:'on'},{aL:'eyes',aR:'eyes',m:'flat',y:1,t:3},{aL:'up',aR:'up',e:'happy',m:'big',jump:2,light:'on'}]});
  D('bunny-hop','bunny hops',2,[90,150],'kids holiday',{body:[{jump:3,legs:'dangle',x:-2},{y:1,x:-2},{jump:3,legs:'dangle',x:2},{y:1,x:2}],base:{aL:'fwd',aR:'fwd',hat:'bunny'},face:'happy'});
  D('waddle','waddles along with a rubber duck',2,[90,140],'kids silly',{body:[{legs:'squat',y:2,x:-6,hx:-1,fx:[['ducky',2,33,true]]},{legs:'squat',y:2,x:-3,hx:1,fx:[['ducky',5,33,true]]},{legs:'squat',y:2,x:0,hx:-1,fx:[['ducky',8,33,true]]},{legs:'squat',y:2,x:3,hx:1,fx:[['ducky',11,33,true]]},{legs:'squat',y:2,x:6,hx:-1,fx:[['ducky',14,33,true]]},{legs:'squat',y:2,x:3,hx:1,fx:[['ducky',26,33]]},{legs:'squat',y:2,x:0,hx:-1,fx:[['ducky',23,33]]},{legs:'squat',y:2,x:-3,hx:1,fx:[['ducky',20,33]]}],base:{aL:'low',aR:'low'},face:'cheeky'});
  D('dizzy-spin','spins until he is dizzy',3,UP,'kids silly',{frames:[{aL:'out',aR:'out'},{aL:'out',aR:'out',face:'back'},{aL:'out',aR:'out'},{aL:'out',aR:'out',face:'back'},{aL:'out',aR:'out'},{aL:'out',aR:'out',face:'back'},{aL:'low',aR:'out',face:'dizzy',x:-2,hx:-1,t:3},{aL:'out',aR:'low',face:'dizzy',x:2,hx:1,t:3},{face:'dizzy',legs:'splay',y:5,t:4,fx:[['spiral',18,3]]}]});
  D('foot-in-out','puts one foot in, one foot out',2,[90,140],'kids',{frames:[{legs:'outL',aL:'low',t:2},{aL:'low',t:2},{legs:'outL',aL:'low'},{legs:'kickL',aL:'low'},{legs:'outL',aL:'low'},{legs:'kickL',aL:'low'},{face:'back',aL:'up',aR:'up',t:2},{aL:'up',aR:'up',jump:1,t:2},{aL:'mid',aR:'mid',t:2,at:CLAP},{t:2}],face:'happy'});
  D('skipping-rope','skips with a rope',3,UP,'kids pop',{frames:[{jump:3,legs:'dangle',fx:[['ropeDn',8,30]]},{fx:[['ropeUp',8,7]]}],base:{aL:'out',aR:'out'},face:'joy'});
  (function () {
    var go = [{legs:'kneeL',jump:2,x:-7},{legs:'kneeL',x:-5},{legs:'wide',jump:2,x:-2},{legs:'wide',x:0},{legs:'kneeR',jump:2,x:3},{legs:'kneeR',x:5},{jump:3,face:'back',x:7},{x:7}];
    D('hopscotch','plays hopscotch',2,[90,140],'kids',{body:seq(go,X(go)),base:{aL:'out',aR:'out',fx:[['hop',3,38],['hop',15,38],['hop',27,38]]},face:'grin'});
  })();
  D('balloon-bop','keeps a balloon up with his head',2,[80,140],'kids',{frames:[{jump:2,fx:[['balloon',18,-2]]},{fx:[['balloon',19,-6]]},{y:1,fx:[['balloon',20,-8]]},{fx:[['balloon',19,-5]]}],base:{aL:'low',aR:'low',e:'up',m:'big'}});
  D('dino-stomp','stomps like a dinosaur through a block city',3,[85,135],'kids silly',{body:'stomp',base:{aL:'fwd',aR:'fwd',fx:[['blockR',1,35],['blockB',1,32],['blockY',34,35],['blockR',34,32],['blockB',34,29]]},face:[{e:'angry',m:'teeth',light:'on',hx:-1},{e:'angry',m:'yawn',light:'dim',hx:1}],fx:'dust'});
  D('aeroplane','zooms about like an aeroplane',2,[90,150],'kids',{body:[{x:-6,hx:-1,y:1},{x:-3,hx:-1},{x:0,jump:1},{x:3,hx:1},{x:6,hx:1,y:1},{x:3,hx:1},{x:0,jump:1},{x:-3,hx:-1}],arms:[{aL:'low',aR:'up',t:2},{aL:'out',aR:'out',t:2},{aL:'up',aR:'low',t:2},{aL:'out',aR:'out',t:2}],face:'joy'});
  D('choo-choo','chugs along like a train',2,[90,150],'kids',{body:'shuffle',arms:[{aL:'fwd',aR:'flexDn'},{aL:'flexDn',aR:'fwd'}],base:{e:'happy',m:'oo'},fx:[{fx:[['puff1',18,5]]},{fx:[['puff2',17,1]]},{fx:[['puff1',21,-2]]},{fx:[]}]});
  D('twinkle-hands','twinkles his fingers like stars',1,[60,120],'kids chill',{body:'sway',arms:[{aL:'up',aR:'up',at:[['star',2,13,0,'b'],['sparkS',33,15,0,'b']],t:2},{aL:'up',aR:'up',at:[['sparkS',4,15,0,'b'],['star',31,13,0,'b']],t:2}],face:'starry'});
  D('toy-soldier','marches like a wind-up toy soldier',2,[90,130],'kids holiday classical',{body:'stomp',arms:[{aL:'out',aR:'down',t:2},{aL:'down',aR:'out',t:2}],base:{hat:'tophat',e:'open',m:'flat',light:'dim',at:[['band',13,27,0,'b']]},more:[{at:[['gearA',27,26,0,'b']]},{at:[['gearB',27,26,0,'b']]}]});
  D('propeller-cap','spins until his propeller cap takes off',2,UP,'kids silly',{body:[{jump:1},{jump:3,face:'back'},{jump:5,legs:'dangle'},{jump:7,legs:'dangle',face:'back'},{jump:8,legs:'dangle'},{jump:6,legs:'dangle',face:'back'},{jump:3,legs:'dangle'},{y:1}],base:{aL:'out',aR:'out'},more:[{hat:'propA'},{hat:'propB'}],face:'cheeky'});
  D('teddy-waltz', 'waltzes with a teddy bear', 1, [60, 130], 'kids chill', { body: 'boxStep', base: { aL:'fwd', aR:'fwd', B: 'teddy' }, face: 'love' });
  D('sock-puppet','lets a sock puppet do the singing',1,[70,130],'kids silly',{body:'bob',arms:[{aR:'up',R:'sock'},{aR:'up',R:['sock',0,-1]}],base:{aL:'hip',e:'right',m:'smile'},fx:'notesR'});
  D('trampoline','bounces on a trampoline',4,UP,'kids pop',{frames:[{jump:2,y:1,legs:'squat'},{jump:7,legs:'dangle',aL:'up',aR:'up'},{jump:11,legs:'wide',aL:'high',aR:'high'},{jump:7,legs:'dangle',aL:'out',aR:'out'},{jump:2,y:1,legs:'squat'},{jump:7,legs:'dangle',aL:'low',aR:'low'},{jump:11,legs:'sit',y:3,aL:'fwd',aR:'fwd'},{jump:7,legs:'dangle',aL:'out',aR:'out'}],base:{fx:[['tramp',11,36]]},face:'joy'});
  D('pogo-stick','bounces on a pogo stick',3,UP,'kids',{body:[{jump:2,y:1},{jump:6},{jump:8,hx:1},{jump:5}],base:{legs:'dangle',aL:'fwd',aR:'fwd',B:'pogo'},face:'joy'});
  D('xylophone','plinks a toy xylophone',2,[90,140],'kids',{body:[{legs:'squat',y:2}],arms:[{aL:'low',aR:'fwd',L:'stickD',R:'stickD'},{aL:'fwd',aR:'low',L:'stickD',R:'stickD'}],base:{at:[['xylo',15,33]]},face:'happy',fx:'starsUp'});

  /* ---- Holidays and occasions ---------------------------------------------- */
  D('ho-ho-ho','hauls a sack of presents, ho ho ho',2,[80,140],'holiday',{body:'deep',base:{aL:'up',aR:'fwd',hat:'santa',at:[['beard',14,20,0,'h'],['pumpkin',1,14,0,'b'],['gift',2,20,0,'b']]},face:'joy',fx:'snowfall'});
  D('reindeer','pulls a sleigh like a reindeer',3,UP,'holiday kids',{body:[{legs:'kneeL',jump:3,x:-2},{x:-2,y:1},{legs:'kneeR',jump:3,x:-4},{x:-4,y:1}],base:{aL:'fwd',aR:'fwd',hat:'antlers',at:[['nose',19,18,0,'h'],['board',26,35,0,'x'],['gift',31,29,0,'x']]},face:'happy'});
  D('snow-angel','makes a snow angel',1,[60,130],'holiday kids',{frames:[{rot:1,aL:'up',aR:'up',legs:'wide',t:2},{rot:1,aL:'low',aR:'low',t:2}],base:{e:'happy',m:'big'},fx:'snowfall'});
  D('handbells','rings a row of handbells on a table',2,[80,140],'holiday classical',{body:'bob',arms:[{aL:'low',aR:'up',R:'bell'},{aL:'low',aR:'low'},{aL:'up',L:'bell',aR:'low'},{aL:'low',aR:'low'}],base:{fx:[['desk',9,30],['bell',12,24],['bell',18,24],['bell',24,24]]},face:'happy'});
  D('carol','sings from a songbook in the snow',1,[60,130],'holiday classical',{body:'sway',base:{aL:'fwd',aR:'fwd',B:'book',at:[['scarf',14,24,0,'b']]},face:'sing',fx:'snowfall'});
  D('candy-cane','twirls a candy cane',2,[95,150],'holiday',{body:'march',arms:[{aR:'high',R:'cane',aL:'hip'},{aR:'out',R:'cane',aL:'hip'},{aR:'low',R:'cane',aL:'hip'},{aR:'out',R:'cane',aL:'hip'}],base:{hat:'elf'},face:'grin'});
  D('present-shake','shakes a present to guess what is inside',1,[70,130],'holiday kids',{frames:[{B:['gift',-1,0],hx:1},{B:['gift',1,0],hx:1},{B:['gift',-1,0],hx:1},{B:['gift',1,0],hx:1},{B:'gift',e:'up',fx:[['q',31,4]],t:4}],base:{aL:'fwd',aR:'fwd',e:'down',m:'oo'}});
  D('tree-trim','puts the star on the tree',1,[60,130],'holiday',{frames:[{aR:'out',R:['star',-1,-5],t:4},{aR:'up',R:['star',-1,-5],x:1,legs:'toes',y:-1,t:4},{aR:'up',x:1,fx:[['star',34,24]],t:2},{aL:'up',aR:'up',jump:2,fx:[['star',34,24],['sparkS',31,22]],e:'happy',m:'big',t:2},{fx:[['star',34,24]],e:'right',t:2},{aL:'up',aR:'up',jump:2,fx:[['star',34,24],['sparkS',37,20]],e:'happy',m:'big',t:2}],base:{fx:[['tree',33,28]]}});
  D('sleigh-ride','drives a sleigh through the snow',2,[90,150],'holiday',{body:[{legs:'sit',y:3,x:-1},{legs:'sit',y:4,x:1,hy:1}],arms:[{aL:'fwd',aR:'fwd'},{aL:'mid',aR:'mid'}],base:{hat:'santa',fx:[['board',12,36]]},face:'joy',fx:'snowfall'});
  D('countdown','counts down three, two, one',3,[90,150],'holiday pop',{noflip:true,frames:[{face:'three',aL:'flex',aR:'flex',t:4},{face:'two',aL:'flex',aR:'out',t:4},{face:'one',aR:'high',aL:'hip',t:4},{jump:4,aL:'high',aR:'high',e:'star',m:'big',light:'on',fx:[['fw3',1,2],['fw2',30,6]]},{aL:'up',aR:'up',e:'star',m:'big',fx:[['fw2',3,10],['fw3',28,2]]},{jump:4,aL:'high',aR:'high',e:'star',m:'big',light:'on',fx:[['fw1',6,6],['fw3',27,8]]},{aL:'up',aR:'up',e:'star',m:'big',fx:[['fw2',26,3]]}],base:{hat:'party'}});
  D('confetti-party','dances in a shower of confetti',4,UP,'holiday pop kids',{body:'hopBig',arms:'yay',base:{hat:'party'},face:'joy',fx:'confetti'});
  D('ghost','wobbles about under a sheet',1,[70,130],'holiday kids silly',{body:[{jump:1,x:-2,t:2},{jump:2,x:0,t:2},{jump:1,x:2,t:2},{jump:2,x:0,t:2}],base:{aL:'none',aR:'none',at:[['ghost',9,10,0,'b']]}});
  D('monster-lurch','lurches like a monster',2,[80,130],'holiday kids silly',{body:[{x:-2,hx:-2,legs:'outL',t:2},{x:0,hx:1,y:1,t:2},{x:2,hx:2,legs:'outR',t:2},{x:0,hx:-1,y:1,t:2}],base:{aL:'flexDn',aR:'flex',e:'ko',m:'wavy'}});
  D('witch-ride','rides a broomstick',2,[90,150],'holiday kids',{body:[{jump:6,x:-3,hx:1,t:2},{jump:8,x:0,t:2},{jump:6,x:3,hx:-1,t:2},{jump:8,x:0,t:2}],base:{legs:'kneeL',aL:'fwd',aR:'fwd',hat:'witch',at:[['broomH',11,34,0,'l']]},face:'cheeky',fx:'nightSky'});
  D('bat-flap','flaps along with the bats',2,[90,150],'holiday',{body:'hover',arms:[{aL:'high',aR:'high'},{aL:'low',aR:'low'}],face:'cheeky',fx:[{fx:[['batA',1,4],['batB',31,10]]},{fx:[['batB',2,6],['batA',30,8]]}]});
  D('pumpkin-jig','jigs with a pumpkin',2,[95,150],'holiday',{body:'taps',arms:[{B:['pumpkin',0,-1]},{B:'pumpkin'}],base:{aL:'fwd',aR:'fwd'},face:[{e:'happy',m:'teeth',light:'on'},{e:'happy',m:'teeth',light:'dim'}]});
  D('birthday','blows out the candles on a cake',1,[70,130],'holiday kids pop',{base:{hat:'party',fx:[['desk',9,30],['cake',16,24]]},frames:[{e:'happy',m:'big',aL:'up',aR:'up',fx:[['sparkS',19,21]],t:4},{e:'squint',m:'oo',hy:2,y:1,fx:[['sparkS',19,21]],t:2},{e:'squint',m:'oo',hy:3,y:2,fx:[['puff1',18,19]],t:2},{e:'happy',m:'big',aL:'high',aR:'high',jump:2,t:2},{e:'happy',m:'big',aL:'mid',aR:'mid',at:[['sparkS',19,25,0,'b']],t:2},{e:'happy',m:'big',aL:'out',aR:'out',t:4}]});
  (function () {
    var go = [{ x: -5, legs: 'stepL', t: 2 }, { x: -2, legs: 'stepR', t: 2 }, { x: 1, legs: 'stepL', t: 2 }, { x: 4, legs: 'stepR', t: 2 }];
    D('lantern-walk','carries a lantern through the dark',1,[60,120],'holiday chill',{body:seq(go,X(go)),base:{aR:'flex',R:'lantern'},face:'calm',fx:'nightSky'});
  })();
  D('fireworks','points at the fireworks',2,[80,150],'holiday pop',{body:'bounce',arms:[{aR:'high',aL:'hip',t:4},{aL:'high',aR:'hip',t:4}],base:{e:'up',m:'big'},fx:'fireworks'});

  /* ---- A few more with things of their own ------------------------------------ */
  D('metronome','keeps time beside a ticking metronome',1,null,'any',{body:'bob',base:{aL:'none',aR:'none',fx:[['metro',31,32]]},more:[{fx:[['batonU',33,29]],e:'right',t:2},{fx:[['batonD',31,29]],e:'left',t:2}]});
  D('music-stand','sings from a music stand, turning the pages',1,[55,130],'classical jazz',{noflip:true,body:'lean',base:{aR:'mid',fx:[['stand',1,24]]},arms:[{aL:'out',t:6},{aL:'up',fx:[['page',6,19]],t:2}],face:'sing'});
  D('egg-hunt','hops along filling a basket with eggs',2,[90,140],'holiday kids',{noflip:true,frames:[{x:-8,aR:'out',R:'basket',fx:[['egg',22,34],['egg',33,34]],t:2},{x:-4,jump:2,aR:'out',R:'basket',fx:[['egg',22,34],['egg',33,34]],t:2},{x:-2,legs:'squat',y:3,aL:'flexDn',aR:'out',R:'basket',fx:[['egg',33,34]],e:'down',t:2},{x:2,jump:2,aR:'out',R:'basket',fx:[['egg',33,34]],t:2},{x:6,legs:'squat',y:3,aL:'flexDn',aR:'up',R:'basket',e:'down',t:2},{x:6,aR:'high',R:'basket',aL:'up',e:'happy',m:'big',jump:2,t:2},{x:0,aR:'out',R:'basket',legs:'stepL',t:2},{x:-6,aR:'out',R:'basket',legs:'stepR',t:2}],base:{hat:'bunny',light:'on'}});
})(window.Homie = window.Homie || {});
