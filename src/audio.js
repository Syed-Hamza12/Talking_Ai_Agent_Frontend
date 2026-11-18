// High-reliability Audio pipeline capturing mic into 16kHz PCM chunks
// and gapless 24kHz PCM output with dual volume analysis.

export class AudioPipeline {
  constructor({ onAudioChunk, onPlayStateChange, onVolumeLevel, onMicLevel }) {
    this.onAudioChunk = onAudioChunk;
    this.onPlayStateChange = onPlayStateChange;
    this.onVolumeLevel = onVolumeLevel;
    this.onMicLevel = onMicLevel;

    this.audioCtx = null;
    this.micStream = null;
    this.scriptNode = null;
    this.micSource = null;
    this.micAnalyser = null;

    this.playerCtx = null;
    this.analyserNode = null;
    this.nextPlayTime = 0;
    this.activeSources = [];
    this.animFrameId = null;
    this.isPlaying = false;
  }

  async initAudioContexts() {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!this.audioCtx) {
      // Create audio context at 16000 directly if possible, or default
      this.audioCtx = new AudioContextClass();
    }
    if (!this.playerCtx) {
      this.playerCtx = new AudioContextClass({ sampleRate: 24000 });
      this.analyserNode = this.playerCtx.createAnalyser();
      this.analyserNode.fftSize = 256;
      this.analyserNode.smoothingTimeConstant = 0.5;
      this.analyserNode.connect(this.playerCtx.destination);
    }

    if (this.audioCtx.state === 'suspended') {
      await this.audioCtx.resume();
    }
    if (this.playerCtx.state === 'suspended') {
      await this.playerCtx.resume();
    }

