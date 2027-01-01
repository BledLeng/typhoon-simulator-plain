import test from 'node:test';
import assert from 'node:assert/strict';
import {citySearch,visibleCities} from '../dist/cities.js';
import world from '../dist/places.generated.js';

test('bilingual and traditional aliases locate the right cities worldwide',()=>{
  assert.equal(world.length,7342);
  for(const [name,lon,lat] of [['台北',121.56,25],['臺北市',121.56,25],['北京',116.41,39.9],
    ['Guangzhou',113.26,23.13],['温哥华',-123.12,49.28],['New York City',-74,40.71],['纽约',-74,40.71],
    ['São Paulo',-46.63,-23.55],['Nairobi',36.82,-1.29],['Sao Paulo',-46.63,-23.55],['Perth',115.86,-31.95],['Paris',2.35,48.86]]){
    const found=citySearch(name)[0];
    assert.ok(found&&Math.abs(found[2]-lon)<.2&&Math.abs(found[3]-lat)<.2,name);
    assert.ok(visibleCities(lon-1,lon+1,lat+1,lat-1,150).includes(found));
  }
  assert.equal(citySearch('Vancouver').filter(c=>c[1]==='Vancouver').length,2);
  assert.ok(citySearch('a').length<=24);
  assert.equal(visibleCities(-180,180,85,-85,5).length,0);
});
test('city buckets wrap at both sides of the date line without duplicates',()=>{
  const east=visibleCities(168,195,5,-35,120);
  assert.ok(east.length>0);
  assert.equal(new Set(east).size,east.length);
  assert.deepEqual(east,visibleCities(-192,-165,5,-35,120));
  assert.deepEqual(east,visibleCities(168,-165,5,-35,120));
});
