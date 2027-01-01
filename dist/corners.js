import {corners,contract} from './uikit-g2.js';

if(contract!=='uikit.web-g2/5')throw new Error('Incompatible UIKit geometry');
const root=document.documentElement.style;
root.setProperty('--thumb-shape',corners.css(34,22,11));
root.setProperty('--switch-shape',corners.css(32,20,10));
root.setProperty('--grab-shape',corners.css(36,5,2.5));

// Rotate the vertical G2 contour to put the start of the day at 12 o'clock.
// Each inset gets its own contour, not a scaled or oval stroke.
for(const path of document.querySelectorAll('#pause svg path[data-inset]')){
  const {width,height}=path.ownerSVGElement.viewBox.baseVal;
  const inset=Number(path.dataset.inset),side=height-2*inset;
  path.setAttribute('d',corners.path(side,width-2*inset,side/2));
  path.setAttribute('transform','translate('+(width-inset)+' '+inset+') rotate(90)');
}

// Only surfaces are measured. In particular, the map and animated cloud
// canvases are not part of this list. New dialogs and plugin controls are.
const surfaces=[
  '.member-panel','#ranking-mode','#ace-filter','#forecast-map','.forecast-data','.forecast-tip',
  'button','.coffee-out','dialog','.surface','.map-state','.retry',
  '.home-actions','.home-notice','#home-options a','.plugin-icon',
  '#watch output','.choice-row .badge','.observations',
  '#notification','#environment-panel','#environment-editor','#spawn-menu',
  '#layer-menu','#satellite-scale','.rates','#environment-editor nav',
  '#wind-quadrants','.query-field','#search-scopes','#history-map','input','select',
  '.plate-grid canvas','.plate-preview','.choices','.segment-fill',
  '#ranking-rows','.metric-grid article','.mod-row','.save-row','.inset-group','.event-coords label','.range-slot','.ticks','.ticks i','#scrub-label','.tabs','.download'
];
corners.attach(document,surfaces.join(','),{
  queries:['(max-width:760px)','(max-width:595px)','(max-width:1260px)','(max-height:520px)','(pointer:coarse)'],
  attributes:['data-precip','data-joined'],
  pseudo(el,w,h,shape){
    if(el.matches('.range-slot'))el.style.setProperty('--track-shape',shape(w,6,3));
    if(el.matches('.ticks'))el.style.setProperty('--tick-shape',shape(w,h,h/2));
  }
});

// Only Back and Search share a backdrop, and only in the map toolbar.
// Keep the two native hit areas separate even at the narrowest width.
function joinNavigation(){
  const main=document.querySelector('.map-shell');
  if(!main)return;
  const back=document.getElementById('open-home'),find=document.getElementById('find');
  const layer=document.createElement('div');
  layer.className='toolbar-bond';
  layer.setAttribute('aria-hidden','true');
  const plain=matchMedia('(forced-colors:active),(prefers-contrast:more),(prefers-reduced-transparency:reduce)');
  function layout(){
    const paired=!plain.matches&&back.parentElement===main&&find.parentElement===main;
    const a=back.getBoundingClientRect(),b=find.getBoundingClientRect();
    const shape=paired&&corners.joinedPath([
      {x:0,y:0,width:a.width,height:a.height},
      {x:b.left-a.left,y:b.top-a.top,width:b.width,height:b.height}
    ]);
    if(shape){
      // Safe-area offsets can change without any resize. CSS positions
      // the backdrop and the buttons from the same inset variables.
      Object.assign(layer.style,{width:b.right-a.left+'px',height:a.height+'px',clipPath:'path("'+shape+'")'});
      if(!layer.isConnected)main.querySelector('#wind-trails').after(layer);
    }else layer.remove();
    back.toggleAttribute('data-joined',!!shape);
    find.toggleAttribute('data-joined',!!shape);
  }
  const resize=new ResizeObserver(layout);
  for(const el of [main,back,find])resize.observe(el);
  const state=new MutationObserver(layout);
  state.observe(document.documentElement,{attributeFilter:['data-sidebar']});
  state.observe(main,{attributeFilter:['inert']});
  plain.addEventListener('change',layout);
  if(!main.inert)layout();
}
joinNavigation();

const probe=document.querySelector('#rain-probe');
new ResizeObserver(([entry])=>{
  const box=entry.borderBoxSize[0];
  if(box.inlineSize>0&&box.blockSize>0)
    probe.style.setProperty('--readout',corners.callout(box.inlineSize,box.blockSize,14,8,12));
}).observe(probe);