    if (!this.animFrameId) {
      this._startVisualizerLoop();
    }
  }

  async startMic() {
    console.log('[AUDIO] Requesting microphone access...');
    await this.initAudioContexts();

    this.micStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });

    console.log('[AUDIO] Microphone granted.');

    this.micSource = this.audioCtx.createMediaStreamSource(this.micStream);

    this.micAnalyser = this.audioCtx.createAnalyser();
    this.micAnalyser.fftSize = 256;
    this.micAnalyser.smoothingTimeConstant = 0.3;
    this.micSource.connect(this.micAnalyser);

    const bufferSize = 4096;
    this.scriptNode = this.audioCtx.createScriptProcessor(bufferSize, 1, 1);
    const targetRate = 16000;
    let pcmBuffer = [];
    let chunkCount = 0;

    this.scriptNode.onaudioprocess = (e) => {
      const inputData = e.inputBuffer.getChannelData(0);
      const curSampleRate = this.audioCtx.sampleRate;
      const ratio = curSampleRate / targetRate;

      let pos = 0;
      while (pos < inputData.length) {
        const index = Math.floor(pos);
        const nextIndex = Math.min(index + 1, inputData.length - 1);
        const frac = pos - index;
        const s = inputData[index] * (1 - frac) + inputData[nextIndex] * frac;
        const clamped = Math.max(-1, Math.min(1, s));
        const val = clamped < 0 ? Math.floor(clamped * 32768) : Math.floor(clamped * 32767);
        pcmBuffer.push(val);
        pos += ratio;
      }

      // 4096 samples = 256ms at 16kHz
      while (pcmBuffer.length >= 4096) {
        const samples = pcmBuffer.splice(0, 4096);
        const int16Array = new Int16Array(samples);
        chunkCount++;
        if (chunkCount % 20 === 1) {
          console.log(`[AUDIO] Streaming mic chunk #${chunkCount} (${int16Array.byteLength} bytes)`);
        }
        if (this.onAudioChunk) {
          this.onAudioChunk(int16Array.buffer);
        }
      }
    };

    this.micSource.connect(this.scriptNode);

    const silentGain = this.audioCtx.createGain();
    silentGain.gain.value = 0;
    this.scriptNode.connect(silentGain);
    silentGain.connect(this.audioCtx.destination);

    console.log('[AUDIO] Mic stream processing active.');
  }

  stopMic() {
    if (this.scriptNode) {
      try {
        this.scriptNode.disconnect();
      } catch (e) {}
      this.scriptNode = null;
    }
    if (this.micSource) {
      try {
        this.micSource.disconnect();
      } catch (e) {}
      this.micSource = null;
    }
    if (this.micStream) {
      this.micStream.getTracks().forEach((track) => track.stop());
      this.micStream = null;
    }
  }

  queueAudioChunk(arrayBuffer) {
    if (!this.playerCtx) return;

    const int16View = new Int16Array(arrayBuffer);
    const float32Data = new Float32Array(int16View.length);
    for (let i = 0; i < int16View.length; i++) {
      float32Data[i] = int16View[i] / 32768.0;
    }

    const audioBuffer = this.playerCtx.createBuffer(1, float32Data.length, 24000);
    audioBuffer.getChannelData(0).set(float32Data);

    const source = this.playerCtx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(this.analyserNode);

    const currentTime = this.playerCtx.currentTime;
    if (this.nextPlayTime < currentTime) {
      this.nextPlayTime = currentTime;
    }

    source.start(this.nextPlayTime);
    this.nextPlayTime += audioBuffer.duration;

    this.activeSources.push(source);
    this._setPlaying(true);

    source.onended = () => {
      const idx = this.activeSources.indexOf(source);
      if (idx !== -1) {
        this.activeSources.splice(idx, 1);
      }
      if (this.activeSources.length === 0) {
        this._setPlaying(false);
      }
    };
  }

  clear() {
    for (const src of this.activeSources) {
      try {
        src.stop();
        src.disconnect();
      } catch (e) {}
    }
    this.activeSources = [];
    if (this.playerCtx) {
      this.nextPlayTime = this.playerCtx.currentTime;
    }
    this._setPlaying(false);
    if (this.onVolumeLevel) {
      this.onVolumeLevel(0);
    }
  }

  _setPlaying(val) {
    if (this.isPlaying !== val) {
      this.isPlaying = val;
      if (this.onPlayStateChange) {
        this.onPlayStateChange(val);
      }
    }
  }

  _startVisualizerLoop() {
    const aiData = new Uint8Array(this.analyserNode ? this.analyserNode.frequencyBinCount : 128);
    const micData = new Uint8Array(128);

    const loop = () => {
      if (this.isPlaying && this.analyserNode) {
        this.analyserNode.getByteTimeDomainData(aiData);
        let sum = 0;
        for (let i = 0; i < aiData.length; i++) {
          const norm = (aiData[i] - 128) / 128.0;
          sum += norm * norm;
        }
        const rms = Math.sqrt(sum / aiData.length);
        const level = Math.min(1, rms * 5.0);
        if (this.onVolumeLevel) {
          this.onVolumeLevel(level);
        }
      } else {
        if (this.onVolumeLevel) {
          this.onVolumeLevel(0);
        }
      }

      if (this.micAnalyser) {
        this.micAnalyser.getByteTimeDomainData(micData);
        let micSum = 0;
        for (let i = 0; i < micData.length; i++) {
          const norm = (micData[i] - 128) / 128.0;
          micSum += norm * norm;
        }
        const micRms = Math.sqrt(micSum / micData.length);
        const micLvl = Math.min(1, micRms * 5.5);
        if (this.onMicLevel) {
          this.onMicLevel(micLvl);
        }
      }

      this.animFrameId = requestAnimationFrame(loop);
    };

    this.animFrameId = requestAnimationFrame(loop);
  }

  destroy() {
    this.stopMic();
    this.clear();
    if (this.animFrameId) {
      cancelAnimationFrame(this.animFrameId);
    }
    if (this.audioCtx) {
      this.audioCtx.close();
    }
    if (this.playerCtx) {
      this.playerCtx.close();
    }
  }
}
