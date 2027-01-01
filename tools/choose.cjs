// Exercise the real in-game picker, including its click/keyboard routing.
module.exports=async function choose(page,selector,value){
  const trigger=page.locator(selector);
  await trigger.click();
  await page.locator('.game-menu:popover-open:not([inert]) .game-item[data-value="'+value+'"]').click();
  const selected=await trigger.evaluate(b=>b.value);
  if(selected!==String(value))throw Error(selector+' expected '+value+', got '+selected);
};
