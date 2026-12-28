import {say,t} from './i18n.js';
import {toKnots} from './cyclone-grades.js';
import {canReview,availableNames,gradesFor,poolFor,modelGrade,currentBulletin,publish} from './agency.js';
import {trackLabel} from './storm-identifiers.js';

const basins={
  'northwest-pacific':['西北太平洋','Northwest Pacific'],
  'northeast-pacific':['东北太平洋','Northeast Pacific'],
  'central-pacific':['中太平洋','Central Pacific'],
  'south-pacific':['南太平洋','South Pacific'],
  'southeast-pacific':['东南太平洋','Southeast Pacific'],
  'north-atlantic':['北大西洋','North Atlantic'],
  'south-atlantic':['南大西洋','South Atlantic'],
  'north-indian':['北印度洋','North Indian Ocean'],
  'southwest-indian':['西南印度洋','Southwest Indian Ocean'],
  mediterranean:['地中海','Mediterranean'],
  australian:['澳大利亚海域','Australian region']
};
function stamp(hour){
  const total=Math.floor(hour*60+1e-6);
  return say('第 '+(1+Math.floor(total/1440))+' 天','Day '+(1+Math.floor(total/1440)))+' · '+
    [Math.floor(total/60)%24,total%60].map(v=>String(v).padStart(2,'0')).join(':');
}

export function createDesk(panel,show){
  const content=panel.querySelector('.task-content');
  const $=selector=>content.querySelector(selector);
  function edit(game,id){
    const sim=game.sim,storm=sim.systems.find(s=>s.id===id);
    if(!sim.agencyMode||!canReview(storm))return;
    const names=availableNames(sim,storm),grades=gradesFor(storm);
    const last=currentBulletin(storm);
    const recommended=modelGrade(storm);
    const code=t(trackLabel(storm));
    panel.querySelector('h2').textContent=say('气象厅','Weather agency')+' · '+code;
    content.innerHTML=`
      <div class="observations">
        <span id="basin"></span>
        <div><b id="current-wind"></b> kt<span> · </span><b id="current-pressure"></b> hPa</div>
        <p id="suggestion"></p>
      </div>
      <form id="issue-form">
        <div class="inset-group">
          <label class="choice-row"><span>${say('等级','Grade')}</span><select id="grade"></select></label>
          <label class="choice-row"><span>${say('命名','Name')}</span><select id="storm-name"></select></label>
        </div>
        <div class="name-actions">
          <button type="button" id="adopt-grade">${say('采用建议','Use suggestion')}</button>
          <button type="button" id="pick-name">${say('随机选名','Pick a name')}</button>
        </div>
        <output role="status" id="report-error"></output>
        <button type="submit" id="issue"></button>
      </form>
      <section id="issued" hidden><h3>${say('通报记录','Issued advisories')}</h3><ol class="inset-group"></ol></section>`;
    $('#basin').textContent=say(...basins[poolFor(storm)])+' · '+stamp(sim.hours);
    $('#current-wind').textContent=toKnots(storm.wind).toFixed(1);
    $('#current-pressure').textContent=storm.pressure.toFixed(1);
    $('#suggestion').textContent=say('模型建议：','Model: ')+t(recommended);
    const level=$('#grade'),name=$('#storm-name'),send=$('#issue');
    for(const grade of grades){
      const suffix=grade.minKnots?' · '+grade.minKnots+' kt+':'';
      level.add(new Option(t(grade.name)+suffix,grade.name));
    }
    // The last decision remains selected until explicitly replaced.
    level.value=grades.some(g=>g.name===last?.grade)?last.grade:recommended;
    name.add(new Option(say('暂不命名','Unnamed'),''));
    for(const candidate of names)name.add(new Option(candidate,candidate));
    name.value=storm.stormName||'';
    $('#pick-name').disabled=!names.length;
    const change=()=>{
      const option=grades[level.selectedIndex];
      if(!option){send.disabled=true;return}
      const previous=last?grades.findIndex(g=>g.name===last.grade):-1;
      const button=previous<0?say('发布定级','Issue advisory'):
        level.selectedIndex>previous?say('升级为','Upgrade to'):
        level.selectedIndex<previous?say('降级为','Downgrade to'):
        name.value!==last.name?say('更新命名','Update name'):say('维持','Maintain');
      send.textContent=button+' · '+t(option.name);
      send.disabled=!!last&&last.hour===sim.hours&&option.name===last.grade&&name.value===last.name;
      $('#adopt-grade').disabled=option.name===recommended;
    };
    level.onchange=name.onchange=change;
    $('#adopt-grade').onclick=()=>{level.value=recommended;change()};
    $('#pick-name').onclick=()=>{
      const others=names.filter(n=>n!==name.value);
      if(others.length)name.value=others[Math.floor(Math.random()*others.length)];
      change();
    };
    change();
    if(last){
      $('#issued').hidden=false;
      for(const item of [...storm.bulletins].reverse()){
        const row=document.createElement('li');
        const title=document.createElement('strong'),detail=document.createElement('small');
        title.textContent=[item.trackCode,item.name,t(item.grade)].filter(Boolean).join(' · ');
        detail.textContent=stamp(item.hour)+' · '+Math.round(toKnots(item.wind))+' kt · '+item.pressure.toFixed(1)+' hPa';
        row.append(title,detail);
        $('#issued ol').append(row);
      }
    }
    $('#issue-form').onsubmit=e=>{
      e.preventDefault();
      if(send.disabled||!panel.open||sim!==game.sim)return;
      let decision;
      try{decision=publish(sim,id,{grade:level.value,name:name.value})}
      catch{
        $('#report-error').textContent=say('该气旋或名称已不可用，请重新选择。','Storm or name no longer available. Reopen the advisory.');
        return;
      }
      send.disabled=true;
      panel.close();
      game.updateUI();game.invalidate();game.save();
      game.notify([say('已发布','Issued'),decision.trackCode,decision.name,t(decision.grade)].filter(Boolean).join(' · '));
    };
    show(panel);
  }
  return {edit};
}
