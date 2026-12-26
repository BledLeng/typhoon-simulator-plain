import { OTT_MIN_C, scaleRGBA } from './satellite-scales.js?v=ott-magenta-48';

// The native-resolution legend on regional OTT export plates. Keep export
// and in-game displays on the same warm-to-cold scale and exact RGB samples.
export const OTT_CHART = Object.freeze({
  width: 480,
  warm: 40,
  cold: OTT_MIN_C,
  ticks: Object.freeze(['+40', 'TB °C', String(OTT_MIN_C).replace('-', '−')]),
});

export function ottChartPixels() {
  const { width, warm, cold } = OTT_CHART;
  const pixels = new Uint8ClampedArray(width * 4);
  for (let x = 0; x < width; x++) {
    pixels.set(scaleRGBA('ir-ott', warm + (cold - warm) * x / (width - 1)), 4 * x);
  }
  return pixels;
}
