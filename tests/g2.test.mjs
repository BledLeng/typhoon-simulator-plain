import assert from 'node:assert/strict';
import test from 'node:test';
import {contract,corners} from '../dist/uikit-g2.js';

test('UIKit G2 applies to both pill orientations and all other non-circles',()=>{
  assert.equal(contract,'uikit.web-g2/3');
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
