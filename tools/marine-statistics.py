"""Print the dimensionless coefficients used by marine-cells.js.

Run with numpy and h5py: python3 tools/marine-statistics.py FILE.nc
Source: NOAA GOES-16 ABI-L2-CMIPF/2024/281/18/
OR_ABI-L2-CMIPF-M6C02_G16_s20242811800205_e20242811809514_c20242811809577.nc
Ocean windows, 256 native C02 samples on each side. No raw data in the game.
"""
import h5py, sys
import numpy as np

def disk(name, lat, lon):
    f=h5py.File(name)
    geo=f['goes_imager_projection'].attrs
    a=geo['semi_major_axis'][0]; b=geo['semi_minor_axis'][0]
    lat=np.radians(lat); delta=np.radians(lon-geo['longitude_of_projection_origin'][0])
    n=a/np.sqrt(1-(1-(b/a)**2)*np.sin(lat)**2)
    x=a+geo['perspective_point_height'][0]-n*np.cos(lat)*np.cos(delta)
    y=n*np.cos(lat)*np.sin(delta); z=n*(b/a)**2*np.sin(lat)
    def idx(k,s):
        return np.rint((s-f[k].attrs['add_offset'][0])/f[k].attrs['scale_factor'][0]).astype(int)
    return idx('y',np.arctan2(z,x)),idx('x',np.arcsin(y/np.sqrt(x*x+y*y+z*z))),f

def get(lat,lon,size=512):
 y,x,f=disk(sys.argv[1],lat,lon)
 var=f["CMI"]
 z=var[y-size//2:y+size//2,x-size//2:x+size//2]*var.attrs["scale_factor"][0]
 f.close()
 return np.clip(z,0,1)

stations=[(16,-69),(17,-51.5),(18,-80),(15.5,-73),(15.5,-55),(14,-72),(13,-54),(25.4,-94.1)]

def pyramid(v):
  yield v
  while v.shape[-1]>8:
    v=(v[...,::2,::2]+v[...,::2,1::2]+v[...,1::2,::2]+v[...,1::2,1::2])*.25
    yield v

def prolong(v):
  for ax in (-2,-1):
    a=.75*v
    t=np.stack([a+.25*np.roll(v,i,axis=ax) for i in (1,-1)],axis=ax)
    v=t.reshape(v.shape[:-2]+(v.shape[-2]*2,v.shape[-1])) if ax==-2 else t.reshape(v.shape[:-2]+(v.shape[-2],v.shape[-1]*2))
  return v


def measure():
 obs=np.stack([get(x,y,256) for x,y in stations])
 a=np.clip((obs-np.percentile(obs,9,axis=(-2,-1),keepdims=True)-.005)/.7,0,1)
 data=list(reversed(list(pyramid(np.sqrt(a)))))
 params=[]
 for i,fine in enumerate(data):
  # Rather than storing a patch of reflectance, sort all the measurements.
  # Native + aggregated distributions share 128 levels with extra resolution
  # on the bright tail (small, intense marine cumuli).
  p=1-np.square(1-np.arange(129)/128)
  quantile=np.rint(4095*np.quantile(fine,p))
  if not i:
   params.append(quantile.tolist())
   continue
  # RMS of the lost scale conditional on the interpolated parent signal.
  up=prolong(data[i-1])
  valid=np.minimum(15,(np.sqrt(up)*16).astype(int))
  stats=[]
  for z in range(16):
   x=(fine-up)[valid==z]
   if len(x)<3:
    stats.extend([0,0,0])
    continue
   m=x.mean()
   s=x.std()+1.e-6
   u=np.clip(((x-m)**3).mean()/s**3/6,-.26,.37)
   stats.extend([m,s,u])
  params.append(quantile.tolist()+np.rint(4095*np.array(stats)).tolist())
 return [np.array(x,dtype=int) for x in params]
if __name__ == "__main__":
 print("const stats=[\n "+",\n ".join(str(x.tolist()).replace(" ","") for x in measure())+"\n];")
