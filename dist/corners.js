import {corners,contract} from './uikit-g2.js';

if(contract!=='uikit.web-g2/3')throw new Error('Incompatible UIKit geometry');
const root=document.documentElement.style;
root.setProperty('--thumb-shape',corners.css(29,24,12));
root.setProperty('--grab-shape',corners.css(36,5,2.5));

// Only surfaces are measured. In particular, the map and animated cloud
// canvases are not part of this list. New dialogs and plugin controls are.
const surfaces=[
  '#ranking-mode','#ace-filter',
  'button','.coffee-out','dialog','.surface','.map-state','.retry',
  '.home-actions','.home-notice','#home-options a','.plugin-icon',
  '#navigator','.side-contents','#watch output','.choice-row .badge','.observations',
  '#notification','#environment-panel','#environment-editor','#spawn-menu',
  '#layer-menu','#satellite-scale','.rates','#rain-probe','#environment-editor nav',
  '#wind-quadrants','#search-scopes','#history-map','input','select',
  '.plate-grid canvas','.plate-preview','.choices','.segment-fill',
  '#ranking-rows','.mod-row','.save-row','.inset-group','.event-coords label','.range-slot','.ticks','.ticks i','#scrub-label','.tabs','.download'
];
corners.attach(document,surfaces.join(','),{
  queries:['(max-width:760px)','(max-width:595px)','(max-width:1260px)','(max-height:520px)','(pointer:coarse)'],
  attributes:['data-precip'],
  pseudo(el,w,h,shape){
    if(el.matches('.range-slot'))el.style.setProperty('--track-shape',shape(w,6,3));
    if(el.matches('.ticks'))el.style.setProperty('--tick-shape',shape(w,h,h/2));
  }
});
