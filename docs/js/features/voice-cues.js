import { reportFailure } from '../failure.js';
import { isDnd } from './quiet.js';

const PEAK = 0.2;
const FLOOR = 0.0001;
const ATTACK_S = 0.02;
const GAP_S = 0.04;

export const CUES = {
  join: { shape: 'sine', notes: [[520, 780, 0.25]] },
  leave: { shape: 'sine', notes: [[780, 520, 0.25]] },
  mute: { shape: 'triangle', notes: [[440, 440, 0.07], [330, 330, 0.09]] },
  unmute: { shape: 'triangle', notes: [[330, 330, 0.07], [440, 440, 0.09]] },
  deafen: { shape: 'square', notes: [[300, 180, 0.18]] },
  undeafen: { shape: 'square', notes: [[180, 300, 0.18]] },
};

const SQUARE_PEAK = 0.07;
let ctx = null;

export function playCue(name) {
  const cue = CUES[name];
  if (!cue || typeof AudioContext === 'undefined' || !window.state.pref_vcsounds || isDnd()) return;
  ctx = ctx || new AudioContext();
  if (ctx.state === 'suspended') ctx.resume().catch((e) => reportFailure('Voice sound could not start', e));
  let at = ctx.currentTime;
  for (const [from, to, length] of cue.notes) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = cue.shape;
    osc.frequency.setValueAtTime(from, at);
    if (to !== from) osc.frequency.exponentialRampToValueAtTime(to, at + length * 0.8);
    gain.gain.setValueAtTime(FLOOR, at);
    gain.gain.exponentialRampToValueAtTime(cue.shape === 'square' ? SQUARE_PEAK : PEAK, at + ATTACK_S);
    gain.gain.exponentialRampToValueAtTime(FLOOR, at + length);
    osc.connect(gain).connect(ctx.destination);
    osc.start(at);
    osc.stop(at + length + 0.01);
    at += length + GAP_S;
  }
}
