// Audio pipeline: mic -> 16 kHz PCM chunks (with loudness), and gapless 24 kHz PCM playback.
// v2: both capture and playback run in AudioWorklets (audio thread), so React / three.js jank on the
// main thread can no longer cause underruns. Playback uses ONE continuous worklet node with a
// jitter buffer (prebuffer + adaptive growth) instead of one BufferSource per network chunk.

export const TARGET_RATE = 16000;
export const CHUNK_SAMPLES = 512; // 32 ms @ 16 kHz
export const PLAYBACK_RATE = 24000;

export const DEFAULT_MIC_CONFIG = {
  deviceId: '',
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: false,
  sensitivity: 1.0,
};

export const DEFAULT_GATE_CONFIG = {
  enabled: true,
  minRms: 50,
  noiseMultiplier: 1.8,
  maxThreshold: 2000,
  maxNoiseFloor: 800,
  hangoverChunks: 25,
  prerollChunks: 12,
};

// ---------------------------------------------------------------
// Worklet sources (loaded via Blob URL so no bundler config needed)
// ---------------------------------------------------------------
const CAPTURE_WORKLET = `
class CaptureProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const o = options.processorOptions || {};
    this.chunk = o.chunkSamples || 512;
    this.ratio = sampleRate / (o.targetRate || 16000);
    this.acc = 0; this.cnt = 0; this.phase = 0;
    this.out = new Int16Array(this.chunk);
    this.n = 0; this.sumSq = 0;
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    for (let i = 0; i < ch.length; i++) {
      this.acc += ch[i]; this.cnt++; this.phase += 1;
      if (this.phase >= this.ratio) {
        let s = this.acc / this.cnt;
        s = s > 1 ? 1 : (s < -1 ? -1 : s);
        const v = s < 0 ? Math.round(s * 32768) : Math.round(s * 32767);
        this.out[this.n++] = v;
        this.sumSq += v * v;
        this.acc = 0; this.cnt = 0; this.phase -= this.ratio;
        if (this.n === this.chunk) {
          const rms = Math.sqrt(this.sumSq / this.chunk);
          const buf = this.out.buffer;
          this.port.postMessage({ buf: buf, rms: rms }, [buf]);
          this.out = new Int16Array(this.chunk);
          this.n = 0; this.sumSq = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor('capture-processor', CaptureProcessor);
`;

