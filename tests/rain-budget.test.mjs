import test from 'node:test';
import assert from 'node:assert/strict';
import {environment} from '../dist/simulation.js';
import {MoistAtmosphere,slopingLift} from '../dist/cloud-field.js';
import {packFields,resumeFields} from '../dist/field-checkpoint.js';
import {advanceSnow} from '../dist/snow.js';
import {precipitationField,samplePrecipitation,snowFraction,rateText} from '../dist/precipitation.js';
import {flaq_precipitationLoss as form,flaq_surfaceAmount as land,flaq_virgaLoss as evaporate,
  flaq_rainColumn as column,flaq_liftedTarget as saturated,flaq_soilBalance as budget} from '../dist/marine.generated.js';

test('column budget closes for dry and humid rain, drizzle, heavy showers and snow',()=>{
  for(const dt of [.125,.25,.5])for(const water of [0,.03,.13,.24,1.8,8])
    for(const p of [0,.05,1,25])for(const deficit of [0,.5,5,20])for(const ice of [0,.5,1]){
      const depth=column(.04,.6,.1),removed=form(water,p,.1,.6,.04,ice,dt);
      const newDrops=removed*depth,evap=evaporate(p+newDrops,deficit,dt);
      const landed=land(p+newDrops-evap,newDrops,ice,dt);
      const inFlight=p+newDrops-evap-landed;
      assert.ok(removed>=0&&removed<=water&&evap<=deficit&&evap>=0&&landed>=0&&inFlight>=0);
      assert.ok(Math.abs(water*depth+p-((water-removed)*depth+inFlight+evap+landed))<1e-10);
    }
});

test('lifting moist layers produces drizzle; dry air and descent suppress it',()=>{
  assert.equal(form(.12,0,0,0,0,0,.5),0);
  assert.ok(form(.12,0,.12,1,0,0,.5)>0);
  assert.equal(saturated(5,0,10,.15,.8,0),0);
  assert.ok(saturated(8.5,0,10,.15,.8,0)>saturated(8.5,0,10,.15,.8,1));
  assert.equal(evaporate(.09,0,.5),0);
  assert.equal(evaporate(.09,5,.5),.09);
  assert.ok(land(1,0,1,.5)<land(1,0,0,.5));
  assert.ok(snowFraction(1,2)>snowFraction(1,5));
  assert.equal(budget(.2,0,0,.5),.2*(1-.00008*.5));
  assert.equal(budget(.9,80,0,.5),1);
});

test('a moist current above a cold surface lifts from the upwind side only',()=>{
  const e={u:[0],v:[-4],shearX:[0],shearY:[10],high:[0],humidity:[74],
    targetVapor:[6],airMass:[6,6,6,3,10],layerVapor:[6,6,6,4,9]};
  const lift=()=>slopingLift(e,0,1,2,3,4,60,70);
  assert.ok(lift()>0 && e.targetVapor[0]>6 && e.targetVapor[0]<=9);
  e.shearY[0]=0;
  const before=e.targetVapor[0];
  assert.equal(lift(),0);
  assert.equal(e.targetVapor[0],before);
  e.shearY[0]=10;e.humidity[0]=22;e.layerVapor[4]=3;
  assert.equal(lift(),0);
});

test('rain texture preserves an isolated shower and never mixes in the phase of dry pixels',()=>{
  const width=8,height=8,n=64,landedRate=new Float32Array(n),temperature=new Float32Array(n).fill(-10);
  landedRate[32]=43.125;temperature[32]=9;
  const f={width,height,n,top:-1,bottom:1,time:10,landedRate,temperature,hasPrecipitation:true};
  const product=precipitationField(f);
  let sum=0;
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const [rate,snow]=samplePrecipitation(product,(x+.5)/width,(y+.5)/height);
    assert.equal(snow,0);
    sum+=rate;
  }
  assert.equal(sum,landedRate[32]);
  assert.ok(samplePrecipitation(product,.5/width,4.5/height)[0]>20);
  assert.ok(samplePrecipitation(product,1-.5/width,4.5/height)[0]>0);
  f.landedRate.fill(.015);
  assert.equal(rateText(samplePrecipitation(precipitationField(f),.52,.54)[0]),'0.02');
  f.landedRate.fill(0);
  assert.equal(rateText(samplePrecipitation(precipitationField(f),.52,.54)[0]),'0');
});

test('frozen water is stored once; melting returns it to the soil without a second shower',()=>{
  const f={landCells:[0],temperature:[-5],envFields:{temperature:[-5]},vapor:[2],
    landedRate:[4],hasPrecipitation:true,soilWater:[.4],snowpack:[0]};
  advanceSnow(f,.5);
  assert.equal(f.soilWater[0],.4);
  assert.equal(f.snowpack[0],2);
  f.temperature[0]=f.envFields.temperature[0]=10;
  f.landedRate[0]=0;
  advanceSnow(f,2);
  assert.equal(f.snowpack[0],0);
  assert.ok(Math.abs(f.soilWater[0]-.425)<1e-10);
});

test('checkpoint resumes falling rain without a pulse and accepts previous saves',()=>{
  const env=environment(681);
  const make=()=>new MoistAtmosphere(681,64,48);
  const f=make();
  f.advance(0,env,[]);f.falling.fill(.6);f.advance(.5,env,[]);
  const state=packFields(f,null);
  const copy=make();resumeFields(copy,structuredClone(state),env,false);
  assert.deepEqual(copy.landedRate,f.landedRate);assert.ok(f.landedRate.some(x=>x>0));
  f.advance(.5,env,[]);copy.advance(.5,env,[]);
  for(const k of ['falling','landedRate','fallout','water','vapor','temperature'])assert.deepEqual(copy[k],f[k],k);
  state.global.falling[0]=NaN;
  assert.throws(()=>resumeFields(make(),state,env,false),/precipitation/);
  for(const k of ['falling','landedRate','fallout','hasPrecipitation'])delete state.global[k];
  const legacy=make();resumeFields(legacy,state,env,false);
  assert.equal(legacy.hasPrecipitation,false);
  legacy.advance(.5,env,[]);
  assert.equal(legacy.hasPrecipitation,true);
  assert.ok(legacy.landedRate.every(x=>x>=0&&Number.isFinite(x)));
});
