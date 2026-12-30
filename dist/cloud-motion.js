import {MAX_NESTS} from './cloud-steps.js';
// A small RG atlas for up to four moving meshes, independent of the
// global satellite textures. Match by storm ID, never by draw order.
const SIDE=160, rows=SIDE*3, storms=MAX_NESTS;

export class ExposureAtlas {
  constructor(g,program) {
    this.frame=g.getUniformLocation(program,'stepFrame');
    this.origin=g.getUniformLocation(program,'stepOrigin');
    this.slots=new Float32Array(8*storms);
    this.cells=new Float32Array(8*storms);
    this.texture=g.createTexture();
    g.uniform1i(g.getUniformLocation(program,'stepData'),9);
    g.activeTexture(g.TEXTURE9);
    g.bindTexture(g.TEXTURE_2D,this.texture);
    g.texStorage2D(g.TEXTURE_2D,1,g.RG8,SIDE,rows*storms);
    for(const k of [g.TEXTURE_MIN_FILTER,g.TEXTURE_MAG_FILTER])g.texParameteri(g.TEXTURE_2D,k,g.LINEAR);
    for(const k of [g.TEXTURE_WRAP_S,g.TEXTURE_WRAP_T])g.texParameteri(g.TEXTURE_2D,k,g.CLAMP_TO_EDGE);
  }
  bind(g,frames,first,last,width=0) {
    if(this.source===frames)return;
    this.source=frames;
    const {slots,cells}=this;
    slots.fill(0);
    if(frames) {
      g.activeTexture(g.TEXTURE9);
      g.bindTexture(g.TEXTURE_2D,this.texture);
      let row=0;
      for(const m of frames) {
        const i=first?.findIndex(a=>a.id===m.id)??-1;
        const j=last?.findIndex(b=>b.id===m.id)??-1;
        if(i<0||i>=storms||j<0||j>=storms||m.pixels?.length!==SIDE*rows*2)continue;
        const a=first[i],b=last[j],circle=width||2*Math.PI;
        const d=b.x-a.x;
        // RGB scenes use Mercator radians. The infrared detector carries
        // coordinates in pixels and a local cells-per-pixel transform.
        const dx=(d-circle*Math.round(d/circle))*(width?b.dx:1/b.dx);
        const dy=(b.y-a.y)*(width?b.dy:1/b.dy);
        const spin=b.wind/Math.max(1,b.rm);
        for(const k of [i*4,(j+storms)*4]){
          slots.set([dx,dy,row+1,spin],k);
          cells.set([m.x,m.y,m.dx,m.dy],k);
        }
        g.texSubImage2D(g.TEXTURE_2D,0,0,row,SIDE,rows,g.RG,g.UNSIGNED_BYTE,m.pixels);
        row+=rows;
        if(row===rows*storms)break;
      }
    }
    g.uniform4fv(this.frame,slots);
    g.uniform4fv(this.origin,cells);
  }
}

export const motionGLSL=`
uniform sampler2D stepData;
uniform vec4 stepFrame[2*NESTS],stepOrigin[2*NESTS];
// A tower is carried with the air, but the azimuth of the bulk ascent
// also depends on persistent inflow. Rotate the resolved envelope more
// slowly than the sub-pixel parcels, consistently in both instruments.
float columnSpin(float spin,float q){
  float inner=1.-smoothstep(.88,1.75,q);
  return spin*pow(max(1.,q),-1.64)*mix(.44,.22/(1.+.68*q*q),inner);
}
// Local departure from a short numerical interval, including translation.
// The nest coordinates of all three samples use the new mesh origin.
vec2 readStep(vec4 ref,vec4 cell,vec2 r,float omega,float n){
  float t=.25*n;
  vec2 xy=cell.xy+(t-1.)*ref.xy+turn(.5*(phase-t)*omega)*r*cell.zw;
  xy=clamp(xy,vec2(.5),vec2(159.5));
  xy.y+=ref.z-1.+(n-1.)*160.;
  return textureLod(stepData,xy/vec2(160.,480.*float(NESTS)),0.).rg;
}
vec2 movingColumn(int j,vec2 r,float q,vec2 base){
  vec4 ref=stepFrame[j];
  if(ref.z<=0.||phase<=0.||phase>=1.)return base;
  vec4 cell=stepOrigin[j];
  vec2 edge=abs(cell.xy+(phase-1.)*ref.xy+r*cell.zw-80.);
  float interior=1.-smoothstep(62.,77.,max(edge.x,edge.y));
  if(interior<=0.)return base;
  float u=phase*4.,a=clamp(floor(u),1.,2.);
  float omega=columnSpin(ref.w,q);
  vec2 s0=readStep(ref,cell,r,omega,a);
  vec2 s1=readStep(ref,cell,r,omega,a+1.);
  vec2 parcel=mix(s0,s1,clamp(u-a,0.,1.));
  // The two global endpoints are still blended at phase. Divide out their
  // weights in the two outside intervals, so only adjacent readings move.
  float weight=j<NESTS?min(1.,u/(1.-phase)):min(1.,(4.-u)/phase);
  // Detrained ice above a dying tower outlives short gaps in latent heat.
  parcel.y=max(parcel.y,.96*base.y);
  return mix(base,parcel,interior*weight);
}
`;
