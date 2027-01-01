// A small, bounded expression language. Nothing here evaluates source code,
// resolves property paths or grants a plugin access to a DOM/network handle.
export const fields=['hour','age','lon','lat','wind','pressure','speed','heading','distance','change6','change24'];
const ops={'+':2,'-':2,'*':2,'/':2,min:2,max:2,abs:1,sqrt:1,round:1,clamp:3,
  '>':2,'>=':2,'<':2,'<=':2,'==':2,if:3};
export function ensure(ok){if(!ok)throw Error('format')}
const number=n=>Number.isFinite(n)&&Math.abs(n)<=1e9;
const list=(a,n)=>Array.isArray(a)&&a.length>0&&a.length<=n;
const color=c=>typeof c==='string'&&/^#[a-f0-9]{6}$/i.test(c);
export const validText=(s,max=64)=>typeof s==='string'&&s.trim()&&s.length<=max&&!/[\0-\x1f\u202a-\u202e\u2066-\u2069]/.test(s);
const keys=(o,k)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).every(x=>k.includes(x));
function checkFormula(f,known,budget,depth=0){
  ensure(depth<=9&&--budget.left>=0);
  if(typeof f==='string')return ensure(known.has(f));
  if(typeof f==='number')return ensure(number(f));
  ensure(Array.isArray(f)&&typeof f[0]==='string'&&Object.hasOwn(ops,f[0])&&f.length===1+ops[f[0]]);
  for(let i=1;i<f.length;i++)checkFormula(f[i],known,budget,depth+1);
}
export function validateProgram(data){
  const known=new Set(fields),budget={left:480};
  if(data.engine==='dashboard'){
    ensure(list(data.metrics,16)&&(!('alerts' in data)||list(data.alerts,10)));
    for(const m of data.metrics){
      ensure(keys(m,['key','label','labelEn','unit','color','decimals','formula','chart'])&&
        typeof m.key==='string'&&/^[a-z][a-z0-9_]{0,25}$/.test(m.key)&&!known.has(m.key)&&!Object.hasOwn(Object.prototype,m.key)&&
        validText(m.label)&&(!('labelEn' in m)||validText(m.labelEn))&&(!('unit' in m)||validText(m.unit,16))&&
        (!('chart' in m)||typeof m.chart==='boolean')&&(!('color' in m)||color(m.color))&&
        (!('decimals' in m)||(Number.isInteger(m.decimals)&&m.decimals>=0&&m.decimals<=4)));
      checkFormula(m.formula,known,budget);
      known.add(m.key);
    }
    for(const a of data.alerts||[]){
      ensure(keys(a,['when','text','textEn','color'])&&validText(a.text,160)&&
        (!('textEn' in a)||validText(a.textEn,160))&&(!('color' in a)||color(a.color)));
      checkFormula(a.when,known,budget);
    }
  }else{
    ensure(data.engine==='overlay'&&list(data.features,200));
    let total=0;
    for(const f of data.features){
      ensure(keys(f,['type','points','label','labelEn','color','width','opacity'])&&
        ['point','line','polygon'].includes(f.type)&&color(f.color)&&list(f.points,1200)&&
        (f.type==='point'?f.points.length===1:f.points.length>=(f.type==='line'?2:3))&&
        (!('label' in f)||validText(f.label))&&(!('labelEn' in f)||validText(f.labelEn))&&
        (!('width' in f)||number(f.width)&&f.width>=.5&&f.width<=8)&&
        (!('opacity' in f)||number(f.opacity)&&f.opacity>=.05&&f.opacity<=1));
      ensure((total+=f.points.length)<=2400);
      for(const p of f.points)ensure(Array.isArray(p)&&p.length===2&&number(p[0])&&Math.abs(p[0])<=180&&number(p[1])&&Math.abs(p[1])<=85);
    }
  }
  return data;
}
export function evaluate(f,row){
  if(typeof f==='number')return f;
  if(typeof f==='string')return row[f];
  const a=evaluate(f[1],row);
  if(!Number.isFinite(a))return null;
  if(f[0]==='if')return evaluate(f[a?2:3],row);
  const b=f.length>2?evaluate(f[2],row):0;
  if(!Number.isFinite(b))return null;
  let n;
  switch(f[0]){
    case '+':n=a+b;break;
    case '-':n=a-b;break;
    case '*':n=a*b;break;
    case '/':n=b===0?null:a/b;break;
    case 'abs':n=Math.abs(a);break;
    case 'round':n=Math.round(a);break;
    case 'sqrt':n=Math.sqrt(a);break;
    case 'min':n=Math.min(a,b);break;
    case 'max':n=Math.max(a,b);break;
    case 'clamp':{const c=evaluate(f[3],row);n=Number.isFinite(c)&&c>=b?Math.min(c,Math.max(b,a)):null;break}
    case '>':return +(a>b);
    case '>=':return +(a>=b);
    case '<':return +(a<b);
    case '<=':return +(a<=b);
    case '==':return +(a===b);
  }
  return number(n)?n:null;
}
const rad=Math.PI/180;
function motion(a,b){
  const y=a.lat*rad,z=b.lat*rad,dx=(b.lon-a.lon)*rad;
  const h=Math.sin((z-y)/2)**2+Math.cos(y)*Math.cos(z)*Math.sin(dx/2)**2;
  const km=12742*Math.asin(Math.min(1,Math.sqrt(h)));
  const bearing=Math.atan2(Math.sin(dx)*Math.cos(z),Math.cos(y)*Math.sin(z)-Math.sin(y)*Math.cos(z)*Math.cos(dx))/rad;
  return {km,heading:km<.001?null:(bearing+360)%360};
}
// Inputs match the persisted track tuples. Missing records stay missing;
// delta winds interpolate in time, never assume a fixed sampling interval.
export function computeDashboard(mod,track){
  const rows=[];
  const change=(row,period)=>{
    const t=row.hour-period;
    if(!rows.length||t<rows[0].hour)return null;
    let lo=0,hi=rows.length;
    while(lo+1<hi){const j=(lo+hi)>>1;if(rows[j].hour<=t)lo=j;else hi=j}
    const a=rows[lo],b=rows[hi]||row;
    return row.wind-(a.wind+(b.wind-a.wind)*(t-a.hour)/(b.hour-a.hour));
  };
  for(const [lon,lat,ms,h,p] of track.slice(-4096)){
    if(![lon,lat,ms,h].every(Number.isFinite))continue;
    if(rows.length&&rows.at(-1).hour>=h){if(rows.at(-1).hour===h)rows.pop();else continue}
    const last=rows.at(-1);
    const r=Object.assign(Object.create(null),{lon,lat,wind:ms*3.6/1.852,hour:h,age:h-(rows[0]?.hour??h),
      pressure:Number.isFinite(p)?p:null,speed:null,heading:null,distance:0});
    if(last){
      const {km,heading}=motion(last,r);
      r.distance=last.distance+km;r.heading=heading;r.speed=km/(h-last.hour);
    }
    r.change6=change(r,6);r.change24=change(r,24);
    for(const m of mod.metrics)r[m.key]=evaluate(m.formula,r);
    rows.push(r);
  }
  return rows;
}
