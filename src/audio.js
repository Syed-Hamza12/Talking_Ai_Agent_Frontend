// Audio pipeline: mic -> 16 kHz PCM chunks (with loudness), and gapless 24 kHz PCM playback.

const TARGET_RATE = 16000;
const CHUNK_SAMPLES = 4096; // ~256 ms at 16 kHz


// Decides which microphone chunks are worth sending to Gemini.
// - Quiet room / far-away crowd noise is not sent (saves quota, avoids false triggers).
// - While the robot talks (and ~0.5 s after) NOTHING is sent, so the robot can never hear itself.
// - Optional barge-in (cfg.ALLOW_BARGE_IN): much louder than the robot's own echo for ~0.75 s = stop robot.
export class VoiceGate {
  constructor(cfg) {
    this.cfg = cfg;
    this.noiseFloor = 80;
    this.echoLevel = 1500;
    this.reset();
  }

  reset() {
    this.hangover = 0;
    this.preroll = [];
    this.bargeStreak = 0;
  }

  threshold() {
    const c = this.cfg;
    return Math.min(c.MAX_THRESHOLD, Math.max(c.MIN_RMS, this.noiseFloor * c.NOISE_MULT));
  }

  process(buffer, rms, robotBusy, robotPlaying) {
    const c = this.cfg;
    const out = { send: [], speaking: false, gateClosed: false, bargeIn: false };

    if (robotBusy) {
      this.hangover = 0;
      this.preroll = [];
      if (c.ALLOW_BARGE_IN && robotPlaying) {
        const loud = rms > Math.max(c.BARGE_MIN_RMS, this.echoLevel * c.BARGE_ECHO_MULT);
        if (!loud) this.echoLevel = this.echoLevel * 0.9 + rms * 0.1; // learn the robot's own echo level
        this.bargeStreak = loud ? this.bargeStreak + 1 : 0;
        if (this.bargeStreak >= c.BARGE_CHUNKS) {
          this.bargeStreak = 0;
          out.bargeIn = true;
        }
      } else {
        this.bargeStreak = 0;
      }
      return out;
    }

    this.bargeStreak = 0;
    const isSpeech = rms > this.threshold();

    if (!isSpeech && this.hangover === 0) {
      this.noiseFloor = Math.min(c.MAX_FLOOR, this.noiseFloor * 0.95 + rms * 0.05);
    }

    if (isSpeech) {
      this.hangover = c.HANGOVER_CHUNKS;
      out.speaking = true;
      out.send = [...this.preroll, buffer];
      this.preroll = [];
    } else if (this.hangover > 0) {
      this.hangover -= 1;
      out.send = [buffer];
      if (this.hangover === 0) out.gateClosed = true;
    } else {
      this.preroll.push(buffer);
      if (this.preroll.length > c.PREROLL_CHUNKS) this.preroll.shift();
    }
    return out;
  }
}

export class AudioPipeline {
  // onAudioChunk(buffer, rms): rms is loudness in Int16 units (silence ~30-80, close speech ~1500-4000)
  constructor({ onAudioChunk, onPlayStateChange, onVolumeLevel, onMicLevel }) {
    this.onAudioChunk = onAudioChunk;
    this.onPlayStateChange = onPlayStateChange;
    this.onVolumeLevel = onVolumeLevel;
    this.onMicLevel = onMicLevel;

    this.audioCtx = null;
    this.micStream = null;
    this.micStarting = false;
    this.scriptNode = null;
    this.micSource = null;
    this.micAnalyser = null;

    // resampler state (carried between callbacks so there are no clicks)
    this._acc = 0;
    this._cnt = 0;
    this._phase = 0;
    this._pcm = [];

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
      try {
        this.audioCtx = new AudioContextClass({ sampleRate: TARGET_RATE });
      } catch (e) {
        this.audioCtx = new AudioContextClass();
      }
    }
    if (!this.playerCtx) {
      this.playerCtx = new AudioContextClass({ sampleRate: 24000 });
      this.analyserNode = this.playerCtx.createAnalyser();
      this.analyserNode.fftSize = 256;
      this.analyserNode.smoothingTimeConstant = 0.5;
      this.analyserNode.connect(this.playerCtx.destination);
    }

    // safety net: if the browser forgets to tell us playback ended, never stay "playing" forever
    if (!this.watchdog) {
      this.watchdog = setInterval(() => {
        if (this.isPlaying && this.playerCtx && this.playerCtx.currentTime > this.nextPlayTime + 0.4) {
          this.activeSources = [];
          this._setPlaying(false);
        }
      }, 300);
    }

    if (this.audioCtx.state === 'suspended') await this.audioCtx.resume();
    if (this.playerCtx.state === 'suspended') await this.playerCtx.resume();

