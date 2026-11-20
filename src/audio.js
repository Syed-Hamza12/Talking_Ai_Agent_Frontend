// Audio pipeline: mic -> 16 kHz PCM chunks (with loudness), and gapless 24 kHz PCM playback.

export const TARGET_RATE = 16000;
// 512 samples at 16 kHz = 32 ms chunk duration (targets 20-40 ms range)
export const CHUNK_SAMPLES = 512;

export const DEFAULT_MIC_CONFIG = {
  deviceId: '',
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: false, // Default to OFF per requirements
  sensitivity: 1.0,       // Configurable gain multiplier
};

export const DEFAULT_GATE_CONFIG = {
  enabled: true,         // Can be toggled on/off
  minRms: 50,            // Conservative threshold (removed aggressive 500 fixed rejection)
  noiseMultiplier: 1.8,  // Conservative multiplier
  maxThreshold: 2000,
  maxNoiseFloor: 800,
  hangoverChunks: 25,    // ~800 ms hangover at 32 ms/chunk to preserve sentence endings
  prerollChunks: 12,     // ~384 ms pre-roll at 32 ms/chunk so initial syllables/words are never cut
};

// Conservative adaptive noise gate with pre-roll buffering.
// Designed to keep quiet speech, preserve starting syllables, allow full duplex,
// and avoid artificial energy-based suppression of visitor interruptions.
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

    // If gate is disabled, pass all audio directly (full duplex)
    if (!c.enabled) {
      out.send = [buffer];
      out.speaking = true;
      return out;
    }

    const currentThreshold = this.threshold();
    const isSpeech = rms > currentThreshold;

    // Track background noise floor ONLY when visitor is not speaking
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
      if (this.hangover === 0) {
        out.gateClosed = true;
      }
    } else {
      this.preroll.push(buffer);
      if (this.preroll.length > c.prerollChunks) {
        this.preroll.shift();
      }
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
  }) {
    this.onAudioChunk = onAudioChunk;
    this.onPlayStateChange = onPlayStateChange;
    this.onVolumeLevel = onVolumeLevel;
    this.onMicLevel = onMicLevel;
    this.onDeviceChange = onDeviceChange;
    this.onError = onError;

    this.micConfig = { ...DEFAULT_MIC_CONFIG, ...micConfig };
    this.sensitivity = this.micConfig.sensitivity || 1.0;

    this.audioCtx = null;
    this.micStream = null;
    this.micStarting = false;
    this.scriptNode = null;
    this.micSource = null;
    this.micGainNode = null;
    this.micAnalyser = null;
    this.activeTrack = null;

    // Resampler state
    this._acc = 0;
    this._cnt = 0;
    this._phase = 0;
    this._pcm = [];

    this.playerCtx = null;
    this.analyserNode = null;
    this.playbackAnalyser = null;
    this.nextPlayTime = 0;
    this.activeSources = [];
    this.pendingAudioBuffers = []; // Unscheduled buffer queue when exceeding maxLookaheadSec
    this.animFrameId = null;
    this.isPlaying = false;
    this.currentPlaybackRms = 0;
    this.playbackGeneration = 0; // Monotonic generation ID for playback turn isolation
    this.queuedBytesCount = 0;
    this.maxLookaheadSec = 1.5; // Max allowable scheduled audio buffer ahead of currentTime
    // M7.4.4: Bounded lossless playback queue configuration
    // 24 kHz 16-bit mono PCM = 48,000 bytes/sec.
    // 4 MB holds ~87 seconds of continuous audio response without mid-turn chunk eviction.
    this.maxQueuedBytes = 4194304; // 4 MB safety ceiling
    this.maxPendingChunks = 2000;  // 2,000 chunks safety ceiling (~60-120s of responses)

    // M7.4.4 / M7.4.5: Focused playback diagnostics counters & turn instrumentation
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
    if (newConfig.sensitivity !== undefined) {
      this.setSensitivity(newConfig.sensitivity);
    }

    // Try applying track constraints dynamically if track supports applyConstraints
    const deviceChanged = newConfig.deviceId !== undefined && newConfig.deviceId !== prevDeviceId;
    const constraintsChanged =
      newConfig.echoCancellation !== undefined && newConfig.echoCancellation !== prevEcho ||
      newConfig.noiseSuppression !== undefined && newConfig.noiseSuppression !== prevNoise ||
      newConfig.autoGainControl !== undefined && newConfig.autoGainControl !== prevAgc;

    if (this.micStream && this.activeTrack) {
      if (deviceChanged) {
        console.log('[AUDIO] Device changed, restarting mic stream...');
        this.stopMic();
        await this.startMic();
      } else if (constraintsChanged) {
        try {
          const trackConstraints = {
            echoCancellation: this.micConfig.echoCancellation !== false,
            noiseSuppression: this.micConfig.noiseSuppression !== false,
            autoGainControl: Boolean(this.micConfig.autoGainControl),
          };
          if (typeof this.activeTrack.applyConstraints === 'function') {
            await this.activeTrack.applyConstraints(trackConstraints);
            console.log('[AUDIO] Applied updated track constraints dynamically:', this.getActiveTrackSettings());
          } else {
            throw new Error('applyConstraints not supported');
          }
        } catch (e) {
          console.log('[AUDIO] applyConstraints failed or unsupported, restarting stream:', e.message);
          this.stopMic();
          await this.startMic();
        }
      }
    }
  }

  async getAudioInputDevices() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) {
      return [];
    }
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      return devices.filter((d) => d.kind === 'audioinput');
    } catch (e) {
      console.warn('[AUDIO] Failed to enumerate audio devices:', e);
      return [];
    }
  }

  getActiveTrackSettings() {
    if (this.activeTrack && typeof this.activeTrack.getSettings === 'function') {
      return this.activeTrack.getSettings();
    }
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

      this.playbackAnalyser = this.playerCtx.createAnalyser();
      this.playbackAnalyser.fftSize = 256;
      this.playbackAnalyser.smoothingTimeConstant = 0.2;

      this.analyserNode.connect(this.playbackAnalyser);
      this.playbackAnalyser.connect(this.playerCtx.destination);
    }

    if (!this.watchdog) {
      this.watchdog = setInterval(() => {
        if (this.isPlaying && this.playerCtx && this.playerCtx.currentTime > this.nextPlayTime + 0.4 && this.pendingAudioBuffers.length === 0) {
          this.activeSources = [];
          this._setPlaying(false);
        }
      }, 300);
    }

    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      try {
        await this.audioCtx.resume();
      } catch (e) {
        console.warn('[AUDIO] audioCtx resume failed:', e.message);
      }
    }
    if (this.playerCtx && this.playerCtx.state === 'suspended') {
      try {
        await this.playerCtx.resume();
      } catch (e) {
        console.warn('[AUDIO] playerCtx resume failed:', e.message);
      }
    }

    // Browser tab visibility change handling: resume audio contexts if tab was backgrounded/suspended
    if (typeof document !== 'undefined' && !this._visibilityHandler) {
      this._visibilityHandler = () => {
        if (document.visibilityState === 'visible') {
          if (this.audioCtx && this.audioCtx.state === 'suspended') {
            this.audioCtx.resume().catch((e) => console.warn('[AUDIO] audioCtx resume failed on visibilitychange:', e.message));
          }
          if (this.playerCtx && this.playerCtx.state === 'suspended') {
            this.playerCtx.resume().catch((e) => console.warn('[AUDIO] playerCtx resume failed on visibilitychange:', e.message));
          }
        }
      };
      document.addEventListener('visibilitychange', this._visibilityHandler);
    }

    if (!this.animFrameId) this._startVisualizerLoop();
  }

  async startMic() {
    if (this.micStream || this.micStarting) return;
    this.micStarting = true;
    try {
      console.log('[AUDIO] Requesting microphone access with config:', this.micConfig);
      await this.initAudioContexts();

      const audioConstraints = {
        channelCount: 1,
        echoCancellation: this.micConfig.echoCancellation !== false,
        noiseSuppression: this.micConfig.noiseSuppression !== false,
        autoGainControl: Boolean(this.micConfig.autoGainControl),
      };

      if (this.micConfig.deviceId) {
        audioConstraints.deviceId = { exact: this.micConfig.deviceId };
      }

      this.micStream = await navigator.mediaDevices.getUserMedia({
        audio: audioConstraints,
      });

      const audioTracks = this.micStream.getAudioTracks();
      if (audioTracks.length > 0) {
        this.activeTrack = audioTracks[0];
        console.log('[AUDIO] Active microphone track label:', this.activeTrack.label);
        console.log('[AUDIO] Active track settings:', this.activeTrack.getSettings());

        this.activeTrack.onended = () => {
          console.warn('[AUDIO] Microphone track ended/disconnected.');
          if (this.onError) {
            this.onError(new Error('Microphone disconnected or track ended'));
          }
          this.stopMic();
        };
      }

      this.micSource = this.audioCtx.createMediaStreamSource(this.micStream);

      // Configurable sensitivity gain node
      this.micGainNode = this.audioCtx.createGain();
      this.micGainNode.gain.setValueAtTime(this.sensitivity, this.audioCtx.currentTime);

      this.micAnalyser = this.audioCtx.createAnalyser();
      this.micAnalyser.fftSize = 256;
      this.micAnalyser.smoothingTimeConstant = 0.2;

      this.micSource.connect(this.micGainNode);
      this.micGainNode.connect(this.micAnalyser);

      this._acc = 0;
      this._cnt = 0;
      this._phase = 0;
      this._pcm = [];

      // Process in smaller blocks (1024 or 2048) to feed 512-sample (32 ms) chunks promptly
      const bufferSize = 2048;
      this.scriptNode = this.audioCtx.createScriptProcessor(bufferSize, 1, 1);
      this.scriptNode.onaudioprocess = (e) => {
        const input = e.inputBuffer.getChannelData(0);
        const ratio = this.audioCtx.sampleRate / TARGET_RATE;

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

        // Deliver CHUNK_SAMPLES (512 samples = 32 ms at 16 kHz)
        while (this._pcm.length >= CHUNK_SAMPLES) {
          const samples = this._pcm.splice(0, CHUNK_SAMPLES);
          const int16Array = new Int16Array(samples);
          let sumSq = 0;
          for (let i = 0; i < int16Array.length; i++) {
            sumSq += int16Array[i] * int16Array[i];
          }
          const rms = Math.sqrt(sumSq / int16Array.length);
          const playbackRms = this.getPlaybackRms();
          if (this.onAudioChunk) {
            this.onAudioChunk(int16Array.buffer, rms, this.isPlaying, playbackRms);
          }
        }
      };

      this.micGainNode.connect(this.scriptNode);
      const silentGain = this.audioCtx.createGain();
      silentGain.gain.value = 0;
      this.scriptNode.connect(silentGain);
      silentGain.connect(this.audioCtx.destination);

      console.log('[AUDIO] Mic stream processing active (16 kHz Int16, 32 ms chunks).');
    } catch (err) {
      this.stopMic();
      if (this.onError) {
        this.onError(err);
      }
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
    this.activeTrack = null;
    this._pcm = [];
  }

  queueAudioChunk(arrayBuffer, targetGeneration = null) {
    if (!this.playerCtx) return;

    this.diagnostics.totalReceivedChunks++;

    // Check generation ownership: if chunk was targeted to an older interrupted generation, drop it
    if (targetGeneration !== null && targetGeneration !== this.playbackGeneration) {
      this.diagnostics.invalidatedOnGeneration++;
      this.diagnostics.lastRejectionReason = `Stale generation: target ${targetGeneration} !== active ${this.playbackGeneration}`;
      return;
    }

    const usableBytes = arrayBuffer.byteLength - (arrayBuffer.byteLength % 2);
    if (usableBytes < 2) {
      this.diagnostics.rejectedChunks++;
      this.diagnostics.lastRejectionReason = `Invalid byte length: ${arrayBuffer.byteLength}`;
      return;
    }

    this.diagnostics.turnReceivedBytes += usableBytes;

    // M7.4.4: Bounded lossless queue protection.
    // NEVER evict the oldest pending chunk (no .shift() on overflow).
    // If the safety ceiling (4 MB) is ever reached, reject new incoming chunks at the boundary
    // rather than destroying the integrity of already queued in-order speech.
    if (this.queuedBytesCount + usableBytes > this.maxQueuedBytes || this.pendingAudioBuffers.length >= this.maxPendingChunks) {
      this.diagnostics.droppedOnOverflow++;
      this.diagnostics.overflowEvents++;
      this.diagnostics.lastRejectionReason = `Safety queue ceiling exceeded (${this.queuedBytesCount} bytes, ${this.pendingAudioBuffers.length} pending chunks)`;
      console.warn(`[AUDIO PLAYBACK] ${this.diagnostics.lastRejectionReason}. Rejected incoming chunk to preserve queued audio integrity.`);
      return;
    }

    const int16View = new Int16Array(arrayBuffer, 0, usableBytes / 2);
    const float32Data = new Float32Array(int16View.length);
    for (let i = 0; i < int16View.length; i++) {
      float32Data[i] = int16View[i] / 32768.0;
    }

    let audioBuffer;
    try {
      audioBuffer = this.playerCtx.createBuffer(1, float32Data.length, 24000);
      audioBuffer.getChannelData(0).set(float32Data);
    } catch (e) {
      this.diagnostics.rejectedChunks++;
      this.diagnostics.lastRejectionReason = `Failed to create AudioBuffer: ${e.message}`;
      console.warn('[AUDIO PLAYBACK]', this.diagnostics.lastRejectionReason);
      return;
    }

    const currentTime = this.playerCtx.currentTime;
    // Resynchronize nextPlayTime if it fell behind or if both active and pending queues are empty
    if (this.nextPlayTime < currentTime || (this.activeSources.length === 0 && this.pendingAudioBuffers.length === 0)) {
      this.nextPlayTime = currentTime;
    }

    // Lookahead check: if nextPlayTime is beyond currentTime + maxLookaheadSec,
    // place into pendingAudioBuffers without clamping or stacking timestamps!
    if (this.nextPlayTime > currentTime + this.maxLookaheadSec) {
      this.pendingAudioBuffers.push({
        audioBuffer,
        byteLength: usableBytes,
        generation: this.playbackGeneration,
      });
      this.queuedBytesCount += usableBytes;

      if (this.queuedBytesCount > this.diagnostics.maxObservedQueueBytes) {
        this.diagnostics.maxObservedQueueBytes = this.queuedBytesCount;
      }
      if (this.pendingAudioBuffers.length > this.diagnostics.maxObservedPendingChunks) {
        this.diagnostics.maxObservedPendingChunks = this.pendingAudioBuffers.length;
      }

      this._setPlaying(true);
      return;
    }

    this._scheduleBuffer(audioBuffer, usableBytes, this.playbackGeneration);
  }

  _scheduleBuffer(audioBuffer, usableBytes, generation) {
    if (!this.playerCtx || generation !== this.playbackGeneration) {
      this.diagnostics.invalidatedOnGeneration++;
      return;
    }

    const source = this.playerCtx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(this.analyserNode);

    const currentTime = this.playerCtx.currentTime;
    if (this.nextPlayTime < currentTime) {
      this.nextPlayTime = currentTime;
    }

    try {
      source.start(this.nextPlayTime);
      this.nextPlayTime += audioBuffer.duration;
      this.diagnostics.turnScheduledDurationSec += audioBuffer.duration;
    } catch (e) {
      this.diagnostics.rejectedChunks++;
      this.diagnostics.lastRejectionReason = `Failed to start buffer source: ${e.message}`;
      console.warn('[AUDIO PLAYBACK]', this.diagnostics.lastRejectionReason);
      return;
    }

    this.activeSources.push(source);
    this.queuedBytesCount += usableBytes;
    this.diagnostics.totalScheduledChunks++;

    if (this.queuedBytesCount > this.diagnostics.maxObservedQueueBytes) {
      this.diagnostics.maxObservedQueueBytes = this.queuedBytesCount;
    }

    this._setPlaying(true);

    source.onended = () => {
      // Ignore onended if belonging to an older, cleared generation
      if (this.playbackGeneration !== generation) return;

      const idx = this.activeSources.indexOf(source);
      if (idx !== -1) this.activeSources.splice(idx, 1);
      this.queuedBytesCount = Math.max(0, this.queuedBytesCount - usableBytes);
      this.diagnostics.totalCompletedChunks++;

      // Drain any pending buffers that now fit within the lookahead window
      this._drainPendingBuffers();

      if (this.activeSources.length === 0 && this.pendingAudioBuffers.length === 0) {
        this._setPlaying(false);
      }
    };
  }

  _drainPendingBuffers() {
    if (!this.playerCtx || this.pendingAudioBuffers.length === 0) return;

    const currentTime = this.playerCtx.currentTime;
    while (this.pendingAudioBuffers.length > 0) {
      if (this.nextPlayTime < currentTime) {
        this.nextPlayTime = currentTime;
      }
      if (this.nextPlayTime > currentTime + this.maxLookaheadSec) {
        break;
      }
      const item = this.pendingAudioBuffers.shift();
      // Drop item if it belongs to an older generation
      if (item.generation === this.playbackGeneration) {
        // Decrement queuedBytesCount because _scheduleBuffer will re-add it
        this.queuedBytesCount = Math.max(0, this.queuedBytesCount - item.byteLength);
        this._scheduleBuffer(item.audioBuffer, item.byteLength, item.generation);
      } else {
        this.queuedBytesCount = Math.max(0, this.queuedBytesCount - item.byteLength);
        this.diagnostics.invalidatedOnGeneration++;
      }
    }
  }

  clear() {
    this.playbackGeneration++; // Monotonically advance generation ID to invalidate any stale chunks or callbacks
    const sources = this.activeSources;
    const pendingCount = this.pendingAudioBuffers.length;
    if (pendingCount > 0) {
      this.diagnostics.invalidatedOnGeneration += pendingCount;
    }
    this.activeSources = [];
    this.pendingAudioBuffers = [];
    this.queuedBytesCount = 0;
    this.diagnostics.turnReceivedBytes = 0;
    this.diagnostics.turnScheduledDurationSec = 0;

    for (const src of sources) {
      try {
        src.onended = null;
        src.stop();
        src.disconnect();
      } catch (e) { }
    }

    if (this.playerCtx) {
      this.nextPlayTime = this.playerCtx.currentTime;
    }
    this._setPlaying(false);
    if (this.onVolumeLevel) this.onVolumeLevel(0);
  }

  getPlaybackDiagnostics() {
    return {
      ...this.diagnostics,
      currentPendingChunks: this.pendingAudioBuffers.length,
      currentActiveSources: this.activeSources.length,
      currentQueuedBytes: this.queuedBytesCount,
      playbackGeneration: this.playbackGeneration,
      isPlaying: this.isPlaying,
      lookaheadRemainingSec: this.playerCtx ? Math.max(0, this.nextPlayTime - this.playerCtx.currentTime) : 0,
      audioCtxState: this.playerCtx ? this.playerCtx.state : 'uninitialized',
      currentTime: this.playerCtx ? this.playerCtx.currentTime : 0,
      nextPlayTime: this.nextPlayTime,
    };
  }

  logTurnSummary(turnLabel = '') {
    const diag = this.getPlaybackDiagnostics();
    console.log(
      `[PLAYBACK TURN SUMMARY${turnLabel ? ' - ' + turnLabel : ''}] ` +
      `Rx: ${diag.totalReceivedChunks} chunks (${diag.turnReceivedBytes} bytes) | ` +
      `Sched: ${diag.totalScheduledChunks} chunks (${diag.turnScheduledDurationSec.toFixed(2)}s) | ` +
      `Done: ${diag.totalCompletedChunks} chunks | ` +
      `Pending: ${diag.currentPendingChunks} chunks (${diag.currentQueuedBytes} bytes) | ` +
      `Dropped: ${diag.droppedOnOverflow} | Inv: ${diag.invalidatedOnGeneration} | ` +
      `MaxBytes: ${diag.maxObservedQueueBytes} | CtxState: ${diag.audioCtxState}`
    );
    // Reset turn accumulators for the next turn
    this.diagnostics.turnReceivedBytes = 0;
    this.diagnostics.turnScheduledDurationSec = 0;
    this.diagnostics.turnCount++;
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
        // Expose normalized 0-1 live level
        if (this.onMicLevel) this.onMicLevel(Math.min(1, micRms * 5.5));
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
    if (this.watchdog) clearInterval(this.watchdog);
    if (this.audioCtx) this.audioCtx.close();
    if (this.playerCtx) this.playerCtx.close();
  }
}