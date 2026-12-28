// Paired trials, same calendar, controls, and physics. Never count a partial checkpoint.
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import assert from 'node:assert/strict';
const [a='verification/genesis/v2',b='verification/genesis/x4',output='verification/genesis/results']=process.argv.slice(2);
const seeds=[20260701,11,42,117], basin='northwest-pacific';
function load(folder,seed,multiplier){
 const d=JSON.parse(readFileSync(join(folder,seed+'-182-31.json'),'utf8'));
 assert.equal(d.seed,seed);assert.equal(d.ordinal,182);assert.equal(d.hours,744);
 assert.equal(d.env.genesisMultiplier,multiplier);
 assert.equal(d.env.events.length,0);
 assert.equal(new Set(d.records.map(r=>r.id)).size,d.records.length);
 const named=d.records.filter(r=>r.ts!=null&&r.namedIn===basin).sort((a,b)=>b.max-a.max);
 const ty=d.records.filter(r=>r.ty!=null&&r.strongIn===basin);
 const formed=d.records.filter(r=>r.form!=null&&r.origin===basin);
 for(const r of named)assert(r.ts>=0&&r.ts<744&&r.max>=34&&r.peakAt>=r.ts&&r.peakAt<744);
 for(const r of ty)assert(r.ty>=r.ts&&r.ty<744&&r.max>=64);
 return {d,formed,named,ty};
}
const pad=n=>String(n).padStart(2,'0');
function stamp(h){
 if(h==null)return '';
 const n=Math.round(3600*h);
 return '07/'+pad(1+Math.floor(n/86400))+' '+[Math.floor(n/3600)%24,Math.floor(n/60)%60,n%60].map(pad).join(':');
}
const summary=[['种子','1× 初生低压','1× 34kt','1× 64kt','4× 初生低压','4× 34kt','4× 64kt']];
const list=[['种子','倍率','峰值排名','编号','名称','首次34kt（UTC）','首次64kt（UTC）','峰值kt','峰值对应中心气压hPa','峰值时刻（UTC）','峰值海区']];
for(const seed of seeds){
 const p=load(a,seed,1),q=load(b,seed,4);
 assert.deepEqual({...p.d.env,genesisMultiplier:4},q.d.env);
 assert.equal(p.d.kernel,q.d.kernel);
 const row=[seed];
 for(const {d,formed,named,ty} of [p,q]){
   row.push(formed.length,named.length,ty.length);
   named.forEach((r,i)=>list.push([seed,d.env.genesisMultiplier+'×',i+1,r.code,r.name,stamp(r.ts),stamp(r.ty),r.max.toFixed(1),r.p.toFixed(1),stamp(r.peakAt),r.peakIn]));
 }
 console.log(row.join(' | '));summary.push(row);
}
summary.push(['均值',...summary[0].slice(1).map((_,i)=>summary.slice(1).reduce((total,row)=>total+row[i+1],0)/seeds.length)]);
console.log(summary.at(-1).join(' | '));
mkdirSync(output,{recursive:true});
for(const [suffix,data] of [['四组对照',summary],['命名系统明细',list]]){
 const csv=data.map(row=>row.map(x=>'"'+String(x).replaceAll('"','""')+'"').join(',')).join('\r\n');
 writeFileSync(join(output,'Circling-1.0.16-July-WNP-1x-4x-'+suffix+'.csv'),'\ufeff'+csv+'\r\n');
}