    if (!this.animFrameId) this._startVisualizerLoop();
  }

  async startMic() {
    // IMPORTANT: server sends 'ready' again after every Gemini reconnect.
    // Without this guard each reconnect started ANOTHER mic stream (double audio, double tokens).
    if (this.micStream || this.micStarting) return;
    this.micStarting = true;
    try {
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

      this._acc = 0;
      this._cnt = 0;
      this._phase = 0;
      this._pcm = [];

      this.scriptNode = this.audioCtx.createScriptProcessor(4096, 1, 1);
      this.scriptNode.onaudioprocess = (e) => {
        const input = e.inputBuffer.getChannelData(0);
        const ratio = this.audioCtx.sampleRate / TARGET_RATE; // 1 when the context is 16 kHz

        // average-and-decimate resampler (also acts as a simple anti-alias filter)
        for (let i = 0; i < input.length; i++) {
          this._acc += input[i];
          this._cnt++;
          this._phase += 1;
          if (this._phase >= ratio) {
            const s = Math.max(-1, Math.min(1, this._acc / this._cnt));
            this._pcm.push(s < 0 ? Math.round(s * 32768) : Math.round(s * 32767));
            this._acc = 0;
            this._cnt = 0;
            this._phase -= ratio;
          }
        }

        while (this._pcm.length >= CHUNK_SAMPLES) {
          const samples = this._pcm.splice(0, CHUNK_SAMPLES);
          const int16Array = new Int16Array(samples);
          let sumSq = 0;
          for (let i = 0; i < int16Array.length; i++) sumSq += int16Array[i] * int16Array[i];
          const rms = Math.sqrt(sumSq / int16Array.length);
          if (this.onAudioChunk) this.onAudioChunk(int16Array.buffer, rms);
        }
      };

      this.micSource.connect(this.scriptNode);
      const silentGain = this.audioCtx.createGain();
      silentGain.gain.value = 0;
      this.scriptNode.connect(silentGain);
      silentGain.connect(this.audioCtx.destination);

      console.log('[AUDIO] Mic stream processing active.');
    } catch (err) {
      this.stopMic();
      throw err;
    } finally {
      this.micStarting = false;
    }
  }

  stopMic() {
    if (this.scriptNode) {
      try { this.scriptNode.disconnect(); } catch (e) { }
      this.scriptNode = null;
    }
    if (this.micSource) {
      try { this.micSource.disconnect(); } catch (e) { }
      this.micSource = null;
    }
    if (this.micStream) {
      this.micStream.getTracks().forEach((track) => track.stop());
      this.micStream = null;
    }
    this._pcm = [];
  }

  queueAudioChunk(arrayBuffer) {
    if (!this.playerCtx) return;

    const usableBytes = arrayBuffer.byteLength - (arrayBuffer.byteLength % 2); // Int16 needs even bytes
    if (usableBytes < 2) return;
    const int16View = new Int16Array(arrayBuffer, 0, usableBytes / 2);
    const float32Data = new Float32Array(int16View.length);
    for (let i = 0; i < int16View.length; i++) float32Data[i] = int16View[i] / 32768.0;

    const audioBuffer = this.playerCtx.createBuffer(1, float32Data.length, 24000);
    audioBuffer.getChannelData(0).set(float32Data);

    const source = this.playerCtx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(this.analyserNode);

    const currentTime = this.playerCtx.currentTime;
    if (this.nextPlayTime < currentTime) this.nextPlayTime = currentTime;

    source.start(this.nextPlayTime);
    this.nextPlayTime += audioBuffer.duration;

    this.activeSources.push(source);
    this._setPlaying(true);

    source.onended = () => {
      const idx = this.activeSources.indexOf(source);
      if (idx !== -1) this.activeSources.splice(idx, 1);
      if (this.activeSources.length === 0) this._setPlaying(false);
    };
  }

  // Instantly stops everything the robot is saying (including audio already queued)
  clear() {
    const sources = this.activeSources;
    this.activeSources = [];
    for (const src of sources) {
      try {
        src.onended = null;
        src.stop();
        src.disconnect();
      } catch (e) { }
    }
    if (this.playerCtx) this.nextPlayTime = this.playerCtx.currentTime;
    this._setPlaying(false);
    if (this.onVolumeLevel) this.onVolumeLevel(0);
  }

  _setPlaying(val) {
    if (this.isPlaying !== val) {
      this.isPlaying = val;
      if (this.onPlayStateChange) this.onPlayStateChange(val);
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
        if (this.onVolumeLevel) this.onVolumeLevel(Math.min(1, rms * 5.0));
      } else if (this.onVolumeLevel) {
        this.onVolumeLevel(0);
      }

      if (this.micAnalyser) {
        this.micAnalyser.getByteTimeDomainData(micData);
        let micSum = 0;
        for (let i = 0; i < micData.length; i++) {
          const norm = (micData[i] - 128) / 128.0;
          micSum += norm * norm;
        }
        const micRms = Math.sqrt(micSum / micData.length);
        if (this.onMicLevel) this.onMicLevel(Math.min(1, micRms * 5.5));
      }

      this.animFrameId = requestAnimationFrame(loop);
    };

    this.animFrameId = requestAnimationFrame(loop);
  }

  destroy() {
    this.stopMic();
    this.clear();
    if (this.animFrameId) cancelAnimationFrame(this.animFrameId);
    if (this.watchdog) clearInterval(this.watchdog);
    if (this.audioCtx) this.audioCtx.close();
    if (this.playerCtx) this.playerCtx.close();
  }
}