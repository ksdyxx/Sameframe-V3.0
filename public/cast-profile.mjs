// Bitrate ceilings, not guaranteed throughput.
export function castProfile(height, fps) {
  if (![720,1080,1440,2160].includes(height) || ![24,30,60].includes(fps)) throw new RangeError('Invalid cast profile');
  const base = {720:4500000,1080:10000000,1440:16000000,2160:24000000}[height];
  return {height,fps,maxBitrate:Math.round(base*(fps===60?1.6:fps===24?0.85:1))};
}
