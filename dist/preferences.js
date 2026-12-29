// Browser/Android origins persist. The Mac host uses a new loopback port
// per launch, so it also hands this small record to the next WebView.
const key='circling:preferences:v1';
const defaults={split:false,width:292,agency:false,hold:false,particles:true,info:true,lightning:true};
export const prefs={...defaults};
try{
  const input=JSON.parse(localStorage.getItem(key)||'{}');
  for(const name of Object.keys(defaults)){
    if(typeof defaults[name]===typeof input[name])prefs[name]=input[name];
  }
}catch{}
export const clampWidth=value=>Math.round(Math.min(380,Math.max(252,value)));
prefs.width=clampWidth(prefs.width);
export function savePrefs(patch){
  Object.assign(prefs,patch);
  const preferences=JSON.stringify(prefs);
  try{localStorage.setItem(key,preferences)}catch{}
  window.webkit?.messageHandlers?.circling?.postMessage({preferences});
}
