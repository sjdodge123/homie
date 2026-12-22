/*
 * Homie animation library: sleeping.
 *
 * What he does when nothing is playing. Slow and quiet: most tick every
 * three quarters of a second, and every loop divides twelve seconds.
 *
 *   Z(id, name, moods, recipe)        energy is always 0
 *
 * In a recipe aL, aR, e and m are short for armL, armR, eyes and mouth.
 */
(function (H) {
  'use strict';
  var A = H.anim, seq = A.seq, walk = A.walk;

  function Z(slug, name, tags, def) {
    if (!def.ms && !def.from) def.ms = 750;
    return A.add('sleep', slug, name, 0, null, tags, def);
  }
  function scene(total, frames) {
    var n = 0, i;
    for (i = 0; i < frames.length; i++) n += frames[i].t || 1;
    if (n > total) throw new Error('Homie.anim: a scene of ' + n + ' ticks does not fit ' + total);
    if (n < total) {
      var last = {}, k;
      for (k in frames[frames.length - 1]) last[k] = frames[frames.length - 1][k];
      last.t = (last.t || 1) + total - n;
      frames = frames.slice(0, -1).concat([last]);
    }
    return frames;
  }
  var SIT = { legs: 'sit', y: 3, hy: 1, e:'sleep', m:'flat', light: 'off' };
  var LIE = { rot: 1, e:'sleep', m:'flat', light: 'off' };
  function sit(extra) { var o = {}, k; for (k in SIT) o[k] = SIT[k]; for (k in extra) o[k] = extra[k]; return o; }
  function lie(extra) { var o = {}, k; for (k in LIE) o[k] = LIE[k]; for (k in extra) o[k] = extra[k]; return o; }
  var ZS = [{ fx: [['z', 29, 15]] }, { fx: [['z', 30, 12], ['Z', 32, 6]] }, { fx: [['z', 31, 9], ['Z', 33, 3]] }, { fx: [['Z', 34, 1]] }];
  var ZLOW = [{ fx: [['z', 30, 12]] }, { fx: [['z', 31, 9], ['Z', 33, 3]] }, { fx: [['z', 32, 6], ['Z', 34, 0]] }, { fx: [] }];

  Z('sit-snooze', 'sits with his eyes shut, Zs drifting up', 'calm', { from: 'sleep' });
  Z('lie-down','lies on his side, fast asleep','calm',{noflip:true,base:lie({aL:'out',aR:'low'}),body:[{t:2},{ry:1,t:2}],fx:ZLOW});
  Z('snore-bubble','snores a bubble that grows and pops','silly',{noflip:true,base:sit({aL:'low',aR:'low',m:'open'}),frames:scene(16,[{at:[['bub1',22,18,0,'h']],t:2},{at:[['bub2',22,17,0,'h']],y:4,t:2},{at:[['bub3',22,16,0,'h']],t:2},{at:[['bub4',22,14,0,'h']],y:4,t:2},{at:[['bub3',22,16,0,'h']],t:1},{at:[['bub4',22,14,0,'h']],y:4,t:2},{fx:[['sparkS',31,22],['sparkS',35,27]],e:'blink',hy:-1,t:1},{e:'half',m:'flat',t:1},{e:'sleep',m:'smile',t:2}]),fx:ZS});
  Z('nod-off','nods off on his feet and jerks awake','tired silly',{ms:375,frames:scene(32,[{e:'half',t:4},{e:'half',hy:1,t:3},{e:'sleep',hy:2,y:1,t:3},{e:'sleep',hy:4,y:1,hx:1,t:4},{e:'sleep',hy:5,y:2,hx:2,x:1,fx:[['z',30,14]],t:3},{e:'wide',m:'open',jump:1,aL:'out',aR:'out',fx:[['bang',32,5]],t:1},{e:'left',m:'flat',t:2},{e:'right',m:'flat',t:2},{e:'half',t:3},{e:'sleep',hy:2,y:1,t:3},{e:'sleep',hy:4,y:1,hx:-1,fx:[['z',8,14]],t:3}]),base:{m:'flat',light:'off'}});
  Z('doze-and-start','dozes, slumps and starts awake','tired',{base:sit({aL:'low',aR:'low'}),frames:scene(16,[{t:3},{hy:2,y:4,t:3,fx:[['z',30,14]]},{hy:3,y:4,hx:2,t:3,fx:[['z',31,12],['Z',33,5]]},{e:'wide',m:'open',hy:-1,y:2,aL:'out',aR:'out',fx:[['bang',32,6]],t:1},{e:'left',hy:0,t:1},{e:'half',hy:0,t:2},{hy:1}])});
  Z('teddy','sleeps with his arm round his teddy','cosy',{noflip:true,base:lie({aL:'out',aR:'fwd',m:'smile',fx:[['teddy',29,29]]}),body:[{t:2},{ry:1,t:2}],fx:ZLOW});
  Z('blanket','sleeps under a blanket in his nightcap','cosy',{noflip:true,base:lie({aL:'fwd',aR:'fwd',hat:'nightcap'}),frames:[{fx:[['pillow',28,34],['blanket',3,24]],t:2},{fx:[['pillow',28,34],['blanket',3,23]],t:2}],fx:ZLOW});
  Z('pillow','sleeps sitting up, hugging a pillow','cosy',{base:sit({aL:'fwd',aR:'fwd',at:[['pillow',16,27,0,'b']],m:'smile'}),body:[{t:2},{y:4,hx:1,t:2}],fx:ZS});
  Z('dream','dreams of records, music and someone nice','dreamy',{noflip:true,base:sit({aL:'low',aR:'low',m:'smile',fx:[['dot1',27,13],['dot',29,10],['dream',24,0]]}),frames:[{fx:[['record',28,1]],t:4},{fx:[['record',28,1,true]],y:4,t:2},{fx:[['note',27,1],['note2',32,2]],t:4},{fx:[['heart',28,2]],y:4,m:'big',t:4},{fx:[['star',29,2]],t:2}]});
  Z('count-sheep','counts sheep jumping over his head','dreamy silly',{noflip:true,ms:375,base:lie({aL:'low',aR:'low'}),frames:(function () {
    var f = [], hop = [[-6, 8], [0, 5], [6, 2], [12, 0], [18, 1], [24, 4], [30, 7], [36, 9]];
    ['digit1', 'digit2', 'digit3'].forEach(function (d) {
      hop.forEach(function (p) { f.push({ fx: [['sheep', p[0], p[1]], [d, 2, 16]] }); });
    });
    for (var i = 0; i < 8; i++) f.push({ fx: [['z', 30, 12 - i]], ry: i % 4 < 2 ? 0 : 1 });
    return f;
  })() });
  Z('sleepwalk','sleepwalks up and down','silly',{ms:375,frames:seq(walk(-10,10,14),[{x:10,hx:1,t:2}],walk(10,-10,14),[{x:-10,hx:-1,t:2}]),base:{aL:'out',aR:'out',e:'sleep',m:'flat',light:'off',hat:'nightcap'},fx:[{fx:[['z',31,6]],t:4},{fx:[['Z',32,2]],t:4}]});
  Z('toss-and-turn','tosses and turns','restless',{frames:scene(16,[{rot:1,e:'sleep',aL:'low',aR:'low',t:3},{rot:1,e:'squint',m:'wavy',aL:'up',aR:'low',ry:-1,t:1},{rot:2,e:'squint',m:'wavy',aL:'out',aR:'out',jump:1,t:1},{rot:3,e:'sleep',aL:'low',aR:'low',t:3},{rot:3,e:'squint',m:'wavy',aL:'low',aR:'up',legs:'kickL',ry:-1,t:1},{rot:3,e:'half',aL:'ear',aR:'low',t:2},{rot:2,e:'squint',m:'wavy',aL:'out',aR:'out',jump:1,t:1},{rot:1,e:'sleep',m:'smile',aL:'low',aR:'low',fx:[['z',30,12]]}]),base:{m:'flat',light:'off'}});
  Z('sleep-talk','talks in his sleep','silly',{noflip:true,base:sit({aL:'low',aR:'low'}),frames:scene(16,[{t:3},{m:'open',fx:[['talk',30,8]]},{m:'flat',fx:[['talk',30,8]]},{m:'open',fx:[['talk',30,8],['note',32,2]]},{m:'smile',y:4,fx:[['talk',30,8]],t:2},{m:'big',e:'happy',fx:[['note2',31,6]],t:2},{m:'flat',t:2},{m:'open',aR:'out',fx:[['talk',30,8]]},{m:'flat',aR:'out'},{m:'smile'}])});
  Z('bat','hangs upside down like a bat','silly',{base:{rot:2,jump:12,aL:'mid',aR:'mid',e:'sleep',m:'flat',light:'off'},frames:[{t:3},{rx:1,t:1},{t:3},{rx:-1,t:1}],fx:[{fx:[['z',30,30]]},{fx:[['z',31,33],['Z',33,26]]},{fx:[['batA',2,8]]},{fx:[['batB',3,9]]}]});
  Z('book-on-face','has fallen asleep under his book','cosy silly',{base:sit({aL:'low',aR:'low',hy:-1,at:[['book',15,15,0,'h']]}),body:[{t:2},{y:4,t:2}],frames:scene(16,[{t:10},{at:[['book',15,17,0,'h']],t:2},{at:[['book',15,19,0,'h']],e:'half',t:1},{aL:'fwd',aR:'fwd',at:[['book',15,15,0,'h']],t:3}]),fx:ZS});
  Z('standby','is on standby, one light pulsing','robot calm',{noflip:true,frames:[{face:'off',light:'off',t:3},{face:'load1',light:'dim',t:1},{face:'off',light:'off',t:3},{face:'load1',light:'dim',y:1,t:1}],base:{aL:'none',aR:'none',hy:1}});
  Z('charging','sleeps while he charges','robot calm',{noflip:true,base:sit({aL:'low',aR:'hip',fx:[['cable',27,34]]}),frames:[{face:'lowbat',t:3},{face:'midbat',light:'dim',fx:[['bolt',34,26]],t:1},{face:'midbat',y:4,t:3},{face:'fullbat',light:'dim',fx:[['bolt',34,26]],t:1},{face:'fullbat',t:2},{face:'zz',y:4,t:6}]});
  Z('low-power','has run right down','robot tired',{noflip:true,base:{legs:'splay',y:5,aL:'low',aR:'low',hy:2,hx:-2,light:'off'},frames:[{face:'lowbat',t:2},{face:'off',t:2},{face:'lowbat',t:2},{face:'off',hx:-3,t:2}]});
  Z('night-light','sleeps by the glow of a lava lamp','cosy',{noflip:true,base:sit({aL:'low',aR:'low',m:'smile',light:'dim'}),frames:[{fx:[['lava',33,32]],t:2},{fx:[['lava2',33,32]],y:4,t:2}],fx:[{fx:[['z',28,15]]},{fx:[['z',29,12],['Z',31,6]]},{fx:[['Z',32,2]]},{fx:[]}]});
  Z('under-the-moon','sleeps out under the moon','calm dreamy',{base:lie({aL:'out',aR:'out',m:'smile'}),body:[{t:2},{ry:1,t:2}],fx:'nightSky'});
  Z('curled-up','curls up small','cosy',{base:lie({legs:'sit',aL:'mid',aR:'mid',m:'smile'}),body:[{t:2},{ry:1,t:2}],fx:ZLOW,noflip:true});
  Z('yawn-and-settle','yawns, sits down and drops off','tired',{ms:375,noflip:true,frames:scene(32,[{e:'half',t:3},{e:'sleep',m:'yawn',aL:'high',aR:'high',legs:'toes',y:-1,t:5},{e:'half',aL:'low',aR:'low',t:2},{e:'half',legs:'squat',y:2,aL:'low',aR:'low',t:2},{e:'half',legs:'sit',y:3,aL:'low',aR:'low',t:3},{e:'sleep',legs:'sit',y:3,hy:1,t:4},{e:'sleep',legs:'sit',y:4,hy:1,fx:[['z',29,15]],t:4},{e:'sleep',legs:'sit',y:3,hy:1,fx:[['z',30,12],['Z',32,6]],t:4},{e:'sleep',legs:'sit',y:4,hy:1,fx:[['z',31,9],['Z',33,3]]}]),base:{m:'flat',light:'off'}});
  Z('one-eye-open','opens one eye, has a look round and goes back to sleep','silly',{base:sit({aL:'low',aR:'low'}),frames:scene(16,[{t:4},{e:'open',eyeR:'sleep',hy:0,t:2},{e:'left',hy:0,hx:-1,t:2},{e:'right',hy:0,hx:1,t:2},{e:'half',hy:0,t:1},{m:'smile',fx:[['z',30,13]],t:2},{y:4,m:'smile',fx:[['z',31,10],['Z',33,4]]}])});
  Z('stretch-asleep','stretches in his sleep and settles again','restless',{noflip:true,frames:scene(16,[{aL:'low',aR:'low',t:4},{aL:'high',aR:'up',m:'yawn',ry:-1,t:3},{aL:'high',aR:'high',m:'yawn',legs:'wide',rx:-1,t:2},{aL:'ear',aR:'out',m:'wavy',t:2},{aL:'ear',aR:'out',m:'wavy',ry:-1,t:1},{aL:'out',aR:'low',m:'smile',fx:[['z',31,10]]}]),base:lie({})});
  Z('big-snore','snores loudly enough to wake himself','silly',{noflip:true,base:sit({aL:'low',aR:'low'}),frames:scene(16,[{m:'oo',fx:[['Z',30,8]],t:2},{m:'yawn',hy:-1,y:2,fx:[['Z',31,4],['wave2',34,16],['wave2',3,16,true]],t:2},{m:'oo',fx:[['Z',30,8]],t:2},{m:'yawn',hy:-1,y:2,fx:[['Z',31,4],['wave3',36,15],['wave3',1,15,true]],t:2},{m:'oo',fx:[['Z',30,8]],t:1},{m:'yawn',hy:-2,y:1,light:'on',fx:[['Z',31,2],['wave3',36,15],['wave3',1,15,true],['bang',4,4]],t:2},{e:'wide',m:'flat',hy:0,aL:'out',aR:'out',t:1},{e:'left',m:'flat',hy:0,t:1},{e:'right',m:'flat',hy:0,t:1},{e:'half',m:'flat'}])});
  Z('drool','dribbles a little puddle','silly',{base:{legs:'splay',y:5,aL:'low',aR:'low',hy:2,hx:2,e:'sleep',m:'open',light:'off'},frames:[{t:3},{fx:[['tear',23,25]],t:1},{fx:[['tear',23,30],['dot1',24,37]],t:1},{fx:[['line',22,37]],t:3},{fx:[['tear',23,25],['line',22,37]],t:1},{fx:[['tear',23,31],['line',22,37]],t:1},{fx:[['puddle',19,36]],t:5},{fx:[['puddle',19,36]],m:'smile',t:1}],fx:[{fx:[['z',32,14]],t:2},{fx:[['Z',33,8]],t:2}]});
  Z('asleep-on-broom','falls asleep leaning on his broom','tired silly',{ms:375,frames:scene(32,[{hx:2,x:1,t:8},{hx:3,x:2,hy:1,fx:[['z',3,12]],t:6},{hx:4,x:3,hy:2,y:1,fx:[['z',4,9],['Z',2,3]],t:6},{hx:6,x:5,hy:3,y:2,legs:'outL',e:'wide',m:'open',fx:[['bang',3,6]],t:1},{hx:0,x:0,e:'left',aL:'out',t:3},{hx:1,x:0,e:'half',t:4},{hx:2,x:1}]),base:{aR:'out',R:'broom',e:'sleep',m:'flat',light:'off'}});
  Z('snooze-alarm','silences his alarm clock and goes back to sleep','silly',{noflip:true,ms:375,base:sit({aL:'low',aR:'low'}),frames:scene(32,[{fx:[['clockA',32,31],['z',28,14]],t:8},{fx:[['clockA',31,31],['bolt',34,24]],e:'squint',m:'wavy'},{fx:[['clockA',33,31],['bolt',30,25]],e:'squint',m:'wavy'},{fx:[['clockA',31,31],['bolt',34,24]],e:'squint',m:'wavy'},{fx:[['clockA',33,31],['bolt',30,25]],e:'squint',m:'wavy',hy:0},{fx:[['clockA',31,31],['bolt',34,24]],e:'half',m:'wavy',hy:0,aR:'out'},{fx:[['clockA',33,31],['bolt',30,25]],e:'half',m:'wavy',hy:0,aR:'up'},{fx:[['clockA',32,32],['spark',32,26]],e:'half',m:'flat',hy:0,aR:'flexDn',t:2},{fx:[['clockA',32,32]],e:'half',m:'flat',hy:0,aR:'flexDn',t:4},{fx:[['clockA',32,32]],m:'smile',t:4},{fx:[['clockA',32,32],['z',28,14]],m:'smile',y:4}])});
  Z('cat-on-lap','sleeps with a cat asleep on his lap','cosy',{noflip:true,base:sit({aL:'low',aR:'low',m:'smile'}),frames:[{at:[['cat',16,26,0,'b']],t:3},{at:[['catB',16,26,0,'b']],y:4,t:1},{at:[['cat',16,26,0,'b']],t:3},{at:[['cat',16,26,0,'b']],y:4,aR:'fwd',t:1}],fx:[{fx:[['z',30,14]],t:2},{fx:[['z',31,11],['heart',2,12]],t:2},{fx:[['Z',32,5],['heart',2,8]],t:2},{fx:[],t:2}]});
  Z('in-a-box','is asleep in a cardboard box','cosy silly',{noflip:true,frames:[{fx:[['lid',12,26],['box',12,28],['z',27,20]],t:2},{fx:[['lid',12,25],['box',12,28],['z',28,17],['Z',30,10]],t:2},{fx:[['lid',12,26],['box',12,28],['z',29,14],['Z',31,6]],t:2},{fx:[['lid',12,25],['box',12,28],['Z',32,3]],t:2}],base:{hide:1}});
  Z('slide-down','slides slowly down to the floor','tired silly',{ms:375,noflip:true,frames:scene(32,[{e:'half',t:4},{e:'sleep',hy:1,t:3},{e:'sleep',hy:2,y:1,legs:'squat',t:3},{e:'sleep',hy:2,y:3,legs:'sit',t:3},{e:'sleep',hy:2,y:5,legs:'splay',hx:1,t:4},{rot:1,jump:1,e:'sleep',aL:'out',t:1},{rot:1,e:'sleep',aL:'out',fx:[['puff1',4,33]],t:3},{rot:1,e:'sleep',aL:'out',m:'smile',fx:[['z',30,12]],t:4},{rot:1,e:'sleep',aL:'out',m:'smile',ry:1,fx:[['z',31,9],['Z',33,3]]}]),base:{aL:'low',aR:'low',m:'flat',light:'off'}});
  Z('dream-dance','dances in his dreams, feet twitching','dreamy silly',{noflip:true,ms:375,frames:[{legs:'kickL',aL:'up',t:1},{t:1},{legs:'kickR',aR:'up',ry:-1,t:1},{t:1},{legs:'wide',aL:'up',aR:'up',t:1},{m:'big',t:3}],base:lie({aL:'low',aR:'low',m:'smile',fx:[['dot1',30,14],['dot',31,11],['dream',24,0],['note',27,1],['note2',32,2]]})});
  Z('night-mode','switches his face to night mode','robot calm',{noflip:true,frames:[{face:'moon',t:4},{face:'moon',y:1,t:4},{face:'zz',t:4},{face:'moon',y:1,light:'dim',t:4}],base:{aL:'fwd',aR:'fwd',hy:1,light:'off'}});
  Z('thumb','sucks his thumb in his sleep','cosy',{base:sit({aR:'face',aL:'fwd',m:'none',at:[['teddy',12,26,0,'b']]}),body:[{t:2},{y:4,t:2}],fx:ZS});
  Z('asleep-at-laptop','has nodded off at his laptop','tired',{noflip:true,base:{aL:'low',aR:'low',e:'sleep',m:'open',light:'off',fx:[['laptop',15,25],['desk',9,30]]},frames:[{hy:5,y:3,hx:-1,t:2},{hy:6,y:3,hx:-1,t:2}],fx:[{fx:[['z',30,16]]},{fx:[['z',31,13],['Z',33,7]]},{fx:[['Z',34,3]]},{fx:[]}]});
  Z('asleep-at-piano','has fallen asleep on the piano keys','tired silly',{noflip:true,base:{aL:'fwd',aR:'fwd',e:'sleep',m:'flat',light:'off',fx:[['piano',9,29]]},frames:[{hy:4,y:2,t:3},{hy:5,y:3,fx:[['note',3,18],['bolt',32,20]],t:1},{hy:4,y:2,hx:1,t:3},{hy:5,y:3,hx:1,fx:[['note2',32,16]],t:1}],fx:[{fx:[['z',30,12]],t:2},{fx:[['Z',32,6]],t:2}]});
  Z('starfish','sleeps flat out like a starfish','calm silly',{base:lie({aL:'up',aR:'up',legs:'wide',m:'open'}),body:[{t:2},{ry:1,t:2}],fx:ZLOW,noflip:true});
  Z('float-asleep','drifts off the floor in his sleep','dreamy',{frames:[{jump:4,t:2},{jump:6,t:2},{jump:8,rx:1,t:2},{jump:9,rx:1,t:2},{jump:8,t:2},{jump:6,rx:-1,t:2},{jump:4,rx:-1,t:2},{jump:3,t:2}],base:lie({aL:'low',aR:'low',m:'smile',hat:'nightcap'}),fx:'twinkle'});
})(window.Homie = window.Homie || {});
