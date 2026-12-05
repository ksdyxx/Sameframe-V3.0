// A moving media clock is not proof that the video compositor is presenting frames.
export function classifyHealth({active, hidden, seeking, readyState, clockAge, frameAge, frameSupported}) {
  if (!active || hidden) return 'idle';
  if (seeking) return clockAge > 12000 ? 'seek-stuck' : 'seeking';
  if (readyState < 3 || clockAge > 4000) return 'buffering';
  if (frameSupported && frameAge > 6000) return 'frozen';
  return 'playing';
}
export function shouldRecover({health, age, attempts, busy, hidden}) {
  return !hidden && !busy && attempts < 2 && ['seek-stuck','buffering','frozen'].includes(health) && age >= 8000;
}
