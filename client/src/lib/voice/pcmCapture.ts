/**
 * The microphone as 16 kHz mono samples, alongside the recorder: what segmenter.ts cuts into phrases for live words.
 * The browser resamples (an AudioContext at 16 kHz). Returns null where Web Audio can't do it; live words are then
 * simply not shown, and the final transcription still runs.
 */
import { SEGMENT_RATE } from './segmenter';

const WORKLET = `
class AicserPcm extends AudioWorkletProcessor {
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) this.port.postMessage(ch.slice(0));
    return true;
  }
}
registerProcessor('aicser-pcm', AicserPcm);
`;

export type PcmCapture = { stop: () => void };

export async function capturePcm(stream: MediaStream, onSamples: (samples: Float32Array) => void): Promise<PcmCapture | null> {
  if (typeof AudioContext === 'undefined') return null;
  let context: AudioContext;
  try {
    context = new AudioContext({ sampleRate: SEGMENT_RATE });
  } catch {
    return null; // a browser that can't run at 16 kHz
  }
  try {
    const source = context.createMediaStreamSource(stream);
    if (context.audioWorklet) {
      const url = URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }));
      try {
        await context.audioWorklet.addModule(url);
      } finally {
        URL.revokeObjectURL(url);
      }
      const node = new AudioWorkletNode(context, 'aicser-pcm');
      node.port.onmessage = (event: MessageEvent<Float32Array>) => onSamples(event.data);
      source.connect(node);
      return {
        stop: () => {
          node.port.onmessage = null;
          source.disconnect();
          void context.close();
        },
      };
    }
    // Older browsers without AudioWorklet.
    const processor = context.createScriptProcessor(4096, 1, 1);
    processor.onaudioprocess = (event) => onSamples(event.inputBuffer.getChannelData(0).slice(0));
    source.connect(processor);
    processor.connect(context.destination);
    return {
      stop: () => {
        processor.onaudioprocess = null;
        source.disconnect();
        processor.disconnect();
        void context.close();
      },
    };
  } catch {
    void context.close();
    return null;
  }
}
