import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {outbreaks,coldAt,winterTerrain} from '../dist/cold-surge.js';
import {environment,sampleEnvironment} from '../dist/simulation.js';
import {Terrain} from '../dist/terrain.js';

const bytes=readFileSync(new URL('../dist/data/elevation.i16',import.meta.url));
const map=new Terrain(new Int16Array(bytes.buffer,bytes.byteOffset,bytes.length/2));
const terrain=winterTerrain((x,y)=>map.elevation(x,y));
const release={type:'cold',start:1920,lon:111,lat:43,drop:39,radius:1750};
const climate={...environment(20261230),seasonDay:304,airOffset:-2.8,enso:-2.3,
  seaTemperature:25.6,polarStrength:0,events:[release]};

function peak(waves,x,y){
  let drop=0,at=0;
  for(let i=0;i<=192;i++){
    const h=waves[0].start+i*.5, p=coldAt(waves,x,y,h);
    if(p.drop>drop){drop=p.drop;at=h}
  }
  return {drop,at};
}

test('the source radius advances arrival, not the origin of heat exchange',()=>{
  const waves=outbreaks(climate,1964,terrain);
  assert.equal(waves.length,1);
  assert.equal(coldAt(waves,111,43,release.start+waves[0].rise).drop,39);
  // Five degrees from the centre is inside the initial footprint.
  const early=peak(waves,111,38),mid=peak(waves,113,30),coast=peak(waves,113.75,23.02);
  assert.ok(early.at<mid.at&&mid.at<coast.at);
  assert.ok(early.drop<release.drop*.97 && early.drop>release.drop*.7);
  assert.ok(early.drop>mid.drop && mid.drop>coast.drop);
  assert.ok(coast.drop>5&&coast.drop<release.drop/3);
  const shifted=airOffset=>peak(outbreaks({...climate,airOffset},1964,terrain),113.75,23.02).drop;
  assert.ok(shifted(-25)>coast.drop*1.7 && shifted(8)<coast.drop*.75);
});

test('a surge lifts its leading edge without subtracting its temperature twice',()=>{
  const waves=outbreaks(climate,1964,terrain);
  for(const [x,y] of [[111,43],[113,30],[113.75,23.02]]){
    const {drop,at}=peak(waves,x,y);
    const background=sampleEnvironment(climate,x,y,at,[]);
    const surge=sampleEnvironment(climate,x,y,at,waves);
    assert.ok(Math.abs(background.temperature-surge.temperature-drop)<1e-8);
    assert.ok(surge.front>0 && surge.front<=1 && surge.pressure>background.pressure);
  }
});

test('warm seas erode cold pools without reversing the order of source strengths',()=>{
  function delivered(lon,lat,drop,airOffset){
    const events=[{...release,lon,lat,start:0,radius:1600,drop}];
    const waves=outbreaks({...climate,seasonDay:lat>0?14:193,airOffset,events},40,terrain);
    return peak(waves,lon,lat-Math.sign(lat)*20).drop;
  }
  for(const [lon,lat] of [[150,36],[32,-43]]){
    const medium=delivered(lon,lat,24,-2.8);
    assert.ok(medium>0&&delivered(lon,lat,42,-2.8)>medium);
    assert.ok(delivered(lon,lat,24,-30)>medium);
  }
});
