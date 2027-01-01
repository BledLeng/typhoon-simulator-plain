import assert from 'node:assert/strict';
import test from 'node:test';
import {contract,corners} from '../dist/uikit-g2.js';

test('UIKit G2 applies to both pill orientations and all other non-circles',()=>{
  assert.equal(contract,'uikit.web-g2/5');
  for(const [w,h,r] of [[381.5,56,28],[44,262,999],[29,24,12],[36,5,2.5],
    [44.5,44,22],[56,56,26],[140,78,[10,20,20,10]]]){
    const d=corners.path(w,h,r);
    assert.match(d,/ C /);
    assert.doesNotMatch(d,/NaN|Infinity/);
  }
  for(const size of [24,44,52.5]){
    const d=corners.path(size,size,999);
    assert.equal((d.match(/ A /g)||[]).length,2);
    assert.doesNotMatch(d,/ C /);
  }
});

test('UIKit joins neighbouring capsules only; circles stay exact, remote or offset controls stay separate',()=>{
  const home={x:0,y:2,width:46,height:46};
  const find={x:51,y:0,width:108.5,height:50};
  const shapes=[home,find,{x:164.5,y:2,width:46,height:46}];
  const d=corners.joinedPath(shapes);
  assert.equal((d.match(/ a /g)||[]).length,4);
  assert.equal((d.match(/M /g)||[]).length,5);
  assert.doesNotMatch(d,/NaN|Infinity/);
  for(const other of [{x:80},{y:14},{width:30},{x:42}]) {
    assert.equal(corners.joinedPath([home,{...find,...other}]),'');
  }
  assert.equal(corners.joinedPath([home]),'');
});
