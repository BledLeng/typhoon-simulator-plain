import {corners,contract} from './uikit-g2.js';

if(contract!=='uikit.web-g2/1')throw new Error('Incompatible UIKit geometry');
const root=document.documentElement.style;
root.setProperty('--thumb-shape',corners.css(29,24,12));
root.setProperty('--grab-shape',corners.css(36,5,2.5));

// Only surfaces are measured. In particular, the map and animated cloud
// canvases are not part of this list. New dialogs and plugin controls are.
const surfaces=[
  'button','.coffee-out','dialog','.surface','.environment-launcher','.map-state','.retry',
  '#notification','#environment-panel','#environment-editor','#spawn-menu',
  '#layer-menu','#satellite-scale','.rates','#rain-probe','#environment-editor nav',
  '#wind-quadrants','#search-scopes','#history-map','input','select',
  '.plate-grid canvas','.plate-preview','.choices','.segment-fill',
  '.range-slot','.ticks','.ticks i','#scrub-label','.tabs','.download'
];
corners.attach(document,surfaces.join(','),{
  queries:['(max-width:760px)'],
  attributes:['data-precip'],
  pseudo(el,w,h,shape){
    if(el.matches('.range-slot'))el.style.setProperty('--track-shape',shape(w,6,3));
    if(el.matches('.ticks'))el.style.setProperty('--tick-shape',shape(w,h,h/2));
  }
});
