// Keep corrections out of the decoder's active seek/buffering cycle.
export function decideSync({playing, delta, fresh, seeking, readyState, solo, now, lastSeek, stalled=false}) {
  if (seeking || readyState < 1) return 'defer';
  if (fresh) return Math.abs(delta) > (playing ? .35 : .12) ? 'seek' : 'none';
  if (stalled || readyState < 3 || now - lastSeek < 4000) return 'none';
  if (!playing) return Math.abs(delta) > .12 ? 'seek' : 'none';
  if (solo) return Math.abs(delta) > 2 ? 'rebase' : 'none';
  return Math.abs(delta) > 2.5 ? 'seek' : Math.abs(delta) > .25 ? 'rate' : 'none';
}
