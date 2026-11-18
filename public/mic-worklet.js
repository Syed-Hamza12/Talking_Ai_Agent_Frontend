// AudioWorklet processor that downsamples microphone input to 16 kHz,
// converts float32 to int16 PCM, and buffers into 4096-sample chunks (256ms).

class MicWorkletProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.targetSampleRate = 16000;
    this.buffer = [];
    this.chunkSize = 4096;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) return true;

    const channelData = input[0]; // mono channel
    if (!channelData || channelData.length === 0) return true;

    const inputSampleRate = sampleRate; // global inside AudioWorkletProcessor

    if (inputSampleRate === this.targetSampleRate) {
      for (let i = 0; i < channelData.length; i++) {
        const s = Math.max(-1, Math.min(1, channelData[i]));
        const val = s < 0 ? s * 0x8000 : s * 0x7FFF;
        this.buffer.push(val);
      }
    } else {
      // Linear resampling to 16kHz
      const ratio = inputSampleRate / this.targetSampleRate;
      let pos = 0;
      while (pos < channelData.length) {
        const index = Math.floor(pos);
        const nextIndex = Math.min(index + 1, channelData.length - 1);
        const frac = pos - index;
        const s = channelData[index] * (1 - frac) + channelData[nextIndex] * frac;
        const clamped = Math.max(-1, Math.min(1, s));
        const val = clamped < 0 ? clamped * 0x8000 : clamped * 0x7FFF;
        this.buffer.push(val);
        pos += ratio;
      }
    }

    while (this.buffer.length >= this.chunkSize) {
      const chunk = new Int16Array(this.buffer.splice(0, this.chunkSize));
      this.port.postMessage(chunk.buffer, [chunk.buffer]);
    }

    return true;
  }
}

registerProcessor('mic-worklet-processor', MicWorkletProcessor);
