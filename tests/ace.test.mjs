import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createAce,creditAce,aceTable,beforeAce,finishAce} from '../dist/ace.js';
import {Simulation} from '../dist/simulation.js';
import {encode,decode} from '../dist/save-store.js';
const wind=kt=>kt*1852/3600;
const storm=(id,kt,kind='disturbance',lon=126)=>({id,wind:wind(kt),lat:16,lon,kind});
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,a+' != '+b);

test('ACE uses unrounded 1-minute winds, tropical and subtropical phases and one sample per ID/time',()=>{
  const a=createAce();
  for(const s of [storm(1,33.99),storm(2,34),storm(3,100,'subtropical'),storm(4,90,'extratropical'),
    storm(5,45,'cloud'),storm(6,60,'anticyclone'),storm(3,100)])creditAce(a,s,0);
  close(a.total,1.1156);
  assert.equal(a.records.size,2);
  creditAce(a,storm(3,70,'disturbance',210),6);
  close(aceTable(a,'northwest-pacific').total,1.1156);
  close(aceTable(a,'central-pacific').total,.49);
  close(aceTable(a).rows[0].value,1.49);
});

test('an off-grid observation interpolates at 06 UTC across the dateline without changing physics',()=>{
  const ledger=createAce(),before=storm(1,90,'disturbance',179.9),after=storm(1,110,'disturbance',-179.7);
  const s=beforeAce(ledger,[before],5.98,.04);
  finishAce(ledger,[after],s);
  close(aceTable(ledger,'central-pacific').total,1);
  assert.equal(ledger.through,6);
  assert.equal(beforeAce(ledger,[after],6.02,.04),undefined);
});

test('checkpoint, pause and dissipation retain totals without replay; an old save is partial',async()=>{
  const sim=new Simulation(315);
  const s=sim.add('disturbance',135,15,{wind:wind(100),organization:.9});
  close(sim.ace.total,1);
  sim.advance(0);sim.advance(5.5);
  close(sim.ace.total,1);
  sim.advance(.5);
  close(sim.ace.total,1+(s.wind*3600/1852)**2/1e4);
  const record=await decode(await encode(sim.checkpoint()));
  const copy=Simulation.resume(record);
  const total=sim.ace.total;
  copy.advance(.5);close(copy.ace.total,total);
  delete record.state.ace;
  const old=Simulation.resume(record);
  close(old.ace.since,6);close(old.ace.total,0);
  sim.finishSystem(s,'消散');sim.systems=[];
  sim.advance(6);close(sim.ace.total,total);
  close(new Simulation(315).ace.total,0);
});
