const WORKLET_URL = new URL('./rnnoise-worklet.js', import.meta.url).href;
const loaded = new WeakSet();

export const rnnoiseFactory = async (ctx, channels, { bypass = false } = {}) => {
  if (!ctx.audioWorklet) throw new Error('this browser has no AudioWorklet');
  if (!loaded.has(ctx)) { await ctx.audioWorklet.addModule(WORKLET_URL); loaded.add(ctx); }
  const node = new AudioWorkletNode(ctx, 'zellous-rnnoise', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: channels, channelCountMode: 'explicit', outputChannelCount: [channels], processorOptions: { channels, bypass } });
  node.frames = 0;
  node.port.onmessage = (e) => { if (e.data && typeof e.data.frames === 'number') node.frames = e.data.frames; };
  node.dispose = () => { try { node.port.postMessage('stop'); } catch {} try { node.disconnect(); } catch {} };
  return node;
};