const PLAYER_WORKLET = `
class PlayerProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const o = options.processorOptions || {};
    this.minPre = Math.round((o.prebufferSec || 0.16) * sampleRate);
    this.maxPre = Math.round((o.maxPrebufferSec || 0.5) * sampleRate);
    this.step = Math.round(0.06 * sampleRate);
    this.pre = this.minPre;
    this.queue = [];
    this.readPos = 0;
    this.queued = 0;
    this.consumed = 0;
    this.done = 0;
    this.primed = false;
    this.turnEnded = false;
    this.dryPending = false;
    this.dryAt = 0;
    this.waitSince = -1;
    this.lastStats = 0;
    this.port.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'push') {
        if (this.dryPending && !this.primed) {
          // stream continued after we ran dry => real underrun: grow the jitter buffer
          if (currentTime - this.dryAt < 1.5) {
            this.pre = Math.min(this.maxPre, this.pre + this.step);
            this.port.postMessage({ type: 'underrun', prebufferSec: this.pre / sampleRate });
          }
          this.dryPending = false;
        }
        this.queue.push(m.data);
        this.queued += m.data.length;
      } else if (m.type === 'clear') {
        this.queue = []; this.readPos = 0; this.queued = 0; this.consumed = 0;
        this.primed = false; this.turnEnded = false; this.dryPending = false; this.waitSince = -1;
      } else if (m.type === 'end') {
        this.dryPending = false;
        if (!this.primed && this.queued === 0) {
          this.turnEnded = false;
          this.port.postMessage({ type: 'drained' });
        } else {
          this.turnEnded = true;
          if (!this.primed) this.primed = true; // short reply: don't wait for prebuffer
        }
      }
    };
  }
  process(inputs, outputs) {
    const out = outputs[0][0];
    const n = out.length;

    if (!this.primed && this.queued > 0) {
      if (this.waitSince < 0) this.waitSince = currentTime;
      if (this.queued >= this.pre || currentTime - this.waitSince > 0.35) {
        this.primed = true;
        this.waitSince = -1;
        this.port.postMessage({ type: 'start' });
      }
    }

    if (this.primed) {
      let i = 0;
      while (i < n && this.queue.length) {
        const head = this.queue[0];
        const take = Math.min(n - i, head.length - this.readPos);
        out.set(head.subarray(this.readPos, this.readPos + take), i);
        i += take; this.readPos += take; this.queued -= take; this.consumed += take;
        if (this.readPos >= head.length) { this.queue.shift(); this.readPos = 0; this.done++; }
      }
      if (i < n) {
        out.fill(0, i);
        this.primed = false;
        this.waitSince = -1;
        if (this.turnEnded) {
          this.turnEnded = false;
          this.dryPending = false;
          this.pre = Math.max(this.minPre, this.pre - (this.step >> 1)); // slowly relax
          this.port.postMessage({ type: 'drained' });
        } else {
          this.dryPending = true;
          this.dryAt = currentTime;
          this.port.postMessage({ type: 'dry' });
        }
      }
    } else {
      out.fill(0);
    }

    if (currentTime - this.lastStats > 0.1) {
      this.lastStats = currentTime;
      this.port.postMessage({
        type: 'stats', queuedSamples: this.queued, chunks: this.queue.length,
        consumed: this.consumed, done: this.done, prebufferSec: this.pre / sampleRate,
      });
    }
    return true;
  }
}
registerProcessor('player-processor', PlayerProcessor);
`;

