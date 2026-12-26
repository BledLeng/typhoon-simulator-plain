import {iceSheet} from './snow.js';
// Native Mercator DEM, shaded once. Keep the vector coastline for small islands.
export function reliefAtlas({size:n, values:z}) {
  const make = () => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = n;
    return canvas.getContext('2d');
  };
  const land = make(), ocean = make();
  const a = land.createImageData(n,n), b = ocean.createImageData(n,n);
  for (let y=0; y<n; y++) {
    const pole = Math.abs(Math.tanh((.5-y/n)*Math.PI*2));
    const latitude=Math.asin(pole)*180/Math.PI*(y<n/2?1:-1);
    for (let x=0; x<n; x++) {
      const i=y*n+x, k=i*4, h=z[i];
      const grad = (z[x===n-1 ? i+1-n : i+1]-z[x===0 ? i+n-1 : i-1])
        + (z[y===n-1 ? i : i+n]-z[y===0 ? i : i-n]);
      const shade = grad/(650+Math.abs(grad));
      const high = Math.min(1, Math.max(h,0)/3500);
      const ice = Math.max(0,(pole-.88)*5,high-.84);
      const dry = Math.max(0,1-Math.abs(pole-.46)*6)*Math.max(0,h)/Math.max(900,h);
      const light = shade*32+ice*133;
      a.data[k] = 75 + high*57 + dry*25 + light;
      a.data[k+1] = 117 + high*10 + dry*4 + light;
      a.data[k+2] = 91 + high*12 - dry*9 + light;
      a.data[k+3] = 255;
      if(pole>.85) {
        const sheet=iceSheet(x*360/n-180,latitude,h);
        a.data[k]+=sheet*(224+shade*27-a.data[k]);
        a.data[k+1]+=sheet*(238+shade*22-a.data[k+1]);
        a.data[k+2]+=sheet*(248+shade*18-a.data[k+2]);
      }
      const shelf = 1/(1+Math.max(0,-h)/880);
      b.data[k] = 23 + shelf*24 + shade*4;
      b.data[k+1] = 64 + shelf*56 + shade*8;
      b.data[k+2] = 106 + shelf*43 + shade*9;
      b.data[k+3] = 255;
    }
  }
  land.putImageData(a,0,0); ocean.putImageData(b,0,0);
  return {land: land.canvas, ocean: ocean.canvas};
}
