import './rnnoise-worklet-env.js';
import createRnnoiseModule from '../../vendor/rnnoise/dist/generated/rnnoise-sync.js';

const FRAME = 480;
const SCALE = 32768;
const wasm = createRnnoiseModule();

class ZellousRnnoise extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const channels = (options.processorOptions && options.processorOptions.channels) || 1;
    this.bypass = !!(options.processorOptions && options.processorOptions.bypass);
    this.lanes = [];
    for (let c = 0; c < channels; c++) {
      const ptr = wasm._malloc(FRAME * 4);
      this.lanes.push({ ctx: wasm._rnnoise_create(), ptr, idx: ptr >> 2, inb: new Float32Array(FRAME), n: 0, outb: new Float32Array(FRAME * 3), r: 0, w: FRAME });
    }
    this.frames = 0;
    this.stopped = false;
    this.port.onmessage = (e) => { if (e.data === 'stop') this.stopped = true; };
  }

  process(inputs, outputs) {
    if (this.stopped) { this.free(); return false; }
    const input = inputs[0];
    const output = outputs[0];
    for (let c = 0; c < output.length; c++) {
      const lane = this.lanes[Math.min(c, this.lanes.length - 1)];
      const src = input[Math.min(c, Math.max(0, input.length - 1))];
      const out = output[c];
      for (let i = 0; i < out.length; i++) {
        if (src) {
          lane.inb[lane.n++] = src[i];
          if (lane.n === FRAME) {
            if (this.bypass) {
              for (let k = 0; k < FRAME; k++) { lane.outb[lane.w] = lane.inb[k]; lane.w = (lane.w + 1) % lane.outb.length; }
            } else {
              const heap = wasm.HEAPF32;
              for (let k = 0; k < FRAME; k++) heap[lane.idx + k] = lane.inb[k] * SCALE;
              wasm._rnnoise_process_frame(lane.ctx, lane.ptr, lane.ptr);
              const heap2 = wasm.HEAPF32;
              for (let k = 0; k < FRAME; k++) { lane.outb[lane.w] = heap2[lane.idx + k] / SCALE; lane.w = (lane.w + 1) % lane.outb.length; }
            }
            lane.n = 0;
            if (c === 0) { this.frames++; if (this.frames % 50 === 0) this.port.postMessage({ frames: this.frames }); }
          }
        }
        if (lane.r !== lane.w) { out[i] = lane.outb[lane.r]; lane.r = (lane.r + 1) % lane.outb.length; } else out[i] = 0;
      }
    }
    return true;
  }

  free() { for (const l of this.lanes) { try { wasm._rnnoise_destroy(l.ctx); wasm._free(l.ptr); } catch {} } this.lanes = []; }
}

registerProcessor('zellous-rnnoise', ZellousRnnoise);
