// The voice as it is heard, handed to the recorder in blocks (src/recorder/voice.ts makes WAV pieces of it).
class Pcm extends AudioWorkletProcessor {
  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (channel) this.port.postMessage(channel.slice(0));
    return true;
  }
}
registerProcessor('aicser-pcm', Pcm);
