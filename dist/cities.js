import world from './places.generated.js';

// Shared by the search index and map. The optional final field sets the
// minimum pixels/degree; a search target always has first placement priority.
const preferred = [
  ['台北','Taipei',121.56,25.04],['北京','Beijing',116.41,39.90],
  ['广州','Guangzhou',113.26,23.13],['温哥华','Vancouver',-123.12,49.28],
  ['纽约','New York',-74,40.71],['上海','Shanghai',121.47,31.23],
  ['马尼拉','Manila',120.98,14.6],['东京','Tokyo',139.7,35.68],
  ['海口','Haikou',110.33,20.03],['檀香山','Honolulu',-157.86,21.3],
  ['迈阿密','Miami',-80.19,25.76],['新加坡','Singapore',103.82,1.35],
  ['悉尼','Sydney',151.21,-33.87],['孟买','Mumbai',72.88,19.08],
  ['伦敦','London',-.13,51.5],['首尔','Seoul',126.98,37.57],
  ['哈尔滨','Harbin',126.63,45.76],['河内','Hanoi',105.85,21.03],
  ['胡志明市','Ho Chi Minh City',106.7,10.77],['曼谷','Bangkok',100.5,13.75],
  ['雅加达','Jakarta',106.83,-6.18],['洛杉矶','Los Angeles',-118.24,34.05],
  ['旧金山','San Francisco',-122.42,37.77],['墨西哥城','Mexico City',-99.13,19.43],
  ['哈瓦那','Havana',-82.37,23.11],['新奥尔良','New Orleans',-90.07,29.95],
  ['里约热内卢','Rio de Janeiro',-43.17,-22.91],['奥克兰','Auckland',174.76,-36.85],
  ['达尔文','Darwin',130.84,-12.46],['开普敦','Cape Town',18.42,-33.92],
  ['漠河','Mohe',122.54,52.97,18],['厦门','Xiamen',118.09,24.48,16],
  ['高雄','Kaohsiung',120.3,22.63,20],['福州','Fuzhou',119.3,26.08,20],
  ['杭州','Hangzhou',120.16,30.27,24],['青岛','Qingdao',120.38,36.07,16],
  ['那霸','Naha',127.68,26.21,16],['大阪','Osaka',135.5,34.69,16],
  ['西雅图','Seattle',-122.33,47.61,18],['波士顿','Boston',-71.06,42.36,20],
  ['香港','Hong Kong',114.17,22.31,22],['深圳','Shenzhen',114.06,22.54,56],
  ['东莞','Dongguan',113.75,23.02,40],['澳门','Macau',113.54,22.2,42],
  ['湛江','Zhanjiang',110.36,21.27,32],['三亚','Sanya',109.51,18.25,19]
];

// Entries are indexed once, never scanned during a weather tick. Geographic
// aliases are merged only near the same point, not just by spelling.
const levels=[11,14,18,23,31,43,58,74,88,100,120];
const cells=new Map(),local=new Map();
for(const city of preferred){
  city[4]??=10;
  for(const name of city.slice(0,2))local.set(name,city);
}
const all=preferred.slice();
for (const row of world) {
  const [zh,en,lon,lat,rank]=row;
  const existing=local.get(zh)||local.get(en);
  if(existing&&Math.abs(existing[2]-lon)<.4&&Math.abs(existing[3]-lat)<.4){
    for(const n of [zh,en,...row.slice(5)])if(!existing.includes(n))existing.push(n);
  }else all.push([zh,en,lon,lat,levels[rank]??96,...row.slice(5)]);
}
for(const c of all){
  const id=Math.floor((c[3]+90)/10)*36+Math.floor((c[2]+180)/10)%36;
  if(!cells.has(id))cells.set(id,[]);
  cells.get(id).push(c);
}
export function visibleCities(west,east,north,south,scale){
  if(scale<10)return [];
  const list=[];
  if(east<west)east+=360;
  const first=Math.floor((west+180)/10);
  const last=Math.min(first+35,Math.floor((east+180)/10));
  for(let y=Math.max(0,Math.floor((south+90)/10));y<=Math.min(17,Math.floor((north+90)/10));y++){
    for(let i=first;i<=last;i++){
      const bucket=cells.get(y*36+((i%36)+36)%36);
      if(!bucket)continue;
      for(const c of bucket){
        if(c[4]>scale||c[3]<south||c[3]>north)continue;
        const x=c[2]+Math.ceil((west-c[2])/360)*360;
        if(x<=east)list.push(c);
      }
    }
  }
  return list.sort((a,b)=>a[4]-b[4]);
}
function normalize(text){
  return text.normalize('NFD').toLowerCase().replace(/[\p{M}\s.'’-]/gu,'').replaceAll('臺','台');
}
let names;
export function citySearch(term,limit=24){
  const key=normalize(term);
  if(!key)return preferred.slice(0,6);
  names??=all.map(c=>[c[0],c[1],...c.slice(5)].map(normalize));
  const groups=[[],[],[]];
  for(let i=0;i<names.length;i++){
    let quality=3;
    for(const n of names[i]){
      if(n===key){quality=0;break}
      const pos=n.indexOf(key);
      if(pos>=0)quality=Math.min(quality,pos===0?1:2);
    }
    if(quality<3&&groups[quality].length<limit)groups[quality].push(all[i]);
  }
  return groups.flat().slice(0,limit);
}