async function addWorkletFromSource(ctx, source) {
  const url = URL.createObjectURL(new Blob([source], { type: 'application/javascript' }));
  try {
    await ctx.audioWorklet.addModule(url);
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Conservative adaptive noise gate with pre-roll buffering (unchanged).
export class VoiceGate {
  constructor(cfg = {}) {
    this.cfg = { ...DEFAULT_GATE_CONFIG, ...cfg };
    this.noiseFloor = 30;
    this.reset();
  }

  updateConfig(cfg = {}) {
    this.cfg = { ...this.cfg, ...cfg };
  }

  reset() {
    this.hangover = 0;
    this.preroll = [];
  }

  threshold() {
    const c = this.cfg;
    return Math.min(c.maxThreshold, Math.max(c.minRms, this.noiseFloor * c.noiseMultiplier));
  }

  process(buffer, rms) {
    const c = this.cfg;
    const out = { send: [], speaking: false, gateClosed: false };

    if (!c.enabled) {
      out.send = [buffer];
      out.speaking = true;
      return out;
    }

    const currentThreshold = this.threshold();
    const isSpeech = rms > currentThreshold;

    if (!isSpeech && this.hangover === 0) {
      this.noiseFloor = Math.min(c.maxNoiseFloor, this.noiseFloor * 0.96 + rms * 0.04);
    }

    if (isSpeech) {
      this.hangover = c.hangoverChunks;
      out.speaking = true;
      out.send = [...this.preroll, buffer];
      this.preroll = [];
    } else if (this.hangover > 0) {
      this.hangover -= 1;
      out.send = [buffer];
      if (this.hangover === 0) out.gateClosed = true;
    } else {
      this.preroll.push(buffer);
      if (this.preroll.length > c.prerollChunks) this.preroll.shift();
    }

    return out;
  }
}

export class AudioPipeline {
  constructor({
    onAudioChunk,
    onPlayStateChange,
    onVolumeLevel,
    onMicLevel,
    onDeviceChange,
    onError,
    micConfig = {},
    prebufferSec = 0.16,     // initial jitter buffer before playback starts
    maxPrebufferSec = 0.5,   // jitter buffer grows up to this after underruns
  }) {
    this.onAudioChunk = onAudioChunk;
    this.onPlayStateChange = onPlayStateChange;
    this.onVolumeLevel = onVolumeLevel;
    this.onMicLevel = onMicLevel;
    this.onDeviceChange = onDeviceChange;
    this.onError = onError;
    this.prebufferSec = prebufferSec;
    this.maxPrebufferSec = maxPrebufferSec;

    this.micConfig = { ...DEFAULT_MIC_CONFIG, ...micConfig };
    this.sensitivity = this.micConfig.sensitivity || 1.0;

    this.audioCtx = null;
    this.micStream = null;
    this.micStarting = false;
    this.captureNode = null;
    this.silentGain = null;
    this.micSource = null;
    this.micGainNode = null;
    this.micAnalyser = null;
    this.activeTrack = null;

    this.playerCtx = null;
    this.playerNode = null;
    this.analyserNode = null;
    this.playbackAnalyser = null;
    this.animFrameId = null;
    this.isPlaying = false;
    this.playbackGeneration = 0;
    this._dryTimer = null;
    this._workletsReady = false;

    this.maxQueuedBytes = 4194304; // 4 MB safety ceiling (~87 s)
    this.pushedSamples = 0;
    this.workletStats = { queuedSamples: 0, chunks: 0, consumed: 0, done: 0, prebufferSec: prebufferSec };

    this.diagnostics = {
      totalReceivedChunks: 0,
      totalScheduledChunks: 0,
      totalCompletedChunks: 0,
      rejectedChunks: 0,
      droppedOnOverflow: 0,
      invalidatedOnGeneration: 0,
      maxObservedQueueBytes: 0,
      maxObservedPendingChunks: 0,
      overflowEvents: 0,
      lastRejectionReason: null,
      turnReceivedBytes: 0,
      turnScheduledDurationSec: 0,
      turnCount: 0,
      underrunEvents: 0,
      lastChunkArrival: 0,
      maxInterArrivalMs: 0,
    };

    this._deviceChangeHandler = () => {
      if (this.onDeviceChange) this.onDeviceChange();
    };
    if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) {
      navigator.mediaDevices.addEventListener('devicechange', this._deviceChangeHandler);
    }
  }

  setSensitivity(val) {
    this.sensitivity = Math.max(0.1, Math.min(5.0, Number(val) || 1.0));
    this.micConfig.sensitivity = this.sensitivity;
    if (this.micGainNode && this.audioCtx) {
      this.micGainNode.gain.setValueAtTime(this.sensitivity, this.audioCtx.currentTime);
    }
  }

  async setMicConfig(newConfig = {}) {
    const prevDeviceId = this.micConfig.deviceId;
    const prevEcho = this.micConfig.echoCancellation;
    const prevNoise = this.micConfig.noiseSuppression;
    const prevAgc = this.micConfig.autoGainControl;

    this.micConfig = { ...this.micConfig, ...newConfig };
    if (newConfig.sensitivity !== undefined) this.setSensitivity(newConfig.sensitivity);

    const deviceChanged = newConfig.deviceId !== undefined && newConfig.deviceId !== prevDeviceId;
    const constraintsChanged =
      (newConfig.echoCancellation !== undefined && newConfig.echoCancellation !== prevEcho) ||
      (newConfig.noiseSuppression !== undefined && newConfig.noiseSuppression !== prevNoise) ||
      (newConfig.autoGainControl !== undefined && newConfig.autoGainControl !== prevAgc);

    if (this.micStream && this.activeTrack) {
      if (deviceChanged) {
        this.stopMic();
        await this.startMic();
      } else if (constraintsChanged) {
        try {
          if (typeof this.activeTrack.applyConstraints !== 'function') throw new Error('applyConstraints not supported');
          await this.activeTrack.applyConstraints({
            echoCancellation: this.micConfig.echoCancellation !== false,
            noiseSuppression: this.micConfig.noiseSuppression !== false,
            autoGainControl: Boolean(this.micConfig.autoGainControl),
          });
        } catch (e) {
          console.log('[AUDIO] applyConstraints failed, restarting stream:', e.message);
          this.stopMic();
          await this.startMic();
        }
      }
    }
  }

  async getAudioInputDevices() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return [];
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      return devices.filter((d) => d.kind === 'audioinput');
    } catch (e) {
      console.warn('[AUDIO] Failed to enumerate audio devices:', e);
      return [];
    }
  }

  getActiveTrackSettings() {
    if (this.activeTrack && typeof this.activeTrack.getSettings === 'function') return this.activeTrack.getSettings();
    return null;
  }

  getPlaybackRms() {
    if (!this.isPlaying || !this.playbackAnalyser) return 0;
    const data = new Uint8Array(this.playbackAnalyser.frequencyBinCount);
    this.playbackAnalyser.getByteTimeDomainData(data);
    let sum = 0;
    for (let i = 0; i < data.length; i++) {
      const norm = (data[i] - 128) / 128.0;
      sum += norm * norm;
    }
    return Math.sqrt(sum / data.length);
  }

  async initAudioContexts() {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass || !window.AudioWorkletNode) {
      throw new Error('This browser does not support AudioWorklet');
    }
    if (!this.audioCtx) {
      try {
        this.audioCtx = new AudioContextClass({ sampleRate: TARGET_RATE });
      } catch (e) {
        this.audioCtx = new AudioContextClass();
      }
    }
    if (!this.playerCtx) {
      // 'playback' latency hint = larger output buffer, more tolerant of main-thread load
      try {
        this.playerCtx = new AudioContextClass({ sampleRate: PLAYBACK_RATE, latencyHint: 'playback' });
      } catch (e) {
        this.playerCtx = new AudioContextClass({ sampleRate: PLAYBACK_RATE });
      }
      this.analyserNode = this.playerCtx.createAnalyser();
      this.analyserNode.fftSize = 256;
      this.analyserNode.smoothingTimeConstant = 0.5;

      this.playbackAnalyser = this.playerCtx.createAnalyser();
      this.playbackAnalyser.fftSize = 256;
      this.playbackAnalyser.smoothingTimeConstant = 0.2;

      this.analyserNode.connect(this.playbackAnalyser);
      this.playbackAnalyser.connect(this.playerCtx.destination);
    }

    if (!this._workletsReady) {
      await addWorkletFromSource(this.audioCtx, CAPTURE_WORKLET);
      await addWorkletFromSource(this.playerCtx, PLAYER_WORKLET);
      this._createPlayerNode();
      this._workletsReady = true;
    }

    for (const ctx of [this.audioCtx, this.playerCtx]) {
      if (ctx && ctx.state === 'suspended') {
        try { await ctx.resume(); } catch (e) { console.warn('[AUDIO] resume failed:', e.message); }
      }
    }

    if (typeof document !== 'undefined' && !this._visibilityHandler) {
      this._visibilityHandler = () => {
        if (document.visibilityState === 'visible') {
          for (const ctx of [this.audioCtx, this.playerCtx]) {
            if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => { });
          }
        }
      };
      document.addEventListener('visibilitychange', this._visibilityHandler);
    }

    if (!this.animFrameId) this._startVisualizerLoop();
  }

  _createPlayerNode() {
    this.playerNode = new AudioWorkletNode(this.playerCtx, 'player-processor', {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [1],
      processorOptions: { prebufferSec: this.prebufferSec, maxPrebufferSec: this.maxPrebufferSec },
    });
    this.playerNode.port.onmessage = (e) => this._onPlayerMessage(e.data);
    this.playerNode.connect(this.analyserNode);
  }

  _onPlayerMessage(m) {
    switch (m.type) {
      case 'start':
        this._cancelDryTimer();
        this._setPlaying(true);
        break;
      case 'dry':
        // Ran out of audio mid-stream; give the network a moment before declaring "not speaking"
        this._cancelDryTimer();
        this._dryTimer = setTimeout(() => this._setPlaying(false), 1200);
        break;
      case 'drained':
        this._cancelDryTimer();
        this._setPlaying(false);
        break;
      case 'underrun':
        this.diagnostics.underrunEvents++;
        this.workletStats.prebufferSec = m.prebufferSec;
        console.warn(`[AUDIO PLAYBACK] Underrun #${this.diagnostics.underrunEvents} -> jitter buffer now ${Math.round(m.prebufferSec * 1000)} ms`);
        break;
      case 'stats': {
        this.workletStats = m;
        this.diagnostics.totalCompletedChunks = m.done;
        const bytes = Math.max(0, this.pushedSamples - m.consumed) * 2;
        if (bytes > this.diagnostics.maxObservedQueueBytes) this.diagnostics.maxObservedQueueBytes = bytes;
        if (m.chunks > this.diagnostics.maxObservedPendingChunks) this.diagnostics.maxObservedPendingChunks = m.chunks;
        break;
      }
      default:
        break;
    }
  }

  _cancelDryTimer() {
    if (this._dryTimer) {
      clearTimeout(this._dryTimer);
      this._dryTimer = null;
    }
  }

  async startMic() {
    if (this.micStream || this.micStarting) return;
    this.micStarting = true;
    try {
      await this.initAudioContexts();

      const audioConstraints = {
        channelCount: 1,
        echoCancellation: this.micConfig.echoCancellation !== false,
        noiseSuppression: this.micConfig.noiseSuppression !== false,
        autoGainControl: Boolean(this.micConfig.autoGainControl),
      };
      if (this.micConfig.deviceId) audioConstraints.deviceId = { exact: this.micConfig.deviceId };

      this.micStream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });

      const audioTracks = this.micStream.getAudioTracks();
      if (audioTracks.length > 0) {
        this.activeTrack = audioTracks[0];
        console.log('[AUDIO] Active microphone:', this.activeTrack.label, this.activeTrack.getSettings());
        this.activeTrack.onended = () => {
          console.warn('[AUDIO] Microphone track ended/disconnected.');
          if (this.onError) this.onError(new Error('Microphone disconnected or track ended'));
          this.stopMic();
        };
      }

      this.micSource = this.audioCtx.createMediaStreamSource(this.micStream);

      this.micGainNode = this.audioCtx.createGain();
      this.micGainNode.gain.setValueAtTime(this.sensitivity, this.audioCtx.currentTime);

      this.micAnalyser = this.audioCtx.createAnalyser();
      this.micAnalyser.fftSize = 256;
      this.micAnalyser.smoothingTimeConstant = 0.2;

      this.captureNode = new AudioWorkletNode(this.audioCtx, 'capture-processor', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        channelCount: 1,
        channelCountMode: 'explicit',
        processorOptions: { targetRate: TARGET_RATE, chunkSamples: CHUNK_SAMPLES },
      });
      this.captureNode.port.onmessage = (e) => {
        if (this.onAudioChunk) this.onAudioChunk(e.data.buf, e.data.rms, this.isPlaying, 0);
      };

      this.micSource.connect(this.micGainNode);
      this.micGainNode.connect(this.micAnalyser);
      this.micGainNode.connect(this.captureNode);

      // Keep the worklet in the render graph (silent sink)
      this.silentGain = this.audioCtx.createGain();
      this.silentGain.gain.value = 0;
      this.captureNode.connect(this.silentGain);
      this.silentGain.connect(this.audioCtx.destination);

      console.log(`[AUDIO] Mic worklet active (ctx ${this.audioCtx.sampleRate} Hz -> 16 kHz Int16, 32 ms chunks).`);
    } catch (err) {
      this.stopMic();
      if (this.onError) this.onError(err);
      throw err;
    } finally {
      this.micStarting = false;
    }
  }

  stopMic() {
    if (this.captureNode) {
      try { this.captureNode.port.onmessage = null; this.captureNode.disconnect(); } catch (e) { }
      this.captureNode = null;
    }
    if (this.silentGain) {
      try { this.silentGain.disconnect(); } catch (e) { }
      this.silentGain = null;
    }
    if (this.micGainNode) {
      try { this.micGainNode.disconnect(); } catch (e) { }
      this.micGainNode = null;
    }
    if (this.micSource) {
      try { this.micSource.disconnect(); } catch (e) { }
      this.micSource = null;
    }
    if (this.micStream) {
      this.micStream.getTracks().forEach((track) => track.stop());
      this.micStream = null;
    }
    this.micAnalyser = null;
    this.activeTrack = null;
  }

  queueAudioChunk(arrayBuffer, targetGeneration = null) {
    if (!this.playerCtx || !this.playerNode) return;

    const d = this.diagnostics;
    d.totalReceivedChunks++;

    const now = performance.now();
    if (d.lastChunkArrival) {
      const gap = now - d.lastChunkArrival;
      if (this.isPlaying && gap > d.maxInterArrivalMs) d.maxInterArrivalMs = Math.round(gap);
    }
    d.lastChunkArrival = now;

    if (targetGeneration !== null && targetGeneration !== this.playbackGeneration) {
      d.invalidatedOnGeneration++;
      d.lastRejectionReason = `Stale generation: target ${targetGeneration} !== active ${this.playbackGeneration}`;
      return;
    }

    const usableBytes = arrayBuffer.byteLength - (arrayBuffer.byteLength % 2);
    if (usableBytes < 2) {
      d.rejectedChunks++;
      d.lastRejectionReason = `Invalid byte length: ${arrayBuffer.byteLength}`;
      return;
    }

    const queuedBytes = Math.max(0, this.pushedSamples - this.workletStats.consumed) * 2;
    if (queuedBytes + usableBytes > this.maxQueuedBytes) {
      d.droppedOnOverflow++;
      d.overflowEvents++;
      d.lastRejectionReason = `Safety queue ceiling exceeded (${queuedBytes} bytes)`;
      console.warn(`[AUDIO PLAYBACK] ${d.lastRejectionReason}. Rejected incoming chunk.`);
      return;
    }

    const int16 = new Int16Array(arrayBuffer, 0, usableBytes / 2);
    const f32 = new Float32Array(int16.length);
    for (let i = 0; i < int16.length; i++) f32[i] = int16[i] / 32768.0;

    d.turnReceivedBytes += usableBytes;
    d.turnScheduledDurationSec += f32.length / PLAYBACK_RATE;
    d.totalScheduledChunks++;
    this.pushedSamples += f32.length;
    this._cancelDryTimer();

    this.playerNode.port.postMessage({ type: 'push', data: f32 }, [f32.buffer]);
  }

  // Call when the server says the model turn is finished (lets short replies start without waiting
  // for the prebuffer, and distinguishes "reply ended" from "network stalled").
  markTurnEnd() {
    if (this.playerNode) this.playerNode.port.postMessage({ type: 'end' });
  }

  clear() {
    this.playbackGeneration++;
    this._cancelDryTimer();
    if (this.playerNode) this.playerNode.port.postMessage({ type: 'clear' });
    this.diagnostics.invalidatedOnGeneration += this.workletStats.chunks || 0;
    this.pushedSamples = 0;
    this.workletStats = { ...this.workletStats, queuedSamples: 0, chunks: 0, consumed: 0 };
    this.diagnostics.turnReceivedBytes = 0;
    this.diagnostics.turnScheduledDurationSec = 0;
    this._setPlaying(false);
    if (this.onVolumeLevel) this.onVolumeLevel(0);
  }

  getPlaybackDiagnostics() {
    const queuedSamples = Math.max(0, this.pushedSamples - this.workletStats.consumed);
    return {
      ...this.diagnostics,
      currentPendingChunks: this.workletStats.chunks || 0,
      currentActiveSources: 0,
      currentQueuedBytes: queuedSamples * 2,
      playbackGeneration: this.playbackGeneration,
      isPlaying: this.isPlaying,
      lookaheadRemainingSec: queuedSamples / PLAYBACK_RATE,
      prebufferMs: Math.round((this.workletStats.prebufferSec || 0) * 1000),
      audioCtxState: this.playerCtx ? this.playerCtx.state : 'uninitialized',
      currentTime: this.playerCtx ? this.playerCtx.currentTime : 0,
      nextPlayTime: 0,
    };
  }

  logTurnSummary(turnLabel = '') {
    const diag = this.getPlaybackDiagnostics();
    console.log(
      `[PLAYBACK TURN SUMMARY${turnLabel ? ' - ' + turnLabel : ''}] ` +
      `Rx: ${diag.totalReceivedChunks} chunks (${diag.turnReceivedBytes} bytes, ${diag.turnScheduledDurationSec.toFixed(2)}s) | ` +
      `Done: ${diag.totalCompletedChunks} | Pending: ${diag.currentPendingChunks} | ` +
      `Underruns: ${diag.underrunEvents} | Jitter buf: ${diag.prebufferMs} ms | ` +
      `MaxGap: ${diag.maxInterArrivalMs} ms | Dropped: ${diag.droppedOnOverflow} | CtxState: ${diag.audioCtxState}`
    );
    this.diagnostics.turnReceivedBytes = 0;
    this.diagnostics.turnScheduledDurationSec = 0;
    this.diagnostics.maxInterArrivalMs = 0;
    this.diagnostics.turnCount++;
  }

  _setPlaying(val) {
    if (this.isPlaying !== val) {
      this.isPlaying = val;
      if (this.onPlayStateChange) this.onPlayStateChange(val);
    }
  }

  // Visualizer loop: analysers are read every frame, but React is only notified ~20x/s and only on
  // meaningful change. (Per-frame setState on the App component was re-rendering the whole tree and
  // the three.js scene 120x/s, which starves the main thread.)
  _startVisualizerLoop() {
    const aiData = new Uint8Array(128);
    const micData = new Uint8Array(128);
    let lastEmit = 0;
    let lastAi = -1;
    let lastMic = -1;

    const loop = (t) => {
      if (t - lastEmit >= 50) {
        lastEmit = t;

        let ai = 0;
        if (this.isPlaying && this.analyserNode) {
          this.analyserNode.getByteTimeDomainData(aiData);
          let sum = 0;
          for (let i = 0; i < aiData.length; i++) {
            const norm = (aiData[i] - 128) / 128.0;
            sum += norm * norm;
          }
          ai = Math.min(1, Math.sqrt(sum / aiData.length) * 5.0);
        }
        if (this.onVolumeLevel && Math.abs(ai - lastAi) > 0.02 || (ai === 0 && lastAi !== 0)) {
          lastAi = ai;
          if (this.onVolumeLevel) this.onVolumeLevel(ai);
        }

        if (this.micAnalyser) {
          this.micAnalyser.getByteTimeDomainData(micData);
          let micSum = 0;
          for (let i = 0; i < micData.length; i++) {
            const norm = (micData[i] - 128) / 128.0;
            micSum += norm * norm;
          }
          const mic = Math.min(1, Math.sqrt(micSum / micData.length) * 5.5);
          if (this.onMicLevel && Math.abs(mic - lastMic) > 0.02) {
            lastMic = mic;
            this.onMicLevel(mic);
          }
        }
      }
      this.animFrameId = requestAnimationFrame(loop);
    };

    this.animFrameId = requestAnimationFrame(loop);
  }

  destroy() {
    if (typeof document !== 'undefined' && this._visibilityHandler) {
      document.removeEventListener('visibilitychange', this._visibilityHandler);
      this._visibilityHandler = null;
    }
    if (navigator.mediaDevices && navigator.mediaDevices.removeEventListener) {
      navigator.mediaDevices.removeEventListener('devicechange', this._deviceChangeHandler);
    }
    this.stopMic();
    this.clear();
    if (this.animFrameId) cancelAnimationFrame(this.animFrameId);
    if (this.playerNode) { try { this.playerNode.disconnect(); } catch (e) { } this.playerNode = null; }
    if (this.audioCtx) this.audioCtx.close();
    if (this.playerCtx) this.playerCtx.close();
  }
}