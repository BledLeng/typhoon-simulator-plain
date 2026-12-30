import {say,language,t} from './i18n.js';
import {basins} from './basin-labels.js';
import {aceTable} from './ace.js';

const stamp=h=>say('第 '+(1+Math.floor(h/24))+' 天','Day '+(1+Math.floor(h/24)))+
  ' '+String(Math.floor(h)%24).padStart(2,'0')+':'+String(Math.floor(h*60+1e-6)%60).padStart(2,'0');
const line=(tag,text)=>{
  const node=document.createElement(tag);
  node.textContent=text;
  return node;
};

// Bind once. Numerical recording lives in Simulation and never depends on
// the open dialog, the UI language or the selected basin.
export function bindRanking(panel,refresh) {
  const get=id=>panel.querySelector('#'+id);
  const rows=get('ranking-rows'),wind=get('rank-wind'),ace=get('rank-ace');
  const heading=panel.querySelector('.ranking-eyebrow'),filter=get('ace-basin');
  const windNote=panel.querySelector('.ranking-note span'),note=line('span','');
  windNote.after(note);
  let energy=false,locale,prior,revision;
  const change=next=>{
    energy=next;
    rows.scrollTop=0;
    refresh();
  };
  wind.onclick=()=>change(false);
  ace.onclick=()=>change(true);
  filter.onchange=()=>change(true);
  function localize(){
    locale=language;
    get('ranking-mode').ariaLabel=say('排行方式','Rank by');
    wind.textContent=say('峰值风速','Peak wind');
    filter.ariaLabel=say('统计洋区','Basin');
    const basin=filter.value;
    filter.replaceChildren(new Option(say('全球','Global'),''));
    for(const [key,label] of Object.entries(basins))filter.add(new Option(say(...label),key));
    filter.value=basin;
    note.textContent=say(
      '累积气旋能量（ACE）：每天 00、06、12、18 时，热带或亚热带气旋的 1 分钟风速达到 34 kt 时，累加风速的平方再除以 10,000。按该时刻所在洋区计入，不受手动定级影响。',
      'Accumulated cyclone energy (ACE) adds the squared one-minute wind in kt divided by 10,000 at 00, 06, 12 and 18 UTC for tropical or subtropical systems at or above 34 kt. Each observation counts in its current basin, independent of manual grades.');
  }
  // Return true only when the existing completed-lifecycles list needs work.
  return (sim,force=false)=>{
    const ledger=sim.ace;
    const key=[language,energy,filter.value,sim.completed.length,ledger.through,ledger.total,
      energy?sim.advisoryRevision:0].join(':');
    if(!force&&prior===ledger&&revision===key)return false;
    if(locale!==language)localize();
    revision=key;prior=ledger;
    wind.setAttribute('aria-pressed',String(!energy));
    ace.setAttribute('aria-pressed',String(energy));
    get('ace-overview').hidden=!energy;
    note.hidden=!energy;windNote.hidden=energy;
    heading.textContent=energy?say('本次模拟 · 累积气旋能量','This run · Accumulated cyclone energy'):t('本次模拟 · 已结束的生命周期');
    ace.textContent=energy?'ACE':'ACE  '+ledger.total.toFixed(2);
    if(!energy)return true;
    const {total,rows:sorted}=aceTable(ledger,filter.value);
    get('ace-sum').textContent=total.toFixed(2);
    const partial=ledger.since>0;
    const status=partial?say('旧档续算 · ','Since load · ')+stamp(ledger.since):
      say('截至 ','Through ')+stamp(ledger.through);
    get('ace-scope').textContent=status+'  ·  '+say(sorted.length+' 个气旋',sorted.length+(sorted.length===1?' cyclone':' cyclones'));
    const live=new Map(sim.systems.map(s=>[s.id,s]));
    const finished=new Map(sim.completed.map(s=>[s.id,s]));
    const fragment=document.createDocumentFragment();
    for(const [index,{record:r,value}] of sorted.entries()){
      const s=live.get(r.id)||finished.get(r.id)||r;
      const row=document.createElement('article');row.className='ranking-row';
      const title=document.createElement('div');
      const who=[s.trackCode||r.trackCode||'#'+r.id,s.stormName||r.stormName].filter(Boolean).join(' · ');
      const state=!live.has(r.id)?say('已结束','Ended'):s.kind==='extratropical'?say('已转温带','Post-tropical'):say('活跃','Active');
      title.append(line('strong',who),line('small',state));
      const result=document.createElement('div');result.className='ranking-result';
      result.append(line('strong',value.toFixed(2)),line('small',(100*value/total).toFixed(1)+'%'));
      row.append(line('span',String(index+1).padStart(2,'0')),title,result);
      fragment.append(row);
    }
    if(!sorted.length){
      const empty=line('p',say('还没有达到 34 kt 的有效时次','No qualifying observations at or above 34 kt'));
      empty.className='ranking-empty';fragment.append(empty);
    }
    rows.replaceChildren(fragment);
    return false;
  };
}
