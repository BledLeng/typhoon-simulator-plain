// Test fixture for isolated Playwright contexts. Never served by the app.
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
module.exports=async function installPlugins(page){
  const items=['satellite','warm-core','forecast','incline'].map(name=>JSON.parse(readFileSync(join(__dirname,'..','plugins','official-'+name+'.tmod'),'utf8')));
  await page.addInitScript(value=>{
    if(location.protocol!=='about:'&&!localStorage.getItem('circling:mods:1'))localStorage.setItem('circling:mods:1',value);
  },JSON.stringify({schema:4,items}));
};
